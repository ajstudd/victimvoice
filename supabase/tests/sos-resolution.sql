-- All jobs use fictional accounts and numbers. No provider is called.
begin;
create function public.qa_assert(ok boolean,message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'ASSERTION: %',message;end if;end $$;

insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-000000000301','owner@example.test'),
 ('00000000-0000-0000-0000-000000000302','other@example.test'),
 ('00000000-0000-0000-0000-000000000303','responder@example.test'),
 ('00000000-0000-0000-0000-000000000304','reviewer@example.test'),
 ('00000000-0000-0000-0000-000000000305','superadmin@example.test');
insert into public.admin_users values ('00000000-0000-0000-0000-000000000305');
insert into public.vv_staff_profiles(user_id,display_name,organisation)
values ('00000000-0000-0000-0000-000000000304','Fictional reviewer','Example team');
insert into public.vv_staff_memberships(user_id,scope_id,role,sponsor_id,review_reference,expires_at)
values ('00000000-0000-0000-0000-000000000304','bhopal','employee',
 '00000000-0000-0000-0000-000000000305','fixture review',now()+interval '1 day');
insert into public.vv_volunteer_applications(user_id,scope_id,display_name,languages,skills,availability,status,
 reviewed_by,review_due,field_status,field_approved_by,field_review_due)
values ('00000000-0000-0000-0000-000000000303','bhopal','Fictional responder','English','First aid','Weekends','approved',
 '00000000-0000-0000-0000-000000000304',now()+interval '1 day','approved',
 '00000000-0000-0000-0000-000000000305',now()+interval '1 day');
insert into public.vv_sos_responders(user_id,display_name,region_id,approved)
values ('00000000-0000-0000-0000-000000000303','Fictional responder','bhopal',true);

insert into public.vv_sos_events(id,user_id,alias,callback,region_id,relay,volunteers,police) values
 ('10000000-0000-0000-0000-000000000301','00000000-0000-0000-0000-000000000301','Fictional owner','+12025550101','bhopal',true,false,false),
 ('10000000-0000-0000-0000-000000000302','00000000-0000-0000-0000-000000000301','Fictional owner',null,'bhopal',true,false,false),
 ('10000000-0000-0000-0000-000000000303','00000000-0000-0000-0000-000000000301','Fictional owner',null,'bhopal',false,false,false);
update public.vv_sos_events set created_at=now()-interval '2 days'
where id='10000000-0000-0000-0000-000000000303';
insert into public.vv_sos_offers(event_id,responder_id,accepted_at,access_until,response_state)
values ('10000000-0000-0000-0000-000000000301','00000000-0000-0000-0000-000000000303',now(),now()+interval '10 minutes','assigned');
insert into public.vv_sos_recipients(event_id,contact_id,name,phone,state) values
 ('10000000-0000-0000-0000-000000000301','20000000-0000-0000-0000-000000000301','Already alerted','+12025550111','sent'),
 ('10000000-0000-0000-0000-000000000301','20000000-0000-0000-0000-000000000302','Not alerted','+12025550112','unavailable'),
 ('10000000-0000-0000-0000-000000000301','20000000-0000-0000-0000-000000000303','Late handoff','+12025550113','relay_claimed'),
 ('10000000-0000-0000-0000-000000000302','20000000-0000-0000-0000-000000000304','Cancellation','+12025550114','sent'),
 ('10000000-0000-0000-0000-000000000303','20000000-0000-0000-0000-000000000305','SIM only','+12025550115','sent');
insert into public.vv_sos_jobs(id,event_id,contact_id,kind,state,claimed_at) values
 ('30000000-0000-0000-0000-000000000301','10000000-0000-0000-0000-000000000301','20000000-0000-0000-0000-000000000302','sms','pending',null),
 ('30000000-0000-0000-0000-000000000302','10000000-0000-0000-0000-000000000301','20000000-0000-0000-0000-000000000303','sms','claimed',now());

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000302',true);
select public.qa_assert(public.vv_sos_resolution_updates('10000000-0000-0000-0000-000000000301')='[]'::jsonb,'Other accounts get no delivery metadata');
do $$ begin
  begin
    perform public.vv_sos_close('10000000-0000-0000-0000-000000000301','resolved');
    raise exception 'Closure unexpectedly allowed';
  exception when others then
    if sqlerrm<>'Incident unavailable' then raise;end if;
  end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000301',true);
select public.qa_assert(public.vv_sos_close_from_device('10000000-0000-0000-0000-000000000301','resolved') @> '{"cloud":true,"relay":true}', 'Device receives a confirmed cloud close');
select public.vv_sos_close('10000000-0000-0000-0000-000000000301','resolved');
select public.vv_sos_close('10000000-0000-0000-0000-000000000302','cancelled');
select public.qa_assert(public.vv_sos_close_from_device('10000000-0000-0000-0000-000000000303','resolved') @> '{"relay":false}', 'No relay text without consent');
select public.qa_assert(jsonb_array_length(public.vv_sos_resolution_updates('10000000-0000-0000-0000-000000000301'))=2,'One alerted contact and the assigned responder queue one update each');
select public.qa_assert(public.vv_sos_close_from_device('10000000-0000-0000-0000-000000000304','resolved') @> '{"cloud":false,"relay":false}', 'A close racing ahead of start is acknowledged');
do $$ begin
  begin
    perform public.vv_sos_start('10000000-0000-0000-0000-000000000304','Fictional owner',
      '[{"id":"20000000-0000-0000-0000-000000000304","name":"Contact","phone":"+12025550114"}]',
      'bhopal',true,false,false);
    raise exception 'Late start unexpectedly allowed';
  exception when others then
    if sqlerrm<>'This safety request was closed before it synced' then raise;end if;
  end;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000303',true);
select set_config('request.jwt.claims','{"aal":"aal2"}',true);
select public.qa_assert(public.vv_sos_list() @> '[{"id":"10000000-0000-0000-0000-000000000301","status":"resolved"}]','Responder can still see the resolved request');
select public.qa_assert(public.vv_sos_read('10000000-0000-0000-0000-000000000301') @>
 '{"status":"resolved","details_allowed":false,"chat_allowed":false,"alias":null,"recipients":null,"callback":null}',
 'A resolved request does not retain private responder access');
select public.qa_assert(public.vv_sos_resolution_updates('10000000-0000-0000-0000-000000000301')='[]','Responders cannot see contact delivery metadata');

reset role;
select public.qa_assert((select state='cancelled' from public.vv_sos_jobs where id='30000000-0000-0000-0000-000000000301'),'Pending emergency dispatch was cancelled');
select public.qa_assert((select count(*)=1 from public.vv_sos_audit where event_id='10000000-0000-0000-0000-000000000301' and action='resolved'),'Resolution is idempotent and audited once');
select public.qa_assert(not exists(select 1 from public.vv_sos_jobs where event_id in('10000000-0000-0000-0000-000000000302','10000000-0000-0000-0000-000000000303') and purpose='resolution'),'Cancellation and SIM-only requests never queue a cloud SMS');
set local role service_role;
select public.qa_assert(public.vv_sos_claim_job('sms') is null,'An old worker cannot pick up a resolution job');
select public.vv_sos_finish_job('30000000-0000-0000-0000-000000000302','accepted','SM00000000000000000000000000000001');
select public.vv2_sos_claim_with_updates('sms') as claimed \gset
select public.qa_assert(:'claimed'::jsonb @> '{"purpose":"resolution","callback":null,"latitude":null,"longitude":null}', 'Resolution worker sees a distinct job without callback or location');
select public.vv_sos_finish_job((:'claimed'::jsonb->>'job_id')::uuid,'accepted','SM00000000000000000000000000000002');
select public.vv_sos_delivery((:'claimed'::jsonb->>'job_id')::uuid,'SM00000000000000000000000000000002','delivered');
reset role;
select public.qa_assert((select count(*)=3 from public.vv_sos_jobs where purpose='resolution'), 'A late handoff queues exactly one more resolution');
select public.qa_assert((select state='sent' from public.vv_sos_recipients where contact_id='20000000-0000-0000-0000-000000000301'),'Follow-up delivery leaves original SMS status intact');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000302',true);
select public.vv_sos_start('10000000-0000-0000-0000-000000000305','Fictional desk request',
  '[]',null,false,false,false);
select public.vv_sos_start('10000000-0000-0000-0000-000000000305','Fictional desk request',
  '[]',null,false,false,false);
select public.qa_assert(public.vv_sos_read('10000000-0000-0000-0000-000000000305') @>
  '{"status":"active","recipients":[],"region_id":null,"latitude":null}', 'Desk-only requests sync with no contact or location information');
do $$ begin
  begin
    perform public.vv_sos_start('10000000-0000-0000-0000-000000000306','Fictional request',
      '[]',null,true,false,false);
    raise exception 'Empty SMS recipients unexpectedly allowed';
  exception when others then
    if sqlerrm<>'Choose 1 to 5 contacts' then raise;end if;
  end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000304',true);
select public.qa_assert(not (public.vv_sos_list() @> '[{"id":"10000000-0000-0000-0000-000000000305"}]'),'An employee does not see unassigned desk requests');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000305',true);
select public.qa_assert(public.vv_sos_list()->0 @>
  '{"id":"10000000-0000-0000-0000-000000000305","status":"active","region_id":null}', 'The superadmin sees the active desk request first in the unassigned queue');
select public.qa_assert(public.vv_sos_list()->0 ? 'expires_at','The desk can distinguish aged-out requests');
select public.qa_assert(public.vv_sos_read('10000000-0000-0000-0000-000000000305') @>
  '{"details_allowed":false,"alias":null,"recipients":null}', 'Desk visibility preserves purpose-based privacy');
reset role;
select public.qa_assert(not exists(select 1 from public.vv_sos_jobs where event_id='10000000-0000-0000-0000-000000000305'),'Sending to the desk queues no SMS or push notification');
select 'SOS resolution, privacy, late handoff and delivery checks passed' as result;
rollback;
