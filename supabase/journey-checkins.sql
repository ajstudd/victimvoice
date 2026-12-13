-- Apply before deploying the updated SOS Edge Function.
begin;

create table if not exists public.vv_journey_checkins (
  id uuid primary key,
  user_id uuid not null references auth.users on delete cascade,
  alarm_name text check (length(alarm_name) between 1 and 60),
  deadline timestamptz not null,
  state text not null check (state in ('armed', 'closed', 'missed')),
  created_at timestamptz not null default now()
);
create index if not exists vv_journey_checkins_owner
  on public.vv_journey_checkins(user_id, created_at);
create index if not exists vv_journey_checkins_due
  on public.vv_journey_checkins(deadline) where state in ('armed', 'missed');

create table if not exists public.vv_journey_checkin_sms (
  id uuid primary key default gen_random_uuid(),
  checkin_id uuid not null references public.vv_journey_checkins on delete cascade,
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  state text not null default 'pending' check (state in ('pending', 'claimed', 'accepted', 'failed', 'unknown')),
  claimed_at timestamptz,
  unique (checkin_id, phone)
);
create index if not exists vv_journey_checkin_sms_claimed
  on public.vv_journey_checkin_sms(claimed_at) where claimed_at is not null;

create table if not exists public.vv_journey_checkin_worker (
  singleton boolean primary key default true check (singleton),
  last_ready_at timestamptz
);

alter table public.vv_journey_checkins enable row level security;
alter table public.vv_journey_checkin_sms enable row level security;
alter table public.vv_journey_checkin_worker enable row level security;
revoke all on public.vv_journey_checkins, public.vv_journey_checkin_sms,
  public.vv_journey_checkin_worker from public, anon, authenticated;

create or replace function public.vv_journey_checkin_ready()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.vv_journey_checkin_worker where last_ready_at > now() - interval '3 minutes'
  );
$$;

create or replace function public.vv_journey_checkin_status(p_user uuid, p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'deadline', deadline,
    'state', case when c.state = 'armed' and deadline <= now() - interval '5 minutes'
                  then 'expired' else c.state end,
    'submitted', (select count(*) from public.vv_journey_checkin_sms s where s.checkin_id = c.id and s.state = 'accepted'),
    'failed', (select count(*) from public.vv_journey_checkin_sms s where s.checkin_id = c.id and s.state = 'failed')
  )
  from public.vv_journey_checkins c
  where c.id = p_id and c.user_id = p_user;
$$;

create or replace function public.vv_journey_checkin_arm(
  p_user uuid, p_id uuid, p_minutes integer, p_alarm_name text, p_phones text[]
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare existing jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 51421));
  existing := public.vv_journey_checkin_status(p_user, p_id);
  if existing is not null then
    return existing;
  end if;

  if p_minutes is null or p_minutes not in (15, 30, 60) or
     p_alarm_name is null or length(btrim(p_alarm_name)) not between 1 and 60 or
     p_phones is null or cardinality(p_phones) not between 1 and 5 or
     (select count(distinct phone) from unnest(p_phones) as numbers(phone)) <> cardinality(p_phones) then
    raise exception 'Choose a name, a check-in time, and up to five different contacts.';
  end if;
  if not public.vv_journey_checkin_ready() then
    raise exception 'Scheduled texting is temporarily unavailable. Try again or end setup to start an on-device timer.';
  end if;
  if exists (
    select from public.vv_journey_checkins
    where user_id = p_user and state = 'armed' and deadline > now() - interval '5 minutes'
  ) then
    raise exception 'A check-in can already send texts. Finish it before starting another.';
  end if;
  if (select count(*) from public.vv_journey_checkins
      where user_id = p_user and created_at > now() - interval '1 day') >= 10 then
    raise exception 'You have reached the daily limit for check-in text alerts.';
  end if;
  if (select count(*) from public.vv_journey_checkin_sms
      where claimed_at >= date_trunc('day', now() + make_interval(mins => p_minutes), 'UTC'))
      + cardinality(p_phones) > 50 then
    raise exception 'The service has reached its daily limit for check-in texts.';
  end if;

  insert into public.vv_journey_checkins (id, user_id, alarm_name, deadline, state)
    values (p_id, p_user, btrim(p_alarm_name), now() + make_interval(mins => p_minutes), 'armed');
  insert into public.vv_journey_checkin_sms (checkin_id, phone)
    select p_id, phone from unnest(p_phones) as numbers(phone);
  return public.vv_journey_checkin_status(p_user, p_id);
end;
$$;

