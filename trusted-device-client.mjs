import {clearOnce,unfinished,snapshot} from './trusted-cleanup.mjs';
// Pending proof is random and stays on this device; the owner sees only its
// one-way approval ID. After approval, the server issues an HttpOnly cookie.
const pendingKey='pourgrid-device-pending-v1',scopeKey='pourgrid-trusted-calendar-scope-v1';
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
const valid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function installTrustedDevice(){
  const atLaunch=window.PG_STORE?snapshot(window):null;
  let pending=null,working=null,active=null,notice='',historyApi=null;
  try{const p=JSON.parse(localStorage.getItem(pendingKey)||'null');if(valid(p?.proof)&&valid(p?.id))pending=p}catch{}
  const tell=()=>window.dispatchEvent(new CustomEvent('pourgrid:device-state'));
  function state(){return {id:pending?.id||null,trusted:!!active,notice}};
  async function post(path,body){
    const response=await fetch(path,{method:'POST',cache:'no-store',credentials:'same-origin',
      signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!response.ok)throw Object.assign(new Error('Device connection unavailable'),{status:response.status});
    return response.json();
  }
  function attach(doc){
    const p=window.PG_PROPERTY||{};
    if(!doc?.trusted||!doc.org||!doc.location||
      (p.id&&p.id!=='local-sapphire'&&p.id!==doc.location))return false;
    if(typeof window.pgDraftHasMeaningfulWork==='function'){
      const before=snapshot(window);
      const status=receipt=>post('/api/trusted-order',{action:'status',args:{
        localWork:unfinished(window),receipt,
        synced:['bar','merchants'].every(t=>window.pgManagedOrders?.status(t)?.status==='synced')
      }});
      status(null).then(async({data})=>{
        if(active?.org!==doc.org||active.id!==doc.location||!data?.mapped)return;
        if(data.cleanup){
          if(before!==atLaunch&&!localStorage.getItem("pg-inactive-draft-"+data.cleanup+"-done"))return;
          const receipt=clearOnce(window,data,before);
          if(!receipt)return;
          data=(await status(receipt)).data;
        }
        if(active?.org===doc.org&&active.id===doc.location&&data?.mapped)window.pgOrderCheckin?.(doc,data,post);
      }).catch(()=>{});
    }
    if(active?.org===doc.org&&active?.id===doc.location&&active.canEdit===doc.canEdit&&window.PG_EVENT_API===active)return true;
    active=Object.freeze({org:doc.org,id:doc.location,canEdit:doc.canEdit===true,trustedDevice:true,
      async request(change){
        try{return await post('/api/event-calendar',{org:doc.org,location:doc.location,action:change?'save':'read',...change})}
        catch(error){if(error.status===401||error.status===403)refresh().catch(()=>{});throw error}
      }});
    window.PG_EVENT_API=active;
    // This is deliberately a history reader, not a cloud-write session.
    if(!window.POURGRID_HISTORY_API||window.POURGRID_HISTORY_API===historyApi){
      historyApi=Object.freeze({list:(limit=100,offset=0)=>post('/api/trusted-history',{limit,offset})});
      window.POURGRID_HISTORY_API=historyApi;
      window.dispatchEvent(new CustomEvent('pourgrid:trusted-history-ready'));
    }
    try{localStorage.setItem(scopeKey,JSON.stringify({org:doc.org,id:doc.location,propertyId:p.id||'local-sapphire'}))}catch{}
    window.dispatchEvent(new CustomEvent('pourgrid:calendar-ready'));
    return true;
  }
  function clearActive(){
    const wasActive=!!active;
    if(active&&window.PG_EVENT_API===active)delete window.PG_EVENT_API;
    active=null;
    if(historyApi&&window.POURGRID_HISTORY_API===historyApi){delete window.POURGRID_HISTORY_API;window.dispatchEvent(new CustomEvent('pourgrid:trusted-history-cleared'));}
    historyApi=null;
    try{const scope=JSON.parse(localStorage.getItem(scopeKey)||'null');if(scope){localStorage.removeItem('pourgrid-calendar-v1:'+scope.org+':'+scope.id);localStorage.removeItem(scopeKey)}}catch{}
    if(wasActive)window.dispatchEvent(new CustomEvent('pourgrid:calendar-ready'));
  }
  function clearPending(){
    pending=null;try{localStorage.removeItem(pendingKey)}catch{}
  }
  async function refresh(){
    if(working)return working;
    working=(async()=>{
      try{
        let doc=await post('/api/trusted-device',{action:'status'});
        if(doc.trusted){if(attach(doc)){clearPending();notice='Trusted device · connected';tell();return true}clearActive();return false}
        clearActive();
        if(pending){
          try{doc=await post('/api/trusted-device',{action:'claim',proof:pending.proof})}
          catch(error){if(error.status===409){clearPending();notice='Approval was already used. Generate a new ID.'}else if(error.status===403)notice='Waiting for owner approval.';else notice='Connection unavailable. Will retry.';tell();return false}
          if(attach(doc)){clearPending();notice='Trusted device · connected';tell();return true}
        }
        return false;
      }catch(error){notice='Connection unavailable. Will retry.';return false}
      finally{working=null}
    })();
    return working;
  }
  async function requestApproval(){
    if(active)return state();
    if(!pending){
      const proof=hex(crypto.getRandomValues(new Uint8Array(32)));
      const id=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(proof)));
      pending={proof,id};
      localStorage.setItem(pendingKey,JSON.stringify(pending));
    }
    notice='Waiting for owner approval.';tell();
    refresh().catch(()=>{});
    return state();
  }
  async function forget(){
    await post('/api/trusted-device',{action:'forget'});clearActive();clearPending();
    notice='Device authorization removed.';tell();window.dispatchEvent(new CustomEvent('pourgrid:calendar-ready'));
  }
  window.pgTrustedDevice=Object.freeze({state,requestApproval,refresh,forget});
  window.addEventListener('online',()=>refresh());
  window.addEventListener('pageshow',()=>refresh());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
  setInterval(()=>{if(!document.hidden&&(pending||active||!window.PG_EVENT_API)&&navigator.onLine!==false)refresh()},30000);
  refresh().catch(()=>{});
}
