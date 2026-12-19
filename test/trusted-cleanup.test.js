const test=require('node:test'),assert=require('node:assert/strict');
function fixture(){
 const m=new Map([['sbb-counts','{"Tea":1}'],['pourgrid-unsaved-orders-v1','pending'],['pourgrid-local-order-history-v1','history'],['sbb-ordered','deadline']]);
 const store={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
 return {document:{},PG_STORE:store,localStorage:store,S:{counts:{Tea:1}},render(){},pgDraftHasMeaningfulWork:()=>m.has('sbb-counts'),pgPendingOrderSaves:()=>m.has('pourgrid-unsaved-orders-v1')?[1]:[]};
}
const data={cleanup:'test',mapped:true,enabled:false,expires:new Date(Date.now()+60000).toISOString()};
test('one-time cleanup archives stale work and preserves completed history',async()=>{
 const {snapshot,clearOnce}=await import('../trusted-cleanup.mjs');
 const w=fixture(),before=snapshot(w);
 assert.equal(clearOnce(w,data,before),'test');
 assert.equal(w.PG_STORE.getItem('pg-inactive-draft-test'),before);
 assert.equal(w.PG_STORE.getItem('pourgrid-local-order-history-v1'),'history');
 assert.equal(w.PG_STORE.getItem('sbb-ordered'),'deadline');
 w.PG_STORE.setItem('sbb-counts','new');
 assert.equal(clearOnce(w,data,snapshot(w)),null);
 assert.equal(w.PG_STORE.getItem('sbb-counts'),'new');
});
test('cleanup refuses changed drafts, shared mode, failed backup and absent authorization',async()=>{
 const {snapshot,clearOnce}=await import('../trusted-cleanup.mjs');
 const w=fixture(),before=snapshot(w);
 for(const change of [{enabled:true},{mapped:false},{cleanup:null},{expires:0}])assert.equal(clearOnce(w,{...data,...change},before),null);
 assert.equal(clearOnce(w,data,'old'),null);
 w.pgManagedOrders={};assert.equal(clearOnce(w,data,before),null);delete w.pgManagedOrders;
 w.localStorage.setItem=()=>{};assert.equal(clearOnce(w,data,before),null);
 assert.equal(snapshot(w),before);
});
