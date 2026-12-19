// A server-issued one-time receipt is scoped to one approved device.
// Never remove local history, catalog data, deadlines, or shared journals.
const keys=['sbb-counts','sbb-notes','sbb-adjustments','sbb-adjustment-meta',
 'pourgrid-session','pourgrid-order-drafts-v2','pourgrid-drafts-v1',
 'pourgrid-email-status','pourgrid-shared-draft-queue-v1','pourgrid-unsaved-orders-v1'];
export const unfinished=w=>!!Object.keys(w.PG_ORDER_SAVE_INFLIGHT||{}).length||
 !!w.pgPendingOrderSaves?.().length||['bar','merchants'].some(t=>w.pgDraftHasMeaningfulWork(t));
export const snapshot=w=>JSON.stringify(Object.fromEntries(keys.map(k=>[k,w.PG_STORE.getItem(k)])));
export function clearOnce(w,data,before){
 const id=data.cleanup,store=w.PG_STORE;
 if(!id||data.enabled||!data.mapped||w.pgManagedOrders||!(Date.parse(data.expires)>Date.now())||
    Object.keys(w.PG_ORDER_SAVE_INFLIGHT||{}).length||w.document.activeElement?.matches('input,textarea,[contenteditable=true]'))return null;
 const backup='pg-inactive-draft-'+id,done=backup+'-done';
 if(w.localStorage.getItem(done))return unfinished(w)?null:id;
 if(before!==snapshot(w))return null;
 const prior=w.localStorage.getItem(backup);
 if(!prior)w.localStorage.setItem(backup,before);
 const archive=w.localStorage.getItem(backup);
 if(!archive||(!prior&&archive!==before))return null;
 const original=JSON.parse(archive);
 if(keys.some(k=>store.getItem(k)!==null&&store.getItem(k)!==original[k]))return null;
 for(const k of keys){
  store.removeItem(k);
  if(store.getItem(k)!==null)throw Error('Draft storage unavailable');
 }
 Object.assign(w.S,{counts:{},adjustments:{},adjustmentMeta:{},notes:{bar:'',mer:''},bSub:'count',mSub:'count',bCat:null,mCat:null});
 w.localStorage.setItem(done,'1');
 w.render();
 return unfinished(w)?null:id;
}
