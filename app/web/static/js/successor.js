const species = {
  broiler: { name: "Broilers", singular: "Broiler", color: "broiler", group: "Poultry", measure: "live weight", kpi: "FCR", target: "1.70" },
  layer: { name: "Layers", singular: "Layer", color: "layer", group: "Poultry", measure: "hen-day", kpi: "Hen-day", target: "85%" },
  breeder: { name: "Breeders", singular: "Breeder", color: "breeder", group: "Poultry", measure: "hatch eggs", kpi: "Hatch eggs", target: "80%" },
  pig: { name: "Pigs", singular: "Pig", color: "pig", group: "Livestock", measure: "live weight", kpi: "Average weight", target: "62 kg" },
  goat: { name: "Goats", singular: "Goat", color: "goat", group: "Livestock", measure: "kids weaned", kpi: "Kids weaned", target: "—" },
};

// Illustrative Phase 1 content only. Entries become persistent in Phase 2.
const units = [
  { id: "b1", species: "broiler", name: "House 1 · Batch 08", meta: "Day 24 · 480 birds", headline: "1.68", metric: "FCR to date", status: "green", date: "2026-11-30", daily: [{ date: "30 Nov", feed: "72 kg", deaths: "2", weight: "1,120 g" }, { date: "29 Nov", feed: "70 kg", deaths: "1", weight: "1,080 g" }], costs: "UGX 2,480,000", sales: "UGX 0", net: "UGX −2,480,000" },
  { id: "l1", species: "layer", name: "Layer house A", meta: "Week 38 · 860 hens", headline: "87.2%", metric: "Hen-day today", status: "green", date: "2026-11-30", daily: [{ date: "30 Nov", eggs: "750", feed: "104 kg", deaths: "0" }, { date: "29 Nov", eggs: "748", feed: "104 kg", deaths: "1" }], costs: "UGX 1,140,000", sales: "UGX 1,660,000", net: "UGX 520,000" },
  { id: "br1", species: "breeder", name: "Parent stock 02", meta: "Week 29 · 620 hens", headline: "79.4%", metric: "Hatch eggs", status: "amber", date: "2026-11-30", daily: [{ date: "30 Nov", eggs: "508", "hatch eggs": "492", deaths: "1" }, { date: "29 Nov", eggs: "510", "hatch eggs": "495", deaths: "0" }], costs: "UGX 870,000", sales: "UGX 240,000", net: "UGX −630,000" },
  { id: "p1", species: "pig", name: "Growers · Pen 3", meta: "Week 10 · 18 pigs", headline: "32.4 kg", metric: "Average weight", status: "green", date: "2026-11-30", daily: [{ date: "30 Nov", feed: "24 kg", deaths: "0", weight: "32.4 kg" }, { date: "23 Nov", feed: "23 kg", deaths: "0", weight: "30.8 kg" }], costs: "UGX 680,000", sales: "UGX 0", net: "UGX −680,000" },
  { id: "g1", species: "goat", name: "East pasture herd", meta: "12 does · 2 bucks", headline: "14", metric: "Kids weaned", status: "green", date: "2026-11-30", daily: [{ date: "30 Nov", event: "Weaning", count: "3 kids", note: "Doe G-14" }, { date: "12 Nov", event: "Kidding", count: "2 kids", note: "Doe G-09" }], costs: "UGX 190,000", sales: "UGX 410,000", net: "UGX 220,000" },
];

const view = document.querySelector("#view");
const sheetRoot = document.querySelector("#sheetRoot");
const sheetContent = document.querySelector("#sheetContent");
let page = { kind: "home" };
let currentSection = "Today";
let selectedSpecies = "broiler";
let selectedUnit = "b1";
let selectedAddType = "feed";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const unit = (id) => units.find((item) => item.id === id);
const speciesTile = (id) => `<span class="species-symbol species-${id}" aria-hidden="true"></span>`;
const speciesClass = (id) => `species-${id}`;

function activateNav(which) {
  document.querySelectorAll(".nav-item").forEach((node) => node.classList.toggle("active", node.dataset.page === which));
}

