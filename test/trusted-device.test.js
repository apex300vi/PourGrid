const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const org='11111111-1111-4111-8111-111111111111',location='22222222-2222-4222-8222-222222222222';
const origin='https://pourgrid.netlify.app',proof='a'.repeat(64),now=Date.UTC(2026,11,19);
function memory(){
  const rows=new Map();let n=0;
  return opts=>({
    getWithMetadata:async key=>rows.get(opts.name+'/'+key)||null,
    setJSON:async(key,data,options)=>{
      const k=opts.name+'/'+key,old=rows.get(k);
      if(options.onlyIfNew&&old||options.onlyIfMatch&&old?.etag!==options.onlyIfMatch)return {modified:false};
      rows.set(k,{data,etag:String(++n)});return {modified:true};
    }
  });
}
const req=(path,body,cookie,source=origin)=>new Request(origin+path,{method:'POST',headers:{origin:source,'content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
test('device proof is owner-approved, single-use, cookie-only, scope restricted and revocable',async()=>{
  const {deviceEndpoint,trustedDevice,digest}=await import('../netlify/lib/trusted-device.mjs');
  const {schedule}=await import('../netlify/functions/event-calendar.mjs');
  const open=memory(),id=digest(proof),env={CONTEXT:'production',POURGRID_TRUSTED_DEVICES:JSON.stringify({[id]:{canEdit:false,claimUntil:now+60000}})};
  let resolutions=0;
  const resolve=async()=>{resolutions++;return {org,location}};
  const call=(body,cookie,source,at=now)=>deviceEndpoint(req('/api/trusted-device',body,cookie,source),open,env,resolve,at);
  assert.equal((await call({action:'claim',proof:id})).status,403);
  assert.equal((await call({action:'claim',proof},null,'https://evil.example')).status,403);
  assert.equal(resolutions,0);
  const activated=await call({action:'claim',proof});
  assert.equal(activated.status,200);assert.deepEqual(await activated.json(),{trusted:true,org,location,canEdit:false});
  const set=activated.headers.get('set-cookie');
  for(const item of ['__Host-pg-calendar-device=','Secure','HttpOnly','SameSite=Strict','Path=/','Max-Age=31536000'])assert.ok(set.includes(item));
  const cookie=set.split(';')[0];
  assert.equal((await call({action:'claim',proof})).status,409);
  assert.equal(resolutions,1);
  assert.equal((await (await call({action:'status'},cookie)).json()).trusted,true);
  assert.equal((await (await call({action:'status'})).json()).trusted,false);
  const device=(request)=>trustedDevice(request,open,env,now);
  const denyBearer=async()=>false;
  const calendar=(body,cookieVal=cookie,source=origin)=>schedule(req('/api/event-calendar',body,cookieVal,source),denyBearer,open,device);
  assert.equal((await calendar({org,location,action:'read'})).status,200);
  assert.equal((await calendar({org,location:org,action:'read'})).status,403);
  assert.equal((await calendar({org,location,action:'save',revision:null,rows:[]})).status,403);
  assert.equal((await calendar({org,location,action:'read'},cookie,'https://evil.example')).status,401);
  env.POURGRID_TRUSTED_DEVICES='{}';
  assert.equal((await calendar({org,location,action:'read'})).status,401);
  env.POURGRID_TRUSTED_DEVICES=JSON.stringify({[id]:{canEdit:true,claimUntil:now+60000}});
  assert.equal((await calendar({org,location,action:'save',revision:null,rows:[]})).status,403,'read-only credential cannot be upgraded');
  assert.equal((await call({action:'forget'},cookie)).status,200);
  assert.equal((await (await call({action:'status'},cookie)).json()).trusted,false);
  assert.equal((await call({action:'claim',proof})).status,409,'revoked device proof cannot be replayed');
});
test('manager device can update only the scoped calendar with revision checks; no orders or auth session',async()=>{
  const {deviceEndpoint,trustedDevice,digest}=await import('../netlify/lib/trusted-device.mjs');
  const {schedule}=await import('../netlify/functions/event-calendar.mjs');
  const open=memory(),id=digest(proof),env={CONTEXT:'production',POURGRID_TRUSTED_DEVICES:JSON.stringify({[id]:{canEdit:true,claimUntil:now+1000}})};
  const resolver=async()=>({org,location});
  const response=await deviceEndpoint(req('/api/trusted-device',{action:'claim',proof}),open,env,resolver,now);
  const cookie=response.headers.get('set-cookie').split(';')[0];
  const device=request=>trustedDevice(request,open,env,now+2000);
  const run=(body)=>schedule(req('/api/event-calendar',body,cookie),async()=>false,open,device);
  const row={date:'2027-02-20',kind:'Full Moon',pct:125};
  const saved=await run({org,location,action:'save',revision:null,rows:[row]});
  assert.equal(saved.status,200);const doc=await saved.json();
  assert.equal((await run({org,location,action:'save',revision:null,rows:[]})).status,409);
  const other={orderKey:'example',productId:'test',vendor:'test',status:'unknown'};
  const delivery=await run({org,location,action:'delivery',revision:doc.revision,...other});
  assert.equal(delivery.status,200);assert.deepEqual((await delivery.json()).rows,[row]);
  assert.equal((await run({org,location,action:'orders'})).status,400);
  assert.equal(await trustedDevice(req('/api/trusted-device',{action:'status'},cookie),open,env,now+366*86400000),null);
  assert.equal((await deviceEndpoint(req('/api/trusted-device',{action:'claim',proof}),memory(),env,resolver,now+2000)).status,403);
});
test('client never embeds a service secret and requires no password to enroll',()=>{
  const client=fs.readFileSync('trusted-device-client.mjs','utf8'),ui=fs.readFileSync('seasonal-profiles.js','utf8'),gate=fs.readFileSync('auth-gate.js','utf8');
  assert.match(client,/getRandomValues/);assert.match(client,/crypto\.subtle\.digest\('SHA-256'/);assert.match(client,/credentials:'same-origin'/);
  assert.doesNotMatch(client,/SERVICE_ROLE_KEY|access_token|document\.cookie/);
  assert.doesNotMatch(ui,/type="password"|data-connect-events/);
  assert.match(ui,/Authorize this device/);assert.match(gate,/installTrustedDevice/);
});
test('owner-reviewed approvals use only a second hash and never authorize preview devices',async()=>{
  const {approval,digest}=await import('../netlify/lib/trusted-device.mjs');
  const id=digest(proof),entry={canEdit:true,claimUntil:now+1000};
  const list={[digest('pourgrid-owner-approval-v1:'+id)]:entry};
  assert.equal(approval({CONTEXT:'production'},id,list),entry);
  assert.equal(approval({CONTEXT:'deploy-preview'},id,list),null);
  assert.equal(approval({CONTEXT:'production'},proof,list),null);
  assert.equal(approval({CONTEXT:'production',POURGRID_TRUSTED_DEVICES:JSON.stringify({[id]:false})},id,list),null);
});
test('deploy runtime context chooses canonical production and rejects preview or alpha',async()=>{
  const {runtimeEnvironment}=await import('../netlify/lib/trusted-device.mjs');
  const canonical=req('/api/trusted-device',{action:'status'});
  const site={id:'34c05d8a-8d04-4d4e-b13b-9665a208eaca'};
  assert.equal(runtimeEnvironment(canonical,{site,deploy:{context:'production'}},{}).CONTEXT,'production');
  assert.equal(runtimeEnvironment(canonical,{site,deploy:{context:'deploy-preview'}},{}).CONTEXT,'deploy-preview');
  assert.equal(runtimeEnvironment(canonical,{},{}).CONTEXT,'production');
  assert.equal(runtimeEnvironment(new Request('https://pourgrid-alpha.netlify.app/api/trusted-device'),{deploy:{context:'production'}},{}).CONTEXT,'deploy-preview');
  assert.equal(runtimeEnvironment(new Request('https://deploy-preview-110--pourgrid.netlify.app/api/trusted-device'),{},{}).CONTEXT,'deploy-preview');
});
test('canonical organization resolves one location regardless of display name, rejects ambiguity',async()=>{
  const {resolveSapphire}=await import('../netlify/lib/trusted-device.mjs');
  const env={POURGRID_SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'test'};
  const client=(locations)=>()=>({from:table=>({select:()=>table==='organizations'?{ilike:async()=>({data:[{id:org}]})}:{eq:async()=>({data:locations})}})});
  assert.deepEqual(await resolveSapphire(env,client([{id:location,name:'Beach Bar'}])),{org,location});
  assert.equal(await resolveSapphire(env,client([{id:location,name:'Beach Bar'},{id:org,name:'Storage'}])),null);
});
