begin;
-- No grants are seeded by this migration. A verified production administrator
-- must explicitly map each enrolled device to its existing location member.
create table public.trusted_order_devices(
 device_hash text primary key check(device_hash ~ '^[a-f0-9]{64}$'),
 organization_id uuid not null references public.organizations,
 location_id uuid not null references public.locations,
 actor_id uuid not null references public.profiles,
 enabled boolean not null default false,
 can_finalize boolean not null default false,
 created_at timestamptz not null default now()
);
create table public.trusted_order_reviews(
 device_hash text not null references public.trusted_order_devices,
 draft_id uuid not null references public.shared_location_drafts,
 revision bigint not null check(revision>=0),
 payload_hash text not null,
 reviewed_at timestamptz not null default now(),
 primary key(device_hash,draft_id)
);
alter table public.trusted_order_devices enable row level security;
alter table public.trusted_order_reviews enable row level security;
revoke all on public.trusted_order_devices,public.trusted_order_reviews from public,anon,authenticated;
-- Only the server-side service role can invoke this bridge; it never receives
-- a user-supplied actor or grants browser access to a service key.
create or replace function public.trusted_order_operation(
 p_device_hash text,p_organization uuid,p_location uuid,p_action text,p_args jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare
 g public.trusted_order_devices;
 d public.shared_location_drafts;
 draft uuid;
 rev bigint;
 order_payload jsonb;
 existing public.legacy_order_submissions;
 ans jsonb;
 old_sub text:=current_setting('request.jwt.claim.sub',true);
 old_claims text:=current_setting('request.jwt.claims',true);
begin
 if p_action not in ('status','history','read','open','update','resolve','review','finalize') or jsonb_typeof(p_args) is distinct from 'object' then
   raise exception using errcode='22023',message='Unsupported device operation';
 end if;
 select * into g from public.trusted_order_devices where device_hash=p_device_hash
   and organization_id=p_organization and location_id=p_location for share;
 if g.device_hash is null or not g.enabled then
   if p_action='status' then return jsonb_build_object('enabled',false); end if;
   raise exception using errcode='42501',message='Trusted ordering is not enabled for this device';
 end if;
 -- The service caller has already authenticated the trusted-device cookie.
 -- Existing RPCs use auth.uid() and membership checks. Use the explicitly
 -- mapped member only in this transaction, restoring the service claims.
 perform set_config('request.jwt.claim.sub',g.actor_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',g.actor_id,'role','authenticated')::text,true);
 perform public.require_shared_draft_access(g.organization_id,g.location_id,p_action not in('status','history','read'));
 case p_action
 when 'status' then ans:=jsonb_build_object('enabled',true,'canFinalize',g.can_finalize);
 when 'history' then
   select coalesce(jsonb_agg(to_jsonb(h)),'[]'::jsonb) into ans from public.get_location_order_history_v2(g.organization_id,g.location_id,(p_args->>'limit')::int,(p_args->>'offset')::int) h;
 when 'read' then ans:=public.read_shared_location_draft(g.organization_id,g.location_id,p_args->>'workspace');
 when 'open' then ans:=to_jsonb(public.open_shared_location_draft(g.organization_id,g.location_id,p_args->>'workspace',p_args->'seasonal'));
 when 'update' then
   ans:=public.update_shared_draft_field(g.organization_id,g.location_id,(p_args->>'draft')::uuid,p_args->>'product',p_args->>'field',p_args->'value',(p_args->>'expected')::bigint,(p_args->>'key')::uuid);
 when 'resolve' then
   -- A deliberate conflict choice must name its exact original conflict.
   if nullif(p_args->>'conflict','') is null or p_args->>'resolution' not in ('server','incoming') then
     raise exception using errcode='22023',message='Explicit conflict choice required';
   end if;
   ans:=public.resolve_shared_draft_conflict(g.organization_id,g.location_id,(p_args->>'conflict')::uuid,p_args->>'resolution',(p_args->>'draft')::uuid,p_args->>'product',p_args->>'field');
 when 'review','finalize' then
   draft:=(p_args->>'draft')::uuid;
   rev:=(p_args->>'revision')::bigint;
   if draft is null or rev is null then raise exception using errcode='22023',message='Exact draft and revision required'; end if;
   select * into d from public.shared_location_drafts where id=draft and organization_id=g.organization_id and location_id=g.location_id for update;
   if d.id is null then raise exception using errcode='42501',message='Draft location access required'; end if;
   order_payload:=p_args->'order';
   if jsonb_typeof(order_payload) is distinct from 'object' or order_payload->>'draftId' is distinct from draft::text or order_payload->>'orderType' is distinct from d.workspace or jsonb_typeof(order_payload->'counts') is distinct from 'object' then
     raise exception using errcode='22023',message='Order must match the exact shared draft and workflow';
   end if;
   if p_action='finalize' then
     if not g.can_finalize then raise exception using errcode='42501',message='Order finalization is not enabled for this device';end if;
     -- Response lost after COMMIT: identical bytes return the one existing
     -- order. A different payload or any unknown closure fails closed.
     if d.state='closed' then
       select * into existing from public.legacy_order_submissions where organization_id=g.organization_id and location_id=g.location_id and draft_id=draft::text;
       if existing.order_id is distinct from d.final_order_id or existing.order_id is null or existing.payload_hash<>md5(order_payload::text) then
         raise exception using errcode='23505',message='Shared draft was already finalized with different contents';
       end if;
       ans:=to_jsonb(existing.order_id);
     end if;
   end if;
   if ans is null then
     if d.state<>'active' or d.revision<>rev then raise exception using errcode='40001',message='Shared draft changed; reopen Review';end if;
     if exists(select 1 from public.shared_draft_conflicts where draft_id=draft and resolved_at is null) then
       raise exception using errcode='40001',message='Resolve every conflicting count before Review or Save';
     end if;
     -- Never record a review of a payload that disagrees with a saved count.
     if exists(select 1 from public.shared_draft_fields f where f.draft_id=draft and f.field_key in('count','cases','halves','loose')
       and not coalesce(public.shared_draft_values_equal(f.field_key,f.value,order_payload->'counts'->(f.product_key||case when f.field_key='count' then '' else '::'||f.field_key end)),false)) then
       raise exception using errcode='40001',message='Order count snapshot differs from shared draft';
     end if;
     if p_action='review' then
       ans:=public.review_shared_location_draft(g.organization_id,g.location_id,draft);
       insert into public.trusted_order_reviews(device_hash,draft_id,revision,payload_hash) values(g.device_hash,draft,rev,md5(order_payload::text))
         on conflict(device_hash,draft_id) do update set revision=excluded.revision,payload_hash=excluded.payload_hash,reviewed_at=now();
     else
       if d.reviewed_revision is distinct from rev or not exists(select 1 from public.trusted_order_reviews where device_hash=g.device_hash and draft_id=draft and revision=rev and payload_hash=md5(order_payload::text)) then
         raise exception using errcode='40001',message='Review this exact draft on this device before saving';
       end if;
       ans:=to_jsonb(public.finalize_shared_location_draft(g.organization_id,g.location_id,draft,rev,order_payload));
     end if;
   end if;
 end case;
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 return ans;
end$$;
revoke all on function public.trusted_order_operation(text,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.trusted_order_operation(text,uuid,uuid,text,jsonb) to service_role;
commit;
