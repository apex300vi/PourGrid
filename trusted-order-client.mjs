import {createTrustedOrderJournal} from './trusted-order-journal.mjs';
const types=['bar','merchants'], marker='pg-shared-order-scope-v1';
const part=/::(cases|inner|halves|loose)$/;
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const editing=()=>document.activeElement?.matches('input,textarea,[contenteditable=true]');
export function countFields(counts,products){
 const names=new Set(products.map(p=>p.name)), fields=[];
 const structured=new Set(Object.keys(counts).filter(k=>part.test(k)).map(k=>k.split('::')[0]));
 for(const [k,value] of Object.entries(counts)){
  const [name,suffix]=k.split('::');
  if(!names.has(name)||(!suffix&&structured.has(name)))continue;
  const standard=['cases','halves','loose'].includes(suffix);
  fields.push({product:standard?name:k,field:standard?suffix:'count',value});
 }
 return fields;
}
// A server-authorized reset can replace a blocked draft. Never infer a
// reset from a changed draft ID alone, or discard a pending submission.
export function replacesDraft(snap,prior,workspace,journal){
 return !!prior&&snap?.state==='active'&&snap.workspace===workspace&&
  !!snap.id&&snap.id!==prior&&snap.workflowState?.replacedDraft===prior&&
  !journal.submission&&journal.edits.every(edit=>edit.draft===prior);
}
export function installOrdering(w=window){
 const storage=w.localStorage;
 let scope=storage.getItem(marker), live=false,request,states={};
 function signal(s,status){
  s.status=status;
  w.dispatchEvent(new CustomEvent('pourgrid:shared-draft',{detail:{type:s.type,status}}));
 }
 function capture(type,counts=w.S.counts){
  const products=w.pgProductSet(type), out=countFields(counts,products);
  for(const {name} of products){
   const meta=w.S.adjustmentMeta[name],qty=w.S.adjustments[name];
   if(meta||qty)out.push({product:name,field:'adjustment_meta',value:{...meta,orderUnits:Number(qty)||0}});
  }
  const note=w.S.notes[w.pgDraftNoteKey(type)];
  if(note)out.push({product:'$workflow',field:'note',value:note});
  return out;
 }
 const key=f=>JSON.stringify([f.product,f.field]);
 function schedule(s){
  clearTimeout(s.timer);
  s.timer=setTimeout(()=>refresh(s),350);
 }
 function stage(s,fields){
  if(!s.snap||s.blocked||s.saving)return;
  const before=new Map(s.local.map(f=>[key(f),f]));
  const changes=fields.filter(f=>!equal(before.get(key(f))?.value,f.value));
  const present=new Set(fields.map(key));
  for(const f of before.values())if(!present.has(key(f)))changes.push({...f,value:f.field==='adjustment_meta'?{}:''});
  if(!changes.length)return;
  try{
   for(const f of changes){
    const old=s.snap.fields.find(x=>x.productKey===f.product&&x.fieldKey===f.field);
    s.journal.stageEdit({...f,draft:s.snap.id,expected:old?.revision??null});
   }
   s.local=fields;
   signal(s,navigator.onLine?'syncing':'offline-saved');
   schedule(s);
  }catch{ s.blocked=true;signal(s,'save-failed');w.toast('Changes held on this phone. Check storage before continuing.'); }
 }
 function project(s,snap){
  const type=s.type,products=w.pgProductSet(type),names=new Set(products.map(p=>p.name));
  const next=w.pgPruneWorkflowDraftState(type,w.S,products),touched=new Set(),adjustments={},meta={};
  const noteKey=w.pgDraftNoteKey(type);
  for(const {productKey:p,fieldKey:f,value:v} of snap.fields){
   if(p==='$workflow'&&f==='note'){next.notes[noteKey]=v;continue;}
   const name=p.split('::')[0];
   if(!names.has(name))throw Error('Catalog mismatch');
   if(f==='adjustment_meta'){
    if(v?.orderUnits){meta[p]=v;adjustments[p]=Number(v.orderUnits);}
   }else if(f==='adjustment'){if(v)adjustments[p]=v;}
   else if(['count','cases','loose','halves'].includes(f)){
    next.counts[f==='count'?p:p+'::'+f]=v;
    if(v!==''&&v!=null)touched.add(name);
   }
  }
  for(const p of products)if(['cases','inner','loose','halves'].some(k=>Object.hasOwn(next.counts,p.name+'::'+k)))
   next.counts[p.name]=String(w.pgPhysicalCountFrom(next.counts,p));
  Object.assign(next.adjustments,adjustments);Object.assign(next.adjustmentMeta,meta);
  const drafts=w.pgDrafts(),sessions=w.pgSession();
  drafts[type]={id:snap.id,createdAt:snap.updatedAt,seasonalProfile:(snap.fields.length||(snap.workflowState?.replacedDraft&&snap.workflowState.targetsThrough>=new Date(Date.now()-14400000).toISOString().slice(0,10)))?snap.seasonalProfile:w.pgCurrentSeasonalSnapshot(),adjustments,adjustmentMeta:meta,note:next.notes[noteKey]};
  sessions[type]={id:snap.id,date:w.pgTodayKey(),started:!!touched.size,touched:[...touched]};
  Object.assign(w.S,next);
  w.lsSet('sbb-counts',next.counts);w.lsSet(w.PG_DRAFT_KEY,drafts);w.pgSaveSession(sessions);
  s.snap=snap;s.local=capture(type);
  storage.setItem(s.prefix+':base',JSON.stringify({snap,local:s.local}));
  signal(s,'synced');w.render();
 }
 async function refresh(s){
  if(!live||s.busy||s.blocked||s.saving||document.hidden)return;
  s.busy=true;
  try{
   const workspace=s.type,j=s.journal;
   if(j.state().submission){await submit(s,j.state().submission.order,true);return;}
   let failure;
   try{await j.flush();}catch(error){failure=error;}
   let snap=await request('read',{workspace});
   if(!snap){
    await request('open',{workspace,seasonal:w.pgCurrentSeasonalSnapshot()});
    snap=await request('read',{workspace});
   }
   if(!snap?.id||snap.state!=='active'||!Array.isArray(snap.fields))throw Error('No draft');
   if(replacesDraft(snap,s.snap?.id,workspace,j.state())){
    if(editing())return;
    const backup=s.prefix+':archived:'+s.snap.id;
    storage.setItem(backup,JSON.stringify({snapshot:s.snap,journal:j.state(),local:capture(workspace)}));
    storage.removeItem(s.prefix);
    const flags=w.pgEmailStatus();delete flags[w.pgDraftNoteKey(workspace)];w.lsSet('pourgrid-email-status',flags);
    s.conflicts=snap.conflicts||[];
    project(s,snap);s.force=false;
    if(s.conflicts.length){s.conflictDraft=snap.id;signal(s,'conflict');}
    return;
   }
   if(failure)throw failure;
   const head=j.state().edits[0];
   if(head&&!head.conflict){schedule(s);return;}
   s.conflicts=snap.conflicts||[];
   if(head?.conflict&&!s.conflicts.some(c=>c.id===head.conflict.conflictId)){
    await j.recheckConflict(head.conflict.conflictId);schedule(s);return;
   }
   if(s.conflicts.length){s.conflictDraft=snap.id;signal(s,'conflict');return;}
   if(editing())return;
   if(!s.snap){
    const local=capture(workspace);
    if(local.length){
     storage.setItem(s.prefix+':original',JSON.stringify({local,session:w.pgSession()[workspace],draft:w.pgDrafts()[workspace]}));
     if(!w.confirm('This phone has an existing '+workspace+' draft. Add these entries to the shared draft? Differences will require a choice. Cancel keeps this draft on this phone and pauses sync.')){
      s.blocked=true;signal(s,'unsynced');return;
     }
     s.snap={...snap,fields:[],revision:-1};s.local=[];
     storage.setItem(s.prefix+':base',JSON.stringify({snap:s.snap,local:[]}));
     stage(s,local);return;
    }
   }
   if(s.snap&&!equal(s.local,capture(workspace))){stage(s,capture(workspace));return;}
   if(s.status!=='synced')s.force=true;
   if(s.snap?.id!==snap.id||s.snap?.revision!==snap.revision||s.force||s.status==='conflict'||w.pgSession()[workspace]?.date!==w.pgTodayKey()){
    if(s.snap&&s.snap.id!==snap.id){
     storage.setItem(s.prefix+':previous',JSON.stringify(s.snap));
     const flags=w.pgEmailStatus();delete flags[w.pgDraftNoteKey(workspace)];w.lsSet('pourgrid-email-status',flags);
     w.dispatchEvent(new CustomEvent('pourgrid:trusted-history-ready'));
    }
    project(s,snap);s.force=false;
   }
   signal(s,'synced');
  }catch{signal(s,navigator.onLine?'unsynced':'offline-saved');}
  finally{s.busy=false;}
 }
 async function submit(s,entry,retry=false){
  if(!live||!s||s.saving||s.blocked||(!retry&&(s.busy||s.status!=='synced'||!s.snap||entry.draftId!==s.snap.id||!equal(s.local,capture(s.type)))))throw Error('Wait for sync and review again');
  s.saving=true;
  const app=w.document.getElementById('app');if(app)app.inert=true;
  try{
   if(!retry)await s.journal.review({order:entry,draft:s.snap.id,revision:s.snap.revision});
   const orderId=await s.journal.finalize();
   const result={orderId,route:'trusted'};
   w.pgCompleteOrderSave(entry,result,s.type==='merchants',s.type);
   s.snap=null;s.local=[];storage.removeItem(s.prefix+':base');signal(s,'connecting');
   return result;
  }catch(error){
   if(error.status===409&&s.journal.state().submission){
    storage.setItem(s.prefix+':rejected',JSON.stringify(s.journal.state().submission));
    s.journal.releaseRejected();s.force=true;
   }
   signal(s,'save-failed');throw error;
  }
  finally{s.saving=false;if(app)app.inert=false;schedule(s);}
 }
 function syncCounts(counts){for(const s of Object.values(states))stage(s,capture(s.type,counts));}
 const api={
  init:()=>Promise.all(Object.values(states).map(refresh)),
  syncCounts,queue:()=>syncCounts(w.S.counts),clearAdjustment:()=>syncCounts(w.S.counts),
  clear(type){const s=states[type];if(!s||s.status!=='synced'||s.saving||s.busy)return w.toast('Wait for sync before clearing.');if(w.confirm('Clear this shared draft on both phones?')){storage.setItem(s.prefix+':before-clear',JSON.stringify(s.snap));w.pgClearWorkflowDraft(type);stage(s,capture(type));}},
  startFresh:async()=>{},status:type=>{const s=states[type];return {type,status:s?.status||'connecting',conflicts:s?.conflicts||[],revision:s?.snap?.revision}},
  async resolveConflict(type,conflict,resolution,product,field){
   const s=states[type];if(s.busy)throw Error('Retry');
   s.busy=true;
   try{
    if(s.journal.state().edits[0]?.conflict?.conflictId===conflict)await s.journal.chooseConflict(conflict,resolution);
    else await request('resolve',{draft:s.conflictDraft,product,field,conflict,resolution});
    s.force=true;
   }finally{s.busy=false;}
   await refresh(s);
  },
  submit:(entry,type)=>submit(states[type],entry),
  token:type=>{const s=states[type];return s?.snap&&s.status==='synced'?s.snap.id+'/'+s.snap.revision:null;}
 };
 function guard(){w.pgManagedOrders=api;w.PourGridSharedDraft=api;}
 if(scope)guard();
 w.pgOrderCheckin=(doc,data,post)=>{
  if(!data.enabled){live=false;return;}
  const id=doc.org+'/'+doc.location;
  if(scope&&scope!==id)return;
  scope=id;guard();storage.setItem(marker,id);
  request=async(action,args)=>{
   if(!live)throw Error('Paused');
   if(action==='update'){
    const s=Object.values(states).find(s=>s.snap?.id===args.draft);
    if(s&&s.snap.revision<=0)args={...args,seasonal:w.pgDrafts()[s.type]?.seasonalProfile||w.pgCurrentSeasonalSnapshot()};
   }
   return (await post('/api/trusted-order',{action,args})).data;
  };
  if(live)return;
  for(const type of types){
   const prefix=marker+':'+scope+':'+type;
   const base=JSON.parse(storage.getItem(prefix+':base')||'null');
   const s=states[type]={prefix,type,...base,status:'connecting',journal:createTrustedOrderJournal({storage,key:prefix,request})};
   if(base&&!s.journal.state().submission){
    const queued=s.journal.state().edits;
    if(queued.length)s.local=capture(type);
    else stage(s,capture(type));
    s.force=true;
   }
  }
  live=true;api.init();
 };
 w.addEventListener('online',api.init);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)api.init();});
 setInterval(()=>{if(live)api.init();},6000);
}