create or replace function public.vv_journey_checkin_close(p_user uuid, p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 51421));
  -- Record cancellation even if an earlier arm request has yet to arrive.
  insert into public.vv_journey_checkins (id, user_id, deadline, state)
    values (p_id, p_user, now(), 'closed') on conflict (id) do nothing;

  update public.vv_journey_checkins
  set state = case when state = 'missed' then state else 'closed' end, alarm_name = null
  where id = p_id and user_id = p_user;
  if not found then
    return null;
  end if;

  delete from public.vv_journey_checkin_sms where checkin_id = p_id and state = 'pending';
  return public.vv_journey_checkin_status(p_user, p_id);
end;
$$;

create or replace function public.vv_journey_checkin_extend(p_user uuid, p_id uuid, p_deadline timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  -- Compare against the last server deadline so repeating a request cannot add time twice.
  update public.vv_journey_checkins set deadline = deadline + interval '15 minutes'
    where id = p_id and user_id = p_user and state = 'armed'
      and deadline = p_deadline and deadline > clock_timestamp();
  return public.vv_journey_checkin_status(p_user, p_id);
end;
$$;

create or replace function public.vv_journey_checkin_tick(p_ready boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.vv_journey_checkin_worker (singleton, last_ready_at)
    values (true, case when p_ready then now() end)
    on conflict (singleton) do update set last_ready_at = excluded.last_ready_at;

  update public.vv_journey_checkin_sms set state = 'unknown'
    where state = 'claimed' and claimed_at < now() - interval '2 minutes';
  update public.vv_journey_checkins set alarm_name = null
    where alarm_name is not null and deadline <= now() - interval '5 minutes';
  delete from public.vv_journey_checkin_sms s using public.vv_journey_checkins c
    where c.id = s.checkin_id and s.state = 'pending' and c.deadline <= now() - interval '5 minutes';
  delete from public.vv_journey_checkins where deadline < now() - interval '2 days';
end;
$$;

create or replace function public.vv_journey_checkin_claim_sms()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare candidate record;
begin
  -- A distinct budget keeps Journey alerts from using the SOS sending allowance.
  perform pg_advisory_xact_lock(51422);
  if (select count(*) from public.vv_journey_checkin_sms
      where claimed_at >= date_trunc('day', now(), 'UTC')) >= 50 then
    return null;
  end if;

  select s.id as sms_id, s.phone, c.id as checkin_id, c.alarm_name into candidate
  from public.vv_journey_checkins c join public.vv_journey_checkin_sms s on s.checkin_id = c.id
  where c.state in ('armed', 'missed') and c.alarm_name is not null and s.state = 'pending'
    and c.deadline <= clock_timestamp() and c.deadline > clock_timestamp() - interval '5 minutes'
  order by c.deadline, s.id
  limit 1 for update of c, s skip locked;
  if not found then
    return null;
  end if;

  update public.vv_journey_checkin_sms set state = 'claimed', claimed_at = now(), phone = null
    where id = candidate.sms_id;
  update public.vv_journey_checkins set state = 'missed' where id = candidate.checkin_id;
  return jsonb_build_object('id', candidate.sms_id, 'name', candidate.alarm_name, 'phone', candidate.phone);
end;
$$;

create or replace function public.vv_journey_checkin_finish_sms(p_id uuid, p_state text)
returns void language sql security definer set search_path = '' as $$
  update public.vv_journey_checkin_sms set state = p_state
    where id = p_id and state = 'claimed' and p_state in ('accepted', 'failed', 'unknown');
$$;

revoke all on function
  public.vv_journey_checkin_ready(),
  public.vv_journey_checkin_status(uuid, uuid),
  public.vv_journey_checkin_arm(uuid, uuid, integer, text, text[]),
  public.vv_journey_checkin_close(uuid, uuid),
  public.vv_journey_checkin_extend(uuid, uuid, timestamptz),
  public.vv_journey_checkin_tick(boolean),
  public.vv_journey_checkin_claim_sms(),
  public.vv_journey_checkin_finish_sms(uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.vv_journey_checkin_ready(),
  public.vv_journey_checkin_status(uuid, uuid),
  public.vv_journey_checkin_arm(uuid, uuid, integer, text, text[]),
  public.vv_journey_checkin_close(uuid, uuid),
  public.vv_journey_checkin_extend(uuid, uuid, timestamptz),
  public.vv_journey_checkin_tick(boolean),
  public.vv_journey_checkin_claim_sms(),
  public.vv_journey_checkin_finish_sms(uuid, text)
  to service_role;

commit;
