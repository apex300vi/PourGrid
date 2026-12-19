// Optional calendar connection, independent of app access and order backup.
import {createClient} from '@supabase/supabase-js';
import {loadAuthorization} from './auth-state.mjs';

// Scope to the active verified location. On a fresh local-only Sapphire device
// there is no UUID yet: select only a unique authorized Sapphire home, never
// an arbitrary location in a multi-property account.
export function selectCalendarLocation(result,preferred){
  const exact=name=>String(name||'').trim().toLowerCase()==='sapphire beach bar';
  const main=name=>String(name||'').trim().toLowerCase()==='main';
  const contexts=result?.contexts||[];
  if(preferred){
    const location=contexts.find(row=>row.locationId===preferred);
    return location&&(exact(location.locationName)||exact(location.organizationName))?location:null;
  }
  const candidates=contexts.filter(row=>exact(row.locationName)||
    (exact(row.organizationName)&&main(row.locationName)));
  return candidates.length===1?candidates[0]:null;
}

export function installCalendar(config,adapter,preferred){
  const separate=createClient(config.supabaseUrl,config.supabaseAnonKey,{auth:{
    storageKey:'pourgrid-event-session-v1',detectSessionInUrl:false,persistSession:true,autoRefreshToken:true
  }});
  async function attach(client,verified){
    const {data}=await client.auth.getSession();
    if(!data?.session)return false;
    const user=data.session.user.id;
    const result=verified||await loadAuthorization(adapter(client),user,preferred);
    const location=selectCalendarLocation(result,preferred);
    if(!location)return false;
    const org=location.organizationId,id=location.locationId;
    window.PG_EVENT_API=Object.freeze({org,id,canEdit:['administrator','manager'].includes(location.role),
      async request(change){
        const {data}=await client.auth.getSession();
        if(!data?.session||data.session.user.id!==user)throw new Error('Session unavailable');
        const response=await fetch('/api/event-calendar',{method:'POST',cache:'no-store',signal:AbortSignal.timeout(10000),
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},
          body:JSON.stringify({org,location:id,action:change?'save':'read',...change})});
        if(!response.ok)throw Object.assign(new Error('Schedule unavailable'),{status:response.status});
        return response.json();
      }});
    window.dispatchEvent(new CustomEvent('pourgrid:calendar-ready'));
    return true;
  }
  window.pgConnectCalendar=async(email,password)=>{
    const {error}=await separate.auth.signInWithPassword({email,password});
    if(error||!await attach(separate))throw new Error('Calendar account unavailable');
  };
  return {attach,restore:()=>attach(separate)};
}
