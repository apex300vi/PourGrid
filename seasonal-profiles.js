(function(g){'use strict';
var TYPES=['Normal','Offseason','Peak season','Event week','Custom'],NORMAL={id:null,name:'Normal',profile_type:'Normal',percentage_multiplier:100,status:'active',is_effective:true,calculation_version:'seasonal-build-to-v1.0.0'},s;
function storageKey(kind){var id=g.POURGRID_AUTH_CONTEXT&&g.POURGRID_AUTH_CONTEXT.locationId||'local-sapphire';return 'pourgrid-seasonal-'+kind+'-'+id}
function readProfiles(){try{var rows=JSON.parse(localStorage.getItem(storageKey('profiles'))||'[]');if(Array.isArray(rows)&&rows.length)return rows}catch(e){}return [NORMAL]}
function writeProfiles(rows){try{localStorage.setItem(storageKey('profiles'),JSON.stringify(rows))}catch(e){}return rows}
function readPending(){try{return JSON.parse(localStorage.getItem(storageKey('pending'))||'null')}catch(e){return null}}
function writePending(value){try{if(value)localStorage.setItem(storageKey('pending'),JSON.stringify(value));else localStorage.removeItem(storageKey('pending'))}catch(e){}}
function remoteApi(){return g.POURGRID_SEASONAL_API||null}
function applyLocal(input){var rows=readProfiles().map(function(row){return Object.assign({},row)}),type=input.profileType||'Normal',existing=rows.find(function(row){return row.profile_type===type}),startsNow=!input.startDate||input.startDate<=today();if(startsNow)rows.forEach(function(row){row.is_effective=false;if(row.status==='active')row.status='inactive'});var next=Object.assign({},existing||{id:'local:'+type.toLowerCase().replace(/[^a-z0-9]+/g,'-')},{name:type,profile_type:type,percentage_multiplier:type==='Normal'?100:Number(input.percentageMultiplier)||100,status:startsNow?'active':'scheduled',is_effective:startsNow,calculation_version:input.calculationVersion||NORMAL.calculation_version,start_date:input.startDate||null,end_date:input.endDate||null});rows=rows.filter(function(row){return row.profile_type!==type});rows.push(next);return writeProfiles(rows)}
async function syncPending(){var input=readPending(),api=remoteApi(),configure=api&&(api.configure||api.save);if(!input||typeof configure!=='function')throw new Error('Cloud unavailable');var result=await configure.call(api,input),rows=await api.list();writeProfiles(rows);writePending(null);return result}
async function listProfiles(){var pending=readPending(),local=readProfiles(),api=remoteApi();if(pending){syncPending().catch(function(){});return local}if(!api||typeof api.list!=='function')return local;try{var rows=await api.list();return writeProfiles(rows&&rows.length?rows:local)}catch(e){return local}}
async function saveProfile(input){var rows=applyLocal(input);writePending(input);g.POURGRID_EFFECTIVE_SEASONAL=resolve(rows);try{return await syncPending()}catch(e){return {message:(input.profileType||'Profile')+' saved on this phone'}}}
function esc(v){var n=document.createElement('span');n.textContent=String(v==null?'':v);return n.innerHTML}function allowed(){var c=g.POURGRID_AUTH_CONTEXT&&g.POURGRID_AUTH_CONTEXT.capabilities||{};return !!(c.admin||c.manage)}function snapshot(p){p=p||NORMAL;return Object.freeze({id:p.id||null,name:p.name||'Normal',profileType:p.profile_type||'Normal',percentageMultiplier:Number(p.percentage_multiplier)||100,targetPlan:p.targetPlan||null,holidayWeek:p.holiday?p.start_date:null,calculationVersion:p.calculation_version||NORMAL.calculation_version,pinnedAt:new Date().toISOString()})}
// St. Thomas stays on AST (UTC-4) year-round. Avoid Intl work on each product.
function today(){return new Date(Date.now()-4*3600000).toISOString().slice(0,10)}
var weeks=[
  {start:'2026-12-19',end:'2026-12-25',label:'Dec 19–25',name:'Full Moon & Christmas',pct:150},
  {start:'2026-12-26',end:'2027-01-01',label:'Dec 26–Jan 1',name:'New Year’s Eve',pct:100},
  {start:'2027-01-02',end:'2027-01-08',label:'Jan 2–8',name:'After NYE',pct:100}
];
function sapphire(){
  var property=g.PG_PROPERTY||g.POURGRID_AUTH_CONTEXT||{};
  // The home catalog can be registered to Sapphire Beach Bar / Main.
  // Never use the editable display name to identify the property.
  return [property.locationName,property.organizationName].some(name=>String(name||'').trim().toLowerCase()==='sapphire beach bar')&&
    (!g.PG_PROPERTY||property.seedCatalog==='sapphire-v12');
}
function paused(){var doc=shared();if(doc)return !!doc.paused;try{return localStorage.getItem(storageKey('holiday-2026'))==='off'}catch(e){return false}}
// A Monday delivery covers Monday through Sunday. Its order window begins
// the preceding Saturday. ISO day arithmetic stays independent of device TZ.
function eventWindow(date){
  var ms=Date.parse(date+'T00:00:00Z');
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==date)return null;
  var back=(new Date(ms).getUTCDay()+6)%7+2;
  function shift(n){return new Date(ms+(n-back)*86400000).toISOString().slice(0,10)}
  return {start:shift(0),end:shift(6)};
}
// Only a server-confirmed calendar is authoritative. Preserve legacy local
// entries for explicit import; never resurrect deleted events on reconnect.
var calendar=null,busy=null,lastAttempt=0,lastCheck=0,unavailable=false,identity=null;
function calendarKey(api){return 'pourgrid-calendar-v1:'+api.org+':'+api.id}
function calendarApi(){
  var api=g.PG_EVENT_API,p=g.PG_PROPERTY||{};
  return sapphire()&&api&&(!p.id||p.id==='local-sapphire'||p.id===api.id)?api:null;
}
function shared(){
  var api=calendarApi();
  if(!api){
    var ctx=g.POURGRID_AUTH_CONTEXT||{},p=g.PG_PROPERTY||{};
    if(sapphire()){try{var trusted=JSON.parse(localStorage.getItem('pourgrid-trusted-calendar-scope-v1')||'null');if(trusted&&trusted.propertyId===(p.id||'local-sapphire'))return JSON.parse(localStorage.getItem(calendarKey(trusted))||'null')}catch(e){}}
    if(sapphire()&&p.id===ctx.locationId&&p.organizationId===ctx.organizationId&&ctx.locationId){
      try{return JSON.parse(localStorage.getItem(calendarKey({org:ctx.organizationId,id:ctx.locationId}))||'null')}catch(e){}
    }
    return null;
  }
  if(identity!==api){
    calendar=null;identity=api;lastCheck=0;unavailable=false;
    try{calendar=JSON.parse(localStorage.getItem(calendarKey(api))||'null')}catch(e){}
  }
  return calendar;
}
function status(){
  if(!sapphire())return '';
  var doc=shared();
  if(!calendarApi())return doc?'Last saved schedule · reconnect in Settings':'Device approval required · ordering works offline';
  if(unavailable||g.navigator?.onLine===false)return doc?'Offline · last saved schedule':'Schedule unavailable';
  if(!lastCheck)return 'Checking shared schedule…';
  return (doc?.paused&&today()<='2027-01-08'?'Holiday targets paused · ':'')+'Shared schedule · checked '+new Date(lastCheck).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
}
function legacy(){
  try{
    var rows=JSON.parse(localStorage.getItem(storageKey('parties'))||'[]');
    return rows.filter(function(e){return e&&eventWindow(e.date)&&['Full Moon','Big event'].includes(e.kind)&&[115,125,135,150].includes(e.pct)});
  }catch(e){return []}
}
function events(){return shared()?.rows||legacy()}
// Keep delivery exceptions on the same location revision as the schedule.
g.pgDeliveryState=function(){
  var api=calendarApi(),doc=shared();
  return {exceptions:doc?.exceptions||[],revision:doc?.revision,connected:!!(api&&doc&&lastCheck&&!unavailable),
    canEdit:!!api?.canEdit};
};
g.pgSaveDelivery=async function(change,revision){
  var state=g.pgDeliveryState();
  if(!state.connected||!state.canEdit||state.revision!==revision||busy)return false;
  var ok=await sync({...change,revision,action:'delivery'},true);
  if(!ok)await sync(null,true);
  return ok;
};
function notify(){
  if(g.pgDeliveryChanged)g.pgDeliveryChanged();
  g.POURGRID_EFFECTIVE_SEASONAL=effective();
  if(typeof g.pgCalendarUpdated==='function')g.pgCalendarUpdated();
}
async function sync(change,force){
  var api=calendarApi();
  if(!api)return false;
  shared();
  if(busy){
    if(change)return false;
    return busy;
  }
  if(!force&&!change&&Date.now()-lastAttempt<15000)return false;
  lastAttempt=Date.now();
  var prior=calendar?.revision,first=!lastCheck,failed=unavailable;
  busy=(async function(){
    try{
      var doc=await api.request(change);
      if(api!==calendarApi()||!Array.isArray(doc.rows))return false;
      calendar=doc;lastCheck=Date.now();unavailable=false;
      try{localStorage.setItem(calendarKey(api),JSON.stringify(doc))}catch(e){}
      return true;
    }catch(e){
      if(api===calendarApi()){
        unavailable=true;
        if(e.status===403||e.status===401){
          calendar=null;lastCheck=0;
          try{localStorage.removeItem(calendarKey(api))}catch(ignore){}
        }
      }
      return false;
     }finally{
      busy=null;
      if(api===calendarApi()&&(first||failed!==unavailable||prior!==calendar?.revision||change))notify();
      else document.querySelectorAll('.pg-sync-label,.pg-schedule-status').forEach(el=>el.textContent=status());
    }
  })();
  return busy;
}
function refresh(){return sync(null,false)}
if(g.addEventListener){
  g.addEventListener('pourgrid:calendar-ready',()=>{if(calendarApi())sync(null,true);else notify()});
  g.addEventListener('pourgrid:device-state',()=>{var statusEl=document.querySelector('[data-device-status]');if(statusEl)statusEl.textContent=g.pgTrustedDevice.state().notice;document.querySelectorAll('.pg-sync-label,.pg-schedule-status').forEach(el=>el.textContent=status())});
  g.addEventListener('online',()=>sync(null,true));
  g.addEventListener('offline',()=>{unavailable=true;notify()});
  g.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync(null,true)});
  // Keep an open count screen in sync with changes from another device.
  g.setInterval(() => {if(!document.hidden&&g.navigator?.onLine!==false)refresh()},30000);
}
function eventPanel(){
  if(!sapphire())return '';
  var api=calendarApi(),doc=shared(),edit=api&&api.canEdit&&doc&&!unavailable;
  var device=g.pgTrustedDevice?.state?.()||{};
  var devicePanel=api?.trustedDevice?'<p>Trusted device · automatic sync</p><button type="button" data-forget-device>Remove this device’s approval</button>':
    !api&&g.pgTrustedDevice?'<div class="pg-party"><p>Approve once. No PourGrid login. Counting and ordering work while approval is pending.</p>'+
      (device.id?'<p>Send this approval ID to the PourGrid owner:</p><p style="overflow-wrap:anywhere" data-device-id>'+esc(device.id)+'</p><button type="button" data-copy-device>Copy approval ID</button><button type="button" data-check-device>Check approval</button>':
      '<button type="button" data-start-device>Authorize this device</button>')+
      '<p role="status" data-device-status>'+esc(device.notice||'')+'</p></div>':'';
  var list=events().filter(function(e){return eventWindow(e.date).end>=today()});
  var pending=doc?legacy().filter(function(e){return eventWindow(e.date).end>=today()&&!list.some(function(x){return x.date===e.date})}):[];
  return '<section class="pg-seasonal-preview"><h3>Event Ordering</h3><p>'+esc(status())+'</p>'+
    (api?'<button type="button" data-refresh-events>Refresh schedule</button>':'')+
    devicePanel+
    '<p>New drafts use the highest event increase from the Saturday before delivery. Holiday targets take priority.</p>'+
    list.map(function(e){return '<p>'+e.kind+' · '+e.date+' · +'+(e.pct-100)+'%<br>Order from '+eventWindow(e.date).start+
      (edit?' <button type="button" data-remove-party="'+e.date+'">Remove</button>':'')+'</p>'}).join('')+
    (edit?pending.map(function(e){return '<p>Only on this phone: '+e.kind+' · '+e.date+' · +'+(e.pct-100)+'% <button type="button" data-import-party="'+e.date+'">Share event</button></p>'}).join('')+
      '<div class="pg-party"><select aria-label="Event type" data-party-kind><option>Full Moon</option><option>Big event</option></select>'+
      '<label>Party date <input type="date" data-party-date min="'+today()+'"></label>'+
      '<select aria-label="Build-to increase" data-party-pct><option value="115">+15%</option><option value="125" selected>+25%</option><option value="135">+35%</option><option value="150">+50%</option></select>'+
      '<button type="button" data-add-party>Schedule event</button></div>':'')+
    '<div role="status" data-party-msg></div></section>';
}
function bindEvents(b){
  if(!sapphire())return;
  function message(t){b.querySelector('[data-party-msg]').textContent=t}
  function redraw(){s.active=effective();render(b)}
  var retry=b.querySelector('[data-refresh-events]');
  if(retry)retry.onclick=async function(){await sync(null,true);redraw()};
  var start=b.querySelector('[data-start-device]'),check=b.querySelector('[data-check-device]'),copy=b.querySelector('[data-copy-device]'),forget=b.querySelector('[data-forget-device]');
  if(start)start.onclick=async function(){try{await g.pgTrustedDevice.requestApproval();redraw()}catch{message('This browser cannot store device approval.')}};
  if(check)check.onclick=async function(){await g.pgTrustedDevice.refresh();await sync(null,true);redraw()};
  if(copy)copy.onclick=async function(){try{await navigator.clipboard.writeText(g.pgTrustedDevice.state().id);message('Approval ID copied.')}catch{message('Select and copy the approval ID above.')}};
  if(forget)forget.onclick=async function(){if(!confirm('Remove authorization from this device? Your counts will stay on this device.'))return;try{await g.pgTrustedDevice.forget();redraw()}catch{message('Could not remove authorization. Try again when online.')}};
  var api=calendarApi(),original=shared(),add=b.querySelector('[data-add-party]');
  if(!add||!api?.canEdit||!original)return;
  async function change(date,item){
    if(api!==calendarApi()||busy)return message('Schedule refreshing. Try again shortly.');
    var rows=original.rows.filter(function(e){return e.date!==date&&eventWindow(e.date).end>=today()});
    if(item)rows.push(item);
    message('Saving shared schedule…');
    var ok=await sync({rows:rows,revision:original.revision,paused:original.paused},true);
    if(!ok)await sync(null,true);
    if(ok){
      try{localStorage.setItem(storageKey('parties'),JSON.stringify(legacy().filter(e=>e.date!==date)))}catch(e){}
    }
    redraw();
    message(ok?'Shared schedule saved. Review any draft already in progress.':'Save not confirmed. Check the refreshed schedule before trying again.');
  }
  add.onclick=function(){
    var date=b.querySelector('[data-party-date]').value,w=eventWindow(date);
    if(!w||date<today())return message('Choose a current or future party date.');
    if(w.end<today())return message('The order window for this delivery has closed.');
    if(weeks.some(function(h){return h.start===w.start}))return message('Already covered by Holiday Ordering. No extra increase added.');
    if(original.rows.some(function(e){return e.date===date}))return message('Already scheduled. Remove it first to change the level.');
    change(date,{date:date,kind:b.querySelector('[data-party-kind]').value,pct:Number(b.querySelector('[data-party-pct]').value)});
  };
  b.querySelectorAll('[data-remove-party]').forEach(function(btn){btn.onclick=function(){change(btn.dataset.removeParty,null)}});
  b.querySelectorAll('[data-import-party]').forEach(function(btn){btn.onclick=function(){var date=btn.dataset.importParty;change(date,legacy().find(e=>e.date===date))}});
}
function partyFor(day){
  if(!sapphire())return null;
  return events().filter(function(e){var w=eventWindow(e.date);return day>=w.start&&day<=w.end})
    .sort(function(a,b){return b.pct-a.pct})[0]||null;
}
function resolve(rows){
  var day=today(),week=weeks.find(function(w){return day>=w.start&&day<=w.end});
  if(week&&sapphire()&&!paused())return Object.assign({},NORMAL,{name:week.name,profile_type:'Event week',percentage_multiplier:week.pct,start_date:week.start,end_date:week.end,holiday:true,targetPlan:'sbb-events-v1'});
  var party=partyFor(day);
  if(party){
    var windowDates=eventWindow(party.date);
    return Object.assign({},NORMAL,{name:party.kind,profile_type:'Event week',percentage_multiplier:party.pct,
      start_date:windowDates.start,end_date:windowDates.end,holiday:true,partyDate:party.date,targetPlan:'party:'+party.date+':'+party.pct});
  }
  // Recheck calendar boundaries even if the cached is_effective flag is stale.
  var valid=rows.filter(function(p){return p.profile_type!=='Normal'&&
    (p.status==='active'||p.status==='scheduled'||(!p.status&&p.is_effective))&&
    (!p.start_date||p.start_date<=day)&&(!p.end_date||p.end_date>=day)});
  return valid.find(function(p){return p.status==='scheduled'})||valid[0]||NORMAL;
}
function effective(){return resolve(readProfiles())}
function profileLabel(p){return p.partyDate?'+'+(p.percentage_multiplier-100)+'%':p.targetPlan?'By item':p.percentage_multiplier+'%'}
function holidayPanel(){
  if(!sapphire()||today()>'2027-01-08')return '';
  var off=paused();
  return '<section class="pg-seasonal-preview"><h3>Holiday targets · '+(off?'Paused':'Automatic')+'</h3><dl>'+
    weeks.map(function(w){return '<div><dt>'+w.label+' · '+w.name+'</dt><dd>By item</dd></div>'}).join('')+
    '</dl><p>Christmas: +50% where no item target is set. NYE: regular targets for unlisted items. After NYE: Aloha estimates for Jan 4–10. New Bar and Merchants drafts only. Holiday targets replace the regular profile through Jan 8. Your regular settings resume Jan 9.</p>'+
    (calendarApi()?.canEdit&&shared()&&!unavailable?'<div class="pg-seasonal-actions"><button type="button" data-holiday class="secondary">'+(off?'Resume':'Pause')+' for everyone</button></div>':'')+'</section>';
}
function row(t){return s.profiles.find(function(p){return p.profile_type===t})||{profile_type:t,name:t,percentage_multiplier:100,status:'inactive'}}
function select(t){var p=row(t);s.type=t;s.pct=t==='Normal'?100:Number(p.percentage_multiplier)||100;s.startMode='now';s.endMode='none';s.startDate='';s.endDate='';s.confirm=false;s.error=''}
function styles(){if(document.getElementById('pgSeasonalStyles'))return;var x=document.createElement('style');x.id='pgSeasonalStyles';x.textContent='.pg-party{display:grid;gap:10px;grid-template-columns:minmax(0,1fr)}.pg-party select,.pg-party input,.pg-party button,[data-refresh-events],[data-remove-party]{font:inherit;color:#fff;border:1px solid #ffffff44;border-radius:12px;padding:10px;background:#18384a;min-height:44px}.pg-party [data-add-party]{background:#f5c768;color:#07131d;font-weight:750}.pg-seasonal{display:grid;gap:16px}.pg-seasonal-picker{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px}.pg-seasonal button,.pg-seasonal input{font:inherit}.pg-seasonal-picker button,.pg-seasonal-segments button{min-height:48px;border:1px solid #ffffff24;border-radius:13px;background:#102938;color:#fff;padding:8px}.pg-seasonal [aria-checked=true],.pg-seasonal [aria-pressed=true]{border-color:#e2ad4a;background:#e2ad4a2b;color:#f5c768}.pg-seasonal-pct{text-align:center;color:#f5c768;font-size:32px;font-weight:850}.pg-seasonal-range{display:grid;grid-template-columns:44px 1fr 44px;align-items:center;gap:9px}.pg-seasonal-range button{min-height:44px;border:0;border-radius:50%;background:#193546;color:#fff;font-size:22px}.pg-seasonal-range input{width:100%;min-height:44px;accent-color:#e2ad4a}.pg-seasonal-marks{display:flex;justify-content:space-between;color:#90a4af;font-size:11px;margin:0 52px}.pg-seasonal fieldset{border:0;padding:0;margin:0}.pg-seasonal legend{margin-bottom:8px;font-weight:750}.pg-seasonal-segments{display:grid;grid-template-columns:1fr 1fr;gap:8px}.pg-seasonal input[type=date]{box-sizing:border-box;width:100%;min-height:48px;margin-top:9px;border:1px solid #ffffff26;border-radius:13px;background:#102938;color:#fff;padding:9px;color-scheme:dark}.pg-seasonal-preview{padding:14px;border:1px solid #e2ad4a40;border-radius:17px;background:#e2ad4a12}.pg-seasonal-preview h3{margin-top:0}.pg-seasonal-preview dl div{display:flex;justify-content:space-between;gap:12px;margin:7px 0}.pg-seasonal-preview dt{color:#9fb1bc}.pg-seasonal-preview dd{margin:0;text-align:right}.pg-seasonal-actions{display:flex;gap:10px;flex-wrap:wrap}.pg-seasonal-actions button{min-height:48px;border:0;border-radius:14px;padding:0 16px;background:#e2ad4a;color:#07131d;font-weight:850}.pg-seasonal-actions .secondary{background:#193546;color:#fff}.pg-seasonal-confirm{padding:14px;border-radius:16px;background:#102938}.pg-seasonal-error{color:#ffb1ac}.pg-seasonal-success{color:#78dfc4}@media(max-width:520px){.pg-seasonal-picker{grid-template-columns:1fr}.pg-seasonal-preview dl div{display:block}.pg-seasonal-preview dd{text-align:left}}';document.head.appendChild(x)}
function dates(k){var chosen=s[k+'Mode']==='date',disabled=s.type==='Normal'?' disabled':'';return '<fieldset><legend>'+(k==='start'?'Starts':'Ends')+'</legend><div class="pg-seasonal-segments">'+(k==='start'?'<button type="button" data-mode="start:now" aria-pressed="'+(!chosen)+'"'+disabled+'>Now</button>':'<button type="button" data-mode="end:none" aria-pressed="'+(!chosen)+'"'+disabled+'>No end date</button>')+'<button type="button" data-mode="'+k+':date" aria-pressed="'+chosen+'"'+disabled+'>Choose date</button></div>'+(chosen?'<input type="date" data-date="'+k+'" min="'+(k==='end'?(s.startDate||today()):today())+'" value="'+esc(s[k+'Date'])+'" aria-label="'+k+' date in St. Thomas"'+disabled+'>':'')+'</fieldset>'}
function preview(){var a=s.active||NORMAL;return '<section class="pg-seasonal-preview" aria-live="polite"><h3>Preview</h3><dl><div><dt>Current effective profile</dt><dd>'+esc(a.name)+' · '+profileLabel(a)+'</dd></div><div><dt>Selected</dt><dd>'+esc(s.type)+' · '+s.pct+'%</dd></div><div><dt>Timing</dt><dd>'+(s.startMode==='now'?'Now':esc(s.startDate||'Choose date'))+' → '+(s.endMode==='none'?'No end date':esc(s.endDate||'Choose date'))+'</dd></div><div><dt>Representative build-to</dt><dd>20 bottles → '+Math.round(20*s.pct/100)+' bottles</dd></div></dl><p>Eligible products use existing rounding and case-only ordering rules. Excluded products remain unchanged.</p><p><strong>Base build-tos remain unchanged.</strong> Existing drafts stay pinned; only new drafts use this profile.</p></section>'}
function render(b){var normal=s.type==='Normal',bad=s.startMode==='date'&&!s.startDate||s.endMode==='date'&&!s.endDate||s.endMode==='date'&&s.startMode==='date'&&s.endDate<s.startDate,action=normal?'Restore Normal 100%':s.startMode==='date'&&s.startDate>today()?'Save & Schedule':'Save & Activate';b.innerHTML='<div class="pg-seasonal"><div class="pg-team-note"><strong>Effective: '+esc(s.active.name)+' · '+profileLabel(s.active)+'</strong><br>Schedules use St. Thomas time.</div>'+holidayPanel()+eventPanel()+'<div class="pg-seasonal-picker"  role="radiogroup" aria-label="Seasonal profile">'+TYPES.map(function(t){return '<button type="button" role="radio" aria-checked="'+(s.type===t)+'" data-profile="'+t+'">'+(s.type===t?'✓ ':'')+t+(s.active.profile_type===t?' · Active':'')+'</button>'}).join('')+'</div><section><div class="pg-seasonal-pct">'+s.pct+'%</div><div class="pg-seasonal-range"><button type="button" data-step="-5" aria-label="Decrease five percent" '+(normal||s.pct<=50?'disabled':'')+'>−</button><input id="pgSeasonalRange" type="range" min="50" max="150" step="5" value="'+s.pct+'" '+(normal?'disabled':'')+' aria-label="Seasonal percentage"><button type="button" data-step="5" aria-label="Increase five percent" '+(normal||s.pct>=150?'disabled':'')+'>+</button></div><div class="pg-seasonal-marks"><span>50%</span><span>75%</span><span>100%</span><span>125%</span><span>150%</span></div>'+(normal?'<p>Normal is fixed at 100% and restores unadjusted build-tos for new drafts.</p>':'')+'</section>'+dates('start')+dates('end')+(bad?'<p class="pg-seasonal-error" role="alert">Choose valid dates. End cannot precede start.</p>':'')+preview()+(s.confirm?'<div class="pg-seasonal-confirm"><strong>Confirm '+action+'</strong><p>This changes new drafts only.</p></div>':'')+(s.error?'<p class="pg-seasonal-error" role="alert">'+esc(s.error)+'</p>':'')+(s.success?'<p class="pg-seasonal-success" role="status">'+esc(s.success)+'</p>':'')+'<div class="pg-seasonal-actions">'+(allowed()?'<button type="button" data-save '+(bad?'disabled':'')+'>'+(s.confirm?'Confirm ':'')+action+'</button>':'<p>Manager or administrator access is required.</p>')+'<button type="button" class="secondary" data-cancel>Cancel</button></div></div>';bind(b)}
function bind(b){
  bindEvents(b);
  var toggle=b.querySelector('[data-holiday]'),doc=shared(),api=calendarApi();
  if(toggle)toggle.onclick=async function(){
    if(!doc||!api?.canEdit||api!==calendarApi()||busy)return;
    var ok=await sync({revision:doc.revision,rows:doc.rows,paused:!doc.paused},true);
    if(!ok)await sync(null,true);
    s.active=effective();s.error=ok?'':'Not confirmed. Review the shared schedule.';s.confirm=false;
    render(b);
  };
b.querySelectorAll('[data-profile]').forEach(function(x){x.onclick=function(){select(x.dataset.profile);render(b)}});var r=b.querySelector('#pgSeasonalRange');if(r){r.oninput=function(){s.pct=Number(r.value);b.querySelector('.pg-seasonal-pct').textContent=s.pct+'%'};r.onchange=function(){render(b)}}b.querySelectorAll('[data-step]').forEach(function(x){x.onclick=function(){s.pct=Math.max(50,Math.min(150,s.pct+Number(x.dataset.step)));render(b)}});b.querySelectorAll('[data-mode]').forEach(function(x){x.onclick=function(){var v=x.dataset.mode.split(':');s[v[0]+'Mode']=v[1];render(b)}});b.querySelectorAll('[data-date]').forEach(function(x){x.onchange=function(){s[x.dataset.date+'Date']=x.value;render(b)}});b.querySelector('[data-cancel]').onclick=function(){document.getElementById('pgSeasonalModal').hidden=true};var save=b.querySelector('[data-save]');if(save)save.onclick=async function(){if(!s.confirm){s.confirm=true;render(b);return}save.disabled=true;try{var result=await saveProfile({profileType:s.type,percentageMultiplier:s.pct,startDate:s.startMode==='now'?null:s.startDate,endDate:s.endMode==='none'?null:s.endDate,calculationVersion:NORMAL.calculation_version});s.profiles=await listProfiles();s.active=resolve(s.profiles);g.POURGRID_EFFECTIVE_SEASONAL=s.active;s.confirm=false;s.error='';s.success=((result&&result.message)||s.type+' saved')+'. Existing drafts were not changed. Start a new draft to use this profile.'}catch(e){s.confirm=false;s.error='The profile could not be saved on this phone. Nothing changed.'}render(b)}}
async function open(){styles();var m=document.getElementById('pgSeasonalModal');if(!m){m=document.createElement('div');m.id='pgSeasonalModal';m.className='pg-team-backdrop';m.innerHTML='<section class="pg-team-dialog" role="dialog" aria-modal="true" aria-labelledby="pgSeasonalTitle"><header><div><small>MANAGER TOOLS</small><h2 id="pgSeasonalTitle">Seasonal Profiles</h2><p>Adjust new-draft build-tos without changing base targets</p></div><button type="button" data-close aria-label="Close">×</button></header><div id="pgSeasonalBody">Loading…</div></section>';document.body.appendChild(m);m.querySelector('[data-close]').onclick=function(){m.hidden=true}}m.hidden=false;var b=m.querySelector('#pgSeasonalBody'),p=(await Promise.all([listProfiles(),sync(null,true)]))[0],a=resolve(p);g.POURGRID_EFFECTIVE_SEASONAL=a;s={profiles:p,active:a,success:'',error:'',confirm:false};select(a.holiday?'Normal':a.profile_type||'Normal');render(b)}
var installed=false;function install(){if(installed)return;installed=true;listProfiles().then(function(p){g.POURGRID_EFFECTIVE_SEASONAL=resolve(p)})}new MutationObserver(install).observe(document.body,{subtree:true,childList:true});setTimeout(install,0);g.PourGridSeasonal=Object.freeze({NORMAL:NORMAL,isSapphire:sapphire,holidayPaused:()=>sapphire()&&weeks.some(w=>today()>=w.start&&today()<=w.end)&&paused(),refresh:refresh,status:status,effective:function(){return snapshot(effective())},current:effective,snapshot:snapshot});g.PourGridSeasonalLocal=Object.freeze({list:listProfiles,configure:saveProfile});g.pgOpenSeasonalProfiles=open;
})(window);
(function(g){function upgrade(){if(g.POURGRID_SEASONAL_API&&!g.POURGRID_SEASONAL_API.configure)g.POURGRID_SEASONAL_API=Object.freeze(Object.assign({},g.POURGRID_SEASONAL_API,{configure:g.POURGRID_SEASONAL_API.save}));if(!g.pgSeasonalRealtimeUnsubscribe&&g.pgSubscribeSeasonalProfiles&&g.POURGRID_SEASONAL_API)g.pgSeasonalRealtimeUnsubscribe=g.pgSubscribeSeasonalProfiles(async function(){try{var rows=await g.PourGridSeasonalLocal.list();g.POURGRID_EFFECTIVE_SEASONAL=g.PourGridSeasonal.current();var body=document.getElementById('pgSeasonalBody');if(body&&!document.getElementById('pgSeasonalRemoteNotice'))body.insertAdjacentHTML('afterbegin','<p id="pgSeasonalRemoteNotice" class="pg-team-note" role="status">Seasonal Profiles changed on another manager device. Close and reopen to refresh; your unsaved preview was preserved.</p>')}catch(e){}})}upgrade();new MutationObserver(upgrade).observe(document.documentElement,{subtree:true,childList:true});})(window);