function renderHome() {
  activateNav("home");
  view.innerHTML = `
    <div class="page-top"><div><p class="eyebrow">TUESDAY, 1 DECEMBER</p><h1>Good morning.</h1><p class="subhead">Your farm at a glance.</p></div><button class="primary-button" data-open-add><span>＋</span> Add record</button></div>
    <div class="section-row"><h2>Active units</h2><span class="subhead">${units.length} units</span></div>
    <section class="unit-grid" aria-label="Active units">${units.map((item) => {
      const spec = species[item.species];
      return `<article class="unit-card ${speciesClass(item.species)}" data-open-species="${esc(item.species)}" tabindex="0" role="button" aria-label="Browse ${spec.name} units">
        <div class="unit-type"><i class="species-dot"></i>${spec.singular}<span class="status ${esc(item.status)}"><i></i>${item.status === "amber" ? "Check target" : "On track"}</span></div>
        <h3>${esc(item.name)}</h3><div class="unit-meta">${esc(item.meta)}</div>
        <div class="unit-metric"><strong>${esc(item.headline)}</strong><span>${esc(item.metric)}</span></div>
      </article>`;
    }).join("")}</section>
    <section class="species-section"><div class="section-row"><h2>Browse by species</h2><span class="subhead">5 production types</span></div>
      <div class="species-grid">${Object.entries(species).map(([id, spec]) => `<button class="species-tile ${speciesClass(id)}" data-open-species="${id}">${speciesTile(id)}<strong>${spec.name}</strong><small>${spec.group}</small></button>`).join("")}</div>
    </section>
    <p class="sample-note">Sample workspace for Phase 1 · records shown here are illustrative and reset when the page reloads.</p>`;
}

function renderSpecies(id) {
  const spec = species[id];
  if (!spec) return renderHome();
  activateNav("home");
  const found = units.filter((item) => item.species === id);
  view.innerHTML = `<div class="breadcrumb"><button data-page="home">Home</button><span>›</span><span>${spec.name}</span></div>
    <div class="page-top"><div class="species-heading">${speciesTile(id)}<div><p class="eyebrow">SPECIES</p><h1>${spec.name}</h1></div></div><button class="primary-button" data-new-unit="${id}"><span>＋</span> New ${spec.singular.toLowerCase()}</button></div>
    <div class="section-row"><h2>${id === "goat" ? "Herds" : id === "pig" ? "Batches and pens" : "Units"}</h2><span class="subhead">${found.length} active</span></div>
    <div class="unit-list">${found.length ? found.map((item) => `<button class="unit-row" data-open-unit="${esc(item.id)}"><span><span class="unit-row-name">${esc(item.name)}</span><span class="unit-row-meta">${esc(item.meta)}</span></span><span class="unit-row-metric">${esc(item.headline)}<small>${esc(item.metric)}</small></span><span class="arrow">›</span></button>`).join("") : `<div class="empty-inline">No units yet. Add your first ${spec.singular.toLowerCase()} unit.</div>`}</div>
    <p class="sample-note">Sample workspace for Phase 1 · records shown here are illustrative and reset when the page reloads.</p>`;
}

function renderUnit(id) {
  const data = unit(id);
  if (!data) return renderHome();
  selectedUnit = id;
  const spec = species[data.species];
  activateNav("home");
  view.innerHTML = `<div class="breadcrumb"><button data-page="home">Home</button><span>›</span><button data-open-species="${data.species}">${spec.name}</button><span>›</span><span>${esc(data.name)}</span></div>
    <div class="unit-title-row"><div class="unit-title-main">${speciesTile(data.species)}<div><p class="eyebrow">${spec.singular.toUpperCase()} · ${esc(data.meta)}</p><h1>${esc(data.name)}</h1></div></div><button class="icon-button gear-button" data-open-setup="${esc(data.id)}" aria-label="Unit setup">⚙</button></div>
    <div class="unit-summary"><div class="summary-metric"><strong>${esc(data.headline)}</strong><span>${esc(data.metric)}</span></div><div class="summary-metric"><strong>${esc(data.meta.split("·")[0].trim())}</strong><span>Current cycle</span></div><div class="summary-metric"><strong class="status ${esc(data.status)}"><i></i>${data.status === "amber" ? "Review" : "On track"}</strong><span>Against target</span></div></div>
    <nav class="section-tabs" aria-label="Unit sections">${["Today", "Records", "Money", "Report"].map((section) => `<button class="${section === currentSection ? "active" : ""}" data-section="${section}">${section}</button>`).join("")}</nav>
    <div class="section-content">${renderUnitSection(data, spec)}</div>
    <p class="sample-note">Phase 1 sample screen · entries reset when the page reloads.</p>`;
}

