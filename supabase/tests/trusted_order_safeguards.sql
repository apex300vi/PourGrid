\set ON_ERROR_STOP on
begin;
select test.assert(not has_function_privilege('anon','public.trusted_order_operation(text,uuid,uuid,text,jsonb)','execute'),'anonymous device operation denied');
select test.assert(not has_function_privilege('authenticated','public.trusted_order_operation(text,uuid,uuid,text,jsonb)','execute'),'browser cannot call service bridge');
select test.assert(has_function_privilege('service_role','public.trusted_order_operation(text,uuid,uuid,text,jsonb)','execute'),'service bridge granted');
select test.assert(not has_table_privilege('authenticated','public.trusted_order_devices','select,insert,update,delete'),'device mappings private');
select test.assert((select count(*)=0 from public.trusted_order_devices),'migration enables no devices');
-- All data below is confined to the isolated CI database and rolled back.
insert into public.organizations(id,name) values('11000000-0000-0000-0000-000000000001','Trusted test venue');
insert into public.locations(id,organization_id,name) values('22000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','Test');
insert into public.memberships(id,organization_id,user_id,role) values
 ('33000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','manager'),
 ('33000000-0000-0000-0000-000000000002','11000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','inventory_staff');
insert into public.location_memberships(membership_id,location_id,organization_id) values
 ('33000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001'),
 ('33000000-0000-0000-0000-000000000002','22000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001');
insert into public.trusted_order_devices(device_hash,organization_id,location_id,actor_id,enabled,can_finalize) values
 (repeat('a',64),'11000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',true,true),
 (repeat('b',64),'11000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',true,true),
 (repeat('c',64),'11000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',false,false);
do $$
declare
 org uuid:='11000000-0000-0000-0000-000000000001';
 loc uuid:='22000000-0000-0000-0000-000000000001';
 a text:=repeat('a',64);
 b text:=repeat('b',64);
 c text:=repeat('c',64);
 did text;
 v jsonb;
 snap jsonb;
 order1 jsonb;
 save_args jsonb;
 rev bigint;
 old_id jsonb;
begin
 perform test.assert(public.trusted_order_operation(c,org,loc,'status','{}')='{"enabled":false}'::jsonb,'disabled device stays disabled');
 perform test.assert(public.trusted_order_operation(a,org,'20000000-0000-0000-0000-000000000001','status','{}')='{"enabled":false}'::jsonb,'cross-location denied');
 did:=public.trusted_order_operation(a,org,loc,'open','{"workspace":"bar"}')#>>'{}';
 perform test.assert(did=public.trusted_order_operation(b,org,loc,'open','{"workspace":"bar"}')#>>'{}','two devices open same active draft');
 v:=public.trusted_order_operation(a,org,loc,'update',jsonb_build_object('draft',did,'product','Stoli Vodka','field','count','value',100,'expected',null,'key','91000000-0000-0000-0000-000000000101'));
 perform test.assert(v->>'status'='acknowledged','first count acknowledged');
 v:=public.trusted_order_operation(b,org,loc,'update',jsonb_build_object('draft',did,'product','Stoli Vodka','field','count','value',80,'expected',null,'key','91000000-0000-0000-0000-000000000102'));
 perform test.assert(v->>'status'='conflict','conflicting stale count preserved');
 snap:=public.trusted_order_operation(a,org,loc,'read','{"workspace":"bar"}');
 rev:=(snap->>'revision')::bigint;
 order1:=jsonb_build_object('draftId',did,'orderType','bar','counts',jsonb_build_object('Stoli Vodka',100),'items',jsonb_build_array(jsonb_build_object('name','Stoli Vodka','orderQty',7)));
 begin
   perform public.trusted_order_operation(a,org,loc,'review',jsonb_build_object('draft',did,'revision',rev,'order',order1));
   raise exception 'allowed review with unresolved conflict';
 exception when serialization_failure then null;
 end;
 perform public.trusted_order_operation(b,org,loc,'resolve',jsonb_build_object('draft',did,'conflict',v->>'conflictId','resolution','incoming','product','Stoli Vodka','field','count'));
 snap:=public.trusted_order_operation(a,org,loc,'read','{"workspace":"bar"}');
 rev:=(snap->>'revision')::bigint;
 perform test.assert(snap->'fields'->0->'value'='80'::jsonb,'explicit selection retained');
 order1:=jsonb_build_object('draftId',did,'orderType','bar','counts',jsonb_build_object('Stoli Vodka',80),'items',jsonb_build_array(jsonb_build_object('name','Stoli Vodka','orderQty',9)));
 save_args:=jsonb_build_object('draft',did,'revision',rev,'order',order1);
 begin
   perform public.trusted_order_operation(a,org,loc,'review',jsonb_set(save_args,'{order,counts,Stoli Vodka}','100'));
   raise exception 'stale count snapshot accepted';
 exception when serialization_failure then null;
 end;
 perform public.trusted_order_operation(a,org,loc,'review',save_args);
 begin
   perform public.trusted_order_operation(b,org,loc,'finalize',save_args);
   raise exception 'unreviewed device finalized';
 exception when serialization_failure then null;
 end;
 begin
   perform public.trusted_order_operation(a,org,loc,'finalize',jsonb_set(save_args,'{order,items,0,orderQty}','10'));
   raise exception 'unreviewed order payload accepted';
 exception when serialization_failure then null;
 end;
 old_id:=public.trusted_order_operation(a,org,loc,'finalize',save_args);
 perform test.assert(old_id=public.trusted_order_operation(a,org,loc,'finalize',save_args),'lost response retry returns same order');
 perform test.assert((select count(*)=1 from public.legacy_order_submissions where organization_id=org and location_id=loc and draft_id=did),'one order row');
 begin
   perform public.trusted_order_operation(b,org,loc,'finalize',jsonb_set(save_args,'{order,counts,Stoli Vodka}','81'));
   raise exception 'different payload accepted';
 exception when unique_violation then null;
 end;
end$$;
rollback;
