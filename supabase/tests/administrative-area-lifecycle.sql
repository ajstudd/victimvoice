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
select public.qa_assert(public.vv2_public_response_areas() @> jsonb_build_array(jsonb_build_object('id',:'custom','name','Fictional service area')), 'Routing list is driven by the active catalog');
select public.vv2_configure_scope_intake(:'draft',1,false,true,'https://draft.example.test');
select public.vv2_remove_scope(:'draft',2,false);
select public.qa_denied(format('select public.vv2_remove_scope(%L,1,true)',:'district'));
select public.vv2_remove_scope(:'custom',3,true);
select public.vv2_remove_scope(:'district',1,true);
select public.qa_denied(format('select public.vv2_reactivate_scope(%L,4)',:'custom'));
select public.qa_assert(not exists(select 1 from jsonb_array_elements(public.vv2_public_response_areas()) where value->>'id'=:'custom'),'Retired scope is hidden from new routing');
select public.vv2_reactivate_scope(:'district',2);
select public.qa_denied(format('select public.vv2_reactivate_scope(%L,3)',:'custom'));
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000402',true);
select public.qa_denied(format('select public.vv2_reactivate_scope(%L,4)',:'custom'));
select public.qa_denied(format('select public.vv2_apply_volunteer(%L,%L,%L,%L,%L,%L,true)',:'custom','Fictional volunteer','','Odia','Listening','Weekends'));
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

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000401',true);
select public.vv2_remove_scope(:'custom',6,true);
select public.qa_denied(format('select public.vv2_remove_scope(%L,7,false)',:'custom'));
select public.vv2_reactivate_scope(:'custom',7);
select public.qa_assert(public.vv2_console()->'applications' @> jsonb_build_array(jsonb_build_object('scope_id',:'custom')), 'Existing applications survive retirement and reactivation');
set local role anon;
select public.qa_denied($q$select public.vv2_intake_areas('support')$q$);
select public.qa_assert(public.vv2_public_response_areas() @> jsonb_build_array(jsonb_build_object('id',:'custom')),'Guest SOS setup can read basic area names');
select 'Area lifecycle, app availability, volunteer intake and SOS routing checks passed' as result;
rollback;
