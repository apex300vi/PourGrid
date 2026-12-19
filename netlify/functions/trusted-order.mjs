import {createClient} from '@supabase/supabase-js';
import {trustedDevice,runtimeEnvironment,digest} from '../lib/trusted-device.mjs';
const actions=new Set(['status','history','read','open','update','resolve','review','finalize']);
const reply=(status,data)=>Response.json(data,{status,headers:{'cache-control':'private, no-store'}});
export async function trustedOrderEndpoint(request,authorize=trustedDevice,makeClient=createClient,env=process.env){
 if(request.method!=='POST')return reply(405,{error:'Method not allowed'});
 // Independent hard switch, not enabled by any calendar approval.
 if(env.CONTEXT!=='production'||!['enabled','mapped-only'].includes(env.POURGRID_TRUSTED_ORDERING))return reply(503,{error:'Shared ordering is not enabled'});
 try{
  const device=await authorize(request,undefined,env);
  if(!device)return reply(401,{error:'Device authorization required'});
  const input=await request.json().catch(()=>null);
  if(!input||Object.keys(input).some(k=>!['action','args'].includes(k))||!actions.has(input.action)||!input.args||typeof input.args!=='object'||Array.isArray(input.args)||JSON.stringify(input.args).length>1500000)return reply(400,{error:'Invalid device operation'});
  if(!env.POURGRID_SUPABASE_URL||!env.SUPABASE_SERVICE_ROLE_KEY)return reply(503,{error:'Shared ordering unavailable'});
  const client=makeClient(env.POURGRID_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const check=input.action==='status'&&typeof input.args.localWork==='boolean';
  const {data,error}=check?await client.rpc('trusted_order_ready',{p_receipt:typeof input.args.receipt==='string'?input.args.receipt:null,p_synced:input.args.synced===true,p_device_hash:digest('pourgrid-order-device-v1:'+device.id),p_organization:device.org,p_location:device.location,p_local_work:input.args.localWork}):await client.rpc('trusted_order_operation',{p_device_hash:digest('pourgrid-order-device-v1:'+device.id),p_organization:device.org,p_location:device.location,p_action:input.action,p_args:input.args});
  if(error){const code=error.code;return reply(code==='42501'?403:code==='40001'||code==='23505'||code==='23514'?409:code==='22023'?400:503,{error:code==='40001'?'Draft changed or contains unresolved conflicts. Review again.':code==='23505'?'Draft already saved with different contents.':code==='42501'?'Shared ordering not authorized.':'Shared ordering unavailable',code});}
  return reply(200,{data});
 }catch{return reply(503,{error:'Shared ordering unavailable'})}
}
export default (request,context)=>trustedOrderEndpoint(request,undefined,undefined,{POURGRID_TRUSTED_ORDERING:'mapped-only',...runtimeEnvironment(request,context)});
export const config={path:'/api/trusted-order'};
