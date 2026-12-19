// Read-only bridge to the existing location-attributed order history.
// No device may supply a tenant, table name, SQL, or arbitrary RPC.
import {createClient} from '@supabase/supabase-js';
import {trustedDevice,runtimeEnvironment} from '../lib/trusted-device.mjs';
const reply=(status,body={})=>Response.json(body,{status,headers:{'cache-control':'private, no-store'}});
const bounded=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const orderDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/St_Thomas',year:'numeric',month:'2-digit',day:'2-digit'});
const orderTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/St_Thomas',hour:'2-digit',minute:'2-digit',hour12:true});
export async function historyPage(admin,device,limit,offset){
  const base=(head=false)=>admin.from('orders').select('id,created_at,data,legacy_order_references!inner(organization_id,location_id)',head?{count:'exact',head:true}:{})
    .eq('legacy_order_references.organization_id',device.org).eq('legacy_order_references.location_id',device.location)
    .or('data->>type.is.null,data->>type.not.in.(counts,deadlines)');
  const {count,error}=await base(true);
  if(error||!Number.isSafeInteger(count))throw Error('Attributed history unavailable');
  const page=offset<count?await base().order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,Math.min(count-1,offset+limit-1)):{data:[]};
  if(page.error||!Array.isArray(page.data))throw Error('Attributed history unavailable');
  const legacy=page.data;
  const rows=legacy.map(o=>({source:'legacy',source_id:String(o.id),dedupe_key:o.data?.draftId||'legacy:'+o.id,created_at:o.created_at,payload:o.data}));
  if(rows.length===limit)return rows;
  // Fill the remaining page with the structured history only after exhausting
  // attributed legacy rows. The existing browser normalizer orders/dedupes both.
  const start=Math.max(0,offset-count),remaining=limit-rows.length;
  const structured=(head=false)=>admin.from('structured_orders').select(head?'id':'id,workflow,created_at,submitted_at,order_lines!order_line_order_scope_fk(item_id,draft_units,submitted_units,units_per_package,inventory_items!order_line_item_org_fk(name))',head?{count:'exact',head:true}:{})
    .eq('organization_id',device.org).eq('location_id',device.location).neq('status','draft');
  const size=await structured(true);
  if(size.error||!Number.isSafeInteger(size.count))throw Error('Structured history unavailable');
  if(start>=size.count)return rows;
  const result=await structured().order('created_at',{ascending:false}).order('id',{ascending:false}).range(start,Math.min(size.count-1,start+remaining-1));
  if(result.error||!Array.isArray(result.data))throw Error('Structured history unavailable');
  return rows.concat(result.data.map(o=>{
    const at=o.submitted_at||o.created_at,date=new Date(at);
    return {source:'structured',source_id:String(o.id),dedupe_key:'structured:'+o.id,created_at:at,payload:{
      id:o.id,date:orderDate.format(date),time:orderTime.format(date),orderType:o.workflow,counts:null,calculationVersion:'structured-v1',
      items:(o.order_lines||[]).map(l=>({productId:l.item_id,name:l.inventory_items?.name,calculatedOrderQty:l.draft_units,finalOrderQty:l.submitted_units,packageSize:l.units_per_package}))
    }};
  }));
}
export async function historyEndpoint(request,authorize=trustedDevice,makeClient=createClient,env=process.env){
  if(request.method!=='POST')return reply(405);
  try{
    const device=await authorize(request,undefined,env);
    if(!device)return reply(401);
    if(env.CONTEXT!=='production')return reply(403);
    const input=await request.json().catch(()=>null);
    if(!input||Object.keys(input).some(k=>!['limit','offset'].includes(k))||!bounded(input.limit,1,100)||!bounded(input.offset,0,100000))return reply(400);
    if(!env.POURGRID_SUPABASE_URL||!env.SUPABASE_SERVICE_ROLE_KEY)return reply(503);
    const admin=makeClient(env.POURGRID_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    const rows=await historyPage(admin,device,input.limit,input.offset);
    return reply(200,rows);
  }catch{console.warn('Trusted history: scoped read unavailable');return reply(503)}
}
export default (request,context)=>historyEndpoint(request,undefined,undefined,runtimeEnvironment(request,context));
export const config={path:'/api/trusted-history'};
