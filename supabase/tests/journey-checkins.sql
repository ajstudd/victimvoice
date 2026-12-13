begin;

insert into auth.users (id) values
  ('40000000-0000-4000-8000-000000000001'), ('40000000-0000-4000-8000-000000000002');

do $$
declare
  owner_id constant uuid := '40000000-0000-4000-8000-000000000001';
  other_id constant uuid := '40000000-0000-4000-8000-000000000002';
  cancelled_id constant uuid := '40000000-0000-4000-8000-000000000003';
  missed_id constant uuid := '40000000-0000-4000-8000-000000000004';
  expired_id constant uuid := '40000000-0000-4000-8000-000000000005';
  pending_id constant uuid := '40000000-0000-4000-8000-000000000006';
  phones constant text[] := array['+12025550101', '+12025550102'];
  before_extend jsonb;
  after_extend jsonb;
  deadline_before timestamptz;
  sms jsonb;
  previous_sms uuid;
begin
  if has_function_privilege('authenticated', 'public.vv_journey_checkin_arm(uuid, uuid, integer, text, text[])', 'execute')
     or has_function_privilege('anon', 'public.vv_journey_checkin_claim_sms()', 'execute')
     or has_table_privilege('authenticated', 'public.vv_journey_checkin_sms', 'select')
     or not has_function_privilege('service_role', 'public.vv_journey_checkin_claim_sms()', 'execute') then
    raise exception 'Unexpected grants on check-in alerts';
  end if;

  perform public.vv_journey_checkin_tick(false);
  begin
    perform public.vv_journey_checkin_arm(owner_id, cancelled_id, 15, 'Test Person', phones);
    raise exception 'Arming without an active worker succeeded';
  exception when raise_exception then
    if sqlerrm not like 'Scheduled texting is temporarily unavailable%' then raise; end if;
  end;
  perform public.vv_journey_checkin_tick(true);

  before_extend := public.vv_journey_checkin_arm(owner_id, cancelled_id, 15, 'Test Person', phones);
  if before_extend ->> 'state' is distinct from 'armed' or
     before_extend is distinct from public.vv_journey_checkin_arm(owner_id, cancelled_id, 15, 'Test Person', phones) or
     public.vv_journey_checkin_status(other_id, cancelled_id) is not null or
     public.vv_journey_checkin_close(other_id, cancelled_id) is not null then
    raise exception 'Arm retry or owner isolation failed';
  end if;
  if public.vv_journey_checkin_claim_sms() is not null then
    raise exception 'Claimed a message before the deadline';
  end if;

  deadline_before := (before_extend ->> 'deadline')::timestamptz;
  after_extend := public.vv_journey_checkin_extend(owner_id, cancelled_id, deadline_before);
  if (after_extend ->> 'deadline')::timestamptz is distinct from deadline_before + interval '15 minutes' or
     public.vv_journey_checkin_extend(owner_id, cancelled_id, deadline_before) is distinct from after_extend then
    raise exception 'Extension was not idempotent';
  end if;
  perform public.vv_journey_checkin_close(owner_id, cancelled_id);
  if exists (select from public.vv_journey_checkin_sms where checkin_id = cancelled_id) then
    raise exception 'Closing a timer left a queued text';
  end if;

  perform public.vv_journey_checkin_close(owner_id, pending_id);
  if public.vv_journey_checkin_arm(owner_id, pending_id, 15, 'Test Person', phones) ->> 'state' is distinct from 'closed' then
    raise exception 'A late arm request reopened a cancelled timer';
  end if;

  perform public.vv_journey_checkin_arm(owner_id, missed_id, 15, 'Test Person', phones);
  update public.vv_journey_checkins set deadline = now() - interval '1 second' where id = missed_id;
  sms := public.vv_journey_checkin_claim_sms();
  if sms is null or not ((sms ->> 'phone') = any (phones)) or sms ->> 'name' is distinct from 'Test Person' then
    raise exception 'The worker did not claim a missed check-in without phone involvement';
  end if;
  previous_sms := (sms ->> 'id')::uuid;
  perform public.vv_journey_checkin_finish_sms(previous_sms, 'unknown');
  if public.vv_journey_checkin_status(owner_id, missed_id) ->> 'state' is distinct from 'missed' or
     exists (select from public.vv_journey_checkin_sms where id = previous_sms and phone is not null) then
    raise exception 'Claim did not record the miss or clear the phone';
  end if;
  sms := public.vv_journey_checkin_claim_sms();
  if sms is null or (sms ->> 'id')::uuid = previous_sms or public.vv_journey_checkin_claim_sms() is not null then
    raise exception 'A claimed or uncertain text was dispatched twice';
  end if;
  perform public.vv_journey_checkin_finish_sms((sms ->> 'id')::uuid, 'accepted');
  if (public.vv_journey_checkin_status(owner_id, missed_id) ->> 'submitted')::integer is distinct from 1 then
    raise exception 'SMS acceptance was missing from check-in status';
  end if;
  if public.vv_journey_checkin_close(owner_id, missed_id) ->> 'state' is distinct from 'missed' then
    raise exception 'Closing after dispatch lost the miss status';
  end if;

  perform public.vv_journey_checkin_arm(owner_id, expired_id, 15, 'Test Person', phones);
  update public.vv_journey_checkins set deadline = now() - interval '10 minutes' where id = expired_id;
  if public.vv_journey_checkin_claim_sms() is not null or
     public.vv_journey_checkin_status(owner_id, expired_id) ->> 'state' is distinct from 'expired' then
    raise exception 'An expired alert was available to send';
  end if;
  perform public.vv_journey_checkin_tick(true);
  if exists (select from public.vv_journey_checkin_sms where checkin_id = expired_id and phone is not null) then
    raise exception 'Expired phone snapshots were retained';
  end if;
end;
$$;

rollback;
