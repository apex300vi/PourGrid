// Device access is restricted to the existing shared event-calendar and
// delivery-exception routes. It is NOT a Supabase session or admin credential.
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {getStore} from '@netlify/blobs';
import {createClient} from '@supabase/supabase-js';
import {ownerApprovals} from './trusted-device-approvals.mjs';

const cookieName='__Host-pg-calendar-device';
const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const lifetime=365*86400;
export const digest=value=>createHash('sha256').update(value).digest('hex');
const reply=(status,body={},cookie)=>Response.json(body,{status,headers:{
  'cache-control':'private, no-store',...(cookie?{'set-cookie':cookie}:{})
}});
const cookie=(value,age)=>cookieName+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
export function sameOrigin(request){
  return request.headers.get('origin')===new URL(request.url).origin;
}
function approvals(env){
  try{const rows=JSON.parse(env.POURGRID_TRUSTED_DEVICES||'{}');return rows&&typeof rows==='object'&&!Array.isArray(rows)?rows:{}}catch{return {}}
}
export function approval(env,id,ownerList=ownerApprovals){
  const configured=approvals(env),hash=digest("pourgrid-owner-approval-v1:"+id);
  const a=Object.hasOwn(configured,id)?configured[id]:env.CONTEXT==="production"&&Object.hasOwn(ownerList,hash)?ownerList[hash]:null;
  return a&&typeof a.canEdit==='boolean'&&Number.isFinite(a.claimUntil)?a:null;
}
// CONTEXT is a build variable and is not guaranteed to be injected into
// Functions. Prefer Netlify's server-supplied runtime deployment context.
// Only the actual PourGrid project may use the production owner allowlist.
export function runtimeEnvironment(request,context,env=process.env){
  const scope=context?.deploy?.context||env.CONTEXT;
  const site=context?.site?.id||env.SITE_ID;
  const productionHost=new URL(request.url).hostname==='pourgrid.netlify.app';
  const isProduction=(scope==='production'||(!scope&&productionHost))&&
    (!site||site==='34c05d8a-8d04-4d4e-b13b-9665a208eaca')&&productionHost;
  return {...env,CONTEXT:isProduction?'production':'deploy-preview'};
}
function storeFor(openStore,env){
  return openStore({name:env.CONTEXT==='production'?'trusted-calendar-devices':'trusted-calendar-devices-preview',consistency:'strong'});
}
function readCookie(request){
  const value=(request.headers.get('cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  const [id,secret,...rest]=(value||'').split('.');
  return !rest.length&&hex.test(id||'')&&hex.test(secret||'')?{id,secret}:null;
}
export async function trustedDevice(request,openStore=getStore,env=process.env,now=Date.now()){
  if(!sameOrigin(request))return null;
  const parts=readCookie(request);if(!parts)return null;
  const approved=approval(env,parts.id);if(!approved)return null;
  const doc=await storeFor(openStore,env).getWithMetadata(parts.id,{type:'json'});
  const row=doc?.data;
  if(!row||row.revoked||row.expiresAt<=now||!hex.test(row.secretHash||'')||
    !uuid.test(row.org||'')||!uuid.test(row.location||''))return null;
  if(!timingSafeEqual(Buffer.from(row.secretHash,'hex'),Buffer.from(digest(parts.secret),'hex')))return null;
  return {id:parts.id,org:row.org,location:row.location,canEdit:approved.canEdit&&row.canEdit===true,etag:doc.etag,row};
}
// The owner can approve the device ID in the site's functions-only settings.
// The caller cannot choose a tenant. Resolve only the single canonical Sapphire
// organization and home (Main or exact Sapphire Beach Bar); ambiguity fails shut.
export async function resolveSapphire(env,makeClient=createClient){
  const key=env.SUPABASE_SERVICE_ROLE_KEY,url=env.POURGRID_SUPABASE_URL;
  if(!url||!key){console.warn("Trusted calendar: server configuration unavailable");return null;}
  const admin=makeClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:orgs,error:oe}=await admin.from('organizations').select('id,name').ilike('name','Sapphire Beach Bar');
  if(oe||orgs?.length!==1){console.warn('Trusted calendar: canonical organization lookup '+(oe?'failed':'not unique'));return null;}
  const org=orgs[0].id;
  const {data:locations,error:le}=await admin.from('locations').select('id,name').eq('organization_id',org);
  if(le){console.warn('Trusted calendar: location lookup failed');return null;}
  // The existing production history migration requires exactly one location.
  // If there is only one location in the exact canonical organization, its
  // display name is immaterial; never select another org or an ambiguous home.
  const homes=locations?.length===1?locations:(locations||[]).filter(l=>['main','sapphire beach bar'].includes(String(l.name).trim().toLowerCase()));
  if(homes.length!==1||!uuid.test(org)||!uuid.test(homes[0].id)){console.warn('Trusted calendar: canonical location missing or ambiguous');return null;}
  return {org,location:homes[0].id};
}
const publicState=device=>({trusted:true,org:device.org,location:device.location,canEdit:device.canEdit});
export async function deviceEndpoint(request,openStore=getStore,env=process.env,resolve=resolveSapphire,now=Date.now()){
  if(request.method!=='POST')return reply(405);
  if(!sameOrigin(request))return reply(403);
  const input=await request.json().catch(()=>null);
  if(!input||!['status','claim','forget'].includes(input.action))return reply(400);
  let stage='status';
  try{
    const active=await trustedDevice(request,openStore,env,now);
    if(input.action==='status')return reply(200,active?publicState(active):{trusted:false});
    if(input.action==='forget'){
      if(active){
        const saved=await storeFor(openStore,env).setJSON(active.id,{...active.row,revoked:true},{onlyIfMatch:active.etag});
        if(!saved.modified)return reply(409);
      }
      return reply(200,{trusted:false},cookie('',0));
    }
    if(active)return reply(200,publicState(active));
    if(!hex.test(input.proof||''))return reply(400);
    const id=digest(input.proof),approved=approval(env,id);
    // Possession of a random device-local proof AND the owner's exact approval
    // are required. The displayed SHA256 approval ID is not a credential.
    if(!approved||approved.claimUntil<=now)return reply(403,{trusted:false});
    stage='device store lookup';
    const store=storeFor(openStore,env);
    if(await store.getWithMetadata(id,{type:'json'}))return reply(409,{trusted:false});
    stage='canonical location resolution';
    const location=await resolve(env);
    if(!location||!uuid.test(location.org)||!uuid.test(location.location))return reply(503,{trusted:false});
    const secret=randomBytes(32).toString('hex');
    const record={org:location.org,location:location.location,canEdit:approved.canEdit,
      secretHash:digest(secret),createdAt:now,expiresAt:now+lifetime*1000,revoked:false};
    stage='device store write';
    const saved=await store.setJSON(id,record,{onlyIfNew:true});
    if(!saved.modified)return reply(409,{trusted:false});
    return reply(200,publicState(record),cookie(id+'.'+secret,lifetime));
  }catch{console.warn('Trusted calendar: '+stage+' failed');return reply(503,{trusted:false})}
}
