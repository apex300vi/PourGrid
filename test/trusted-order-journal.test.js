const test=require('node:test'),assert=require('node:assert/strict');
const store=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,v)}};
test('offline count journal retries with identical identity; conflict waits for explicit choice',async()=>{
 const {createTrustedOrderJournal}=await import('../trusted-order-journal.mjs');
 const storage=store(),calls=[];let down=true,n=0;
 const request=async(action,args)=>{calls.push({action,args});if(down)throw Error('offline');if(action==='update')return {status:'conflict',conflictId:'c1'};return {status:'resolved'}};
 const build=()=>createTrustedOrderJournal({storage,key:'draft',request,makeId:()=>String(++n)});
 let j=build();const id=j.stageEdit({draft:'d1',product:'Stoli',field:'count',value:80,expected:1});
 await assert.rejects(j.flush(),/offline/);j=build();assert.equal(j.state().edits[0].key,id);down=false;
 await j.flush();assert.deepEqual(calls[0],calls[1]);assert.equal(j.state().edits[0].conflict.conflictId,'c1');
 await assert.rejects(j.review({draft:'d1',revision:2,order:{draftId:'d1'}}),/Pending/);
 await j.chooseConflict('c1','incoming');assert.equal(j.state().edits.length,0);
});
test('lost finalization response retains exact reviewed order and prevents edits across restart',async()=>{
 const {createTrustedOrderJournal}=await import('../trusted-order-journal.mjs');
 const storage=store(),calls=[];let lost=true;
 const request=async(action,args)=>{calls.push({action,args});if(action==='review')return {draftId:args.draft,revision:args.revision};if(lost)throw Error('response lost');return 42};
 const build=()=>createTrustedOrderJournal({storage,key:'order',request});
 let j=build();await j.review({draft:'d1',revision:3,order:{draftId:'d1',items:[{name:'Stoli'}]}});
 await assert.rejects(j.finalize(),/response lost/);j=build();assert.ok(j.state().submission);
 assert.throws(()=>j.stageEdit({draft:'d1',product:'Stoli',field:'count',value:91,expected:3}),/pending/);
 lost=false;assert.equal(await j.finalize(),42);assert.deepEqual(calls[1],calls[2]);assert.equal(j.state().submission,null);
});
test('replayed update without fieldRevision drains once without treating a draft revision as a field version',async()=>{
 const {createTrustedOrderJournal}=await import('../trusted-order-journal.mjs');
 let n=0;const calls=[];
 const j=createTrustedOrderJournal({storage:store(),key:'replay',makeId:()=>String(++n),request:async(_,args)=>{
   calls.push(args);return calls.length===1?{status:'acknowledged',idempotent:true,revision:15}:{status:'conflict',conflictId:'preserved'};
 }});
 for(const value of [10,11])j.stageEdit({draft:'d',product:'Stoli',field:'count',expected:3,value});
 await j.flush();assert.equal(calls[1].expected,3);assert.equal(j.state().edits.length,1);assert.equal(j.state().edits[0].conflict.conflictId,'preserved');
});

test('existing blocked note keeps its conflict and only the final unsent note after restart',async()=>{
 const {createTrustedOrderJournal}=await import('../trusted-order-journal.mjs');
 const storage=store(),values=['Full moon,','Full moon, C','Full moon, Christmas week. Busy busy'];
 const edits=values.map((value,i)=>({draft:'d',product:'$workflow',field:'note',expected:1,value,key:String(i)}));
 edits[0].conflict={conflictId:'c'};
 storage.setItem('j',JSON.stringify({edits,submission:null,review:null}));
 const j=createTrustedOrderJournal({storage,key:'j',request:async()=>({status:'resolved'})});
 await j.chooseConflict('c','server');
 assert.deepEqual(j.state().edits,[edits[2]]);
});
test('rapid adjustments and ongoing typing follow own acknowledged field revision only',async()=>{
 const {createTrustedOrderJournal}=await import('../trusted-order-journal.mjs');
 for(const field of ['note','adjustment_meta']){
  const seen=[];let n=0;
  const j=createTrustedOrderJournal({storage:store(),key:'j',makeId:()=>String(++n),request:async(_,a)=>{
   seen.push([a.value,a.expected]);return {status:'acknowledged',fieldRevision:10+seen.length};
  }});
  const add=value=>j.stageEdit({draft:'d',product:'p',field,value,expected:3});
  add('a');add('ab');add('abc');await j.flush();add('abcd');await j.flush();
  assert.deepEqual(seen,[['a',3],['abc',11],['abcd',12]]);
 }
});
