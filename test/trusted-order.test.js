const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const origin='https://pourgrid.netlify.app',env={CONTEXT:'production',POURGRID_TRUSTED_ORDERING:'enabled',POURGRID_SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'test-only'};
const device={id:'a'.repeat(64),org:'Sapphire-org',location:'Sapphire-loc'},req=(body)=>new Request(origin+'/api/trusted-order',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
test('device order proxy is off by default, scope is from server cookie, never exposes arbitrary RPC',async()=>{
 const {trustedOrderEndpoint}=await import('../netlify/functions/trusted-order.mjs');
 const {digest}=await import('../netlify/lib/trusted-device.mjs');
 let calls=[],authorize=async()=>device,mk=()=>({rpc:async(name,args)=>{calls.push({name,args});return {data:5}}});
 assert.equal((await trustedOrderEndpoint(req({action:'open',args:{workspace:'bar'}}),authorize,mk,{...env,POURGRID_TRUSTED_ORDERING:undefined})).status,503);
 assert.equal((await trustedOrderEndpoint(req({action:'open',args:{workspace:'bar'}}),authorize,mk,{...env,CONTEXT:'deploy-preview'})).status,503);
 assert.equal((await trustedOrderEndpoint(req({action:'read',args:{workspace:'bar'}}),async()=>null,mk,env)).status,401);
 assert.equal((await trustedOrderEndpoint(req({action:'save_location_order',args:{}}),authorize,mk,env)).status,400);
 assert.equal((await trustedOrderEndpoint(req({action:'read',args:{},org:'other'}),authorize,mk,env)).status,400);
 assert.equal(calls.length,0);
 const ok=await trustedOrderEndpoint(req({action:'read',args:{workspace:'bar',org:'attacker'}}),authorize,mk,env);
 assert.equal(ok.status,200);assert.equal(calls[0].name,'trusted_order_operation');assert.equal(calls[0].args.p_organization,device.org);assert.equal(calls[0].args.p_location,device.location);assert.equal(calls[0].args.p_device_hash,digest('pourgrid-order-device-v1:'+device.id));
 assert.deepEqual(await ok.json(),{data:5});
});
test('SQL bridge requires exact device review, conflict-free row lock, draft id and service-only execute',()=>{
 const sql=fs.readFileSync('supabase/migrations/202612190001_trusted_order_safeguards.sql','utf8');
 assert.match(sql,/enabled boolean not null default false/);
 assert.match(sql,/for update/i);
 assert.match(sql,/resolved_at is null/);
 assert.match(sql,/device_hash=g\.device_hash and draft_id=draft and revision=rev/);
 assert.match(sql,/existing\.payload_hash<>md5\(order_payload::text\)/);
 assert.match(sql,/revoke all on function public\.trusted_order_operation[\s\S]*from public,anon,authenticated/);
 assert.match(sql,/grant execute on function public\.trusted_order_operation[\s\S]*to service_role/);
 assert.doesNotMatch(sql,/insert into public\.trusted_order_devices/i);
});
