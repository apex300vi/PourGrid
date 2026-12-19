begin;
alter table public.trusted_order_devices add column checked_at timestamptz, add column local_work boolean;
create function public.trusted_order_checkin(p_device_hash text,p_organization uuid,p_location uuid,p_local_work boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;
begin
 update public.trusted_order_devices set checked_at=clock_timestamp(),local_work=p_local_work
 where device_hash=p_device_hash and organization_id=p_organization and location_id=p_location
 returning jsonb_build_object('enabled',enabled,'canFinalize',can_finalize,'mapped',true) into result;
 return coalesce(result,'{"enabled":false}'::jsonb);
end$$;
revoke all on function public.trusted_order_checkin(text,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.trusted_order_checkin(text,uuid,uuid,boolean) to service_role;
commit;
