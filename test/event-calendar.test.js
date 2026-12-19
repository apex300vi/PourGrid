const test=require('node:test'),assert=require('node:assert/strict');
const org='11111111-1111-4111-8111-111111111111',location='22222222-2222-4222-8222-222222222222';
const event={kind:'Full Moon',date:'2027-02-20',pct:125};
test('location calendar denies nonmembers and readers cannot write or cross properties',async()=>{
  const {schedule}=await import('../netlify/functions/event-calendar.mjs');
  const authorize=(token,o,l,write)=>o===org&&l===location&&(token==='manager'||!write&&token==='reader');
  let doc=null;
  const store=()=>({
    getWithMetadata:async key=>{assert.equal(key,org+'/'+location);return doc},
    setJSON:async(key,data,options)=>{
      assert.equal(key,org+'/'+location);
      if(doc?options.onlyIfMatch!==doc.etag:!options.onlyIfNew)return {modified:false};
      doc={etag:doc?'b':'a',data};return {modified:true};
    }
  });
  const call=(token,patch)=>schedule(new Request('https://example.test/api/event-calendar',{method:'POST',
    headers:token?{authorization:'Bearer '+token}:{},body:JSON.stringify({org,location,action:'read',...patch})}),authorize,store);
  const save={action:'save',revision:null,rows:[event]};
  assert.equal((await call(null)).status,401);
  assert.equal((await call('reader',save)).status,403);
  assert.equal((await call('manager',{...save,location:org})).status,403);
  assert.equal((await call('manager',{...save,rows:[{...event,pct:999}]})).status,400);
  assert.equal((await call('manager',save)).status,200);
  assert.deepEqual(await (await call('reader')).json(),{revision:'a',rows:[event],paused:false});
  assert.equal((await call('manager',{...save,rows:[]})).status,409);
  assert.equal((await call('manager',{...save,revision:'a',rows:[]})).status,200);
  assert.equal((await call('manager',{...save,revision:'a'})).status,409);
  assert.deepEqual((await (await call('reader')).json()).rows,[]);
  const change={action:'delivery',revision:'b',orderKey:'one',productId:'stoli',vendor:'WI',status:'missing'};
  assert.equal((await call('reader',change)).status,403);
  assert.equal((await call('manager',{...change,revision:'a'})).status,409);
  assert.equal((await call('manager',{...change,status:'bad'})).status,400);
  assert.equal((await call('manager',change)).status,200);
  assert.equal((await call('manager',{...save,revision:'b'})).status,200);
  assert.equal((await (await call('reader')).json()).exceptions[0].status,'missing');
  const undo=await (await call('manager',{...change,status:'assume'})).json();
  assert.deepEqual(undo.rows,[event]);
  assert.equal(undo.exceptions.length,1);
  assert.equal(undo.exceptions[0].status,'assume');
});

test('fresh Sapphire device resolves one verified Main location; explicit scope never falls back',async()=>{
  const {selectCalendarLocation}=await import('../event-connection.mjs');
  const home={organizationName:'Sapphire Beach Bar',locationName:'Main',locationId:location,organizationId:org,role:'manager'};
  const other={organizationName:'Other business',locationName:'Main',locationId:org,organizationId:location,role:'manager'};
  const alternate={...home,locationId:'33333333-3333-4333-8333-333333333333'};
  assert.equal(selectCalendarLocation({contexts:[home,other]},''),home);
  assert.equal(selectCalendarLocation({contexts:[home,other]},org),null);
  assert.equal(selectCalendarLocation({contexts:[home,alternate]},''),null);
  assert.equal(selectCalendarLocation({contexts:[home,alternate]},location),home);
  assert.equal(selectCalendarLocation({contexts:[other]},''),null);
});
