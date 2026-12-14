-- Apply after sos.sql and scoped-workforce.sql. This migration does not notify anyone.
begin;

alter table public.vv_sos_events add column if not exists closed_at timestamptz;
alter table public.vv_sos_events add column if not exists resolution_updates boolean not null default false;
alter table public.vv_sos_jobs add column if not exists purpose text not null default 'alert'
  check (purpose in ('alert','resolution'));
alter table public.vv_sos_jobs add column if not exists delivered_at timestamptz;
alter table public.vv_sos_jobs drop constraint if exists vv_sos_jobs_event_id_contact_id_kind_key;
alter table public.vv_sos_jobs drop constraint if exists vv_sos_jobs_event_id_recipient_id_kind_key;
create unique index if not exists vv_sos_job_contact_purpose on public.vv_sos_jobs(event_id,contact_id,kind,purpose);
create unique index if not exists vv_sos_job_recipient_purpose on public.vv_sos_jobs(event_id,recipient_id,kind,purpose);

-- An offline close can reach the server just before the original in-flight create.
create table if not exists public.vv_sos_closure_markers (
  user_id uuid not null references auth.users on delete cascade,
  event_id uuid not null,
  expires_at timestamptz not null default now() + interval '1 day',
  primary key (user_id,event_id)
);
alter table public.vv_sos_closure_markers enable row level security;
revoke all on public.vv_sos_closure_markers from public,anon,authenticated;

create or replace function public.vv2_sos_reject_closed_start()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.vv_sos_closure_markers
     where user_id=new.user_id and event_id=new.id and expires_at>now()) then
    raise exception 'This safety request was closed before it synced';
  end if;
  return new;
end $$;
drop trigger if exists vv_sos_prevent_late_start on public.vv_sos_events;
create trigger vv_sos_prevent_late_start before insert on public.vv_sos_events
  for each row execute function public.vv2_sos_reject_closed_start();

create or replace function public.vv2_sos_queue_resolution(p_id uuid)
returns void language plpgsql set search_path='' as $$
begin
  -- Only contacts to whom the original alert was handed off. Respect the
  -- original request's Backup SMS consent when sending a follow-up by Twilio.
  insert into public.vv_sos_jobs(event_id,contact_id,kind,purpose)
  select e.id,r.contact_id,'sms','resolution'
  from public.vv_sos_events e join public.vv_sos_recipients r on r.event_id=e.id
  where e.id=p_id and e.relay and e.status='resolved' and e.resolution_updates
    and e.closed_at>now()-interval '30 minutes'
    and r.state<>'relay_failed'
    and (r.state in('submitted','sent','delivered','relay_accepted','relay_delivered')
      or exists(select 1 from public.vv_sos_jobs j where j.event_id=e.id
        and j.contact_id=r.contact_id and j.kind='sms' and j.purpose='alert' and j.state='accepted'))
  on conflict do nothing;

  insert into public.vv_sos_jobs(event_id,recipient_id,kind,purpose)
  select e.id,o.responder_id,'push','resolution'
  from public.vv_sos_events e
  join public.vv_sos_offers o on o.event_id=e.id
  join public.vv_sos_responders r on r.user_id=o.responder_id
  where e.id=p_id and e.status='resolved' and e.resolution_updates and e.closed_at>now()-interval '30 minutes'
    and r.approved and public.vv2_field_eligible(r.user_id)
    and not public.vv_worker_blocked(e.user_id,r.user_id)
    and (o.accepted_at is not null or exists(select 1 from public.vv_sos_jobs j
      where j.event_id=e.id and j.recipient_id=o.responder_id and j.kind='push'
        and j.purpose='alert' and j.state='accepted'))
  on conflict do nothing;
end $$;

create or replace function public.vv2_sos_apply_close(p_id uuid,p_status text,p_native_handoffs uuid[],p_notify boolean)
returns public.vv_sos_events language plpgsql set search_path='' as $$
declare
  incident public.vv_sos_events;
  actor uuid := auth.uid();
