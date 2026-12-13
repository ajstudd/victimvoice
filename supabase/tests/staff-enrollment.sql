-- Fictional accounts and links only. The database suite never calls Resend.
begin;
create function public.qa_assert(ok boolean,msg text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'ASSERTION: %',msg;end if;
end $$;
create function public.qa_denied(q text) returns void language plpgsql as $$
begin
 begin execute q;exception when others then return;end;
 raise exception 'Expected denial: %',q;
end $$;

insert into auth.users(id,email,email_confirmed_at,phone_confirmed_at) values
 ('00000000-0000-0000-0000-000000000201','root@example.test',now(),null),
 ('00000000-0000-0000-0000-000000000202','area@example.test',now(),null),
 ('00000000-0000-0000-0000-000000000203','employee@example.test',now(),null),
 ('00000000-0000-0000-0000-000000000204','forward@example.test',now(),null),
 ('00000000-0000-0000-0000-000000000205','phone-only@example.test',null,now()),
 ('00000000-0000-0000-0000-000000000206','withdraw@example.test',now(),null);
insert into public.admin_users values('00000000-0000-0000-0000-000000000201');

set local role anon;
select public.qa_denied($q$select * from public.vv_staff_enrollments$q$);
select public.qa_denied($q$select public.vv2_my_staff_enrollments()$q$);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
select set_config('request.jwt.claims','{"aal":"aal1"}',true);
select public.qa_denied($q$select public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000201','area@example.test',repeat('1',64),false)$q$);
select set_config('request.jwt.claims','{"aal":"aal2"}',true);
select public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000201','Area@Example.test',encode(sha256(convert_to(repeat('1',64),'UTF8')),'hex'),false);
select public.qa_denied($q$select public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000202','area@example.test',repeat('2',64),false)$q$);
select public.qa_denied($q$select public.vv2_note_staff_enrollment_email('40000000-0000-4000-8000-000000000201','00000000-0000-0000-0000-000000000201')$q$);
set local role service_role;
select public.vv2_note_staff_enrollment_email('40000000-0000-4000-8000-000000000201','00000000-0000-0000-0000-000000000201');
set local role authenticated;
select public.qa_assert(public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000201','area@example.test',
 encode(sha256(convert_to(repeat('1',64),'UTF8')),'hex'),false) @> '{"sent":true}', 'Email retry reuses the same invitation');
select public.qa_assert(not (public.vv2_staff_enrollment_queue()->0 ? 'token_hash'),'Manager queue redacts token material');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000204',true);
select public.qa_assert(public.vv2_staff_enrollment_link(repeat('1',64))='unavailable','Forwarded link reveals no work profile');
select public.qa_denied($q$select public.vv2_submit_staff_enrollment(repeat('1',64),'Forwarded user','Wrong org','','')$q$);
select public.qa_denied($q$select public.vv2_staff_enrollment_queue()$q$);
select public.qa_denied($q$select public.vv2_consume_staff_invite('40000000-0000-4000-8000-000000000201')$q$);

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000202',true);
select set_config('request.jwt.claims','{"aal":"aal1","user_metadata":{"role":"superadmin"}}',true);
select public.qa_assert(public.vv2_staff_enrollment_link(repeat('1',64))='new','Invited verified email can open the new work profile');
select public.vv2_submit_staff_enrollment(repeat('1',64),'Area candidate','Test org','Hindi','Scheduling');
select public.qa_assert(public.vv2_staff_enrollment_link(repeat('1',64))='claimed','Reopening the link shows existing status');
select public.vv2_submit_staff_enrollment(repeat('1',64),'Changed on retry','Test org','Hindi','Scheduling');
select public.qa_assert(public.vv2_my_staff_enrollments() @> '[{"status":"submitted","display_name":"Area candidate"}]',
 'Signed-in profile submission binds the applicant and safely retries without changing the reviewed data');
select public.qa_assert(public.vv2_context()->>'role'='member','Submission grants no staff role');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
select set_config('request.jwt.claims','{"aal":"aal2"}',true);
select public.qa_denied($q$select public.vv2_review_staff_enrollment('40000000-0000-4000-8000-000000000201','madhya_pradesh','Area candidate','Test org','Hindi','Scheduling','Coordinate staff','review-1',false)$q$);
select public.vv2_review_staff_enrollment('40000000-0000-4000-8000-000000000201','madhya_pradesh','Area lead','Test org','Hindi','Scheduling','Coordinate staff','review-1',true);
select public.qa_assert(jsonb_array_length(public.vv2_console()->'invites')=0, 'Reviewed email invitation uses its own queue');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000204',true);
select public.qa_denied($q$select public.vv2_activate_staff_enrollment('40000000-0000-4000-8000-000000000201')$q$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000202',true);
select set_config('request.jwt.claims','{"aal":"aal1"}',true);
select public.qa_assert(public.vv2_my_staff_enrollments() @> '[{"status":"approved","scope_name":"Madhya Pradesh"}]', 'Applicant sees the reviewed area');
select public.qa_denied($q$select public.vv2_activate_staff_enrollment('40000000-0000-4000-8000-000000000201')$q$);
select set_config('request.jwt.claims','{"aal":"aal2"}',true);
select public.vv2_activate_staff_enrollment('40000000-0000-4000-8000-000000000201');
select public.vv2_activate_staff_enrollment('40000000-0000-4000-8000-000000000201');
select public.qa_assert(public.vv2_context()->>'role'='admin','Approved area admin can activate with MFA');
select public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000203','employee@example.test',encode(sha256(convert_to(repeat('3',64),'UTF8')),'hex'),false,'link');
select public.qa_assert(public.vv2_staff_enrollment_queue() @> '[{"email":"employee@example.test","delivery_method":"link","sent_at":null}]',
 'Private links are ready to share without an email provider');
select public.qa_denied($q$select public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000203','employee@example.test',
 encode(sha256(convert_to(repeat('3',64),'UTF8')),'hex'),false)$q$);
select public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000205','phone-only@example.test',encode(sha256(convert_to(repeat('5',64),'UTF8')),'hex'),false);
select public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000206','withdraw@example.test',encode(sha256(convert_to(repeat('6',64),'UTF8')),'hex'),false);
select public.vv2_revoke_staff_enrollment('40000000-0000-4000-8000-000000000206');
select public.vv2_issue_staff_enrollment('40000000-0000-4000-8000-000000000207','forward@example.test',encode(sha256(convert_to(repeat('7',64),'UTF8')),'hex'),true);

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000205',true);
select public.qa_denied($q$select public.vv2_submit_staff_enrollment(repeat('5',64),'Unverified email','Test org','','')$q$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000206',true);
select public.qa_denied($q$select public.vv2_submit_staff_enrollment(repeat('6',64),'Revoked link','Test org','','')$q$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000204',true);
select public.qa_denied($q$select public.vv2_submit_staff_enrollment(repeat('7',64),'Volunteer link','Test org','','')$q$);
select public.vv2_apply_volunteer('bhopal','Fictional volunteer','Test org','Hindi','Logistics','Weekends',true);
select public.qa_assert(public.vv2_context()->>'role'='volunteer','Volunteer continues through the ordinary application');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000203',true);
select public.vv2_submit_staff_enrollment(repeat('3',64),'Employee candidate','Test org','Hindi','Case notes');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000201',true);
select public.qa_denied($q$select public.vv2_review_staff_enrollment('40000000-0000-4000-8000-000000000203','bhopal','Employee candidate','Test org','Hindi','Case notes','Case intake','review-3',true)$q$);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000202',true);
select public.qa_denied($q$select public.vv2_review_staff_enrollment('40000000-0000-4000-8000-000000000203','odisha','Employee candidate','Test org','Hindi','Case notes','Case intake','review-3',true)$q$);
select public.vv2_review_staff_enrollment('40000000-0000-4000-8000-000000000203','bhopal','Employee candidate','Test org','Hindi','Case notes','Case intake','review-3',true);

reset role;
update auth.users set email='changed@example.test' where id='00000000-0000-0000-0000-000000000203';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000203',true);
select public.qa_denied($q$select public.vv2_activate_staff_enrollment('40000000-0000-4000-8000-000000000203')$q$);
reset role;
update auth.users set email='employee@example.test' where id='00000000-0000-0000-0000-000000000203';
set local role authenticated;
select public.vv2_activate_staff_enrollment('40000000-0000-4000-8000-000000000203');
select public.qa_assert(public.vv2_context()->>'role'='employee','Employee is activated within the reviewed area');

reset role;
select public.qa_assert(exists(select 1 from public.vv_staff_memberships m join public.vv_staff_profiles p using(user_id)
 where m.user_id='00000000-0000-0000-0000-000000000203' and m.scope_id='bhopal' and m.role='employee'
 and m.responsibilities='Case intake' and p.skills='Case notes' and p.languages='Hindi'),'Reviewed work details reach staff records');
select 'Emailed onboarding identity, scope, MFA, review and retry checks passed' as result;
rollback;
