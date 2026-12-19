import {getStore} from '@netlify/blobs';
import {createClient} from '@supabase/supabase-js';
import {trustedDevice,runtimeEnvironment} from '../lib/trusted-device.mjs';

const reply=(status,data={})=>Response.json(data,{status,headers:{'cache-control':'private, no-store'}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const managers=['administrator','manager'];
const readers=[...managers,'bar_lead','inventory_staff','read_only_viewer'];

async function member(token,org,location,write){
  const client=createClient(process.env.POURGRID_SUPABASE_URL,process.env.POURGRID_SUPABASE_ANON_KEY,{
    auth:{persistSession:false,autoRefreshToken:false},global:{headers:{Authorization:'Bearer '+token}}
  });
  const {data,error}=await client.rpc('has_location_role',{p_org:org,p_location:location,p_roles:write?managers:readers});
  if(error&&error.code!=='PGRST301'&&error.code!=='42501')throw error;
  return !error&&data===true;
}
function valid(row){
  return row&&typeof row.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(row.date)&&
    Number.isFinite(Date.parse(row.date))&&new Date(row.date).toISOString().slice(0,10)===row.date&&
    ['Full Moon','Big event'].includes(row.kind)&&[115,125,135,150].includes(row.pct);
}
// One versioned calendar document per location. Only a matching revision can replace it.
export async function schedule(request,authorize=member,openStore=getStore,deviceAuthorize=trustedDevice,env=process.env){
  if(request.method!=='POST')return reply(405);
  const token=request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  let device=null;
  if(!token){try{device=await deviceAuthorize(request,openStore,env)}catch{return reply(503)}if(!device)return reply(401);}
  const input=await request.json().catch(()=>null);
  const {org,location,action,revision,rows}=input||{};
  if(typeof org!=='string'||typeof location!=='string'||!uuid.test(org)||!uuid.test(location)||!['read','save','delivery'].includes(action))return reply(400);
  const write=action==='save',delivery=action==='delivery';
  const {orderKey,vendor,productId,status}=input;
  if(delivery&&(![orderKey,vendor,productId].every(v=>typeof v==='string'&&v.trim()&&v.length<=200&&!/[|\x00-\x1f]/.test(v))||
    !['missing','unknown','assume'].includes(status)))return reply(400);
  if(write&&(!Array.isArray(rows)||rows.length>150||!rows.every(valid)||new Set(rows.map(e=>e.date)).size!==rows.length||
    !(revision===null||typeof revision==='string'&&revision.length>0&&revision.length<256)))return reply(400);
  try{
    if(token?!await authorize(token,org,location,write||delivery):
      device.org!==org||device.location!==location||((write||delivery)&&!device.canEdit))return reply(403);
    const store=openStore({name:env.CONTEXT==='production'?'event-calendar':'event-calendar-preview',consistency:'strong'});
    const key=org+'/'+location;
    if(write||delivery){
      const old=await store.getWithMetadata(key,{type:'json'});
      if((old?.etag??null)!==revision||old&&!old.etag)return reply(409);
      let exceptions=old?.data.exceptions||[];
      if(delivery){
        exceptions=exceptions.filter(e=>e.orderKey!==orderKey||e.vendor!==vendor||e.productId!==productId);
        exceptions.push({orderKey,vendor,productId,status});
      }
      const next=delivery?{rows:old?.data.rows||[],paused:old?.data.paused===true}:null;
      const clean=delivery?next.rows:rows.map(({date,kind,pct})=>({date,kind,pct})).sort((a,b)=>a.date.localeCompare(b.date));
      const result=await store.setJSON(key,{rows:clean,paused:delivery?next.paused:input.paused===true,exceptions},revision===null?{onlyIfNew:true}:{onlyIfMatch:revision});
      if(!result.modified)return reply(409);
    }
    const doc=await store.getWithMetadata(key,{type:'json'});
    if(doc&&!doc.etag)return reply(503);
    return reply(200,{revision:doc?.etag??null,rows:doc?.data.rows??[],paused:doc?.data.paused===true,...(doc?.data.exceptions?.length?{exceptions:doc.data.exceptions}:{})});
  }catch{return reply(503)}
}
export default (request,context)=>schedule(request,undefined,undefined,undefined,runtimeEnvironment(request,context));
export const config={path:'/api/event-calendar'};

