import {getStore} from '@netlify/blobs';
import {createClient} from '@supabase/supabase-js';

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
export async function schedule(request,authorize=member,openStore=getStore){
  if(request.method!=='POST')return reply(405);
  const token=request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if(!token)return reply(401);
  const input=await request.json().catch(()=>null);
  const {org,location,action,revision,rows}=input||{};
  if(typeof org!=='string'||typeof location!=='string'||!uuid.test(org)||!uuid.test(location)||!['read','save'].includes(action))return reply(400);
  const write=action==='save';
  if(write&&(!Array.isArray(rows)||rows.length>150||!rows.every(valid)||new Set(rows.map(e=>e.date)).size!==rows.length||
    !(revision===null||typeof revision==='string'&&revision.length>0&&revision.length<256)))return reply(400);
  try{
    if(!await authorize(token,org,location,write))return reply(403);
    const store=openStore({name:process.env.CONTEXT==='production'?'event-calendar':'event-calendar-preview',consistency:'strong'});
    const key=org+'/'+location;
    if(write){
      const clean=rows.map(({date,kind,pct})=>({date,kind,pct})).sort((a,b)=>a.date.localeCompare(b.date));
      const result=await store.setJSON(key,{rows:clean,paused:input.paused===true},revision===null?{onlyIfNew:true}:{onlyIfMatch:revision});
      if(!result.modified)return reply(409);
    }
    const doc=await store.getWithMetadata(key,{type:'json'});
    if(doc&&!doc.etag)return reply(503);
    return reply(200,{revision:doc?.etag??null,rows:doc?.data.rows??[],paused:doc?.data.paused===true});
  }catch{return reply(503)}
}
export default request=>schedule(request);
export const config={path:'/api/event-calendar'};

