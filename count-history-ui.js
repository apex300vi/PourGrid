(function(g){
'use strict';
var H=g.PourGridCountHistory,KEY='pourgrid-count-journal-v1',cache=null,cacheStore=null,storageProblem=false;
function journal(){if(cacheStore!==g.PG_STORE){cache=null;storageProblem=false;cacheStore=g.PG_STORE;}if(cache)return cache;try{var rows=JSON.parse(g.PG_STORE.getItem(KEY)||'[]');if(!Array.isArray(rows))throw new Error('Invalid count journal');cache=rows;}catch(e){cache=[];storageProblem=true;}return cache;}
function write(event){var next=journal().concat([event]),raw=JSON.stringify(next);if(storageProblem)throw new Error('Previous count history could not be read; nothing was overwritten.');g.PG_STORE.setItem(KEY,raw);if(g.PG_STORE.getItem(KEY)!==raw)throw new Error('Storage verification failed');cache=next;if(g.PG_PREDICTIVE_CACHE)g.PG_PREDICTIVE_CACHE.entries={};return event;}
function uid(){return typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random().toString(36).slice(2);}
function node(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
function button(text,action){var b=node('button','pg-ch-button',text);b.type='button';b.onclick=action;return b;}
function fmt(n){return Number(n.toFixed(2)).toLocaleString('en-US');}
function amount(n,m){return fmt(n)+' '+m.unit+(m.sizeMl?' ('+m.sizeMl+' mL)':'');}
function date(at){return new Date(at).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});}
function cfg(p){return g.pgPack(p)||{};}
var historyMemo=null,refreshTimer=null,pendingNames=new Set(),refreshAll=false;
// Local inclusive calendar dates. A correction replaces the suggested range;
 // it never rewrites order lines, stock counts or confirmed receipts.
function shortages(events){
  var periods=new Map(),property=g.PG_PROPERTY||{};
  function apply(productId,from,through){
    if(!from){periods.delete(productId);return;}
    var start=new Date(from+'T00:00:00'),end=new Date(through+'T00:00:00');
    end.setDate(end.getDate()+1);
    if(start<end)periods.set(productId,{from:from,through:through,start:+start,end:+end});
  }
  if(property.seedCatalog==='sapphire-v12'&&H.key(property.locationName)==='sapphire-beach-bar'){
    var gin=g.PRODUCTS.find(function(p){return H.key(p._catalogName||p.name)==='tanqueray-gin';});
    // Approximate five months reported Dec 12; do not suppress subsequent orders.
    if(gin)apply(H.id(gin),'2026-07-12','2026-12-12');
  }
  events.forEach(function(e){if(e.kind==='shortagePeriod')apply(e.productId,e.from,e.through);});
  return periods;
}
g.pgDeliveryChanged=function(){
  historyMemo=null;
  if(g.PG_PREDICTIVE_CACHE)g.PG_PREDICTIVE_CACHE.entries={};
  refresh();
};
function memo(){
  var events=journal(),catalog=JSON.stringify(g.PRODUCTS),edits=g.PG_STORE.getItem('pourgrid-product-edits');
  if(!historyMemo||historyMemo.history!==g.S.history||historyMemo.events!==events||historyMemo.store!==g.PG_STORE||historyMemo.catalog!==catalog||historyMemo.edits!==edits){
    var configs=new Map();g.PRODUCTS.forEach(function(p){configs.set(p,cfg(p));});
    historyMemo={history:g.S.history,events:events,store:g.PG_STORE,catalog:catalog,edits:edits,rows:new Map(),prepared:H.prepare(g.S.history,events.concat((g.pgDeliveryState?.().exceptions||[]).map(e=>({...e,kind:'deliveryException'}))),g.PRODUCTS,function(p){return configs.get(p)||cfg(p);},shortages(events))};
  }
  return historyMemo;
}
function rows(p){var m=memo(),key=H.id(p);if(!m.rows.has(key))m.rows.set(key,H.timeline(g.S.history,p,cfg(p),journal()));return m.rows.get(key);}
function current(p){return g.pgHasPhysicalCount(p)?H.value(p,g.S.counts,cfg(p)):null;}
function comparison(p,previous,value,at){return H.compare(g.S.history,p,cfg(p),journal(),previous,value,at,g.PRODUCTS,cfg,memo().prepared);}
function styles(){if(document.getElementById('pgCountHistoryStyles'))return;var s=node('style');s.id='pgCountHistoryStyles';s.textContent='.pg-ch-summary{margin-top:14px;padding:12px;border:1px solid #67cce333;border-radius:14px;background:#071f2b;color:var(--text,#e8f5f9);font-size:12px;line-height:1.6}.pg-ch-summary strong{color:#78d6eb}.pg-ch-button{box-sizing:border-box;min-height:44px;padding:10px 14px;border:1px solid #7bc9df44;border-radius:12px;background:#173747;color:#dcf5fb;font:inherit;font-weight:700;cursor:pointer}.pg-ch-summary .pg-ch-button{margin-top:8px;width:100%;text-align:left}.pg-ch-note{font-size:12px;line-height:1.5;color:#a9bec8;margin:8px 0}.pg-ch-card{padding:14px;border:1px solid #7bc9df33;border-radius:16px;background:#0a2230;margin:12px 0;color:#e7f4f8}.pg-ch-card h4{margin:0 0 8px}.pg-ch-dl{margin:10px 0}.pg-ch-dl div{display:flex;justify-content:space-between;gap:12px;padding:5px 0}.pg-ch-dl dt{color:#a9bec8}.pg-ch-dl dd{margin:0;text-align:right;font-weight:700}.pg-ch-usage{font-size:18px;font-weight:800;color:#78dfc4}.pg-ch-warning{color:#f7ce7b;font-size:13px;line-height:1.5}.pg-ch-actions{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.pg-ch-actions>*{flex:1}.pg-ch-form{display:grid;gap:12px}.pg-ch-form label{display:grid;gap:6px;font-size:13px}.pg-ch-form input,.pg-ch-form select,.pg-ch-search{box-sizing:border-box;width:100%;min-width:0;min-height:44px;padding:10px;border:1px solid #7bc9df44;border-radius:10px;background:#071923;color:#e7f4f8;font:inherit;color-scheme:dark}.pg-ch-result{color:#ffafa8;font-size:13px}.pg-ch-list{display:grid;gap:9px;margin:14px 0}.pg-ch-list button{text-align:left;width:100%}.pg-ch-count-save{margin:12px 16px;width:calc(100% - 32px)}.pg-ch-ledger{padding:14px 16px 110px}.pg-ch-sheet{padding-bottom:20px}.pg-ch-sheet .pg-ch-card{font-size:14px}.pg-ch-sheet>*{max-width:100%;overflow-wrap:anywhere}';document.head.appendChild(s);}
function sheet(title,note){styles();g.s4Sheet(title,note,'');var body=document.getElementById('s4SheetBody'),wrap=node('div','pg-ch-sheet');body.appendChild(wrap);wrap.appendChild(button('Close',function(){g.s4CloseSheet();}));return wrap;}
function usageText(result){if(!result)return 'Enter your current count to compare.';if(result.unavailable)return result.unavailable;if(result.negative)return 'Stock increased beyond recorded deliveries. Check the counts, deliveries, or transfers.';return (result.estimated?'Estimated usage: ':'Count-based usage: ')+amount(result.used,result.metric)+(result.perDay!==null?' · '+fmt(result.perDay)+'/day':'');}
// Index once per journal revision. Never rewrite a saved order or invent a receipt.
function deliveryIndex(){
  var data=memo().prepared;
  if(data.deliveryIndex)return data.deliveryIndex;
  var index=new Map();
  data.orders.forEach(function(row){
    row.vendors.forEach(function(group){
      group.lines.forEach(function(line){
        if(!(line.quantity>0))return;
        var orderKey=H.orderKey(row.entry),vendor=group.vendor,productId=line.productId;
        var status=data.exceptions.get(orderKey+'|'+vendor+'|'+productId);
        if(!index.has(productId))index.set(productId,[]);
        index.get(productId).push({orderKey,vendor,productId,status,line,at:row.placed,
          locked:group.receipt||H.excluded(row.entry,line,data.periods),receipt:group.receipt});
      });
    });
  });
  data.deliveryIndex=index;
  return index;
}
g.pgDeliveryReview=function(p){
  var list=deliveryIndex().get(H.id(p))||[];
  return new Set(list.filter(x=>x.locked||x.status==='missing'||x.status==='unknown').map(x=>x.orderKey));
};
function deliveryControls(box,p,start){
  if(!g.pgCanMutateHistory?.())return;
  var state=g.pgDeliveryState?.();
  (deliveryIndex().get(H.id(p))||[]).filter(x=>!x.locked&&x.at>=start&&x.at<=Date.now()).forEach(function(x){
    var panel=node('details'),missing=x.status==='missing',unknown=x.status==='unknown';
    panel.appendChild(node('summary','pg-ch-button',(missing?'Didn’t arrive':unknown?'Not sure':'Update delivery')+' · '+x.vendor+' · '+date(x.at)));
    var shared=state?.exceptions.find(e=>e.orderKey===x.orderKey&&e.vendor===x.vendor&&e.productId===x.productId);
    var note=state?.connected?(shared?'Shared with Sapphire.':x.status?'Only on this device.':'Updates shared with Sapphire.'):'Connect schedule in Seasonal Profiles to sync delivery updates.';
    panel.appendChild(node('p','pg-ch-note',amount(x.line.quantity,x.line.metric)+' ordered. '+note+' For partial deliveries use Order History.'));
    if(state&&(!state.connected||!state.canEdit)){
      if(state.connected)panel.appendChild(node('p','pg-ch-note','A manager can update deliveries.'));
      box.appendChild(panel);return;
    }
    function option(label,status){
      panel.appendChild(button(label,async function(){
        if(state){
          this.disabled=true;
          var ok=await g.pgSaveDelivery({orderKey:x.orderKey,vendor:x.vendor,productId:x.productId,status},state.revision);
          this.disabled=false;
          if(box.isConnected)fillSummary(box,p);
          g.toast(ok?'Delivery update shared':'Not saved. Check the latest delivery and try again.');
          return;
        }
        try{write({kind:'deliveryException',orderKey:x.orderKey,vendor:x.vendor,productId:x.productId,status,savedAt:new Date().toISOString()});}
        catch(e){g.toast('Could not save delivery update.');return;}
        fillSummary(box,p);
        g.toast(status==='missing'?'Marked not delivered':status==='unknown'?'Usage on hold':'Full delivery assumed');
      }));
    }
    if(state&&!shared&&(missing||unknown))option('Share this update',x.status);
    if(!missing)option('Didn’t arrive','missing');
    if(!unknown)option('Not sure','unknown');
    if(unknown||missing)option('Undo · assume full delivery','assume');
    box.appendChild(panel);
  });
}
function fillSummary(box,p){var previous=rows(p)[0],value=current(p);box.replaceChildren();if(previous){box.appendChild(node('strong','', 'Last count: '+amount(previous.quantity,previous.metric)));box.appendChild(node('div','pg-ch-note',date(previous.at)));var r=comparison(p,previous,value||{quantity:previous.quantity,metric:previous.metric},Date.now());if(r&&!r.unavailable)box.appendChild(node('div','','Ordered since: '+amount(r.ordered,r.metric)+' · Received: '+amount(r.received,r.metric)));box.appendChild(node('div','',value||r?.unavailable?usageText(r):'Enter your current count to compare.'));if(r&&r.assumed>0)box.appendChild(node('div','pg-ch-note','Full delivery assumed unless adjusted.'));deliveryControls(box,p,previous.at);}else box.appendChild(node('div','','No previous count recorded.'));box.appendChild(button('View previous counts ›',function(){openProduct(p);}));}
function summary(p){styles();var box=node('section','pg-ch-summary');box.dataset.countHistoryProduct=H.id(p);fillSummary(box,p);return box;}
function refresh(name){
  if(name)pendingNames.add(name);else refreshAll=true;
  clearTimeout(refreshTimer);
  refreshTimer=setTimeout(function(){
    var names=pendingNames,all=refreshAll;pendingNames=new Set();refreshAll=false;
    document.querySelectorAll('[data-count-history-product]').forEach(function(box){var p=g.PRODUCTS.find(function(p){return H.id(p)===box.dataset.countHistoryProduct;});if(p&&(all||names.has(p.name)))fillSummary(box,p);});
  },150);
}
function detail(result){var wrap=node('div','pg-ch-card');if(!result||result.unavailable){wrap.appendChild(node('p','pg-ch-note',usageText(result)));return wrap;}var dl=node('dl','pg-ch-dl');[['Previous count',result.before],['Ordered',result.ordered],['Received',result.received],['Current count',result.after]].forEach(function(row){var line=node('div');line.appendChild(node('dt','',row[0]));line.appendChild(node('dd','',amount(row[1],result.metric)));dl.appendChild(line);});wrap.appendChild(dl);wrap.appendChild(node('p',result.negative?'pg-ch-warning':'pg-ch-usage',usageText(result)));wrap.appendChild(node('p','pg-ch-note',fmt(result.days)+' days between counts. Usage includes sales, spills, comps, and unrecorded stock movements.'));if(result.assumed>0)wrap.appendChild(node('p','pg-ch-note','Full delivery assumed unless adjusted in Order History or marked unavailable.'));if(result.legacy)wrap.appendChild(node('p','pg-ch-note','Older snapshot: packaging is reconstructed from saved order details or the current catalog.'));return wrap;}
function shortageControl(box,p){
  var period=memo().prepared.periods.get(H.id(p)),panel=node('details','pg-ch-card');
  panel.appendChild(node('summary','',period?'Unavailable: '+period.from+' to '+period.through:'Mark a supplier shortage'));
  panel.appendChild(node('p','pg-ch-note','Orders in this date range count as zero received unless a delivery was recorded. Changes apply to this product on this device only. Ordering stays available.'));
  var form=node('form','pg-ch-form'),today=localDate(Date.now()).slice(0,10);
  function field(label,value){
    var wrap=node('label','',label),input=node('input');
    input.type='date';input.required=true;input.value=value;input.max=today;
    wrap.appendChild(input);form.appendChild(wrap);return input;
  }
  var from=field('First unavailable date',period?period.from:today),through=field('Last unavailable date',period?period.through:today);
  var error=node('p','pg-ch-result');error.setAttribute('role','alert');
  function save(clear){
    if(!clear&&from.value>through.value){error.textContent='Choose an end date on or after the start date.';return;}
    try{write({kind:'shortagePeriod',productId:H.id(p),from:clear?null:from.value,through:clear?null:through.value,savedAt:new Date().toISOString()});}
    catch(e){error.textContent='Could not save this change on this device.';return;}
    refresh(p.name);openProduct(p);
  }
  var submit=button('Save dates',function(){});submit.type='submit';form.appendChild(submit);
  form.onsubmit=function(e){e.preventDefault();save(false);};
  if(period)form.appendChild(button('Remove date exception',function(){save(true);}));
  form.appendChild(error);panel.appendChild(form);box.appendChild(panel);
}
function openProduct(p){var list=rows(p),box=sheet(p.name+' · Count history','Counts from saved orders and completed counts on this device.'),latest=list[0],now=current(p);shortageControl(box,p);if(latest){box.appendChild(node('h4','','Since '+date(latest.at)));box.appendChild(detail(comparison(p,latest,now,Date.now())));}if(!list.length)box.appendChild(node('p','pg-ch-note','No saved count for this product yet. A missing count is never treated as zero.'));list.forEach(function(row,i){var card=node('section','pg-ch-card');card.appendChild(node('h4','',date(row.at)));card.appendChild(node('strong','',amount(row.quantity,row.metric)));card.appendChild(node('p','pg-ch-note',row.source.kind==='count'?'Count saved on this device':'Count saved with order'));var prior=list[i+1];if(prior)card.appendChild(detail(comparison(p,prior,row,row.at)));if(row.source.kind!=='count')card.appendChild(button('Open saved order',function(){g.s4CloseSheet();g.ss({screen:'app',tab:'history',histDet:row.source});}));box.appendChild(card);});}
function snapshot(type){var products=g.pgProductSet(type).filter(function(p){return g.pgHasPhysicalCount(p);});return H.capture(products,g.S.counts,cfg);}
function saveCount(type){var captured=snapshot(type);if(!captured.items.length){g.toast('Enter at least one count first');return;}var box=sheet('Save '+(type==='bar'?'Bar':'Merchants')+' count',captured.items.length+' products counted. Blank products will stay uncounted.'),note=node('p','pg-ch-note','This saves a separate count on this device. It does not place an order or clear your work. Counts also save automatically with completed orders.');box.appendChild(note);var action=button('Save count',function(){try{write({id:uid(),kind:'count',workflow:type,snapshot:captured,savedAt:new Date().toISOString()});g.s4CloseSheet();g.toast('Count saved on this device');g.render();}catch(e){g.toast('Count could not be saved. Keep your current count open.');}});box.appendChild(action);}
function countButton(type){styles();var b=button('Save count without ordering',function(){saveCount(type);});b.classList.add('pg-ch-count-save');return b;}
function countsView(){styles();var wrap=node('div','pg-ch-ledger');wrap.appendChild(node('h3','','Previous counts'));wrap.appendChild(node('p','pg-ch-note','Find a product to compare saved counts and deliveries. Count-only saves and delivery confirmations stay on this device.'));var search=node('input','pg-ch-search');search.type='search';search.placeholder='Find a product, e.g. Stoli';search.setAttribute('aria-label','Search count history');wrap.appendChild(search);var list=node('div','pg-ch-list');wrap.appendChild(list);var products=g.PRODUCTS.filter(function(p){return rows(p).length;});function draw(){list.replaceChildren();var shown=products.filter(function(p){return p.name.toLowerCase().includes(search.value.toLowerCase().trim());});shown.forEach(function(p){var last=rows(p)[0];var b=button(p.name+' · '+amount(last.quantity,last.metric),function(){openProduct(p);});b.appendChild(node('div','pg-ch-note',date(last.at)));list.appendChild(b);});if(!shown.length)list.appendChild(node('p','pg-ch-note','No saved counts match. Counts appear here after saving a count or completing an order.'));}search.oninput=draw;draw();return wrap;}
function localDate(at){var d=new Date(at);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
function receiptList(entry,vendor){return Array.from(H.latestReceipts(journal()).values()).filter(function(r){return r.orderKey===H.orderKey(entry)&&r.vendor===vendor;}).sort(function(a,b){return a.receivedAt.localeCompare(b.receivedAt);});}
function openReceipt(entry,vendor,selection){var lines=H.vendorLines(entry,vendor,g.PRODUCTS,cfg),deliveries=receiptList(entry,vendor),previous=selection==='new'?null:selection||deliveries[deliveries.length-1],box=sheet(vendor+' · Delivery','Full delivery is assumed except for shortages. This updates usage on this device, without changing the order.'),form=node('form','pg-ch-form');box.appendChild(form);
  var when=node('input');when.type='datetime-local';when.required=true;when.value=localDate(previous?previous.receivedAt:Date.now());when.max=localDate(Date.now());var dateLabel=node('label','','Received date and time');dateLabel.appendChild(when);form.appendChild(dateLabel);
  if(previous){var other=node('div','pg-ch-actions');deliveries.forEach(function(r){other.appendChild(button('Edit '+date(r.receivedAt),function(){openReceipt(entry,vendor,r);}));});other.appendChild(button('Record another delivery',function(){openReceipt(entry,vendor,'new');}));box.appendChild(other);}
  var editors=[];lines.forEach(function(line){var old=previous&&(previous.lines||[]).find(function(x){return x.sourceProductId===line.productId&&!!x.bonus===!!line.bonus;});var card=node('div','pg-ch-card');card.appendChild(node('strong','',line.productName+(line.bonus?' · bonus bottles':'')));card.appendChild(node('p','pg-ch-note','Ordered: '+amount(line.quantity,line.metric)));var select=node('select');select.setAttribute('aria-label','Product received for '+line.productName);var candidates=g.PRODUCTS.filter(function(p){return g.pgCountTypeForProduct(p)===entry.orderType||H.matches(p,line);});candidates.forEach(function(p){var option=node('option','',p.name);option.value=H.id(p);select.appendChild(option);});if(!Array.from(select.options).some(function(o){return o.value===line.productId;})){var option=node('option','',line.productName);option.value=line.productId;select.appendChild(option);}select.value=old?old.productId:line.productId;
    var label=node('label','', 'Received quantity ('+line.metric.unit+')'),input=node('input');input.type='number';input.min='0';input.step='any';input.required=true;input.inputMode='decimal';input.value=old?old.quantity:selection==='new'||H.excluded(entry,line,memo().prepared.periods)?0:line.quantity;label.appendChild(input);card.appendChild(select);card.appendChild(label);form.appendChild(card);var edit={line:line,select:select,input:input,metric:old?old.metric:line.metric};edit.select.onchange=function(){var p=g.PRODUCTS.find(function(p){return H.id(p)===select.value;});edit.metric=p?H.metric(p,cfg(p)):line.metric;label.firstChild.textContent='Received quantity ('+(edit.metric?edit.metric.unit:'unknown units')+')';input.value='';};editors.push(edit);
  });
  if(!lines.length){form.appendChild(node('p','pg-ch-warning','Saved package details are missing, so this delivery cannot be confirmed safely.'));return;}
  if(lines.length<(entry.items||[]).filter(function(x){return x.dist===vendor;}).length){form.appendChild(node('p','pg-ch-warning','Some saved package details are missing. This delivery cannot be confirmed safely.'));return;}
  form.appendChild(node('p','pg-ch-note','Use 0 for anything that did not arrive. Choose another product for a substitution. Save only the quantities received in this delivery. A shortage is treated as not received; record any later delivery separately.'));
  var actions=node('div','pg-ch-actions');actions.appendChild(button('Received in full',function(){editors.forEach(function(e){e.select.value=e.line.productId;e.metric=e.line.metric;e.select.parentNode.querySelector('label').firstChild.textContent='Received quantity ('+e.metric.unit+')';var earlier=deliveries.filter(function(r){return !previous||r.id!==previous.id;}).reduce(function(total,r){return total+(r.lines||[]).filter(function(x){return x.sourceProductId===e.line.productId&&!!x.bonus===!!e.line.bonus;}).reduce(function(sum,x){return sum+x.quantity;},0);},0);e.input.value=Math.max(0,e.line.quantity-earlier);});}));var save=button('Save delivery',function(){});save.type='submit';actions.appendChild(save);form.appendChild(actions);var error=node('p','pg-ch-result');error.setAttribute('role','alert');form.appendChild(error);
  form.onsubmit=function(event){event.preventDefault();try{var receivedAt=new Date(when.value).toISOString();if(Date.parse(receivedAt)<H.time(entry))throw new Error('Delivery cannot be earlier than the order.');var receipt=H.validateReceipt({id:uid(),kind:'receipt',batchId:previous?(previous.batchId||'initial'):uid(),orderKey:H.orderKey(entry),vendor:vendor,receivedAt:receivedAt,savedAt:new Date().toISOString(),lines:editors.map(function(e){var p=g.PRODUCTS.find(function(p){return H.id(p)===e.select.value;});return {sourceProductId:e.line.productId,productId:e.select.value,productName:p?p.name:e.line.productName,quantity:H.number(e.input.value),metric:e.metric,bonus:!!e.line.bonus};})});write(receipt);g.s4CloseSheet();g.toast('Delivery saved on this device');g.render();}catch(e){error.textContent=e.message||'Could not save delivery. Your order was not changed.';}};
}
function receiptButton(entry,vendor){styles();var receipt=receiptList(entry,vendor).length;return button(receipt?'Delivery recorded · Edit':'Adjust delivery',function(){openReceipt(entry,vendor);});}
function savedCounts(entry){styles();var wrap=node('div','pg-ch-card'),all=g.PRODUCTS.filter(function(p){return H.timeline([entry],p,cfg(p),[]).length;});wrap.appendChild(node('strong','',all.length+' saved product counts'));wrap.appendChild(node('p','pg-ch-note','Includes counted products that did not need an order.'));wrap.appendChild(button('View this count',function(){var box=sheet('Count saved with order',entry.date+' · '+entry.time);all.forEach(function(p){var row=H.timeline([entry],p,cfg(p),[])[0];box.appendChild(button(p.name+' · '+amount(row.quantity,row.metric),function(){openProduct(p);}));});}));return wrap;}
g.pgCountHistorySnapshot=snapshot;g.pgCountHistorySummary=summary;g.pgRefreshCountHistory=refresh;g.pgCountHistorySaveButton=countButton;g.pgCountHistoryView=countsView;g.pgCountHistoryReceiptButton=receiptButton;g.pgCountHistorySavedCounts=savedCounts;g.pgOpenProductCountHistory=openProduct;
g.addEventListener('storage',function(){cache=null;storageProblem=false;});
})(window);