begin
  if p_status is null or p_status not in('cancelled','resolved') then raise exception 'Invalid closure';end if;
  -- Serialize with provider claims and results so a late original handoff
  -- either appears here or queues its update when its result arrives.
  perform pg_advisory_xact_lock(827451);
  select * into incident from public.vv_sos_events where id=p_id for update;
  if not found or actor is null or (
    incident.user_id<>actor and (not public.vv2_incident_manager(p_id)
      or not public.vv2_incident_access(p_id))
  ) then raise exception 'Incident unavailable';end if;

  if incident.status='active' then
    update public.vv_sos_events set status=p_status,closed_at=now(),
      resolution_updates=(p_status='resolved' and coalesce(p_notify,false)) where id=p_id returning * into incident;
    update public.vv_sos_jobs set state='cancelled'
      where event_id=p_id and state='pending' and purpose='alert';
    update public.vv_sos_offers set access_until=null where event_id=p_id;
    insert into public.vv_sos_audit(event_id,actor_id,action) values(p_id,actor,p_status);
  end if;
  if incident.status='resolved' and incident.resolution_updates and incident.closed_at>now()-interval '30 minutes' then
    if actor=incident.user_id then
      update public.vv_sos_recipients set state='sent',updated_at=now()
      where event_id=p_id and contact_id=any(p_native_handoffs)
        and state not in('sent','delivered') and state not like 'relay_%';
    end if;
    perform public.vv2_sos_queue_resolution(p_id);
  end if;
  return incident;
end $$;

