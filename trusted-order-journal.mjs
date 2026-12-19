// Durable client journal for the guarded shared-order protocol.

const clone=value=>JSON.parse(JSON.stringify(value));
export function createTrustedOrderJournal({storage,key,request,makeId=()=>crypto.randomUUID()}){
 const empty=()=>({edits:[],review:null,submission:null});
 function load(){const raw=storage.getItem(key);if(raw===null)return empty();const d=JSON.parse(raw);if(!d||!Array.isArray(d.edits))throw Error('Shared draft recovery journal is damaged; preserve it before proceeding');return d;}
 function write(d){storage.setItem(key,JSON.stringify(d));return d;}
 let flushing=null,submitting=null;
 function stageEdit({draft,product,field,value,expected}){
  if(!draft||!product||!field||expected===undefined||value===undefined)throw Error('Exact draft, field revision and value are required');
  const j=load();if(j.submission)throw Error('Order finalization pending; do not change counts yet');
  if(j.edits.some(x=>x.draft!==draft))throw Error('Previous draft edits must be reconciled first');
  const item=clone({draft,product,field,value,expected,key:makeId()});j.edits.push(item);j.review=null;write(j);return item.key;
 }
 function flush(){
  if(flushing)return flushing;
  flushing=(async()=>{
   while(true){
    let j=load(),edit=j.edits[0];
    if(!edit||edit.conflict)return clone(j);
    const result=await request('update',{draft:edit.draft,product:edit.product,field:edit.field,value:edit.value,expected:edit.expected,key:edit.key});
    j=load();if(j.edits[0]?.key!==edit.key)throw Error('Pending edit changed; preserve journal');
    if(result?.status==='conflict'){
      if(!result.conflictId)throw Error('Unconfirmed conflict; preserve journal');
      j.edits[0].conflict=clone(result);write(j);return clone(j);
    }
    const replay=result?.idempotent===true&&Number.isSafeInteger(result.revision);
    if(result?.status!=='acknowledged'||(!Number.isSafeInteger(result.fieldRevision)&&!replay))throw Error('Unconfirmed edit; preserve journal');
    j.edits.shift();
    const next=j.edits.find(x=>x.draft===edit.draft&&x.product===edit.product&&x.field===edit.field);
    if(next&&Number.isSafeInteger(result.fieldRevision)&&!replay)next.expected=result.fieldRevision; // only advance on our own confirmed write, never a remote read
    write(j);
   }
  })().finally(()=>{flushing=null});
  return flushing;
 }
 async function recheckConflict(id){
  const j=load(),item=j.edits[0];
  if(flushing||submitting||!id||item?.conflict?.conflictId!==id)throw Error('Conflict changed');
  delete item.conflict;write(j);
  return flush();
 }
 async function chooseConflict(id,resolution){
  if(flushing||submitting)throw Error('Wait for current sync');
  if(!['server','incoming'].includes(resolution))throw Error('Choose which count to keep');
  let j=load(),edit=j.edits[0];if(edit?.conflict?.conflictId!==id)throw Error('Exact conflict is required');
  const result=await request('resolve',{draft:edit.draft,product:edit.product,field:edit.field,conflict:id,resolution});
  if(result?.status!=='resolved')throw Error('Resolution unconfirmed; preserve journal');
  // Do not infer the next queued edit's revision from a stale conflict choice.
  // It must still be checked by the server against its original expected revision.
  j=load();if(j.edits[0]?.key!==edit.key)throw Error('Journal changed during resolution');
  j.edits.shift();j.review=null;write(j);return clone(j);
 }
 async function review({draft,revision,order}){
  if(flushing||submitting)throw Error('Wait for current sync');
  let j=load();if(j.edits.length||j.submission)throw Error('Pending changes must be reconciled before review');
  if(!draft||!Number.isSafeInteger(revision)||order?.draftId!==draft)throw Error('Exact draft, revision and payload required');
  const reviewed=clone({draft,revision,order});const result=await request('review',reviewed);
  if(result?.draftId!==draft||result?.revision!==revision)throw Error('Review not confirmed');
  j=load();if(j.edits.length||j.submission)throw Error('Counts changed during review');
  j.review=reviewed;write(j);return clone(reviewed);
 }
 function finalize(){
  if(submitting)return submitting;
  if(flushing)return Promise.reject(Error('Wait for current sync'));
  let j=load();if(j.edits.length||(!j.review&&!j.submission))return Promise.reject(Error('Review exact synced draft first'));
  if(!j.submission){j.submission=clone(j.review);write(j);}
  const pending=clone(j.submission);
  submitting=(async()=>{
    const result=await request('finalize',pending);
    if(!((typeof result==='number'&&Number.isSafeInteger(result)&&result>0)||(typeof result==='string'&&/^[1-9][0-9]*$/.test(result))))throw Error('Order not confirmed; retain exact payload for retry');
    let latest=load();if(JSON.stringify(latest.submission)!==JSON.stringify(pending))throw Error('Pending order changed; preserve it for recovery');
    latest.submission=null;latest.review=null;write(latest);return result;
  })().finally(()=>{submitting=null});
  return submitting;
 }
 function releaseRejected(){
  if(submitting||flushing)throw Error('Request in progress');
  const j=load();j.submission=null;j.review=null;write(j);
 }
 return Object.freeze({releaseRejected,stageEdit,flush,recheckConflict,chooseConflict,review,finalize,state:()=>clone(load())});
}