function renderUnitSection(data, spec) {
  if (currentSection === "Today") return `<div class="today-entry"><form class="entry-form" id="dailyForm">
      <div class="field"><label for="entryDate">Date</label><input id="entryDate" type="date" value="2026-12-01" required></div>
      <div class="field"><label for="entryFeed">Feed (kg)</label><input id="entryFeed" type="number" min="0" step="0.1" placeholder="0"></div>
      <div class="field"><label for="entryDeaths">Deaths</label><input id="entryDeaths" type="number" min="0" step="1" placeholder="0"></div>
      <div class="field"><label for="entryMeasure">${spec.measure[0].toUpperCase() + spec.measure.slice(1)}</label><input id="entryMeasure" type="number" min="0" step="0.1" placeholder="Add measurement"></div>
      <div class="field wide"><label for="entryNote">Note <span class="subhead">· optional</span></label><input id="entryNote" type="text" placeholder="Anything to remember"></div>
      <div class="wide"><button class="primary-button" type="submit">Save day</button></div>
    </form><aside class="entry-side"><strong>Quick daily record</strong><p>Enter the date and today’s numbers. Optional details can be added later. This is sample UI for Phase 1; saved entries are not persistent yet.</p></aside></div>`;
  if (currentSection === "Records") return `<div class="section-row"><h2>Recent records</h2><button class="text-button" data-open-add>＋ Quick add</button></div><div class="table-wrap"><table class="record-table"><thead><tr><th>Date</th><th>${spec.measure[0].toUpperCase() + spec.measure.slice(1)}</th><th>Feed / event</th><th>Deaths</th></tr></thead><tbody>${data.daily.map((row) => `<tr><td>${esc(row.date)}</td><td>${esc(row.weight || row.eggs || row.count || row.event || "—")}</td><td>${esc(row.feed || row["hatch eggs"] || row.note || "—")}</td><td>${esc(row.deaths || "—")}</td></tr>`).join("")}</tbody></table></div><p class="subhead records-hint">Feed program · Health · Vaccines and medication are available as record filters.</p>`;
  if (currentSection === "Money") return `<div class="money-grid"><div class="money-stat"><strong>${esc(data.costs)}</strong><span>Costs to date</span></div><div class="money-stat"><strong>${esc(data.sales)}</strong><span>Sales to date</span></div><div class="money-stat"><strong>${esc(data.net)}</strong><span>Net position</span></div></div><div class="section-row money-heading"><h2>Recent money entries</h2><button class="text-button" data-open-add>＋ Add cost or sale</button></div><div class="table-wrap"><table class="record-table"><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Amount</th></tr></thead><tbody><tr><td>30 Nov</td><td>Cost</td><td>Feed</td><td>${esc(data.costs)}</td></tr><tr><td>29 Nov</td><td>Sale</td><td>Produce</td><td>${esc(data.sales)}</td></tr></tbody></table></div>`;
  return `<div class="section-row"><div><h2>${spec.kpi} trend</h2><p class="subhead report-subhead">Last 7 records · illustrative</p></div><span class="status ${esc(data.status)}"><i></i>Target ${esc(spec.target)}</span></div><div class="report-line"><svg class="trend-chart" role="img" aria-label="Illustrative line chart showing the last seven records and the target" viewBox="0 0 350 180" preserveAspectRatio="none"><line class="target-line" x1="0" y1="62" x2="350" y2="62"></line><polyline class="trend-line" points="0,126 58,111 116,116 174,88 232,97 290,63 350,52"></polyline><circle class="trend-point" cx="350" cy="52" r="4"></circle></svg></div><div class="chart-legend"><span><i></i>${spec.kpi}</span><span><i class="target-swatch"></i>Target</span></div>`;
}

function renderGlobal(pageName) {
  activateNav(pageName);
  const title = pageName === "money" ? "Money" : "Reports";
  const isMoney = pageName === "money";
  view.innerHTML = `<div class="page-top"><div><p class="eyebrow">ALL SPECIES</p><h1>${title}</h1><p class="subhead">${isMoney ? "Costs, sales and net position across your active units." : "A clear summary of farm performance."}</p></div>${isMoney ? "" : `<button class="primary-button" data-open-add><span>＋</span> Add record</button>`}</div>
    <div class="money-grid">${isMoney ? `<div class="money-stat"><strong>UGX 5,360,000</strong><span>Total costs · sample</span></div><div class="money-stat"><strong>UGX 2,310,000</strong><span>Total sales · sample</span></div><div class="money-stat"><strong>UGX −3,050,000</strong><span>Net · sample</span></div>` : `<div class="money-stat"><strong>5</strong><span>Active unit types</span></div><div class="money-stat"><strong>30 Nov</strong><span>Latest sample entry</span></div><div class="money-stat"><strong>3 / 5</strong><span>Units on track · sample</span></div>`}</div>
    <div class="section-row global-heading"><h2>${isMoney ? "Unit breakdown" : "Unit summaries"}</h2></div><div class="unit-list">${units.map((item) => `<button class="unit-row" data-open-species="${esc(item.species)}"><span><span class="unit-row-name">${esc(item.name)}</span><span class="unit-row-meta">${species[item.species].name}</span></span><span class="unit-row-metric">${esc(isMoney ? item.net : item.headline)}<small>${isMoney ? "Net position" : item.metric}</small></span><span class="arrow">›</span></button>`).join("")}</div><p class="sample-note">Illustrative sample totals for Phase 1.</p>`;
}

