const test=require('node:test'),assert=require('node:assert/strict');
test('package components sync once without reordering the computed total',async()=>{
 const {countFields}=await import('../trusted-order-client.mjs');
 const counts={Tea:4,'Tea::cases':3,'Tea::inner':1,'Tea::loose':2,Stoli:2,'Stoli::alt750':1,Beer:5,'Beer::halves':1,Other:3};
 const result=countFields(counts,['Tea','Stoli','Beer'].map(name=>({name})));
 assert.deepEqual(result.map(f=>[f.product,f.field,f.value]),[['Tea','cases',3],['Tea::inner','count',1],['Tea','loose',2],['Stoli','count',2],['Stoli::alt750','count',1],['Beer','halves',1]]);
});
test('remote conflict resolution reuses original key to check outcome',async()=>{
 const {createTrustedOrderJournal}=await import('../trusted-order-journal.mjs');
 let raw=null,seen=[];
 const journal=createTrustedOrderJournal({key:'bar',storage:{getItem:()=>raw,setItem:(k,v)=>raw=v},makeId:()=>'one',request:async(a,args)=>{
  seen.push(args.key);return seen.length===1?{status:'conflict',conflictId:'c'}:{status:'acknowledged',revision:2,idempotent:true};
 }});
 journal.stageEdit({draft:'bar',product:'Stoli',field:'count',value:2,expected:1});
 await journal.flush();await journal.recheckConflict('c');
 assert.deepEqual(seen,['one','one']);assert.equal(journal.state().edits.length,0);
});
test('explicit reset covers only the archived workspace and never a pending submission',async()=>{
 const {replacesDraft}=await import('../trusted-order-client.mjs');
 const snap={id:'new',state:'active',workspace:'bar',workflowState:{replacedDraft:'old'}};
 const j={edits:[{draft:'old',conflict:{conflictId:'c'}}]};
 assert.equal(replacesDraft(snap,'old','bar',j),true);
 assert.equal(replacesDraft(snap,'old','merchants',j),false);
 assert.equal(replacesDraft({...snap,workflowState:{}},'old','bar',j),false);
 assert.equal(replacesDraft(snap,'old','bar',{...j,submission:{}}),false);
 assert.equal(replacesDraft(snap,'old','bar',{edits:[{draft:'new'}]}),false);
});
