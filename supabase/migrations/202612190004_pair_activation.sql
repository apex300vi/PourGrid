begin;
alter table public.trusted_order_devices
 add column activation_id uuid,
 add column cleanup_id uuid,
 add column cleanup_until timestamptz,
 add column cleaned_at timestamptz,
 add column synced_at timestamptz;
create function public.trusted_order_ready(p_device_hash text,p_organization uuid,p_location uuid,p_local_work boolean,p_receipt text,p_synced boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare g public.trusted_order_devices;
begin
 perform pg_advisory_xact_lock(hashtextextended('trusted-pair:'||p_location::text,0));
 select * into g from public.trusted_order_devices where device_hash=p_device_hash and organization_id=p_organization and location_id=p_location for update;
 if not found then return '{"enabled":false}'::jsonb;end if;
 update public.trusted_order_devices set checked_at=now(),local_work=p_local_work,
 synced_at=case when enabled and p_synced then now() else synced_at end
 where device_hash=p_device_hash;
 if not g.enabled and g.activation_id is not null then
  if g.cleanup_id is not null and g.cleaned_at is null and g.cleanup_until>now() then
   if p_receipt=g.cleanup_id::text and p_local_work is false then
    update public.trusted_order_devices set cleaned_at=now() where device_hash=p_device_hash;
   else
    return jsonb_build_object('enabled',false,'mapped',true,'cleanup',g.cleanup_id,'expires',g.cleanup_until);
   end if;
  end if;
  if (select count(*)=2 and bool_and(not enabled and local_work is false and checked_at is not null and checked_at>now()-interval '24 hours' and (cleanup_id is null or cleaned_at is not null))
      from public.trusted_order_devices where activation_id=g.activation_id and organization_id=p_organization and location_id=p_location)
     and (select count(*)=2 and bool_and(revision=0) from public.shared_location_drafts where organization_id=p_organization and location_id=p_location and state='active')
     and not exists(select 1 from public.shared_draft_conflicts c join public.shared_location_drafts d on d.id=c.draft_id where d.location_id=p_location and d.state='active' and c.resolved_at is null)
  then
   update public.trusted_order_devices set enabled=true,activation_id=null where activation_id=g.activation_id and organization_id=p_organization and location_id=p_location;
   g.enabled:=true;
  end if;
 end if;
 return jsonb_build_object('mapped',true,'enabled',g.enabled,'canFinalize',g.can_finalize);
end$$;
revoke all on function public.trusted_order_ready(text,uuid,uuid,boolean,text,boolean) from public,anon,authenticated;
grant execute on function public.trusted_order_ready(text,uuid,uuid,boolean,text,boolean) to service_role;
commit;