function showPage(kind, value) {
  page = { kind, value };
  if (kind === "home") renderHome();
  else if (kind === "species") renderSpecies(value);
  else if (kind === "unit") renderUnit(value);
  else renderGlobal(kind);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function closeSheet() { sheetRoot.hidden = true; document.body.style.overflow = ""; }
function openSheet(title, content) {
  sheetContent.innerHTML = `<h2 id="sheetTitle">${title}</h2>${content}`;
  sheetRoot.hidden = false;
  document.body.style.overflow = "hidden";
  const first = sheetContent.querySelector("input, select, button");
  setTimeout(() => first?.focus(), 30);
}

function openAddSheet(preferredSpecies = null) {
  selectedAddType = "feed";
  const active = unit(selectedUnit) || units[0];
  selectedSpecies = preferredSpecies || active.species;
  openSheet("Add a record", `<form class="sheet-form" id="quickEntryForm">
    <div class="species-picker">${Object.entries(species).map(([id, spec]) => `<button type="button" data-pick-species="${id}" class="${id === selectedSpecies ? "selected" : ""}">${spec.name}</button>`).join("")}</div>
    <div class="field"><label for="quickUnit">Unit</label><select id="quickUnit">${units.filter((item) => item.species === selectedSpecies).map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("")}</select></div>
    <div class="field"><label for="quickKind">Record type</label><select id="quickKind"><option value="feed">Feed</option><option value="deaths">Deaths</option><option value="eggs">Eggs</option><option value="weight">Weight</option><option value="sale">Sale</option><option value="cost">Cost</option><option value="health">Health event</option></select></div>
    <div class="field"><label for="quickDate">Date</label><input id="quickDate" type="date" value="2026-12-01" required></div>
    <div class="field"><label for="quickValue">Value</label><input id="quickValue" type="number" min="0" step="0.1" placeholder="Enter amount" required></div>
    <p class="sheet-hint">Quick entry keeps the essential fields up front. You can add details in the unit record.</p>
    <div class="sheet-actions"><button class="primary-button" type="submit">Save entry</button><button class="secondary-button" type="button" data-close-sheet>Cancel</button></div>
  </form>`);
}

function openSetupSheet(id) {
  const data = unit(id);
  if (!data) return;
  const spec = species[data.species];
  openSheet("Unit setup", `<form class="sheet-form" id="setupForm"><div class="field"><label for="setupName">Unit name</label><input id="setupName" value="${esc(data.name)}" required></div><div class="field"><label for="setupDate">Start date</label><input id="setupDate" type="date" value="${esc(data.date)}" required></div><div class="field"><label for="setupCount">${data.species === "goat" ? "Animals in herd" : "Starting animals"}</label><input id="setupCount" type="number" min="1" step="1" value="${esc((data.meta.match(/[\d,]+/) || [""])[0].replace(",", ""))}"></div><p class="sheet-hint">${spec.singular} setup fields will be generated from species configuration in a later phase.</p><div class="sheet-actions"><button class="primary-button" type="submit">Save setup</button><button class="secondary-button" type="button" data-close-sheet>Cancel</button></div></form>`);
}

document.addEventListener("click", (event) => {
  const target = event.target.closest("button, [data-open-unit], [data-open-species]");
  if (!target) return;
  if (target.matches("[data-close-sheet]")) return closeSheet();
  if (target.matches("[data-page]")) {
    if (target.dataset.page === "add") return openAddSheet();
    return showPage(target.dataset.page);
  }
  if (target.matches("[data-open-species]")) return showPage("species", target.dataset.openSpecies);
  if (target.matches("[data-open-unit]")) { currentSection = "Today"; return showPage("unit", target.dataset.openUnit); }
  if (target.matches("[data-section]")) { currentSection = target.dataset.section; return renderUnit(selectedUnit); }
  if (target.matches("[data-open-add]")) return openAddSheet();
  if (target.matches("[data-new-unit]")) return openNewUnitSheet(target.dataset.newUnit);
  if (target.matches("[data-open-setup]")) return openSetupSheet(target.dataset.openSetup);
  if (target.matches("[data-pick-species]")) {
    openAddSheet(target.dataset.pickSpecies);
    return;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !sheetRoot.hidden) closeSheet();
  if ((event.key === "Enter" || event.key === " ") && event.target.matches(".unit-card")) { event.preventDefault(); showPage("species", event.target.dataset.openSpecies); }
});

document.addEventListener("change", (event) => {
  if (event.target.id !== "quickUnit") return;
  selectedUnit = event.target.value;
});

function openNewUnitSheet(speciesId) {
  selectedSpecies = speciesId;
  const spec = species[speciesId];
  openSheet(`New ${spec.singular.toLowerCase()} unit`, `<form class="sheet-form" id="newUnitForm"><div class="field"><label for="newUnitName">Unit name</label><input id="newUnitName" placeholder="e.g. ${spec.name} group 1" required></div><div class="field"><label for="newUnitStart">Start date</label><input id="newUnitStart" type="date" value="2026-12-01" required></div><div class="field"><label for="newUnitCount">Starting animals</label><input id="newUnitCount" type="number" min="1" step="1" placeholder="Enter count"></div><p class="sheet-hint">Phase 1 creates a temporary sample unit. IndexedDB storage arrives in a later phase.</p><div class="sheet-actions"><button class="primary-button" type="submit">Create unit</button><button class="secondary-button" type="button" data-close-sheet>Cancel</button></div></form>`);
}

document.addEventListener("submit", (event) => {
  if (event.target.id === "dailyForm") {
    event.preventDefault();
    const data = unit(selectedUnit);
    const date = new Date(document.querySelector("#entryDate").value + "T00:00:00").toLocaleDateString(undefined, { day: "2-digit", month: "short" });
    data.daily.unshift({ date, feed: document.querySelector("#entryFeed").value ? `${document.querySelector("#entryFeed").value} kg` : "—", deaths: document.querySelector("#entryDeaths").value || "0", weight: document.querySelector("#entryMeasure").value || "—", eggs: document.querySelector("#entryMeasure").value || "—", note: document.querySelector("#entryNote").value || "" });
    currentSection = "Records";
    renderUnit(selectedUnit);
    return;
  }
  if (event.target.id === "quickEntryForm") {
    event.preventDefault();
    const recordUnit = unit(document.querySelector("#quickUnit").value);
    const kind = document.querySelector("#quickKind").value;
    if (recordUnit) recordUnit.daily.unshift({ date: new Date(document.querySelector("#quickDate").value + "T00:00:00").toLocaleDateString(undefined, { day: "2-digit", month: "short" }), feed: kind === "feed" ? `${document.querySelector("#quickValue").value} kg` : "", note: `New ${kind} entry`, deaths: kind === "deaths" ? document.querySelector("#quickValue").value : "—" });
    selectedUnit = recordUnit?.id || selectedUnit;
    closeSheet();
    if (page.kind === "unit") renderUnit(selectedUnit); else renderHome();
    return;
  }
  if (event.target.id === "setupForm") {
    event.preventDefault();
    const data = unit(selectedUnit);
    data.name = document.querySelector("#setupName").value.trim() || data.name;
    data.date = document.querySelector("#setupDate").value;
    closeSheet(); renderUnit(selectedUnit); return;
  }
  if (event.target.id === "newUnitForm") {
    event.preventDefault();
    const id = `${selectedSpecies}-${Date.now()}`;
    const count = document.querySelector("#newUnitCount").value;
    units.push({ id, species: selectedSpecies, name: document.querySelector("#newUnitName").value.trim(), meta: `${count || "New"} animals · Just started`, headline: "—", metric: species[selectedSpecies].kpi, status: "green", date: document.querySelector("#newUnitStart").value, daily: [], costs: "UGX 0", sales: "UGX 0", net: "UGX 0" });
    closeSheet(); showPage("species", selectedSpecies);
  }
});

function toggleTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { sessionStorage.setItem("saagi-successor-theme", next); } catch {}
}
document.querySelectorAll("#themeToggle, #mobileThemeToggle").forEach((button) => button.addEventListener("click", toggleTheme));
try { const saved = sessionStorage.getItem("saagi-successor-theme"); if (saved === "dark") document.documentElement.dataset.theme = saved; } catch {}
sheetRoot.addEventListener("click", (event) => { if (event.target.matches(".sheet-scrim")) closeSheet(); });

renderHome();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