-- Existing mobile and web clients use this signature.
create or replace function public.vv_sos_close(p_id uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.vv2_sos_apply_close(p_id,p_status,null,true);
end $$;

create or replace function public.vv_sos_close_from_device(p_id uuid,p_status text,p_native_handoffs uuid[] default '{}',p_notify boolean default true)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  incident public.vv_sos_events;
begin
  if actor is null or p_id is null or p_status is null or p_status not in('cancelled','resolved')
     or cardinality(p_native_handoffs)>5 then raise exception 'Invalid closure';end if;
  -- Matches the existing SOS start lock; if the close wins, the marker
  -- prevents the still-in-flight start from creating a fresh alert.
  perform pg_advisory_xact_lock(hashtextextended(actor::text,7));
  if not exists(select 1 from public.vv_sos_events where id=p_id and user_id=actor) then
    if exists(select 1 from public.vv_sos_closure_markers where user_id=actor and event_id=p_id and expires_at>now()) then
      return jsonb_build_object('status',p_status,'cloud',false,'relay',false);
    end if;
    if (select count(*) from public.vv_sos_closure_markers where user_id=actor and expires_at>now())>=30 then
      raise exception 'Too many unsynced closures';
    end if;
    insert into public.vv_sos_closure_markers(user_id,event_id) values(actor,p_id)
    on conflict(user_id,event_id) do update set expires_at=excluded.expires_at;
    return jsonb_build_object('status',p_status,'cloud',false,'relay',false);
  end if;
  incident := public.vv2_sos_apply_close(p_id,p_status,p_native_handoffs,p_notify);
  return jsonb_build_object(
    'status',incident.status,'cloud',true,
    'relay',incident.status='resolved' and incident.relay and incident.resolution_updates
  );
end $$;

-- Separate resolution work from original dispatch and retain the existing budgets.
do $resolution_geo$
declare
  geo_schema text;
  ddl text := $resolution_claim$
create or replace function public.vv2_sos_claim_job(p_kind text, p_include_resolution boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  job public.vv_sos_jobs;
  incident public.vv_sos_events;
  spent integer;
begin
  perform pg_advisory_xact_lock(827451);
  delete from public.vv_sos_closure_markers where expires_at<=now();
  update public.vv_sos_jobs set state='unknown',error_code='worker_interrupted'
  where state='claimed' and claimed_at<now()-interval '2 minutes';
  update public.vv_sos_recipients r set state='relay_unknown'
  from public.vv_sos_jobs j where j.event_id=r.event_id and j.contact_id=r.contact_id
    and j.kind='sms' and j.purpose='alert' and j.state='unknown' and r.state='relay_claimed';
  update public.vv_sos_jobs j set state='cancelled'
  from public.vv_sos_events e where j.event_id=e.id and j.state='pending' and (
    (j.purpose='alert' and (e.status<>'active' or e.expires_at<=now() or j.created_at<now()-interval '5 minutes'))
    or (j.purpose='resolution' and (e.status<>'resolved' or e.closed_at is null or e.closed_at<=now()-interval '30 minutes'))
  );
  select j.* into job from public.vv_sos_jobs j join public.vv_sos_events e on e.id=j.event_id
  where j.state='pending' and j.kind=p_kind and (
    (j.purpose='alert' and e.status='active' and e.expires_at>now()
      and (j.kind='sms' or public.vv_sos_can_respond(j.event_id,j.recipient_id)))
    or (p_include_resolution and j.purpose='resolution' and e.status='resolved' and e.closed_at>now()-interval '30 minutes'
      and ((j.kind='sms' and e.relay) or (j.kind='push' and public.vv2_field_eligible(j.recipient_id)
        and exists(select 1 from public.vv_sos_responders r where r.user_id=j.recipient_id and r.approved)
        and not public.vv_worker_blocked(e.user_id,j.recipient_id))))
  )
  order by (j.purpose='alert') desc,j.created_at for update of j skip locked limit 1;
  if not found then return null;end if;
  insert into public.vv_sos_budgets(day) values(current_date) on conflict do nothing;
  if p_kind='sms' then
    select sms into spent from public.vv_sos_budgets where day=current_date for update;
  else
    select push into spent from public.vv_sos_budgets where day=current_date for update;
  end if;
  if spent >= (case when p_kind='sms' then 50 else 500 end) then
    update public.vv_sos_jobs set state='failed',error_code='daily_budget_limit' where id=job.id;
    if p_kind='sms' and job.purpose='alert' then
      update public.vv_sos_recipients set state='relay_failed'
        where event_id=job.event_id and contact_id=job.contact_id and state<>'relay_delivered';
    end if;
    return null;
  end if;
  update public.vv_sos_budgets set sms=sms+case when p_kind='sms' then 1 else 0 end,
    push=push+case when p_kind='push' then 1 else 0 end where day=current_date;
  update public.vv_sos_jobs set state='claimed',claimed_at=now() where id=job.id;
  select * into incident from public.vv_sos_events where id=job.event_id;
  if p_kind='sms' then
    if job.purpose='alert' then
      update public.vv_sos_recipients set state='relay_claimed' where event_id=job.event_id and contact_id=job.contact_id;
    end if;
    return jsonb_build_object('job_id',job.id,'event_id',job.event_id,'contact_id',job.contact_id,
      'purpose',job.purpose,'phone',(select phone from public.vv_sos_recipients
      where event_id=job.event_id and contact_id=job.contact_id),'alias',incident.alias,
      'callback',case when job.purpose='alert' then incident.callback end,
      'latitude',case when job.purpose='alert' then extensions.st_y(incident.position::extensions.geometry) end,
      'longitude',case when job.purpose='alert' then extensions.st_x(incident.position::extensions.geometry) end,
      'position_at',case when job.purpose='alert' then incident.position_at end);
  end if;
  return jsonb_build_object('job_id',job.id,'event_id',job.event_id,'recipient_id',job.recipient_id,'purpose',job.purpose,
    'tokens',(select coalesce(jsonb_agg(token),'[]') from public.vv_sos_devices
      where user_id=job.recipient_id and updated_at>now()-interval '30 days'));
end $$;

$resolution_claim$;
begin
  select n.nspname into geo_schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='postgis';
  if geo_schema is null then raise exception 'Install sos.sql first';end if;
  execute replace(ddl,'extensions.',quote_ident(geo_schema)||'.');
end $resolution_geo$;
-- Older workers can only claim the original alerts. They never receive
-- resolution jobs, whose payload requires the new worker.
create or replace function public.vv_sos_claim_job(p_kind text)
returns jsonb language sql security definer set search_path='' as $$
  select public.vv2_sos_claim_job(p_kind,false);
$$;
create or replace function public.vv2_sos_claim_with_updates(p_kind text)
returns jsonb language sql security definer set search_path='' as $$
  select public.vv2_sos_claim_job(p_kind,true);
$$;


create or replace function public.vv_sos_finish_job(p_job uuid,p_state text,p_provider text default null,p_error text default null)
returns void language plpgsql security definer set search_path='' as $$
declare job public.vv_sos_jobs;
begin
  if p_state not in('accepted','failed','unknown') then raise exception 'Invalid result';end if;
  perform pg_advisory_xact_lock(827451);
  update public.vv_sos_jobs set state=p_state,provider_id=coalesce(p_provider,provider_id),
    error_code=p_error,finished_at=now() where id=p_job and state='claimed' returning * into job;
  if not found or job.purpose<>'alert' then return;end if;
  if job.kind='sms' then
    update public.vv_sos_recipients set state=case p_state when 'accepted' then 'relay_accepted'
        when 'failed' then 'relay_failed' else 'relay_unknown' end,
      provider_sid=job.provider_id,updated_at=now()
    where event_id=job.event_id and contact_id=job.contact_id and state not in('relay_delivered','relay_failed');
  end if;
  if p_state='accepted' then perform public.vv2_sos_queue_resolution(job.event_id);end if;
end $$;

create or replace function public.vv_sos_delivery(p_job uuid,p_sid text,p_status text)
returns void language plpgsql security definer set search_path='' as $$
declare job public.vv_sos_jobs;
begin
  perform pg_advisory_xact_lock(827451);
  select * into job from public.vv_sos_jobs where id=p_job and kind='sms' for update;
  if not found or (job.provider_id is not null and job.provider_id<>p_sid) then raise exception 'Callback does not match';end if;
  if job.purpose='resolution' then
    update public.vv_sos_jobs set provider_id=p_sid,
      state=case when p_status='delivered' then 'accepted'
        when p_status in('failed','undelivered') and delivered_at is null then 'failed' else state end,
      delivered_at=case when p_status='delivered' then coalesce(delivered_at,now()) else delivered_at end
    where id=job.id;
    return;
  end if;
  if p_status='delivered' then
    update public.vv_sos_recipients set state='relay_delivered',provider_sid=p_sid,updated_at=now()
      where event_id=job.event_id and contact_id=job.contact_id;
    perform public.vv2_sos_queue_resolution(job.event_id);
  elsif p_status in('failed','undelivered') then
    update public.vv_sos_recipients set state='relay_failed',provider_sid=p_sid,updated_at=now()
      where event_id=job.event_id and contact_id=job.contact_id and state<>'relay_delivered';
  end if;
  update public.vv_sos_jobs set provider_id=p_sid where id=job.id;
end $$;

-- A formerly involved responder can read resolution metadata; the usual
-- active-incident checks still gate location, callback, and conversations.
create or replace function public.vv2_sos_received_resolution(p_id uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.vv_sos_events e
    join public.vv_sos_jobs j on j.event_id=e.id
    join public.vv_sos_responders r on r.user_id=j.recipient_id
    where e.id=p_id and e.status='resolved' and j.kind='push' and j.purpose='resolution'
      and j.recipient_id=auth.uid() and r.approved and public.vv2_field_eligible(r.user_id)
      and not public.vv_worker_blocked(e.user_id,r.user_id));
$$;

do $resolution_read_geo$
declare
  geo_schema text;
  ddl text := $resolution_read$
create or replace function public.vv_sos_list() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(q),'[]') from (
   select e.id,e.created_at,e.expires_at,e.status,e.region_id,e.routing,e.closed_at
   from public.vv_sos_events e
   where e.user_id=auth.uid() or public.vv2_incident_manager(e.id)
     or (public.vv_staff_mfa() and (public.vv_sos_can_respond(e.id,auth.uid()) or public.vv2_sos_received_resolution(e.id)))
   order by (e.status='active' and e.expires_at>now()) desc,e.created_at desc,e.id
   limit 40
 ) q;
$$;
create or replace function public.vv_sos_read(p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.vv_sos_events;own boolean;details boolean;
begin
 select * into e from public.vv_sos_events where id=p_id;
 if not found or auth.uid() is null then raise exception 'Incident unavailable';end if;
 own=e.user_id=auth.uid();
 if not own and (not public.vv_staff_mfa() or (not public.vv2_incident_manager(p_id) and not public.vv_sos_can_respond(p_id,auth.uid()) and not public.vv2_sos_received_resolution(p_id))) then raise exception 'Incident unavailable';end if;
 details=own or public.vv2_incident_access(p_id);
 if details and not own and not exists(select 1 from public.vv_sos_audit where event_id=p_id and actor_id=auth.uid() and action='precise_context_viewed' and created_at>now()-interval '1 minute') then insert into public.vv_sos_audit(event_id,actor_id,action) values(p_id,auth.uid(),'precise_context_viewed');end if;
 return jsonb_build_object('id',e.id,'created_at',e.created_at,'status',e.status,'expires_at',e.expires_at,'region_id',e.region_id,'routing',e.routing,'alias',case when details then e.alias end,'callback',case when own then e.callback end,
 'latitude',case when details then extensions.st_y(e.position::extensions.geometry) end,'longitude',case when details then extensions.st_x(e.position::extensions.geometry) end,'accuracy',case when details then e.accuracy end,
 'recipients',case when own then(select coalesce(jsonb_agg(jsonb_build_object('id',contact_id,'name',name,'state',state)),'[]') from public.vv_sos_recipients where event_id=p_id) end,
 'accepted',(select count(*) from public.vv_sos_offers where event_id=p_id and accepted_at is not null and public.vv_sos_can_respond(p_id,responder_id)),
 'offers',(select count(*) from public.vv_sos_offers where event_id=p_id),'details_allowed',details,'chat_allowed',public.vv2_incident_access(p_id) and (own or public.vv_staff_mfa()));
end $$;
$resolution_read$;
begin
  select n.nspname into geo_schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='postgis';
  execute replace(ddl,'extensions.',quote_ident(geo_schema)||'.');
end $resolution_read_geo$;

create or replace function public.vv_sos_resolution_updates(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'channel',j.kind,'contact_id',j.contact_id,
    'status',case when j.delivered_at is not null then 'delivered'
      when j.state='pending' and e.closed_at<=now()-interval '30 minutes' then 'expired'
      else j.state end
  )),'[]')
  from public.vv_sos_jobs j join public.vv_sos_events e on e.id=j.event_id
  where e.id=p_id and e.user_id=auth.uid() and j.purpose='resolution';
$$;

revoke all on function public.vv2_sos_claim_job(text,boolean), public.vv2_sos_claim_with_updates(text),
  public.vv2_sos_reject_closed_start(), public.vv2_sos_queue_resolution(uuid),
  public.vv2_sos_apply_close(uuid,text,uuid[],boolean), public.vv_sos_close_from_device(uuid,text,uuid[],boolean),
  public.vv_sos_resolution_updates(uuid), public.vv2_sos_received_resolution(uuid) from public,anon,authenticated;
grant execute on function public.vv2_sos_claim_with_updates(text) to service_role;
grant execute on function public.vv_sos_close_from_device(uuid,text,uuid[],boolean), public.vv_sos_resolution_updates(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
