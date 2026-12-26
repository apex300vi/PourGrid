const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const analytics=fs.readFileSync('history-analytics.js','utf8'),seasonal=fs.readFileSync('seasonal-profiles.js','utf8'),html=fs.readFileSync('index.html','utf8'),gate=fs.readFileSync('auth-gate.js','utf8'),sql=fs.readFileSync('supabase/migrations/202608220001_history_analytics_seasonal_profiles.sql','utf8'),managerSql=fs.readFileSync('supabase/migrations/202608240001_seasonal_profile_manager.sql','utf8'),build=fs.readFileSync('scripts/build-static.mjs','utf8');
function api(){const context={window:{}};vm.runInNewContext(analytics,context);return context.window.PourGridHistory;}
function localSeasonal(){const values=new Map(),localStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)},window={POURGRID_AUTH_CONTEXT:{locationId:'11111111-1111-4111-8111-111111111111'}},document={body:{},documentElement:{},getElementById:()=>null,createElement:()=>({})},MutationObserver=class{observe(){}},context={window,localStorage,document,MutationObserver,Intl,Date,Number,String,Array,Object,JSON,Math,setTimeout:()=>0};vm.runInNewContext(seasonal,context);return {api:window.PourGridSeasonalLocal,effective:()=>window.POURGRID_EFFECTIVE_SEASONAL,values,window};}
test('seasonal multipliers are bounded deterministic and preserve base zero',()=>{const h=api();assert.equal(h.adjustedBuildTo(10,80),8);assert.equal(h.adjustedBuildTo(10,85),9);assert.equal(h.adjustedBuildTo(0,50),0);assert.throws(()=>h.adjustedBuildTo(10,49));assert.throws(()=>h.adjustedBuildTo(10,151));});
test('authorized APIs support Normal Offseason Peak event and Custom lifecycle',()=>{assert.match(gate,/POURGRID_SEASONAL_API=Object\.freeze/);assert.match(gate,/list_seasonal_profiles/);assert.match(gate,/save_seasonal_profile/);assert.match(gate,/activate_seasonal_profile/);for(const type of ['Offseason','Peak season','Event week','Custom'])assert.match(seasonal,new RegExp(type));});
test('profiles use the fixed picker and explicit confirmed save workflow',()=>{for(const type of ['Normal','Offseason','Peak season','Event week','Custom'])assert.match(seasonal,new RegExp(type));assert.match(seasonal,/role="radiogroup"/);assert.match(seasonal,/type="range" min="50" max="150" step="5"/);assert.match(seasonal,/Save & Activate/);assert.match(seasonal,/Save & Schedule/);assert.match(seasonal,/Restore Normal 100%/);assert.match(seasonal,/if\(!s\.confirm\)/);assert.doesNotMatch(seasonal,/New inactive profile|Create inactive profile|pgSeasonalName|pgSeasonalPct|textarea/);});
test('drafts pin profile snapshots and saved history retains base and adjusted targets',()=>{assert.match(html,/seasonalProfile:pgCurrentSeasonalSnapshot\(\)/);assert.match(html,/record&&!record\.seasonalProfile[\s\S]*pgNormalSeasonalSnapshot/);assert.match(html,/baseBuildTo:p\.buildTo,adjustedBuildTo:adjusted,seasonalProfile:profile/);assert.match(html,/seasonalProfile:activeSession\.seasonalProfile/);assert.match(html,/calculationVersion:"seasonal-build-to-v1\.0\.0"/);});
test('database lifecycle is tenant scoped audited scheduled and overlap safe',()=>{assert.match(sql,/percentage_multiplier between 50 and 150/);assert.match(sql,/created_by uuid/);assert.match(sql,/updated_by uuid/);assert.match(sql,/activated_by uuid/);assert.match(managerSql,/has_location_role\(p_organization,p_location,array\['administrator','manager'/);assert.match(managerSql,/Location is outside organization/);assert.match(managerSql,/Seasonal Profile dates overlap/);assert.match(managerSql,/pg_advisory_xact_lock/);assert.match(managerSql,/America\/St_Thomas/);});
test('Normal 100 remains fail-safe and production build publishes seasonal runtime',()=>{assert.match(seasonal,/name:'Normal',profile_type:'Normal',percentage_multiplier:100/);assert.match(build,/'seasonal-profiles\.js'/);assert.match(html,/seasonal-profiles\.js\?v=2/);});
test('Seasonal Profiles remains usable and effective when cloud is unavailable',async()=>{const h=localSeasonal(),result=await h.api.configure({profileType:'Peak season',percentageMultiplier:125,startDate:null,endDate:null,calculationVersion:'seasonal-build-to-v1.0.0'}),rows=await h.api.list(),active=rows.find(row=>row.is_effective);assert.match(result.message,/saved on this phone/);assert.equal(active.profile_type,'Peak season');assert.equal(active.percentage_multiplier,125);assert.equal(h.effective().profile_type,'Peak season');});
test('local Seasonal Profiles are scoped to the active property',async()=>{const h=localSeasonal();await h.api.configure({profileType:'Offseason',percentageMultiplier:80});h.window.POURGRID_AUTH_CONTEXT={locationId:'22222222-2222-4222-8222-222222222222'};const rows=await h.api.list();assert.equal(rows.length,1);assert.equal(rows[0].profile_type,'Normal');});
test('Seasonal Profiles stays accessible through Settings without injecting a Home card',()=>{assert.match(seasonal,/g\.pgOpenSeasonalProfiles=open/);assert.doesNotMatch(seasonal,/pgSeasonalTrigger|pg-home-body/);assert.match(html,/pgSettingsRow\("◫","Seasonal Profiles",[\s\S]*,"seasonal"\)/);assert.match(html,/window\.pgOpenSeasonalProfiles/);});
test('Profit Lab analytics refuses to manufacture an offseason suggestion',()=>{const result=api().analyze([]);assert.equal(result.suggestedOffseasonPercentage,null);assert.match(result.suggestionReason,/will not manufacture/i);});
test('seasonal list union is wrapped before deterministic ordering',()=>{const repair=fs.readFileSync('supabase/migrations/202608230002_seasonal_list_order_repair.sql','utf8');assert.match(repair,/from \([\s\S]*union all[\s\S]*\)q order by q\.is_effective desc,q\.name/);assert.doesNotMatch(repair,/insert into|update public\.seasonal_profiles|delete from|truncate/i);});

test('Sapphire holiday weeks use St Thomas midnight offline, replace rather than stack, and expire',()=>{
  const h=localSeasonal(),w=h.window;
  w.PG_PROPERTY={locationName:'Sapphire Beach Bar',seedCatalog:'sapphire-v12'};
  const prefix=w.POURGRID_AUTH_CONTEXT.locationId;
  h.values.set('pourgrid-seasonal-profiles-'+prefix,JSON.stringify([{profile_type:'Custom',name:'Custom',percentage_multiplier:110,status:'active',is_effective:true}]));
  const original=Date.now;
  try{
    const pct=stamp=>{Date.now=()=>Date.parse(stamp+'Z');return w.PourGridSeasonal.effective().percentageMultiplier};
    assert.equal(pct('2026-12-19T03:59'),110);
    assert.equal(pct('2026-12-19T04:00'),150);
    const pinned=w.PourGridSeasonal.effective();
    assert.equal(pct('2026-12-26T03:59'),150);
    assert.equal(pct('2026-12-26T04:00'),100);
    const nye=w.PourGridSeasonal.effective(),math=api();
    assert.equal(nye.targetPlan,'sbb-events-v1');
    assert.equal(math.adjustedBuildTo(125,nye.percentageMultiplier,nye),125);
    assert.equal(math.adjustedBuildTo(125,175,nye),219); // legacy draft
    assert.equal(math.adjustedBuildTo(0,175,nye),0);
    assert.throws(()=>math.adjustedBuildTo(100,175));
    assert.throws(()=>math.adjustedBuildTo(100,175,pinned));
    assert.throws(()=>math.adjustedBuildTo(100,180,nye));
    assert.equal(pinned.percentageMultiplier,150);
    assert.equal(pct('2027-01-02T04:00'),100);
    assert.equal(w.PourGridSeasonal.effective().holidayWeek,'2027-01-02');
    assert.equal(pct('2027-01-09T04:00'),110);
    w.PG_PROPERTY.locationName='Another bar';
    assert.equal(pct('2026-12-27T12:00'),110);
    w.PG_PROPERTY.locationName='Sapphire Beach Bar';
    h.values.set('pourgrid-seasonal-holiday-2026-'+prefix,'off');
    assert.equal(pct('2026-12-27T12:00'),110);
    h.values.set('pourgrid-seasonal-profiles-'+prefix,JSON.stringify([{profile_type:'Custom',percentage_multiplier:125,status:'scheduled',start_date:'2026-12-27',end_date:'2026-12-28',is_effective:false}]));
    assert.equal(pct('2026-12-27T12:00'),125);
    assert.equal(pct('2026-12-29T04:00'),100);
  }finally{Date.now=original}
});

test('holiday comparisons subtract physical cans, preserve blanks and expire without changing drafts',()=>{
  const context={};
  vm.runInNewContext(html.slice(html.indexOf('function pgHolidayBenchmark'),html.indexOf('function pgHolidayReview')),context);
  const p=Object.freeze({name:'Carib cans',unit:'Case',orderQty:22,onHand:8*24+12});
  const cfg={mode:'caseLoose',countBasis:'units',unitsPerCase:24};
  const check=context.pgHolidayBenchmark;
  assert.match(check(p,'2026-12-19',cfg),/11 cases .* 3 cases needed/);
  assert.match(check(p,'2026-12-26',cfg),/14 cases .* 6 cases needed/);
  assert.match(check({...p,onHand:0},'2026-12-19',cfg),/11 cases needed/);
  assert.doesNotMatch(check({...p,orderQty:null},'2026-12-19',cfg),/needed/);
  assert.equal(check(p,'2026-12-19',{...cfg,unitsPerCase:12}),'');
  assert.equal(check(p,'2027-01-02',cfg),'');
  assert.match(check({name:'Bacardi Gold'},'2026-12-26'),/67.6 L/);
});

test('Sapphire event goals respect unit basis, edited floors, zero, dates and venue',()=>{
  const products=JSON.parse(html.split('var PG_V12_PRODUCTS=')[1].split(';')[0]);
  const ctx={PG_SEED_PRODUCTS:products,PG_PROPERTY:{seedCatalog:'sapphire-v12',locationName:'Sapphire Beach Bar'},
    PourGridVision:require('../pourgrid-vision.js'),pgVisionProducts:rows=>rows};
  vm.runInNewContext(html.slice(html.indexOf('var PG_EVENT_STOCK='),html.indexOf('function pgSeasonalProfileForProduct'))+
    html.slice(html.indexOf('function pgBeerComparison'),html.indexOf('function pgHolidayReview')),ctx);
  const target=(name,overrides={},week='2026-12-26')=>ctx.pgEventTarget({...products.find(p=>p.name===name),...overrides},{targetPlan:'sbb-events-v1',holidayWeek:week});
  assert.equal(target('Stoli Vodka'),180);
  assert.equal(target('Stoli Vodka',{buildTo:200}),350);
  assert.equal(target('Stoli Vodka',{buildTo:0}),null);
  assert.equal(target('Stoli Vodka',{bottleMl:750}),null);
  assert.equal(target('Bacardi Gold',{},'2026-12-19'),84);
  assert.equal(target('Aquafina 16.9oz'),75);
  assert.equal(target('Aquafina 16.9oz',{},'2027-01-02'),73);
  assert.equal(target('Stoli Vodka',{},'2027-01-02'),189);
  assert.equal(target('Suncruiser Half & Half',{visionPackaging:{mode:'nestedCase',unitsPerCase:24}}),16);
  assert.equal(target('Suncruiser Half & Half',{},'2026-12-19'),null);
  assert.equal(target('Corona cans',{visionPackaging:{mode:'caseLoose',countBasis:'units',unitsPerCase:12}}),null);
  ctx.PG_PROPERTY.locationName='Other venue';
  assert.equal(target('Stoli Vodka'),null);
});

test('party dates select the prior order weekend, never stack and stay local',()=>{
  const {values,window:w}=localSeasonal(),original=Date.now;
  w.PG_PROPERTY={locationName:'Sapphire Beach Bar',seedCatalog:'sapphire-v12'};
  const key='pourgrid-seasonal-parties-'+w.POURGRID_AUTH_CONTEXT.locationId;
  values.set(key,JSON.stringify([{date:'2027-01-04',kind:'Full Moon',pct:150},
    {date:'2027-01-18',kind:'Full Moon',pct:125},{date:'2027-01-24',kind:'Big event',pct:135}]));
  const profile=stamp=>{Date.now=()=>Date.parse(stamp+'Z');return w.PourGridSeasonal.effective()};
  try{
    assert.equal(profile('2027-01-03T12:00').targetPlan,'sbb-events-v1');
    assert.equal(profile('2027-01-16T03:59').percentageMultiplier,100);
    assert.equal(profile('2027-01-16T04:00').percentageMultiplier,135);
    assert.equal(profile('2027-01-23T03:59').percentageMultiplier,135);
    assert.equal(profile('2027-01-23T04:00').percentageMultiplier,100);
    w.PG_PROPERTY.locationName='Other';
    assert.equal(profile('2027-01-16T04:00').percentageMultiplier,100);
  }finally{Date.now=original}
});

test('Sapphire home named Main replaces 80% with 180 Stoli, but a display name alone cannot activate it',()=>{
  const h=localSeasonal(),w=h.window,now=Date.now;
  const property=w.PG_PROPERTY={seedCatalog:'sapphire-v12',locationName:'Main',organizationName:'Sapphire Beach Bar',displayName:'Sapphire Beach Bar'};
  h.values.set('pourgrid-seasonal-profiles-'+w.POURGRID_AUTH_CONTEXT.locationId,JSON.stringify([{profile_type:'Offseason',percentage_multiplier:80,status:'active'}]));
  const products=JSON.parse(html.split('var PG_V12_PRODUCTS=')[1].split(';')[0]);
  const ctx={PG_SEED_PRODUCTS:products,PG_PROPERTY:property,PourGridSeasonal:w.PourGridSeasonal,
    PourGridVision:require('../pourgrid-vision.js'),pgVisionProducts:rows=>rows};
  vm.runInNewContext(html.slice(html.indexOf('var PG_EVENT_STOCK='),html.indexOf('function pgSeasonalProfileForProduct'))+
    html.slice(html.indexOf('function pgBeerComparison'),html.indexOf('function pgHolidayReview')),ctx);
  try{
    Date.now=()=>Date.parse('2026-12-19T20:10Z');
    const profile=w.PourGridSeasonal.effective(),stoli=products.find(p=>p.name==='Stoli Vodka');
    assert.equal(profile.holidayWeek,'2026-12-19');
    assert.equal(ctx.pgEventTarget(stoli,profile),180);
    property.seedCatalog='none';
    assert.equal(w.PourGridSeasonal.effective().percentageMultiplier,80);
    property.seedCatalog='sapphire-v12';property.organizationName='Different business';
    assert.equal(w.PourGridSeasonal.effective().percentageMultiplier,80);
    assert.equal(ctx.pgEventTarget(stoli,profile),null);
  }finally{Date.now=now}
});

test('verified Green and White Tea volumes share one recipe and never stack on holiday goals',()=>{
  const products=JSON.parse(html.split('var PG_V12_PRODUCTS=')[1].split(';')[0]);
  const ctx={PG_SEED_PRODUCTS:products,PG_PROPERTY:{seedCatalog:'sapphire-v12',locationName:'Sapphire Beach Bar'},
    PourGridVision:require('../pourgrid-vision.js'),pgVisionProducts:rows=>rows};
  vm.runInNewContext(html.slice(html.indexOf('var PG_EVENT_STOCK='),html.indexOf('function pgSeasonalProfileForProduct'))+
    html.slice(html.indexOf('function pgBeerComparison'),html.indexOf('function pgHolidayReview')),ctx);
  for(const [name,oz,expected,jan] of [['Stoli Vodka',1,[180,180],189],['Peach Schnapps',1.5,[33,51],31],['Finest Call Sweet & Sour',1,[27,36],27]]){
    const demand=ctx.pgTeaShotDemand(name),p=products.find(p=>p.name===name);
    assert.equal(demand.fullMoonShots,39);
    assert.equal(demand.weeklyShots,251);
    assert.equal(demand.weeklyMl,251*oz*29.5735295625);
    for(const [i,week] of ['2026-12-19','2026-12-26','2027-01-02'].entries()){
      assert.equal(ctx.pgEventTarget(p,{targetPlan:'sbb-events-v1',holidayWeek:week}),i===2?jan:expected[i]);
    }
    const floor=Math.ceil(demand.weeklyMl/1000);
    assert.equal(ctx.pgTeaShotTarget(p,0,{buildToBasis:'units'}),floor);
    assert.equal(ctx.pgTeaShotTarget(p,100,{buildToBasis:'units'}),100);
    assert.equal(ctx.pgTeaShotTarget(p,0,{buildToBasis:'cases'}),0);
  }
  assert.equal(ctx.pgTeaShotDemand("Jameson Irish Whiskey"),null);
  assert.match(html,/Covered within target, not added again/);
});

test('NYE respects Sapphire stock overrides and keeps all three gins orderable',()=>{
 const products=JSON.parse(html.split('var PG_V12_PRODUCTS=')[1].split(';')[0]).filter(p=>p.name!=='Soca cans');
 const profile={targetPlan:'sbb-events-v1',holidayWeek:'2026-12-26'};
 const ctx={PRODUCTS:products,PG_SEED_PRODUCTS:products,PG_PROPERTY:{seedCatalog:'sapphire-v12',locationName:'Sapphire Beach Bar'},
  PourGridVision:require('../pourgrid-vision.js'),PourGridProductPersistence:{resolve:()=>null},
  PourGridSeasonal:{isSapphire:()=>true},pgDraftRecord:()=>({seasonalProfile:profile}),pgDraftTypeForProduct:p=>p.dist==='Merchants'?'merchants':'bar',
  pgIsMerchantProduct:p=>p.dist==='Merchants'};
 const section=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
 vm.runInNewContext(section('var PG_CASE_BUILD_TO_PRODUCTS=','function pgCatalogEdits')+
  section('function pgRequiresCaseBuildTo','function pgMigrateBottleBuildToUnits')+
  section('var PG_PACKAGING=','function pgCatalogPackagingEdits')+'function pgCatalogPackagingEdits(){return {}}\n'+
  section('var PG_BULK_FRUIT=','function pgCountKey')+section('function pgVisionProducts(products)','\n')+
  section('var PG_EVENT_STOCK=','function pgPersistDraft')+section('function pgBeerComparison','function pgHolidayReview'),ctx);
 const raised=p=>ctx.pgSeasonalProfileForProduct(p).itemTarget;
 for(const p of products){
  if(['Miller Lite cans','Coors Light cans'].includes(p.name)){
   assert.equal(raised(p),20);
   assert.equal(raised({...p,buildTo:23}),23);
  }else assert.ok(raised(p)>p.buildTo,p.name);
 }
 const target=name=>raised(products.find(p=>p.name===name));
 assert.equal(target('Ketel One'),18);
 assert.equal(target('Bombay Sapphire Gin'),15);
 assert.equal(target('Tanqueray Gin'),18);
 for(const [name,onHand,expected] of [['Bombay Sapphire Gin',5,10],["Hendrick's Gin",0,4],['Tanqueray Gin',0,2],['Tanqueray Gin',18,0]]){
  const p=products.find(row=>row.name===name);
  if(name==="Bombay Sapphire Gin")assert.equal(p.bottleMl,1000);
  const vp=ctx.pgVisionProducts([p])[0];
  assert.equal(ctx.PourGridVision.orderQuantity({...vp,buildTo:raised(p)},onHand,vp.visionPackaging),expected);
 }
 assert.equal(target("Hendrick's Gin"),4);
 assert.equal(target('Casamigos Blanco'),14);
 const ketel=products.find(p=>p.name==='Ketel One');
 assert.equal(ctx.pgEventTarget({...ketel,bottleMl:750},profile),null);
 assert.equal(ctx.pgEventTarget(ketel,{...profile,holidayWeek:'2027-01-02'}),9);
 // NYE stock targets with December 26 counts and existing manual adjustments.
 for(const [name,stock,onHand,adjustment,cases] of [
  ['Corona cans',40,264,0,29],['Mich Ultra cans',40,152,0,34],
  ['Miller Lite cans',20,312,1,8],['Coors Light cans',20,384,5,9],['White Claw - Black Cherry',14,156,0,8],
  ['Red Bull',15,5+8/24,0,10],['Aquafina 16.9oz',75,31,2,46],
  ['Ginger Beer 12oz can',13,1,0,12],['Stoli Blu',49,13,0,3],
  ['Peach Schnapps',51,27,0,2],['Blue Curacao',24,11,-1,1],
  ['Suncruiser Half & Half',16,9,-1,6]
 ]){
  assert.equal(target(name),stock,name);
  const vp=ctx.pgVisionProducts([products.find(row=>row.name===name)])[0];
  assert.equal(ctx.PourGridVision.orderQuantity({...vp,buildTo:stock},onHand,vp.visionPackaging)+adjustment,cases,name);
 }
 assert.equal(target("Tito's Handmade Vodka"),144);
 assert.equal(raised({name:'Custom',cat:'Vodka',buildTo:4,unit:'Bottle'}),7);
 profile.holidayWeek='2026-12-19';
 assert.equal(target('Ketel One'),undefined);
 assert.equal(target('Tanqueray Gin'),undefined);
 assert.equal(target('Bombay Sapphire Gin'),6);
});
