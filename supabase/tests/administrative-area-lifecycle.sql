-- Fictional area lifecycle, app visibility and role checks.
begin;
create function public.qa_assert(ok boolean,msg text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'ASSERTION: %',msg;end if;end $$;
create function public.qa_denied(q text) returns void language plpgsql as $$
begin begin execute q;exception when others then return;end;raise exception 'Expected denial: %',q;end $$;

insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-000000000401','root@example.test'),
 ('00000000-0000-0000-0000-000000000402','member@example.test');
insert into public.admin_users values('00000000-0000-0000-0000-000000000401');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000401',true);
select set_config('request.jwt.claims','{"aal":"aal2"}',true);
select public.qa_denied($q$select public.vv2_update_scope('india','Fictional country name','country',null,1)$q$);
select public.vv2_create_scope('Fictional district','district','odisha') as district \gset
select public.vv2_create_scope('Fictional service area','service_area',:'district') as custom \gset
select public.vv2_create_scope('Unused draft','service_area','odisha') as draft \gset
select public.qa_denied(format('select public.vv2_configure_scope_intake(%L,1,true,true,%L)',:'custom','http://example.test'));
select public.vv2_configure_scope_intake(:'custom',1,true,false);
select public.qa_assert(public.vv2_intake_areas('support') @> jsonb_build_array(jsonb_build_object('id',:'custom','name','Fictional service area','detail','India / Odisha / Fictional district')), 'New custom area appears in intake with its hierarchy');
select public.qa_assert(not exists(select 1 from jsonb_array_elements(public.vv2_intake_areas('volunteer')) where value->>'id'=:'custom'),'Support-only area does not accept volunteers');
select public.vv2_configure_scope_intake(:'custom',2,false,true,'https://area.example.test');
select public.qa_assert(public.vv2_intake_areas('volunteer') @> jsonb_build_array(jsonb_build_object('id',:'custom')), 'New configured area accepts volunteer applications');
select public.qa_assert(not exists(select 1 from jsonb_array_elements(public.vv2_intake_areas('support')) where value->>'id'=:'custom'),'Volunteer-only area is absent from support intake');
select public.qa_assert(public.vv2_intake_areas('support_location') @> jsonb_build_array(jsonb_build_object('id',:'custom')), 'Users can choose an active area even when direct support intake is disabled');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000402',true);
insert into public.support_requests(description,harassment_type,severity_level,requested_scope_id,scope_id)
values('Fictional request for shared triage','other','medium',:'custom','odisha') returning id as unrouted_case \gset
select public.qa_assert(exists(select 1 from public.support_requests where id=:'unrouted_case' and requested_scope_id=:'custom' and scope_id is null), 'A location hint cannot grant geographic access');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000401',true);
select public.qa_assert(public.vv_list_cases() @> jsonb_build_array(jsonb_build_object('id',:'unrouted_case','description','Awaiting service area')), 'Cases with a location hint are still visible in the shared queue');
select public.qa_assert(not exists(select 1 from jsonb_array_elements(public.vv_list_cases()) where value ? 'requested_scope_id'), 'Location hints require opening the case');
select public.qa_denied(format('select public.vv_open_case(%L)',:'unrouted_case'));
select public.vv2_purpose_access(:'unrouted_case','case','Review the selected location before assigning an area');
select public.qa_assert(public.vv_open_case(:'unrouted_case') @> jsonb_build_object('assigned_area',null,'requested_scope_id',:'custom','requested_area','Fictional service area'), 'A requested area does not appear as an assigned area in an unassigned case');
select public.qa_assert(public.vv2_public_response_areas() @> jsonb_build_array(jsonb_build_object('id',:'custom','name','Fictional service area')), 'Routing list is driven by the active catalog');
select public.vv2_configure_scope_intake(:'draft',1,false,true,'https://draft.example.test');
select public.vv2_remove_scope(:'draft',2,false);
select public.qa_denied(format('select public.vv2_remove_scope(%L,1,true)',:'district'));
select public.vv2_remove_scope(:'custom',3,true);
select public.vv2_remove_scope(:'district',1,true);
select public.qa_denied(format('select public.vv2_reactivate_scope(%L,4)',:'custom'));
select public.qa_assert(not exists(select 1 from jsonb_array_elements(public.vv2_public_response_areas()) where value->>'id'=:'custom'),'Retired scope is hidden from new routing');
select public.qa_assert(not exists(select 1 from jsonb_array_elements(public.vv2_intake_areas('support_location')) where value->>'id'=:'custom'),'Retired scope is hidden from support area search');
select public.vv2_reactivate_scope(:'district',2);
select public.qa_denied(format('select public.vv2_reactivate_scope(%L,3)',:'custom'));
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000402',true);
select public.qa_denied(format('select public.vv2_reactivate_scope(%L,4)',:'custom'));
select public.qa_denied(format('select public.vv2_apply_volunteer(%L,%L,%L,%L,%L,%L,true)',:'custom','Fictional volunteer','','Odia','Listening','Weekends'));
select public.qa_denied(format('insert into public.support_requests(description,harassment_type,severity_level,requested_scope_id) values (%L,%L,%L,%L)','Fictional request','other','medium',:'custom'));
select public.vv_sos_start('10000000-0000-0000-0000-000000000401','Fictional person',
 '[{"id":"20000000-0000-0000-0000-000000000401","name":"Fictional contact","phone":"+12025550111"}]',
 :'custom',true,false,false);
select public.qa_assert(public.vv_sos_read('10000000-0000-0000-0000-000000000401') @> '{"region_id":null}', 'A retired saved area does not block Backup SMS or route the request there');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000401',true);
select set_config('request.jwt.claims','{"aal":"aal1"}',true);
select public.qa_denied(format('select public.vv2_reactivate_scope(%L,4)',:'custom'));
select set_config('request.jwt.claims','{"aal":"aal2"}',true);
select public.vv2_reactivate_scope(:'custom',4);
select public.qa_assert(public.vv2_intake_areas('volunteer') @> jsonb_build_array(jsonb_build_object('id',:'custom')), 'Reactivation restores prior application settings');
select public.qa_assert(not exists(select 1 from jsonb_array_elements(public.vv2_intake_areas('support')) where value->>'id'=:'custom'),'Reactivation preserves support opt-out');
select public.vv2_configure_scope_intake(:'custom',5,true,true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000402',true);
select public.vv2_apply_volunteer(:'custom','Fictional volunteer','','Odia','Listening','Weekends',true);
insert into public.support_requests(description,harassment_type,severity_level,requested_scope_id)
values('Fictional request for direct intake','other','medium',:'custom') returning id as routed_case \gset
select public.qa_assert(exists(select 1 from public.support_requests where id=:'routed_case' and requested_scope_id=:'custom' and scope_id=:'custom'), 'An area with direct intake receives its request');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000401',true);
select public.vv2_purpose_access(:'routed_case','case','Check the region assigned by direct intake');
select public.qa_assert(public.vv_open_case(:'routed_case') @> '{"assigned_area":"Fictional service area"}', 'A direct intake case shows its current assigned area');
select public.vv2_set_case_scope(:'routed_case',:'district','Route the case to the district team');
select public.qa_denied(format('select public.vv_open_case(%L)',:'routed_case'));
select public.vv2_purpose_access(:'routed_case','case','Verify the new area after the handoff');
select public.qa_assert(public.vv_open_case(:'routed_case') @> '{"assigned_area":"Fictional district","requested_area":"Fictional service area"}', 'The current and requested areas remain distinct after a handoff');
select public.vv2_remove_scope(:'custom',6,true);
select public.qa_denied(format('select public.vv2_remove_scope(%L,7,false)',:'custom'));
select public.vv2_reactivate_scope(:'custom',7);
select public.qa_assert(public.vv2_console()->'applications' @> jsonb_build_array(jsonb_build_object('scope_id',:'custom')), 'Existing applications survive retirement and reactivation');
set local role anon;
select public.qa_denied($q$select public.vv2_intake_areas('support')$q$);
select public.qa_denied($q$select public.vv2_intake_areas('support_location')$q$);
select public.qa_assert(public.vv2_public_response_areas() @> jsonb_build_array(jsonb_build_object('id',:'custom')),'Guest SOS setup can read basic area names');
select 'Area lifecycle, app availability, volunteer intake and SOS routing checks passed' as result;
rollback;
