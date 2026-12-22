import { getLocalMeta, localRecords, mergeRemoteRecords, newRecordId, pendingRecords, removePending, saveRecordLocal, setLocalMeta } from "./successor-store.js";

const species = {
  broiler: { name: "Broilers", singular: "Broiler", count: "Birds placed", unit: "birds", target: .03, fields: [["feed_kg","Feed (kg)"],["water_l","Water intake (L)"],["deaths","Deaths"],["weight_g","Average weight (g)"],["temperature_c","Temperature (°C)"]] },
  layer: { name: "Layers", singular: "Layer", count: "Hens placed", unit: "hens", target: .03, fields: [["feed_kg","Feed (kg)"],["water_l","Water intake (L)"],["deaths","Deaths"],["trays_collected","Trays collected"],["eggs_in_trays","Eggs in full trays (auto)"],["loose_eggs","Excess eggs"],["eggs","Total eggs collected (auto)"],["rejected_eggs","Broken or rejected eggs"],["temperature_c","Temperature (°C)"]] },
  breeder: { name: "Breeders", singular: "Breeder", count: "Hens placed", unit: "birds", target: .03, fields: [["feed_kg","Feed (kg)"],["water_l","Water intake (L)"],["deaths","Deaths"],["eggs","Eggs collected"],["hatching_eggs","Hatching eggs"],["culls","Culls"]] },
  pig: { name: "Pigs", singular: "Pig", count: "Pigs placed", unit: "pigs", target: .05, fields: [["feed_kg","Feed (kg)"],["water_l","Water intake (L)"],["deaths","Deaths"],["weight_kg","Average weight (kg)"]] },
  goat: { name: "Goats", singular: "Goat", count: "Animals in herd", unit: "animals", target: .05, fields: [["feed_kg","Feed (kg)"],["water_l","Water intake (L)"],["deaths","Deaths"],["weight_kg","Average weight (kg)"],["kids_born","Kids born"],["kids_weaned","Kids weaned"]] },
  bsf: { name: "BSF", singular: "BSF batch", count: "Larvae seeded", unit: "larvae", target: .05, fields: [["substrate_kg","Substrate received (kg)"],["feed_kg","Feed consumed (kg)"],["harvest_kg","Larvae harvested (kg)"],["frass_kg","Frass produced (kg)"],["losses","Losses"],["notes","Notes"]] },
  feed_mill: { name: "Feed Mill", singular: "Production run", count: "Opening stock (kg)", unit: "kg", target: .05, fields: [["raw_material_kg","Raw materials used (kg)"],["produced_kg","Feed produced (kg)"],["dispatched_kg","Feed dispatched (kg)"],["closing_stock_kg","Closing stock (kg)"],["downtime_h","Downtime (hours)"],["notes","Notes"]] },
  oil_refinery: { name: "Oil Refinery", singular: "Production run", count: "Opening stock (L)", unit: "L", target: .05, fields: [["raw_material_kg","Oil seeds processed (kg)"],["oil_l","Oil produced (L)"],["cake_kg","Cake produced (kg)"],["dispatched_l","Oil dispatched (L)"],["closing_stock_l","Closing stock (L)"],["notes","Notes"]] },
  flour_milling: { name: "Flour Milling", singular: "Milling run", count: "Opening stock (kg)", unit: "kg", target: .05, fields: [["grain_kg","Grain milled (kg)"],["flour_kg","Flour produced (kg)"],["bran_kg","Bran produced (kg)"],["dispatched_kg","Flour dispatched (kg)"],["closing_stock_kg","Closing stock (kg)"],["notes","Notes"]] },
  warehouse: { name: "Warehouse", singular: "Stock report", count: "Opening stock (units)", unit: "units", target: .05, fields: [["received","Items received"],["issued","Items issued"],["transferred","Items transferred"],["damaged","Damaged items"],["closing_stock","Closing stock"],["notes","Notes"]] },
  coffee: { name: "Coffee", singular: "Coffee report", count: "Opening stock (kg)", unit: "kg", target: .05, fields: [["cherries_kg","Coffee cherries received (kg)"],["parchment_kg","Parchment coffee produced (kg)"],["green_kg","Green coffee produced (kg)"],["sold_kg","Coffee sold (kg)"],["closing_stock_kg","Closing stock (kg)"],["notes","Notes"]] },
  fertiliser: { name: "Fertiliser", singular: "Fertiliser report", count: "Opening stock (kg)", unit: "kg", target: .05, fields: [["inputs_kg","Inputs used (kg)"],["produced_kg","Fertiliser produced (kg)"],["packaged_kg","Fertiliser packaged (kg)"],["sold_kg","Fertiliser sold (kg)"],["closing_stock_kg","Closing stock (kg)"],["notes","Notes"]] },
  soap: { name: "Soap Production", singular: "Production run", count: "Opening stock (units)", unit: "units", target: .05, fields: [["inputs_kg","Inputs used (kg)"],["produced_units","Bars produced"],["packaged_units","Bars packaged"],["sold_units","Bars sold"],["closing_stock_units","Closing stock (bars)"],["notes","Notes"]] },
};
let records = [], units = [], farmId = null, farmName = "", user = null, role = "owner", csrfToken = "", selectedUnit = null, currentSection = "Today", page = { kind: "home" }, syncing = false, activeSectorIds = Object.keys(species), canSubmitReports = true, canViewMoney = true;
const view = document.querySelector("#view"), sheetRoot = document.querySelector("#sheetRoot"), sheetContent = document.querySelector("#sheetContent");
const activeSpecies = () => Object.entries(species).filter(([id]) => activeSectorIds.includes(id));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[c]);
const idNew = () => newRecordId();
function manualDate() { return ''; }
function setWaterEstimate(form, feedValue, waterField) {
  const water=form.querySelector(waterField);
  if(!water||water.dataset.manual==="true")return;
  water.value=feedValue===""?"":String(Number(feedValue)*2);
}
function unitRaw(id) { return records.find((r) => r.id === id && r.kind === "unit"); }
function unitRows(id, kind) { return records.filter((r) => !r.deleted && r.payload?.unit_id === id && (!kind || r.kind === kind)); }
function deriveUnits() {
  units = records.filter((r) => r.kind === "unit" && !r.deleted).map((r) => {
    const p = r.payload || {}, daily = unitRows(r.id, "daily"), ledger = unitRows(r.id, "ledger");
    const deaths = daily.reduce((n, x) => n + Number(x.payload.values?.deaths || 0), 0);
    const sold = ledger.filter((x) => x.payload.entry_type === "sale" && x.payload.quantity_unit !== "tray").reduce((n, x) => n + Number(x.payload.quantity || 0), 0);
    const count = Number(p.initial_count || 0), rate = count ? deaths / count : 0, target = species[p.species]?.target || .05;
    const cost = ledger.filter((x) => x.payload.entry_type === "cost").reduce((n, x) => n + Number(x.payload.amount || 0), 0);
    const sales = ledger.filter((x) => x.payload.entry_type === "sale").reduce((n, x) => n + Number(x.payload.amount || 0), 0);
    const sp = species[p.species] || species.broiler;
    const ageDays = p.start_date ? Math.max(1, Math.floor((Date.now() - Date.parse(p.start_date + "T00:00:00")) / 86400000) + 1) : null;
    const age = ageDays ? (p.species === "broiler" ? "Day " + ageDays : "Week " + Math.ceil(ageDays / 7)) : "Date not set";
    return { id:r.id, species:p.species, name:p.name || "Unnamed unit", start_date:p.start_date || "", initial_count:count, house:p.house || "", house_length_m:p.house_length_m || "", house_width_m:p.house_width_m || "", tray_size:Number(p.tray_size||30), tray_price:Number(p.tray_price||0),
      meta:age + " · " + (count ? count.toLocaleString() : "No count") + " " + sp.unit,
      current_count:Math.max(0,count-deaths-sold), headline:count ? Math.max(0,count-deaths-sold).toLocaleString() : "—", metric:sp.unit+" on hand",
      status:rate>target*1.8?"red":rate>target?"amber":"", daily:daily.sort((a,b)=>String(b.payload.date).localeCompare(String(a.payload.date))), deaths, cost, sales, net:sales-cost };
  });
}
function status(label) { document.querySelectorAll("[data-sync-label]").forEach((n)=>n.textContent=label); }
async function req(url, options={}) {
  const controller=new AbortController(), timeout=window.setTimeout(()=>controller.abort(),15000);
  try {
    const r=await fetch(url,{cache:"no-store",...options,signal:controller.signal});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.detail||"Could not reach the shared farm.");
    return j;
  } catch(e) {
    if(e.name==="AbortError") throw new Error("The shared farm service is taking too long to respond.");
    throw e;
  } finally { window.clearTimeout(timeout); }
}
async function saveItem(kind,payload,id=idNew()) {
  const row={id,farm_id:farmId,kind,payload,deleted:false,updated_by:user?.id||null,updated_by_name:user?.display_name||"Farm member",updated_at:new Date().toISOString()};
  await saveRecordLocal(row); records=[...records.filter((x)=>x.id!==id),row]; deriveUnits(); void syncWorkspace(); return row;
}
async function syncWorkspace() {
  if(syncing||!navigator.onLine||!farmId) return;
  syncing=true;
  try {
    if(!csrfToken) {
      const session=await req("/api/v1/auth/session");
      if(!session.authenticated) { status("Waiting to sync"); return; }
      csrfToken=session.csrf_token;
    }
    for(const op of await pendingRecords(farmId)) {
      const saved=await req("/api/v1/workspace/"+encodeURIComponent(farmId)+"/records",{method:"PUT",headers:{"Content-Type":"application/json","X-CSRF-Token":csrfToken},body:JSON.stringify(op.body)});
      await removePending(farmId,op.op_id,saved);
    }
    records=await mergeRemoteRecords(farmId,(await req("/api/v1/workspace/"+encodeURIComponent(farmId)+"/records")).items||[]);
    deriveUnits(); status((await pendingRecords(farmId)).length?"Waiting to sync":"Synced");
    if(!document.querySelector('form[data-dirty="true"]'))renderCurrent();
  } catch(e) { console.info("Shared farm sync will retry.",e); status(navigator.onLine?"Waiting to sync":"Offline"); }
  finally { syncing=false; }
}
async function initialize() {
  const cached=await getLocalMeta("farm_id");
  records=cached?await localRecords(cached):[]; deriveUnits();
  if(cached) {
    farmId=cached; farmName=await getLocalMeta("farm_name")||"My farm"; role=await getLocalMeta("farm_role")||"owner";
    activeSectorIds=await getLocalMeta("farm_sector_ids")||Object.keys(species); canSubmitReports=(await getLocalMeta("farm_can_submit_reports"))!==false; canViewMoney=(await getLocalMeta("farm_can_view_money"))!==false;
    user={id:await getLocalMeta("user_id"),display_name:await getLocalMeta("user_name")||"Farm member"};
    status(navigator.onLine?"Connecting":"Offline"); renderHome();
  }
  try {
    const session=await req("/api/v1/auth/session");
    if(!session.authenticated) { location.replace("/sign-in?next=%2Fsuccessor"); return; }
    user=session.user; csrfToken=session.csrf_token;
    const farms=(await req("/api/v1/farms")).items||[];
    const requestedFarm=new URLSearchParams(location.search).get("farm_id");
    const farm=farms.find((x)=>x.id===requestedFarm)||farms.find((x)=>x.id===cached)||farms[0];
    if(!farm) { view.innerHTML='<p class="empty-inline">No farm is linked to this account. Ask a farm owner for an invitation link.</p>'; return; }
    farmId=farm.id; farmName=farm.name; role=farm.role; activeSectorIds=role==="worker"?(farm.sector_ids||[]):(farm.sectors||Object.keys(species)); canSubmitReports=role!=="worker"||Boolean(farm.can_submit_reports); canViewMoney=role!=="worker"||Boolean(farm.can_view_money);
    document.querySelectorAll("[data-open-species]").forEach((button)=>{button.hidden=!activeSectorIds.includes(button.dataset.openSpecies);});
    const poultryEnabled=activeSectorIds.some((id)=>["broiler","breeder","layer"].includes(id));
    document.querySelector("[data-toggle-poultry]").hidden=!poultryEnabled;
    if(!poultryEnabled)document.querySelector("#poultryFields").hidden=true;
    if(role==="worker"&&!canSubmitReports)document.querySelectorAll('[data-page="add"],[data-open-add]').forEach((button)=>{button.hidden=true;});
    await Promise.all([setLocalMeta("farm_id",farm.id),setLocalMeta("farm_name",farm.name),setLocalMeta("farm_role",farm.role),setLocalMeta("farm_sector_ids",activeSectorIds),setLocalMeta("farm_can_submit_reports",canSubmitReports),setLocalMeta("farm_can_view_money",canViewMoney),setLocalMeta("user_id",user.id),setLocalMeta("user_name",user.display_name)]);
    records=await mergeRemoteRecords(farmId,(await req("/api/v1/workspace/"+encodeURIComponent(farmId)+"/records")).items||[]);
    deriveUnits(); status((await pendingRecords(farmId)).length?"Waiting to sync":"Synced");
    if(role==="worker"&&!canViewMoney) document.querySelectorAll('[data-page="money"]').forEach((n)=>n.hidden=true);
  } catch(e) {
    if(!cached) { view.innerHTML='<section class="load-error"><p class="eyebrow">CONNECTION INTERRUPTED</p><h1>Could not open the shared farm.</h1><p class="subhead">'+esc(e.message||"Check your internet connection and try again.")+' If this is your first visit, sign in once the connection is back.</p><div class="load-actions"><button class="primary-button" type="button" data-retry-load>Try again</button><a class="text-button" href="/sign-in?next=%2Fsuccessor">Go to sign in</a></div></section>'; return; }
    farmId=cached; farmName=await getLocalMeta("farm_name")||"My farm"; role=await getLocalMeta("farm_role")||"owner";
    user={id:await getLocalMeta("user_id"),display_name:await getLocalMeta("user_name")||"Farm member"}; status(navigator.onLine?"Waiting to sync":"Offline");
  }
  window.setInterval(syncWorkspace,20000);
  window.setInterval(checkVaccineReminders,60000);
  void checkVaccineReminders();
  renderHome();
}
function activateNav(which) { document.querySelectorAll(".nav-item").forEach((n)=>n.classList.toggle("active",n.dataset.page===which)); }
const speciesIcons = {
  broiler: '<path d="M6 17.5c0-3.6 2.7-6.5 6.4-6.5h3.2c2.6 0 4.4 1.5 4.4 3.7v2.1c0 2.1-1.7 3.7-4.1 3.7h-5.6c-2.5 0-4.3-1.2-4.3-3Z"/><path d="m6.4 15.1-3-2.1.8 5 2.6-1.1M11 11l-.4-2.4 2.5 1.2M13 8.6l1.1-1.5 1.4 2.2M20 15l2.5-1.6-.7 3.4-2.2-.3M12 20.4v2M17 20.4v2M17.8 13.8h.1"/>',
  layer: '<path d="M12 3.5c-3.4 4.2-6.1 7.5-6.1 11.1a6.1 6.1 0 1 0 12.2 0C18.1 11 15.4 7.7 12 3.5Z"/><path d="M9.1 15.5c.2 1.5 1.1 2.4 2.4 2.7"/>',
  breeder: '<path d="M4.5 17.5c0-3.4 2.6-6.1 6.1-6.1h3.1c2.8 0 4.7 1.5 4.7 3.8v2.1c0 2-1.7 3.4-4.1 3.4H8.6c-2.4 0-4.1-1.1-4.1-3.2Z"/><path d="m4.8 15.4-2.7-1.9.7 4.4 2.2-.9M9 11.5l-.3-2.2 2.1 1M11.1 9.2l1-1.4 1.2 1.9M18.1 15l2.4-1.4-.7 3.1-2-.2M10 20.5v1.8M15.3 20.5v1.8M18.8 6.2c1.7 0 2.8 1.2 2.8 2.8 0 1.4-1.1 2.4-2.5 2.4s-2.4-1-2.4-2.3"/>',
  pig: '<path d="M6.4 9.2 4.2 5.5c-.3-.6.2-1.2.8-1l4.3 1.7a10.5 10.5 0 0 1 5.4 0L19 4.5c.6-.2 1.1.4.8 1l-2.2 3.7a8.3 8.3 0 0 1 2.8 6.2c0 4.1-3.7 7.1-8.4 7.1s-8.4-3-8.4-7.1a8.3 8.3 0 0 1 2.8-6.2Z"/><path d="M8.5 12.3h.1M15.5 12.3h.1M9.2 16c0-1.1 1.2-1.9 2.8-1.9s2.8.8 2.8 1.9-1.2 2-2.8 2-2.8-.9-2.8-2Z"/>',
  goat: '<path d="M8.1 8.2C6.4 5.8 5 3.5 5.2 2c2.3.7 4.1 2.7 5 5.1M15.9 8.2c1.7-2.4 3.1-4.7 2.9-6.2-2.3.7-4.1 2.7-5 5.1"/><path d="M7 8.2c-2.3 1.4-3.6 4.2-3.2 7.3.5 3.7 3.7 6.6 8.2 7.3 4.5-.7 7.7-3.6 8.2-7.3.4-3.1-.9-5.9-3.2-7.3-1.5-.9-3.2-1.3-5-1.3s-3.5.4-5 1.3Z"/><path d="M8.7 12.2h.1M15.2 12.2h.1M9.1 15.5c.8 1 1.8 1.5 2.9 1.5s2.1-.5 2.9-1.5M12 17v3.3M10.5 22c.5.7 1 1 1.5 1s1-.3 1.5-1"/>'
};
function icon(id) { return '<span class="species-symbol species-'+id+'" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+(speciesIcons[id]||speciesIcons.broiler)+'</svg></span>'; }
function homeDate() {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Nairobi" }).format(new Date()).toUpperCase();
}
function homeGreeting() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Africa/Nairobi" }).format(new Date()));
  return hour >= 5 && hour < 12 ? "Good morning" : hour < 17 && hour >= 12 ? "Good afternoon" : "Good evening";
}
function farmDateKey(date=new Date()) {
  const parts=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Africa/Kampala"}).formatToParts(date);
  const value=Object.fromEntries(parts.map((part)=>[part.type,part.value]));
  return value.year+"-"+value.month+"-"+value.day;
}
function renderManagementOverview() {
  const today=farmDateKey(), month=today.slice(0,7), unitById=new Map(units.map((unit)=>[unit.id,unit]));
  const daily=records.filter((record)=>record.kind==="daily"&&!record.deleted&&unitById.has(record.payload?.unit_id));
  const ledger=records.filter((record)=>record.kind==="ledger"&&!record.deleted&&unitById.has(record.payload?.unit_id));
  const monthLedger=ledger.filter((record)=>String(record.payload.date||"").startsWith(month));
  const revenue=monthLedger.filter((record)=>record.payload.entry_type==="sale").reduce((sum,record)=>sum+Number(record.payload.amount||0),0);
  const expenses=monthLedger.filter((record)=>record.payload.entry_type==="cost").reduce((sum,record)=>sum+Number(record.payload.amount||0),0);
  const showMoney=(amount)=>canViewMoney?money(amount):"Private";
  const fields=activeSpecies().map(([id,definition])=>{
    const fieldUnits=units.filter((unit)=>unit.species===id), ids=new Set(fieldUnits.map((unit)=>unit.id));
    const fieldDaily=daily.filter((record)=>ids.has(record.payload.unit_id));
    const todayCount=fieldDaily.filter((record)=>record.payload.date===today).length;
    const latest=fieldDaily.reduce((value,record)=>String(record.payload.date||"")>value?String(record.payload.date):value,"");
    const fieldLedger=ledger.filter((record)=>ids.has(record.payload.unit_id)&&String(record.payload.date||"").startsWith(month));
    const income=fieldLedger.filter((record)=>record.payload.entry_type==="sale").reduce((sum,record)=>sum+Number(record.payload.amount||0),0);
    const cost=fieldLedger.filter((record)=>record.payload.entry_type==="cost").reduce((sum,record)=>sum+Number(record.payload.amount||0),0);
    const status=!fieldUnits.length?"Setup needed":todayCount?"Reported today":"Pending today";
    return {id,name:definition.name,units:fieldUnits.length,latest,todayCount,income,cost,status};
  });
  const tracked=fields.filter((field)=>field.units>0), submitted=tracked.filter((field)=>field.todayCount>0).length;
  const pending=tracked.length-submitted;
  return '<section class="overview-section"><div class="section-row"><div><h2>Farm overview</h2><p class="subhead">Month to date and report activity across your enabled fields.</p></div><span class="overview-date">'+today+'</span></div><div class="overview-cards"><article class="overview-card"><span>Revenue · month to date</span><strong>'+showMoney(revenue)+'</strong></article><article class="overview-card"><span>Expenses · month to date</span><strong>'+showMoney(expenses)+'</strong></article><article class="overview-card"><span>Profit · month to date</span><strong>'+showMoney(revenue-expenses)+'</strong></article><article class="overview-card"><span>Reports pending today</span><strong>'+pending+'</strong><small>'+submitted+' of '+tracked.length+' fields reported</small></article></div><div class="overview-panel"><div class="section-row"><div><h2>Field report status</h2><p class="subhead">Daily activity and month-to-date finances</p></div></div><div class="table-wrap"><table class="record-table overview-table"><thead><tr><th>Field</th><th>Units</th><th>Today’s reports</th><th>Latest report</th><th>Revenue MTD</th><th>Expenses MTD</th><th>Profit MTD</th><th>Status</th></tr></thead><tbody>'+fields.map((field)=>'<tr data-open-species="'+field.id+'" tabindex="0" role="button"><td><strong>'+esc(field.name)+'</strong></td><td>'+field.units+'</td><td>'+field.todayCount+'</td><td>'+esc(field.latest||"—")+'</td><td>'+showMoney(field.income)+'</td><td>'+showMoney(field.cost)+'</td><td>'+showMoney(field.income-field.cost)+'</td><td><span class="overview-status '+(field.status==="Pending today"?"pending":field.status==="Setup needed"?"setup":"reported")+'">'+field.status+'</span></td></tr>').join("")+'</tbody></table></div></div></section>';
}
function renderHome() {
  activateNav("home");
  view.innerHTML='<div class="page-top"><div><p class="eyebrow">'+homeDate()+'</p><h1 id="homeGreeting">'+homeGreeting()+'.</h1><p class="subhead">Your farm at a glance.</p></div><div class="home-actions">'+(role!=="worker"?'<button class="secondary-button" data-share-farm>Share farm</button>':"")+'<button class="primary-button" data-open-add>＋ Add record</button></div></div><div class="section-row"><h2>Active units</h2><span class="subhead">'+units.length+' units</span></div>'+
    (units.length?'<section class="unit-grid">'+units.map((u)=>'<article class="unit-card species-'+esc(u.species)+'" data-open-unit="'+esc(u.id)+'" tabindex="0" role="button"><div class="unit-type"><i class="species-dot"></i>'+esc(species[u.species].singular)+'<span class="status '+(u.status||"on-track")+'"><i></i>'+(u.status?"Check target":"On track")+'</span></div><h3>'+esc(u.name)+'</h3><div class="unit-meta">'+esc(u.meta)+'</div><div class="unit-metric"><strong>'+esc(u.headline)+'</strong><span>'+esc(u.metric)+'</span></div></article>').join("")+'</section>':'<div class="empty-state"><h3>No units yet</h3><p>Add your first unit to begin keeping records for the farm.</p><button class="primary-button" data-open-species="'+(activeSectorIds[0]||"broiler")+'">Set up a unit</button></div>');
  view.insertAdjacentHTML("beforeend",renderManagementOverview());
  if(role==="worker"&&!canSubmitReports)view.querySelectorAll("[data-open-add]").forEach((button)=>button.hidden=true);
}
function renderSpecies(id) {
  if(!activeSectorIds.includes(id))return renderHome();
  const s=species[id]; if(!s)return renderHome(); activateNav("home"); const rows=units.filter((u)=>u.species===id);
  view.innerHTML='<div class="breadcrumb"><button data-page="home">Home</button><span>›</span>'+s.name+'</div><div class="page-top"><div class="species-heading">'+icon(id)+'<div><p class="eyebrow">SECTOR</p><h1>'+s.name+'</h1></div></div>'+(role!=="worker"?'<button class="primary-button" data-new-unit="'+id+'">＋ New '+s.singular.toLowerCase()+'</button>':'')+'</div><div class="section-row"><h2>Units</h2><span class="subhead">'+rows.length+' active</span></div><div class="unit-list">'+(rows.length?rows.map((u)=>'<button class="unit-row" data-open-unit="'+u.id+'"><span><span class="unit-row-name">'+esc(u.name)+'</span><span class="unit-row-meta">'+esc(u.meta)+'</span></span><span class="unit-row-metric">'+esc(u.headline)+'<small>'+esc(u.metric)+'</small></span><span class="arrow">›</span></button>').join(""):'<div class="empty-inline">No units have been set up in this sector yet.</div>')+'</div>';
}
function money(v) { return "UGX "+Number(v||0).toLocaleString(undefined,{maximumFractionDigits:0}); }
function renderUnit(id) {
  const u=units.find((x)=>x.id===id); if(!u)return renderHome(); selectedUnit=id; const s=species[u.species]; activateNav("home");
  const sections=["Today","Records","Medical Log","Money","Report"];
  if(role==="worker"&&!canSubmitReports)sections.splice(0,1);
  if(role==="worker"&&!canViewMoney)sections.splice(sections.indexOf("Money"),1);
  if(!sections.includes(currentSection))currentSection=sections[0];
  view.innerHTML='<div class="breadcrumb"><button data-page="home">Home</button><span>›</span><button data-open-species="'+u.species+'">'+s.name+'</button><span>›</span>'+esc(u.name)+'</div><div class="unit-title-row"><div class="unit-title-main">'+icon(u.species)+'<div><p class="eyebrow">'+s.singular.toUpperCase()+' · '+esc(u.meta)+'</p><h1>'+esc(u.name)+'</h1></div></div>'+(role!=="worker"?'<button class="icon-button gear-button" data-open-setup="'+u.id+'" aria-label="Unit setup">⚙</button>':"")+'</div><div class="unit-summary"><div class="summary-metric"><strong>'+esc(u.headline)+'</strong><span>'+esc(u.metric)+'</span></div><div class="summary-metric"><strong>'+u.daily.length+'</strong><span>Daily records</span></div><div class="summary-metric"><strong class="status '+(u.status||"on-track")+'"><i></i>'+(u.status?"Check target":"On track")+'</strong><span>Mortality status</span></div></div><nav class="section-tabs">'+sections.map((x)=>'<button class="'+(currentSection===x?"active":"")+'" data-section="'+x+'"'+(role==="worker"&&x==="Money"?' disabled aria-disabled="true" title="Money is available to owners only"':"")+'>'+x+'</button>').join("")+'</nav><div class="section-content">'+renderSection(u,s)+'</div>';
}
const healthCatalog={
  broiler:[
    ["Vaccines",["Newcastle Disease vaccine","Newcastle IB vaccine","IBD / Gumboro vaccine"]],
    ["Antibiotics · veterinarian diagnosis and label required",["Oxytetracycline","Trimethoprim","Sulfatrim","Sulfadiazine","Vetoxy","Collie AM","Erythromycin","Neomycin"]],
    ["Supportive supplements",["Aminovit","Vitalyte","Aliseryl WS","Vitapoultry","Oligo vitamin","Gumbo stop"]],
    ["Coccidiosis products · label and feed plan required",["Amprolium","Toltrazuril","Yazuril","Salinomycin"]]
  ],
  layer:[
    ["Vaccines · local plan required",["Newcastle Disease vaccine","Newcastle IB vaccine","IBD / Gumboro vaccine","Infectious bronchitis vaccine","Fowl pox vaccine"]],
    ["Supportive supplements · verify product label",["Aminovit","Vitalyte","Aliseryl WS","Vitapoultry","Oligo vitamin","Gumbo stop"]]
  ],
  breeder:[
    ["Vaccines · breeder plan and maternal antibody goals",["Newcastle Disease vaccine","Newcastle IB vaccine","IBD / Gumboro vaccine","Infectious bronchitis vaccine","Fowl pox vaccine","Fowl cholera vaccine"]],
    ["Supportive supplements · verify product label",["Aminovit","Vitalyte","Aliseryl WS","Vitapoultry","Oligo vitamin","Gumbo stop"]]
  ],
  pig:[["Veterinarian entered products",[]]],goat:[["Veterinarian entered products",[]]]
};
const broilerVaccinePlan=[{day:1,name:"Newcastle Disease"},{day:7,name:"Newcastle IB"},{day:14,name:"Infectious Bursal Disease (Gumboro 1)"},{day:21,name:"Infectious Bursal Disease (Gumboro 2)"},{day:28,name:"Newcastle Disease"}];
function medicalSuggestionsFor(u){return (healthCatalog[u.species]||[]).flatMap(([,items])=>items);}
function medicalSuggestionHtml(u,query){return (healthCatalog[u.species]||[]).map(([group,items])=>{const matches=items.filter((x)=>x.toLowerCase().includes(query));return matches.length?'<div class="medical-suggestion-group">'+esc(group)+'</div>'+matches.map((x)=>'<button type="button" data-med-suggestion="'+esc(x)+'">'+esc(x)+'</button>').join(""):"";}).join("");}
function nairobiDate(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
function shiftDate(iso,days){const d=new Date(iso+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
function vaccinePlanHtml(u,rows){
  if(u.species!=="broiler"||!u.start_date)return "";
  const today=nairobiDate();
  const items=broilerVaccinePlan.filter((x)=>!rows.some((r)=>Number(r.payload.plan_day)===x.day)).map((x)=>{const date=shiftDate(u.start_date,x.day-1),remind=shiftDate(date,-1),until=Math.floor((Date.parse(date+"T00:00:00")-Date.parse(today+"T00:00:00"))/86400000),label=until<0?"Overdue · Day "+x.day:until===0?"Due today · Day "+x.day:until===1?"Due tomorrow · Day "+x.day:"Day "+x.day+" · "+date;return '<div class="vaccine-plan-row"><span><strong>'+esc(x.name)+'</strong><small>'+esc(label)+'</small></span><button type="button" class="text-button" data-plan-vaccine="'+x.day+'" data-plan-date="'+date+'" data-plan-name="'+esc(x.name)+'">Add to log</button></div>';}).join("");
  return '<section class="vaccine-plan"><div class="vaccine-plan-title"><div><p class="eyebrow">BROILER VACCINATION PLAN</p><h3>Planned reminders</h3><p class="subhead">Based on the schedule you supplied. Confirm dates, vaccine strain and route with your poultry veterinarian.</p></div><button class="secondary-button" type="button" data-enable-reminders>Enable browser reminders</button></div>'+ (items||'<p class="empty-inline">All listed vaccine days are logged.</p>')+'</section>';
}
async function checkVaccineReminders(){
  if(!units.length)return;
  const today=nairobiDate();
  for(const u of units){if(u.species!=="broiler"||!u.start_date)continue;for(const dose of broilerVaccinePlan){if(unitRows(u.id,"medical").some((r)=>Number(r.payload.plan_day)===dose.day))continue;const remind=shiftDate(shiftDate(u.start_date,dose.day-1),-1);if(remind!==today||!("Notification"in window)||Notification.permission!=="granted")continue;const key="saagi-vax-reminder:"+u.id+":"+dose.day;try{if(localStorage.getItem(key)==="sent")continue;const msg=u.name+" · Day "+dose.day+" tomorrow: "+dose.name+". Confirm product and route with your veterinarian.",reg=await navigator.serviceWorker.ready;await reg.showNotification("Poultry vaccine reminder",{body:msg,tag:key});localStorage.setItem(key,"sent");}catch(error){console.info("Browser reminder unavailable",error);}}
  }
}
function renderMedicalLog(u) {
  const rows=unitRows(u.id,"medical").sort((a,b)=>String(b.payload.date).localeCompare(String(a.payload.date)));
  const dayNo=(date)=>{if(!u.start_date||!date)return "—";const n=Math.floor((Date.parse(date+"T00:00:00")-Date.parse(u.start_date+"T00:00:00"))/86400000)+1;return n>0?String(n):"—";};
  const saved=rows.map((r)=>'<tr><td>'+esc(r.payload.date||"—")+'</td><td>'+dayNo(r.payload.date)+'</td><td>'+esc(r.payload.product||"—")+'</td><td>'+esc(r.payload.dosage||"—")+'</td><td>'+esc(r.payload.route||"—")+'</td><td>'+esc(r.payload.reason||"—")+'</td><td>'+esc(r.payload.withdrawal_days??"—")+'</td></tr>').join("");
  return vaccinePlanHtml(u,rows)+'<div class="medical-heading"><div><h2>Medication Log · '+esc(species[u.species]?.name||u.species)+'</h2><p class="subhead">Optional. Record vaccinations and medication given during this unit. Suggestions are filtered for this production type. Verify product label, prescribed rate, route and withdrawal period before use.</p></div><button class="primary-button" type="button" data-med-add>＋ Add row</button></div><form id="medicalLogForm"><div class="table-wrap medical-table-wrap"><table class="record-table medical-table"><thead><tr><th>Date</th><th>Day no</th><th>Drug / vaccine</th><th>Dose rate</th><th>Basis</th><th>Basis quantity</th><th>Calculated amount</th><th>Dosage / notes</th><th>Route</th><th>Reason</th><th>Withdrawal days</th><th></th></tr></thead><tbody id="medicalDraftRows"></tbody></table></div><div class="medical-actions"><button class="primary-button" type="submit">Save medical log</button><span class="form-message" id="medicalMessage" role="status"></span></div></form><div class="medical-saved"><div class="table-wrap"><table class="record-table medical-table"><thead><tr><th>Date</th><th>Day no</th><th>Drug / vaccine</th><th>Calculated amount</th><th>Dosage / notes</th><th>Route</th><th>Reason</th><th>Withdrawal days</th></tr></thead><tbody>'+rows.map((r)=>'<tr><td>'+esc(r.payload.date||"—")+'</td><td>'+dayNo(r.payload.date)+'</td><td>'+esc(r.payload.product||"—")+'</td><td>'+esc(r.payload.calculated_amount||"—")+'</td><td>'+esc(r.payload.dosage||"—")+'</td><td>'+esc(r.payload.route||"—")+'</td><td>'+esc(r.payload.reason||"—")+'</td><td>'+esc(r.payload.withdrawal_days??"—")+'</td></tr>').join('')+'</tbody></table></div>'+(rows.length?"":'<p class="empty-inline">No medication or vaccination entries yet.</p>')+'</div><div class="medical-instructions"><strong>Instructions</strong><p>Enter the veterinarian or product-label rate. The calculator scales it using the bird count, total liveweight, water volume, or feed amount. Confirm the result against the product label.</p></div>';
}
function addMedicalDraftRow(plan=null) {
  const body=document.querySelector("#medicalDraftRows");if(!body)return;
  const u=units.find((x)=>x.id===selectedUnit),tr=document.createElement("tr");tr.className="medical-draft";tr.dataset.planDay=plan?.day||"";tr.dataset.planDate=plan?.date||"";tr.innerHTML='<td><input type="date" name="date" required aria-label="Date" value="'+esc(plan?.date||"")+'"></td><td class="medical-day">—</td><td class="medical-product"><input name="product" maxlength="160" autocomplete="off" required placeholder="Type drug or vaccine" value="'+esc(plan?.name||"")+'"><div class="medical-suggestions" hidden></div></td><td><input name="dose_rate" type="number" min="0" step="any" aria-label="Dose rate" placeholder="Rate" value="'+(plan?"1":"")+'"></td><td><select name="dose_basis" aria-label="Rate basis"><option value="bird">per bird</option><option value="100birds">per 100 birds</option><option value="kg_liveweight">per kg liveweight</option><option value="litre_water">per litre water</option><option value="kg_feed">per kg feed</option></select></td><td><input name="basis_quantity" type="number" min="0" step="any" aria-label="Basis quantity" placeholder="Quantity"></td><td class="medical-calculated">— <input name="rate_unit" maxlength="24" placeholder="g / mL / doses" aria-label="Calculated amount unit"></td><td><input name="dosage" maxlength="160" placeholder="Instructions / notes"></td><td><input name="route" maxlength="80" placeholder="Water, spray, eye drop"></td><td><input name="reason" maxlength="160" placeholder="Purpose"></td><td><input name="withdrawal_days" type="number" min="0" step="1" placeholder="Days"></td><td><button class="icon-button medical-remove" type="button" data-med-remove aria-label="Remove row">×</button></td>';body.append(tr);if(plan){tr.querySelector('[name="rate_unit"]').value="doses";tr.querySelector('[name="dosage"]').value="1 labeled dose per bird; verify product instructions";}setMedicalBasisQuantity(tr);updateMedicalCalculation(tr);updateMedicalDay(tr);
}
function updateMedicalDay(row){const u=units.find((x)=>x.id===selectedUnit),date=row.querySelector('[name="date"]')?.value,cell=row.querySelector('.medical-day');if(!cell)return;if(!u?.start_date||!date){cell.textContent="—";return;}const n=Math.floor((Date.parse(date+"T00:00:00")-Date.parse(u.start_date+"T00:00:00"))/86400000)+1;cell.textContent=n>0?String(n):"—";}
function setMedicalBasisQuantity(row){const basis=row.querySelector('[name="dose_basis"]')?.value,u=units.find((x)=>x.id===selectedUnit),values=u?.daily?.[0]?.payload.values||{},birds=u?.current_count||0,weightKg=Number(values.weight_kg||Number(values.weight_g||0)/1000);const qty=basis==="bird"?birds:basis==="100birds"?birds/100:basis==="kg_liveweight"?birds*weightKg:basis==="litre_water"?Number(values.water_l||0):Number(values.feed_kg||0);row.querySelector('[name="basis_quantity"]').value=qty?String(Number(qty.toFixed(3))):"";}
function updateMedicalCalculation(row){const rate=Number(row.querySelector('[name="dose_rate"]')?.value),qty=Number(row.querySelector('[name="basis_quantity"]')?.value),unit=row.querySelector('[name="rate_unit"]')?.value.trim();const output=row.querySelector('.medical-calculated');if(!output)return;const amount=rate*qty;output.firstChild.textContent=Number.isFinite(amount)&&rate>0&&qty>0?amount.toLocaleString(undefined,{maximumFractionDigits:3})+(unit?' '+unit:''):'— ';}
function renderSection(u,s) {
  if(currentSection==="Today")return '<div class="today-entry"><form class="entry-form" id="dailyForm" data-tray-size="'+u.tray_size+'"><div class="field"><label>Date</label><input name="date" type="date" value="'+manualDate()+'" required></div>'+s.fields.map(([k,l])=>{const computed=u.species==="layer"&&(k==="eggs"||k==="eggs_in_trays");return '<div class="field '+(k==="notes"?"wide":"")+'"><label>'+l+'</label>'+(k==="notes"?'<textarea name="'+k+'" rows="3" maxlength="500"></textarea>':'<input name="'+k+'" type="number" min="0" step="'+(computed||k==="trays_collected"||k==="loose_eggs"?"1":"0.01")+'" '+(computed?'value="0" readonly class="calculated-eggs"':'')+'>')+'</div>';}).join("")+'<div class="field wide"><label>General note · optional</label><input name="notes_general" maxlength="500"></div><div class="wide"><button class="primary-button" type="submit">Save report</button></div></form><aside class="entry-side"><strong>'+(u.species==="layer"?"Layer egg calculation":"Daily sector report")+'</strong><p>'+(u.species==="layer"?'Eggs in full trays = trays collected × '+u.tray_size+'. Total eggs = eggs in full trays + excess eggs.':"Record the figures for this sector. Leave fields blank when they do not apply.")+'</p></aside></div>';
  if(currentSection==="Records") { const rows=u.daily; return '<div class="section-row"><h2>Records</h2><button class="text-button" data-open-add>＋ Quick add</button></div><div class="record-filter-row"><label>Show</label><select id="recordFilter"><option value="all">All records</option><option value="daily">Daily entries</option><option value="event">Health and life events</option></select></div><div class="table-wrap"><table class="record-table"><thead><tr><th>Date</th><th>Type</th><th>Values</th><th>Updated by</th></tr></thead><tbody>'+rows.map((r)=>'<tr data-record-kind="'+r.kind+'"><td>'+esc(r.payload.date)+'</td><td>'+esc(r.payload.record_type||"Daily record")+'</td><td>'+esc(Object.entries(r.payload.values||{}).filter(([,v])=>v!=="").map(([k,v])=>k.replaceAll("_"," ")+": "+v).join(" · "))+'</td><td>'+esc(r.updated_by_name||"Farm member")+'</td></tr>').join("")+'</tbody></table></div>'+(rows.length?"":'<p class="empty-inline">No records yet.</p>'); }
  if(currentSection==="Medical Log") return renderMedicalLog(u);
  if(currentSection==="Money") { const led=unitRows(u.id,"ledger"); return '<div class="money-grid"><div class="money-stat"><strong>'+money(u.cost)+'</strong><span>Costs to date</span></div><div class="money-stat"><strong>'+money(u.sales)+'</strong><span>Sales to date</span></div><div class="money-stat"><strong>'+money(u.net)+'</strong><span>Net position</span></div></div><div class="section-row money-heading"><h2>Costs and sales</h2><button class="text-button" data-open-add>＋ Add cost or sale</button></div><div class="table-wrap"><table class="record-table"><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Quantity sold</th><th>Price per unit</th><th>Amount</th><th>Updated by</th></tr></thead><tbody>'+led.map((r)=>'<tr><td>'+esc(r.payload.date)+'</td><td>'+esc(r.payload.entry_type)+'</td><td>'+esc(r.payload.category)+'</td><td>'+((r.payload.entry_type==="sale"&&Number(r.payload.quantity||0))?Number(r.payload.quantity)+" "+(r.payload.quantity_unit==="tray"?"trays":"units"):"—")+'</td><td>'+((r.payload.entry_type==="sale"&&r.payload.rate!==null&&r.payload.rate!==undefined)?money(r.payload.rate):"—")+'</td><td>'+money(r.payload.amount)+'</td><td>'+esc(r.updated_by_name||"Farm member")+'</td></tr>').join("")+'</tbody></table></div>'; }
  return '<div class="section-row"><div><h2>Farm activity</h2><p class="subhead">Daily records · '+u.daily.length+'</p></div></div><div class="report-line"><svg class="trend-chart" viewBox="0 0 350 180" role="img" aria-label="Daily records trend"><line class="target-line" x1="0" y1="62" x2="350" y2="62"></line><polyline class="trend-line" points="'+u.daily.slice(0,7).map((r,i)=>Math.round(i*350/6)+","+Math.max(45,150-Number(r.payload.values?.deaths||0)*15)).join(" ")+'"></polyline></svg></div>';
}
function renderGlobal(which) {
  activateNav(which); const ledger=records.filter((r)=>r.kind==="ledger"&&!r.deleted), costs=ledger.filter((r)=>r.payload.entry_type==="cost").reduce((n,r)=>n+Number(r.payload.amount||0),0), sales=ledger.filter((r)=>r.payload.entry_type==="sale").reduce((n,r)=>n+Number(r.payload.amount||0),0), isMoney=which==="money";
  if(!isMoney){
    const daily=records.filter((r)=>r.kind==="daily"&&!r.deleted).map((r)=>{const u=units.find((x)=>x.id===r.payload.unit_id);return {r,u};}).filter((x)=>x.u).sort((a,b)=>String(b.r.payload.date).localeCompare(String(a.r.payload.date)));
    const totals=daily.reduce((t,{r})=>{const v=r.payload.values||{};t.feed+=Number(v.feed_kg||0);t.water+=Number(v.water_l||0);t.deaths+=Number(v.deaths||0);t.eggs+=Number(v.eggs||0);return t;},{feed:0,water:0,deaths:0,eggs:0});
    const fmt=(n)=>Number(n).toLocaleString(undefined,{maximumFractionDigits:2});
    view.innerHTML='<div class="page-top"><div><p class="eyebrow">'+esc(farmName)+'</p><h1>Combined daily report</h1><p class="subhead">Daily records from every production unit, in one view.</p></div></div><div class="money-grid"><div class="money-stat"><strong id="combinedCount">'+daily.length+'</strong><span>Daily entries</span></div><div class="money-stat"><strong id="combinedFeed">'+fmt(totals.feed)+' kg</strong><span>Feed recorded</span></div><div class="money-stat"><strong id="combinedWater">'+fmt(totals.water)+' L</strong><span>Water recorded</span></div><div class="money-stat"><strong id="combinedDeaths">'+fmt(totals.deaths)+'</strong><span>Deaths recorded</span></div><div class="money-stat"><strong id="combinedEggs">'+fmt(totals.eggs)+'</strong><span>Eggs recorded</span></div></div><div class="section-row global-heading"><h2>Daily records across units</h2></div><div class="record-filter-row"><label for="combinedSpecies">Sector</label><select id="combinedSpecies"><option value="all">All sectors</option>'+activeSpecies().map(([id,s])=>'<option value="'+id+'">'+esc(s.name)+'</option>').join('')+'</select><label for="combinedFrom">From</label><input id="combinedFrom" type="date"><label for="combinedTo">To</label><input id="combinedTo" type="date"></div><div class="table-wrap"><table class="record-table"><thead><tr><th>Date</th><th>Species</th><th>Unit / field</th><th>Feed (kg)</th><th>Water (L)</th><th>Deaths</th><th>Eggs</th><th>Weight</th><th>Notes</th></tr></thead><tbody id="combinedDailyRows">'+daily.map(({r,u})=>{const v=r.payload.values||{}, weight=v.weight_g!==undefined&&v.weight_g!==""?fmt(v.weight_g)+' g':v.weight_kg!==undefined&&v.weight_kg!==""?fmt(v.weight_kg)+' kg':'—';return '<tr data-species="'+esc(u.species)+'" data-date="'+esc(r.payload.date)+'" data-feed="'+Number(v.feed_kg||0)+'" data-water="'+Number(v.water_l||0)+'" data-deaths="'+Number(v.deaths||0)+'" data-eggs="'+Number(v.eggs||0)+'"><td>'+esc(r.payload.date||'—')+'</td><td>'+esc(species[u.species]?.name||u.species)+'</td><td>'+esc(u.name)+'</td><td>'+fmt(v.feed_kg||0)+'</td><td>'+fmt(v.water_l||0)+'</td><td>'+fmt(v.deaths||0)+'</td><td>'+fmt(v.eggs||0)+'</td><td>'+weight+'</td><td>'+esc(r.payload.notes||r.payload.note||'—')+'</td></tr>';}).join('')+'</tbody></table></div>'+(daily.length?'':'<p class="empty-inline">No daily records have been saved yet.</p>');
    const medical=records.filter((r)=>r.kind==="medical"&&!r.deleted).map((r)=>({r,u:units.find((x)=>x.id===r.payload.unit_id)})).filter((x)=>x.u).sort((a,b)=>String(b.r.payload.date).localeCompare(String(a.r.payload.date)));
    view.insertAdjacentHTML('beforeend','<div class="section-row global-heading"><h2>Medication and vaccination records</h2></div><div class="table-wrap"><table class="record-table"><thead><tr><th>Date</th><th>Species</th><th>Unit / field</th><th>Drug / vaccine</th><th>Dosage</th><th>Route</th><th>Reason</th><th>Withdrawal days</th></tr></thead><tbody id="combinedMedicalRows">'+medical.map(({r,u})=>'<tr data-species="'+esc(u.species)+'" data-date="'+esc(r.payload.date)+'"><td>'+esc(r.payload.date||'—')+'</td><td>'+esc(species[u.species]?.name||u.species)+'</td><td>'+esc(u.name)+'</td><td>'+esc(r.payload.product||'—')+'</td><td>'+esc(r.payload.dosage||'—')+'</td><td>'+esc(r.payload.route||'—')+'</td><td>'+esc(r.payload.reason||'—')+'</td><td>'+esc(r.payload.withdrawal_days??'—')+'</td></tr>').join('')+'</tbody></table></div>'+(medical.length?'':'<p class="empty-inline">No medical log entries have been saved yet.</p>'));
    const filter=()=>{const sp=document.querySelector('#combinedSpecies')?.value||'all',from=document.querySelector('#combinedFrom')?.value||'',to=document.querySelector('#combinedTo')?.value||'';let count=0,feed=0,water=0,deaths=0,eggs=0;document.querySelectorAll('#combinedDailyRows tr,#combinedMedicalRows tr').forEach((row)=>{const d=row.dataset.date,visible=!(sp!=='all'&&row.dataset.species!==sp)&&!(from&&d<from)&&!(to&&d>to);row.hidden=!visible;if(row.closest('#combinedDailyRows')&&visible){count++;feed+=Number(row.dataset.feed);water+=Number(row.dataset.water);deaths+=Number(row.dataset.deaths);eggs+=Number(row.dataset.eggs);}});document.querySelector('#combinedCount').textContent=count;document.querySelector('#combinedFeed').textContent=fmt(feed)+' kg';document.querySelector('#combinedWater').textContent=fmt(water)+' L';document.querySelector('#combinedDeaths').textContent=fmt(deaths);document.querySelector('#combinedEggs').textContent=fmt(eggs);};
    ['#combinedSpecies','#combinedFrom','#combinedTo'].forEach((sel)=>document.querySelector(sel)?.addEventListener('input',filter));
    return;
  }
  view.innerHTML='<div class="page-top"><div><p class="eyebrow">'+esc(farmName)+'</p><h1>Money</h1><p class="subhead">Shared farm records</p></div></div><div class="money-grid"><div class="money-stat"><strong>'+money(costs)+'</strong><span>Total costs</span></div><div class="money-stat"><strong>'+money(sales)+'</strong><span>Total sales</span></div><div class="money-stat"><strong>'+money(sales-costs)+'</strong><span>Net</span></div></div><div class="section-row global-heading"><h2>Units</h2></div><div class="unit-list">'+units.map((u)=>'<button class="unit-row" data-open-species="'+u.species+'"><span><span class="unit-row-name">'+esc(u.name)+'</span><span class="unit-row-meta">'+species[u.species].name+'</span></span><span class="unit-row-metric">'+money(u.net)+'</span><span class="arrow">›</span></button>').join("")+'</div>';
  const saleRows=ledger.filter((record)=>record.payload.entry_type==="sale").sort((a,b)=>String(b.payload.date).localeCompare(String(a.payload.date)));
  view.insertAdjacentHTML("beforeend",'<div class="section-row global-heading"><h2>Revenue records</h2></div><div class="table-wrap"><table class="record-table"><thead><tr><th>Date</th><th>Field</th><th>Unit</th><th>Quantity sold</th><th>Price per unit</th><th>Revenue</th></tr></thead><tbody>'+saleRows.map((record)=>{const unit=units.find((item)=>item.id===record.payload.unit_id),quantity=Number(record.payload.quantity||0),unitName=record.payload.quantity_unit==="tray"?"trays":"units";return '<tr><td>'+esc(record.payload.date||"—")+'</td><td>'+esc(unit?species[unit.species]?.name||unit.species:"Unknown field")+'</td><td>'+esc(unit?.name||"—")+'</td><td>'+quantity+(quantity?" "+unitName:"")+'</td><td>'+((record.payload.rate!==null&&record.payload.rate!==undefined)?money(record.payload.rate):"—")+'</td><td>'+money(record.payload.amount)+'</td></tr>';}).join("")+'</tbody></table></div>'+(saleRows.length?"":'<p class="empty-inline">No revenue records have been saved yet.</p>'));
}
function renderCurrent() { if(page.kind==="home")renderHome(); else if(page.kind==="species")renderSpecies(page.value); else if(page.kind==="unit")renderUnit(page.value); else renderGlobal(page.kind); }
function showPage(kind,value=null) { page={kind,value}; renderCurrent(); window.scrollTo({top:0,behavior:"smooth"}); }
function openSheet(title,content) { sheetContent.innerHTML="<h2 id=\"sheetTitle\">"+title+"</h2>"+content; sheetRoot.hidden=false; document.body.style.overflow="hidden"; }
function closeSheet() { sheetRoot.hidden=true; document.body.style.overflow=""; }
function addSheet() {
  if(role==="worker"&&!canSubmitReports){openSheet("Report access required",'<p class="subhead">Your farm owner has not enabled report submission for your account.</p>');return;}
  if(!units.length){openSheet("Create a unit first",'<p class="subhead">Choose a sector, then set up a unit before adding records.</p><div class="species-picker">'+activeSpecies().map(([id,s])=>'<button type="button" class="species-'+id+'" data-select-species="'+id+'">'+icon(id)+'<span>'+s.name+'</span></button>').join("")+'</div>');return;}
  openSheet("Add a record",'<form class="sheet-form" id="quickEntryForm"><div class="field"><label>Unit</label><select id="quickUnit">'+units.map((u)=>'<option value="'+u.id+'" '+(u.id===selectedUnit?"selected":"")+'>'+species[u.species].name+' · '+esc(u.name)+'</option>').join("")+'</select></div><div class="field"><label>Record type</label><select id="quickKind"><option value="daily">Daily figures</option><option value="event">Health / life event</option><option value="cost">Cost</option><option value="sale">Sale</option></select></div><div class="field"><label>Date</label><input id="quickDate" type="date" value="'+manualDate()+'" required></div><div class="field" id="quickAmountField"><label id="quickAmountLabel">Feed (kg)</label><input id="quickAmount" type="number" min="0" step="0.01"></div><div id="quickSaleFields" hidden><div class="field"><label id="quickSaleQuantityLabel">Quantity sold</label><input id="quickSaleQuantity" type="number" min="0" step="0.01"></div><div class="field"><label id="quickSaleRateLabel">Price per unit (UGX)</label><input id="quickSaleRate" type="number" min="0" step="1"></div><p class="sale-total">Sale total: <strong id="quickSaleTotal">UGX 0</strong></p></div><div class="field" id="quickWaterField"><label>Water intake (L)</label><input id="quickWater" type="number" min="0" step="0.01"></div><div class="field"><label>Category / event</label><input id="quickCategory" maxlength="120"></div><div class="field wide"><label>Note · optional</label><input id="quickNote" maxlength="500"></div><p class="form-message" id="quickEntryMessage" role="status"></p><div class="sheet-actions"><button class="primary-button" type="submit">Save entry</button><button class="secondary-button" type="button" data-close-sheet>Cancel</button></div></form>');
  updateQuickEntryFields();
}
function updateQuickEntryFields() {
  const kind=document.querySelector("#quickKind"),unitSelect=document.querySelector("#quickUnit"); if(!kind||!unitSelect)return;
  const sale=kind.value==="sale",daily=kind.value==="daily",unit=units.find((item)=>item.id===unitSelect.value),layer=unit?.species==="layer";
  document.querySelector("#quickAmountField").hidden=sale;
  document.querySelector("#quickWaterField").hidden=!daily;
  document.querySelector("#quickSaleFields").hidden=!sale;
  const amountLabel=document.querySelector("#quickAmountLabel");
  amountLabel.textContent=daily?"Feed (kg)":kind.value==="cost"?"Cost amount (UGX)":"Amount / count";
  document.querySelector("#quickSaleQuantityLabel").textContent=layer?"Trays sold":"Quantity sold";
  document.querySelector("#quickSaleRateLabel").textContent=layer?"Price per tray (UGX)":"Price per unit (UGX)";
  const rate=document.querySelector("#quickSaleRate"); if(sale&&layer&&rate.value==="")rate.value=Number(unit.tray_price||0);
  updateSaleTotal();
}
function updateSaleTotal() {
  const quantity=Number(document.querySelector("#quickSaleQuantity")?.value||0),rate=Number(document.querySelector("#quickSaleRate")?.value||0),total=document.querySelector("#quickSaleTotal");
  if(total)total.textContent=money(quantity*rate);
}
function updateLayerEggTotal(form) {
  const traySize=Number(form?.dataset.traySize||0),trays=Number(form?.querySelector('[name="trays_collected"]')?.value||0),loose=Number(form?.querySelector('[name="loose_eggs"]')?.value||0),inTrays=form?.querySelector('[name="eggs_in_trays"]'),total=form?.querySelector('[name="eggs"]');
  if(traySize){const trayEggs=trays*traySize;if(inTrays)inTrays.value=trayEggs;if(total)total.value=trayEggs+loose;}
}
function traySettingsHtml(payload={}) { return '<div class="layer-settings"><h3>Tray and sales standard</h3><div class="field"><label>Eggs per tray</label><input id="traySize" type="number" min="1" step="1" value="'+Number(payload.tray_size||30)+'" required></div><div class="field"><label>Price per tray (UGX)</label><input id="trayPrice" type="number" min="0" step="1" value="'+Number(payload.tray_price||0)+'" required></div></div>'; }
function setupSheet(id) {
  const u=units.find((x)=>x.id===id); if(!u)return;
  openSheet("Unit setup",'<form class="sheet-form" id="setupForm"><div class="field"><label>Unit name</label><input id="setupName" value="'+esc(u.name)+'" required></div><div class="field"><label>Start date</label><input id="setupDate" type="date" value="'+esc(u.start_date)+'" required></div><div class="field"><label>'+species[u.species].count+'</label><input id="setupCount" type="number" min="0" value="'+u.initial_count+'"></div><div class="field"><label>House / pen / pasture</label><input id="setupHouse" value="'+esc(u.house)+'"></div><div class="field"><label>House length (m) · optional</label><input id="setupLength" type="number" min="0" step=".1" value="'+esc(u.house_length_m)+'"></div><div class="field"><label>House width (m) · optional</label><input id="setupWidth" type="number" min="0" step=".1" value="'+esc(u.house_width_m)+'"></div>'+(u.species==="layer"?traySettingsHtml(u):"")+'<div class="sheet-actions"><button class="primary-button" type="submit">Save setup</button><button class="secondary-button" type="button" data-close-sheet>Cancel</button></div></form>');
}
function newUnitSheet(speciesId) {
  const s=species[speciesId];
  openSheet("New "+s.singular.toLowerCase(),'<form class="sheet-form" id="newUnitForm" data-species="'+speciesId+'"><div class="field"><label>Unit name</label><input id="newUnitName" required></div><div class="field"><label>Start date</label><input id="newUnitStart" type="date" value="'+manualDate()+'" required></div><div class="field"><label>'+s.count+'</label><input id="newUnitCount" type="number" min="0"></div><div class="field"><label>House / pen / pasture</label><input id="newUnitHouse"></div><div class="field"><label>House length (m) · optional</label><input id="newUnitLength" type="number" min="0" step=".1"></div><div class="field"><label>House width (m) · optional</label><input id="newUnitWidth" type="number" min="0" step=".1"></div>'+(speciesId==="layer"?traySettingsHtml():"")+'<div class="sheet-actions"><button class="primary-button" type="submit">Create unit</button><button class="secondary-button" type="button" data-close-sheet>Cancel</button></div></form>');
}
async function shareSheet() { openSheet("Invite a farm member",'<p class="subhead">Choose which sectors this worker can access and whether they can submit daily reports or view money.</p><fieldset class="sector-choices"><legend>Sector access</legend>'+activeSpecies().map(([id,s])=>'<label><input type="checkbox" name="inviteSector" value="'+id+'" checked> '+esc(s.name)+'</label>').join("")+'</fieldset><label class="permission-choice"><input type="checkbox" id="inviteCanSubmit" checked> Can submit reports</label><label class="permission-choice"><input type="checkbox" id="inviteCanViewMoney"> Can view money</label><button class="primary-button" id="createInvite">Create invite link</button><p id="inviteMessage" class="form-message"></p>'); }
document.addEventListener("click",async(e)=>{
  const t=e.target.closest("button,[data-open-species],[data-open-unit]"); if(!t)return;
  if(t.matches("[data-toggle-poultry]")){const group=document.querySelector("#poultryFields"),expanded=t.getAttribute("aria-expanded")==="true";group.hidden=expanded;t.setAttribute("aria-expanded",String(!expanded));return;}
  if(t.matches("[data-med-add]")){addMedicalDraftRow();return;}
  if(t.matches("[data-plan-vaccine]")){addMedicalDraftRow({day:Number(t.dataset.planVaccine),date:t.dataset.planDate,name:t.dataset.planName});return;}
  if(t.matches("[data-enable-reminders]")){if(!("Notification"in window)){t.textContent="Browser notifications unavailable";return;}const permission=await Notification.requestPermission();t.textContent=permission==="granted"?"Reminders enabled":permission==="denied"?"Notifications blocked":"Allow reminders in browser settings";void checkVaccineReminders();return;}
  if(t.matches("[data-med-remove]")){t.closest("tr")?.remove();return;}
  if(t.matches("[data-med-suggestion]")){const input=t.closest(".medical-suggestions")?.parentElement.querySelector('input[name="product"]');if(input){input.value=t.dataset.medSuggestion;input.dispatchEvent(new Event("input",{bubbles:true}));}t.closest(".medical-suggestions").hidden=true;return;}
  if(t.matches("[data-retry-load]")){t.disabled=true;t.textContent="Reconnecting…";return initialize();}
  if(t.matches("[data-close-sheet]"))return closeSheet();
  if(t.dataset.selectSpecies){const id=t.dataset.selectSpecies;closeSheet();return showPage("species",id);}
  if(t.dataset.page){ if(t.dataset.page==="add")return addSheet(); return showPage(t.dataset.page); }
  if(t.dataset.openSpecies)return showPage("species",t.dataset.openSpecies);
  if(t.dataset.openUnit){currentSection="Today";return showPage("unit",t.dataset.openUnit);}
  if(t.dataset.section){currentSection=t.dataset.section;return renderUnit(selectedUnit);}
  if(t.matches("[data-open-add]"))return addSheet();
  if(t.dataset.newUnit)return newUnitSheet(t.dataset.newUnit);
  if(t.dataset.openSetup)return setupSheet(t.dataset.openSetup);
  if(t.matches("[data-share-farm]"))return shareSheet();
  if(t.matches("#createInvite")) { try { const sector_ids=[...document.querySelectorAll('[name="inviteSector"]:checked')].map((n)=>n.value); if(!sector_ids.length)throw new Error("Choose at least one sector."); const r=await req("/api/v1/farms/"+farmId+"/invite",{method:"POST",headers:{"Content-Type":"application/json","X-CSRF-Token":csrfToken},body:JSON.stringify({sector_ids,can_submit_reports:document.querySelector("#inviteCanSubmit").checked,can_view_money:document.querySelector("#inviteCanViewMoney").checked})}); document.querySelector("#inviteMessage").innerHTML='<input class="invite-link" readonly value="'+esc(r.invite_url)+'"><button class="text-button" id="copyInvite">Copy link</button>'; } catch(err){document.querySelector("#inviteMessage").textContent=err.message;} }
  if(t.matches("#copyInvite")) { await navigator.clipboard?.writeText(document.querySelector(".invite-link").value); t.textContent="Copied"; }
});
document.addEventListener("keydown",(e)=>{if(e.key==="Escape"&&!sheetRoot.hidden)closeSheet(); if((e.key==="Enter"||e.key===" ")&&e.target.matches(".unit-card")){e.preventDefault();currentSection="Today";showPage("unit",e.target.dataset.openUnit);} if((e.key==="Enter"||e.key===" ")&&e.target.matches('[data-open-species][role="button"]')){e.preventDefault();showPage("species",e.target.dataset.openSpecies);}});
document.addEventListener("input",(e)=>{
  const form=e.target.closest("form"); if(form)form.dataset.dirty="true";
  if(e.target.matches('#dailyForm [name="trays_collected"], #dailyForm [name="loose_eggs"]'))updateLayerEggTotal(e.target.form);
  if(e.target.matches('#dailyForm [name="water_l"], #quickWater')){e.target.dataset.manual="true";return;}
  if(e.target.matches('#dailyForm [name="feed_kg"]'))setWaterEstimate(e.target.form,e.target.value,'[name="water_l"]');
  if(e.target.id==="quickAmount"&&document.querySelector("#quickKind")?.value==="daily")setWaterEstimate(e.target.form,e.target.value,"#quickWater");
  if(e.target.matches("#quickSaleQuantity,#quickSaleRate"))updateSaleTotal();
  if(e.target.matches("#medicalLogForm input[name='product']")){const box=e.target.parentElement.querySelector(".medical-suggestions"),q=e.target.value.trim().toLowerCase(),u=units.find((x)=>x.id===selectedUnit);box.innerHTML=q?medicalSuggestionHtml(u||{},q):"";box.hidden=!box.innerHTML;}
  if(e.target.closest(".medical-draft")&&e.target.name!=="product"&&e.target.name!=="date")updateMedicalCalculation(e.target.closest(".medical-draft"));
  if(e.target.matches("#medicalLogForm input[name='date']"))updateMedicalDay(e.target.closest(".medical-draft"));
});
document.addEventListener("change",(e)=>{
  if(e.target.form)e.target.form.dataset.dirty="true";
  if(e.target.id==="recordFilter")document.querySelectorAll("tr[data-record-kind]").forEach((r)=>r.hidden=e.target.value!=="all"&&r.dataset.recordKind!==e.target.value);
  if(e.target.id==="quickKind")updateQuickEntryFields();
  if(e.target.id==="quickUnit"){const rate=document.querySelector("#quickSaleRate");if(rate)rate.value="";updateQuickEntryFields();}
  if(e.target.matches("#medicalLogForm select[name='dose_basis']")){const row=e.target.closest(".medical-draft");setMedicalBasisQuantity(row);updateMedicalCalculation(row);}
});
document.addEventListener("submit",async(e)=>{
  if(e.target.id==="medicalLogForm"){e.preventDefault();const drafts=[...e.target.querySelectorAll(".medical-draft")];for(const row of drafts){const date=row.querySelector('[name="date"]').value,product=row.querySelector('[name="product"]').value.trim();if(!date||!product)continue;const amount=row.querySelector('.medical-calculated').firstChild.textContent.trim();await saveItem("medical",{unit_id:selectedUnit,date,product,dosage:row.querySelector('[name="dosage"]').value.trim(),dose_rate:row.querySelector('[name="dose_rate"]').value===""?"":Number(row.querySelector('[name="dose_rate"]').value),dose_basis:row.querySelector('[name="dose_basis"]').value,basis_quantity:row.querySelector('[name="basis_quantity"]').value===""?"":Number(row.querySelector('[name="basis_quantity"]').value),rate_unit:row.querySelector('[name="rate_unit"]').value.trim(),calculated_amount:amount==="—"?"":amount,plan_day:row.dataset.planDay||"",route:row.querySelector('[name="route"]').value.trim(),reason:row.querySelector('[name="reason"]').value.trim(),withdrawal_days:row.querySelector('[name="withdrawal_days"]').value===""?"":Number(row.querySelector('[name="withdrawal_days"]').value)});}currentSection="Medical Log";renderUnit(selectedUnit);return;}
  if(e.target.id==="dailyForm"){e.preventDefault();const values=Object.fromEntries(new FormData(e.target).entries()),date=values.date,notes=values.notes;delete values.date;delete values.notes;await saveItem("daily",{unit_id:selectedUnit,date,values,notes});currentSection="Records";renderUnit(selectedUnit);return;}
  if(e.target.id==="quickEntryForm"){e.preventDefault();const uid=document.querySelector("#quickUnit").value,k=document.querySelector("#quickKind").value,date=document.querySelector("#quickDate").value,amount=document.querySelector("#quickAmount").value,water=document.querySelector("#quickWater").value,category=document.querySelector("#quickCategory").value,note=document.querySelector("#quickNote").value,unit=units.find((item)=>item.id===uid),quantity=Number(document.querySelector("#quickSaleQuantity").value||0),rate=Number(document.querySelector("#quickSaleRate").value||0);if(k==="sale"&&(!quantity||!rate)){document.querySelector("#quickEntryMessage").textContent="Enter the quantity sold and price to calculate the sale total.";return;}const kind=k==="cost"||k==="sale"?"ledger":k;const p=kind==="ledger"?{unit_id:uid,date,entry_type:k,amount:k==="sale"?quantity*rate:Number(amount||0),quantity:k==="sale"?quantity:0,quantity_unit:k==="sale"&&unit?.species==="layer"?"tray":"unit",rate:k==="sale"?rate:null,category,note}:{unit_id:uid,date,record_type:category||k,event_type:k==="event"?category:"",values:k==="daily"?{feed_kg:amount,water_l:water}: {},note,value:amount};await saveItem(kind,p);selectedUnit=uid;closeSheet();if(page.kind==="unit"){currentSection=kind==="ledger"?"Money":"Records";renderUnit(uid);}else showPage("home");return;}
  if(e.target.id==="setupForm"){e.preventDefault();const u=unitRaw(selectedUnit);await saveItem("unit",{...u.payload,name:document.querySelector("#setupName").value.trim(),start_date:document.querySelector("#setupDate").value,initial_count:Number(document.querySelector("#setupCount").value||0),house:document.querySelector("#setupHouse").value.trim(),house_length_m:document.querySelector("#setupLength").value,house_width_m:document.querySelector("#setupWidth").value,...(u.payload.species==="layer"?{tray_size:Number(document.querySelector("#traySize").value||30),tray_price:Number(document.querySelector("#trayPrice").value||0)}:{})},selectedUnit);closeSheet();renderUnit(selectedUnit);return;}
  if(e.target.id==="newUnitForm"){e.preventDefault();const sp=e.target.dataset.species,id=idNew();await saveItem("unit",{species:sp,name:document.querySelector("#newUnitName").value.trim(),start_date:document.querySelector("#newUnitStart").value,initial_count:Number(document.querySelector("#newUnitCount").value||0),house:document.querySelector("#newUnitHouse").value.trim(),house_length_m:document.querySelector("#newUnitLength").value,house_width_m:document.querySelector("#newUnitWidth").value,...(sp==="layer"?{tray_size:Number(document.querySelector("#traySize").value||30),tray_price:Number(document.querySelector("#trayPrice").value||0)}:{})},id);closeSheet();showPage("species",sp);}
});
function toggleTheme(){const n=document.documentElement.dataset.theme==="light"?"dark":"light";document.documentElement.dataset.theme=n;try{localStorage.setItem("saagi-theme",n);}catch{}}
window.setInterval(()=>{const heading=document.querySelector("#homeGreeting");if(heading)heading.textContent=homeGreeting()+".";},60000);
document.querySelectorAll("#themeToggle,#mobileThemeToggle").forEach((b)=>b.addEventListener("click",toggleTheme));
try{const saved=localStorage.getItem("saagi-theme");if(saved==="light"||saved==="dark")document.documentElement.dataset.theme=saved;}catch{}
sheetRoot.addEventListener("click",(e)=>{if(e.target.matches(".sheet-scrim"))closeSheet();});
window.addEventListener("online",()=>void syncWorkspace()); window.addEventListener("offline",()=>status("Offline")); document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")void syncWorkspace();});
document.querySelectorAll("[data-logout]").forEach((button)=>button.addEventListener("click",async()=>{try{await fetch("/api/v1/auth/logout",{method:"POST",headers:{"X-CSRF-Token":csrfToken}});}catch{}location.assign("/sign-in");}));
if("serviceWorker"in navigator)navigator.serviceWorker.register("/sw.js").catch(()=>{});
initialize().then(()=>{const name=document.querySelector("#accountName");if(name)name.textContent=user?.display_name||"Farm member";if(farmId&&csrfToken)void syncWorkspace();}).catch((e)=>{view.innerHTML="<p class=\"empty-inline\">"+esc(e.message)+"</p>";});
