const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const device={org:'org-A',location:'location-A'},env={CONTEXT:'production',POURGRID_SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'not-a-real-secret'};
const origin='https://pourgrid.netlify.app';
const request=(body,method='POST')=>new Request(origin+'/api/trusted-history',{method,headers:{origin,'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
function database(calls){
 return {from(table){calls.push(['from',table]);const q={};for(const method of ['select','eq','or','order','neq'])q[method]=(...args)=>{calls.push([method,...args]);return q};
 q.then=(resolve)=>resolve({count:1,error:null});
 q.range=(from,to)=>{calls.push(['range',from,to]);return Promise.resolve(table==='orders'?{data:[{id:42,created_at:'2026-12-19T12:00:00Z',data:{draftId:'draft-42',items:[]}}],count:1,error:null}:{data:[{id:'structured-1',created_at:'2026-12-18T12:00:00Z',workflow:'bar',order_lines:[]}],error:null})};return q}};
}
test('trusted history is read only, location scoped and uses canonical device not supplied tenant',async()=>{
 const {historyEndpoint}=await import('../netlify/functions/trusted-history.mjs');const calls=[],make=()=>database(calls),auth=async()=>device;
 assert.equal((await historyEndpoint(request({limit:20,offset:0}),async()=>null,make,env)).status,401);
 assert.equal((await historyEndpoint(request({limit:20,offset:0,org:'other'}),auth,make,env)).status,400);
 assert.equal((await historyEndpoint(request({limit:20,offset:0}),auth,make,{...env,CONTEXT:'deploy-preview'})).status,403);
 assert.equal((await historyEndpoint(request({limit:20,offset:0},'GET'),auth,make,env)).status,405);
 assert.equal(calls.length,0);
 const result=await historyEndpoint(request({limit:20,offset:0}),auth,make,env);assert.equal(result.status,200);
 const rows=await result.json();assert.equal(rows[0].dedupe_key,'draft-42');assert.equal(rows[1].dedupe_key,'structured:structured-1');
 assert.deepEqual([...new Set(calls.filter(c=>c[0]==='eq').map(c=>JSON.stringify(c)))].map(JSON.parse),[['eq','legacy_order_references.organization_id','org-A'],['eq','legacy_order_references.location_id','location-A'],['eq','organization_id','org-A'],['eq','location_id','location-A']]);
 assert.equal(result.headers.get('cache-control'),'private, no-store');
});
test('trusted history client never activates cloud writes or anonymous RPC',()=>{
 const src=fs.readFileSync('trusted-device-client.mjs','utf8'),html=fs.readFileSync('index.html','utf8');
 assert.match(src,/post\('\/api\/trusted-history'/);assert.match(src,/pourgrid:trusted-history-ready/);assert.doesNotMatch(src,/POURGRID_ORDER_API|POURGRID_SHARED_DRAFT_API|SERVICE_ROLE_KEY/);assert.match(html,/pourgrid:trusted-history-cleared/);
});
test('structured history count avoids embedded joins and rows use unambiguous scoped foreign keys',async()=>{
 const {historyPage}=await import('../netlify/functions/trusted-history.mjs');const calls=[];
 await historyPage(database(calls),device,20,0);
 const selects=calls.filter(c=>c[0]==='select');
 assert.equal(selects[2][1],'id');assert.match(selects[3][1],/order_lines!order_line_order_scope_fk\(/);
 assert.match(selects[3][1],/inventory_items!order_line_item_org_fk\(/);
});
