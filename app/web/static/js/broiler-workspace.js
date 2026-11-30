import { getMeta, openLocalDb, saveLocalBatch, setMeta, uuid7 } from "./db.js";

const FEED_DEFAULTS = [
  { name: "Pre-Starter", used: false, start_day: 1, end_day: 7, price_kg: "" },
  { name: "Starter", used: true, start_day: 8, end_day: 14, price_kg: "" },
  { name: "Grower", used: true, start_day: 15, end_day: 28, price_kg: "" },
  { name: "Finisher", used: true, start_day: 29, end_day: 42, price_kg: "" },
];

const tabButtons = [...document.querySelectorAll(".module-tab")];
const panels = [...document.querySelectorAll(".module-panel")];
const setupForm = document.querySelector("#setupForm");
const batchPicker = document.querySelector("#batchPicker");
const batchPickerWrap = document.querySelector("#batchPickerWrap");
const noBatchState = document.querySelector("#noBatchState");
let farmId = null;
let batches = [];
let batch = null;
let ledger = null;
let activeTab = "today";

function todayValue() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function optionalNumber(value) {
  return value === "" || value == null ? null : number(value);
}

function fmt(value, digits = 0) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(Number(value));
}

function freshLedger() {
  return { feedProgram: FEED_DEFAULTS.map((row) => ({ ...row })), daily: {}, medications: [], costs: [], sales: [], setup: {} };
}

function ledgerKey(id) { return `broiler-ledger:${id}`; }

async function listBatches() {
  const db = await openLocalDb();
  const rows = await new Promise((resolve, reject) => {
    const request = db.transaction("batches", "readonly").objectStore("batches").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return rows.filter((row) => row.farm_id === farmId && row.batch_type === "broiler" && !row.deleted_at)
    .sort((a, b) => String(b.placement_date || "").localeCompare(String(a.placement_date || "")));
}

async function ensureFarm() {
  farmId = await getMeta("active_farm_id");
  if (!farmId) {
    farmId = uuid7();
    await setMeta("active_farm_id", farmId);
    await setMeta("farm", { id: farmId, name: "My farm" });
  }
}

async function saveLedger() {
  if (batch?.id && ledger) await setMeta(ledgerKey(batch.id), ledger);
}

function setTab(name) {
  activeTab = name;
  for (const button of tabButtons) {
    const active = button.dataset.tab === name;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  }
  for (const panel of panels) {
    const active = panel.dataset.panel === name && (Boolean(batch) || name === "setup");
    panel.hidden = !active;
    panel.classList.toggle("active", active);
  }
  noBatchState.hidden = Boolean(batch) || name === "setup";
  for (const button of tabButtons) button.disabled = !batch && button.dataset.tab !== "setup";
}

function fillForm(form, data) {
  for (const control of form.elements) {
    if (!control.name || !(control.name in data)) continue;
    if (control.type === "checkbox") control.checked = Boolean(data[control.name]);
    else control.value = data[control.name] ?? "";
  }
}

function fillSetup() {
  if (!batch) {
    setupForm.reset();
    setupForm.elements.placement_date.value = todayValue();
    setupForm.elements.opening_weight_g.value = 40;
    document.querySelector("#setupSave").textContent = "Create broiler batch";
    return;
  }
  fillForm(setupForm, { ...batch, ...ledger.setup });
  document.querySelector("#setupSave").textContent = "Save batch setup";
}

function renderBatchPicker() {
  batchPicker.replaceChildren();
  for (const item of batches) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.name || "Untitled broiler batch";
    option.selected = batch?.id === item.id;
    batchPicker.append(option);
  }
  batchPickerWrap.hidden = !batch;
}

function addCell(row, value) {
  const cell = document.createElement("td");
  cell.textContent = value == null || value === "" ? "—" : String(value);
  row.append(cell);
}

function emptyRow(body, colSpan, message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.className = "empty-cell";
  cell.colSpan = colSpan;
  cell.textContent = message;
  row.append(cell);
  body.replaceChildren(row);
}

function dayAge(date) {
  if (!batch?.placement_date || !date) return null;
  return Math.floor((Date.parse(`${date}T00:00:00`) - Date.parse(`${batch.placement_date}T00:00:00`)) / 86400000) + 1;
}

function liveBirdsThrough(date) {
  if (!batch) return 0;
  const deaths = Object.entries(ledger.daily).filter(([key]) => key <= date).reduce((sum, [, row]) => sum + number(row.mortality), 0);
  const sold = ledger.sales.filter((sale) => sale.date <= date).reduce((sum, sale) => sum + number(sale.birds_sold), 0);
  return Math.max(0, number(batch.initial_birds) - deaths - sold);
}

function renderDaily() {
  const body = document.querySelector("#dailyRows");
  const entries = Object.entries(ledger.daily).sort(([a], [b]) => b.localeCompare(a));
  if (!entries.length) return emptyRow(body, 7, "No daily entries yet. Add one from Today.");
  body.replaceChildren();
  for (const [date, rowData] of entries) {
    const row = document.createElement("tr");
    addCell(row, date);
    addCell(row, dayAge(date));
    addCell(row, rowData.feed_kg == null ? "" : fmt(rowData.feed_kg, 2));
    addCell(row, rowData.water_l == null ? "" : fmt(rowData.water_l, 1));
    addCell(row, rowData.mortality == null ? "" : fmt(rowData.mortality));
    addCell(row, rowData.avg_weight_g == null ? "" : fmt(rowData.avg_weight_g));
    addCell(row, fmt(liveBirdsThrough(date)));
    body.append(row);
  }
}

function renderFeedProgram() {
  const body = document.querySelector("#feedProgramRows");
  if (!body) return;
  body.replaceChildren();
  ledger.feedProgram.forEach((phase, index) => {
    const row = document.createElement("tr");
    addCell(row, phase.name);
    const useCell = document.createElement("td");
    const use = document.createElement("input");
    use.type = "checkbox";
    use.checked = Boolean(phase.used);
    use.setAttribute("aria-label", `Use ${phase.name} feed`);
    use.addEventListener("change", () => { phase.used = use.checked; saveLedger().then(renderReport); });
    useCell.append(use);
    row.append(useCell);
    for (const key of ["start_day", "end_day", "price_kg"]) {
      const cell = document.createElement("td");
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.step = key === "price_kg" ? "1" : "1";
      input.value = phase[key] ?? "";
      input.setAttribute("aria-label", `${phase.name} ${key.replaceAll("_", " ")}`);
      input.addEventListener("change", () => {
        phase[key] = input.value === "" ? "" : number(input.value);
        saveLedger().then(renderReport);
      });
      cell.append(input);
      row.append(cell);
    }
    body.append(row);
  });
}

function appendCollection(bodyId, rows, columns, emptyMessage) {
  const body = document.querySelector(bodyId);
  if (!rows.length) return emptyRow(body, columns.length, emptyMessage);
  body.replaceChildren();
  for (const values of rows) {
    const row = document.createElement("tr");
    for (const value of values) addCell(row, value);
    body.append(row);
  }
}

function renderCollections() {
  appendCollection("#medicationRows", [...ledger.medications].sort((a, b) => b.date.localeCompare(a.date)).map((row) => [row.date, row.item, row.dosage, row.route, row.notes, fmt(row.cost)]), [1, 2, 3, 4, 5, 6], "No treatments recorded.");
  appendCollection("#costRows", [...ledger.costs].sort((a, b) => b.date.localeCompare(a.date)).map((row) => [row.date, row.category, row.description, fmt(row.amount)]), [1, 2, 3, 4], "No operational costs recorded.");
  appendCollection("#salesRows", [...ledger.sales].sort((a, b) => b.date.localeCompare(a.date)).map((row) => [row.date, fmt(row.birds_sold), fmt(row.price_per_bird), fmt(row.other_revenue), fmt(number(row.birds_sold) * number(row.price_per_bird) + number(row.other_revenue))]), [1, 2, 3, 4, 5], "No sales recorded.");
}

function reportValues() {
  const mortality = Object.values(ledger.daily).reduce((sum, row) => sum + number(row.mortality), 0);
  const birdsSold = ledger.sales.reduce((sum, sale) => sum + number(sale.birds_sold), 0);
  const alive = Math.max(0, number(batch.initial_birds) - mortality - birdsSold);
  const feedKg = Object.values(ledger.daily).reduce((sum, row) => sum + number(row.feed_kg), 0);
  const feedCost = Object.entries(ledger.daily).reduce((sum, [date, row]) => {
    const age = dayAge(date);
    const phase = ledger.feedProgram.find((item) => item.used && age >= number(item.start_day) && age <= number(item.end_day));
    return sum + number(row.feed_kg) * number(phase?.price_kg);
  }, 0);
  const medicineCost = ledger.medications.reduce((sum, row) => sum + number(row.cost), 0);
  const operatingCost = ledger.costs.reduce((sum, row) => sum + number(row.amount), 0);
  const chickCost = number(batch.initial_birds) * number(batch.chick_cost);
  const revenue = ledger.sales.reduce((sum, row) => sum + number(row.birds_sold) * number(row.price_per_bird) + number(row.other_revenue), 0) + number(ledger.setup.other_revenue);
  const cost = chickCost + feedCost + medicineCost + operatingCost;
  const latest = Object.entries(ledger.daily).sort(([a], [b]) => b.localeCompare(a)).find(([, row]) => row.avg_weight_g != null && row.avg_weight_g !== "")?.[1];
  return { initial: number(batch.initial_birds), mortality, birdsSold, alive, feedKg, feedCost, medicineCost, operatingCost, chickCost, revenue, cost, profit: revenue - cost, weight: latest?.avg_weight_g };
}

function renderReport() {
  if (!batch) return;
  const values = reportValues();
  const cards = [
    ["Chicks placed", fmt(values.initial)], ["Birds alive", fmt(values.alive)], ["Mortality", fmt(values.mortality)],
    ["Birds sold", fmt(values.birdsSold)], ["Latest average weight", values.weight == null ? "—" : `${fmt(values.weight)} g`],
    ["Feed used", `${fmt(values.feedKg, 2)} kg`], ["Chick cost", `${fmt(values.chickCost)} UGX`],
    ["Feed cost", `${fmt(values.feedCost)} UGX`], ["Medication cost", `${fmt(values.medicineCost)} UGX`],
    ["Operational costs", `${fmt(values.operatingCost)} UGX`], ["Recorded revenue", `${fmt(values.revenue)} UGX`],
    ["Net result", `${fmt(values.profit)} UGX`],
  ];
  const grid = document.querySelector("#reportGrid");
  grid.replaceChildren();
  for (const [label, value] of cards) {
    const cardNode = document.createElement("article");
    cardNode.className = `report-card${label === "Net result" ? (values.profit >= 0 ? " positive" : " negative") : ""}`;
    const labelNode = document.createElement("span");
    labelNode.textContent = label;
    const valueNode = document.createElement("strong");
    valueNode.textContent = value;
    cardNode.append(labelNode, valueNode);
    grid.append(cardNode);
  }
  document.querySelector("#reportNote").textContent = "Net result uses recorded sales only. Add all feed prices and operating costs for a more complete estimate.";
}

function renderTodaySummary() {
  if (!batch) return;
  const current = ledger.daily[document.querySelector("#todayDate").value] || {};
  const latest = Object.entries(ledger.daily).sort(([a], [b]) => b.localeCompare(a)).find(([, row]) => row.avg_weight_g != null && row.avg_weight_g !== "")?.[1];
  document.querySelector("#todayLive").textContent = fmt(liveBirdsThrough(todayValue()));
  document.querySelector("#todayMortality").textContent = fmt(Object.values(ledger.daily).reduce((sum, row) => sum + number(row.mortality), 0));
  document.querySelector("#todayWeight").textContent = latest?.avg_weight_g == null ? "—" : `${fmt(latest.avg_weight_g)} g`;
  document.querySelector("#todayFeed").textContent = current.feed_kg == null ? "—" : `${fmt(current.feed_kg, 2)} kg`;
}

function fillTodayEntry(date = todayValue()) {
  const form = document.querySelector("#todayForm");
  const entry = ledger?.daily?.[date] || {};
  form.reset();
  fillForm(form, { date, ...entry });
}

function renderAll() {
  if (!ledger || !batch) return;
  renderDaily();
  renderCollections();
  renderReport();
  renderTodaySummary();
}

function bindListForm(formId, key, fields) {
  const form = document.querySelector(formId);
  form.elements.date.value = todayValue();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!batch) return;
    const values = Object.fromEntries(new FormData(form).entries());
    const row = { id: uuid7() };
    for (const [name, type] of Object.entries(fields)) row[name] = type === "number" ? optionalNumber(values[name]) : String(values[name] || "").trim();
    ledger[key].push(row);
    await saveLedger();
    form.reset();
    if (form.elements.date) form.elements.date.value = todayValue();
    renderAll();
  });
}

async function saveSetup(event) {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(setupForm).entries());
  const message = document.querySelector("#setupMessage");
  const name = String(values.name || "").trim();
  if (!name) return;
  const timestamp = new Date().toISOString();
  if (!batch) {
    batch = { id: uuid7(), farm_id: farmId, batch_type: "broiler", name, placement_date: values.placement_date,
      initial_birds: number(values.initial_birds), house_pen: values.house_pen || null, status: "active", version: 0,
      created_by: null, updated_by: null, updated_at: timestamp, deleted_at: null };
    ledger = freshLedger();
  }
  batch.name = name;
  batch.placement_date = values.placement_date || null;
  batch.initial_birds = number(values.initial_birds);
  batch.house_pen = values.house_pen || null;
  batch.farmer_name = values.farmer_name || null;
  batch.house_length_m = optionalNumber(values.house_length_m);
  batch.house_width_m = optionalNumber(values.house_width_m);
  batch.chick_cost = optionalNumber(values.chick_cost);
  batch.opening_weight_g = optionalNumber(values.opening_weight_g);
  batch.selling_price = optionalNumber(values.selling_price);
  ledger.setup = { farm_name: values.farm_name || "", farmer_name: values.farmer_name || "",
    house_length_m: optionalNumber(values.house_length_m), house_width_m: optionalNumber(values.house_width_m),
    chick_cost: optionalNumber(values.chick_cost), opening_weight_g: optionalNumber(values.opening_weight_g),
    selling_price: optionalNumber(values.selling_price), other_revenue: optionalNumber(values.other_revenue) };
  batch.updated_at = timestamp;
  try {
    await saveLocalBatch(batch);
    batches = await listBatches();
    await setMeta(ledgerKey(batch.id), ledger);
    await setMeta("active_broiler_batch_id", batch.id);
    renderBatchPicker();
    fillSetup();
    document.querySelector("#setupSave").textContent = "Save batch setup";
    fillTodayEntry();
    message.textContent = "Saved on this device.";
    setTab("today");
    renderAll();
  } catch (error) {
    message.textContent = error.message || "Could not save this batch.";
  }
}

function bindToday() {
  const form = document.querySelector("#todayForm");
  const date = form.elements.date;
  const feed = form.elements.feed_kg;
  const water = form.elements.water_l;
  date.id = "todayDate";
  fillTodayEntry();
  feed.addEventListener("input", () => {
    const feedKg = Number(feed.value);
    water.value = feed.value === "" || !Number.isFinite(feedKg)
      ? ""
      : String(Number((feedKg * 2).toFixed(2)));
  });
  date.addEventListener("change", () => {
    fillTodayEntry(date.value);
    renderTodaySummary();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!batch) return;
    const values = Object.fromEntries(new FormData(form).entries());
    ledger.daily[values.date] = {
      date: values.date, feed_kg: optionalNumber(values.feed_kg), water_l: optionalNumber(values.water_l),
      mortality: optionalNumber(values.mortality), avg_weight_g: optionalNumber(values.avg_weight_g),
      temperature_c: optionalNumber(values.temperature_c), notes: values.notes || "",
    };
    await saveLedger();
    document.querySelector("#todayMessage").textContent = "Saved on this device.";
    renderAll();
  });
}

function bindFeedProgram() {
  document.querySelector("#feedProgramRows").addEventListener("change", () => {
    document.querySelector("#feedMessage").textContent = "Feed program saved.";
  });
}

async function init() {
  await ensureFarm();
  batches = await listBatches();
  const requested = new URLSearchParams(location.search).get("batch");
  const remembered = await getMeta("active_broiler_batch_id");
  const first = batches.find((item) => item.id === requested) || batches.find((item) => item.id === remembered) || batches[0] || null;
  batch = first;
  ledger = batch ? ((await getMeta(ledgerKey(batch.id))) || freshLedger()) : freshLedger();
  ledger.feedProgram ||= FEED_DEFAULTS.map((row) => ({ ...row }));
  ledger.daily ||= {};
  ledger.medications ||= [];
  ledger.costs ||= [];
  ledger.sales ||= [];
  ledger.setup ||= {};
  if (batch) await setMeta("active_broiler_batch_id", batch.id);

  renderBatchPicker();
  fillSetup();
  renderFeedProgram();
  bindToday();
  bindFeedProgram();
  bindListForm("#medicationForm", "medications", { date: "text", item: "text", dosage: "text", route: "text", cost: "number", notes: "text" });
  bindListForm("#costForm", "costs", { date: "text", category: "text", description: "text", amount: "number" });
  bindListForm("#salesForm", "sales", { date: "text", birds_sold: "number", price_per_bird: "number", other_revenue: "number", notes: "text" });

  tabButtons.forEach((button) => button.addEventListener("click", () => setTab(button.dataset.tab)));
  document.querySelectorAll("[data-go-tab]").forEach((button) => button.addEventListener("click", () => setTab(button.dataset.goTab)));
  setupForm.addEventListener("submit", saveSetup);
  document.querySelector("#newBroilerBatch").addEventListener("click", () => {
    batch = null;
    ledger = freshLedger();
    renderBatchPicker();
    fillSetup();
    setTab("setup");
  });
  batchPicker.addEventListener("change", async () => {
    batch = batches.find((item) => item.id === batchPicker.value) || null;
    ledger = batch ? ((await getMeta(ledgerKey(batch.id))) || freshLedger()) : freshLedger();
    ledger.feedProgram ||= FEED_DEFAULTS.map((row) => ({ ...row }));
    ledger.daily ||= {};
    ledger.medications ||= [];
    ledger.costs ||= [];
    ledger.sales ||= [];
    ledger.setup ||= {};
    fillSetup();
    renderFeedProgram();
    fillTodayEntry();
    renderAll();
    setTab(activeTab);
    await setMeta("active_broiler_batch_id", batch?.id || null);
  });
  setTab(batch ? "today" : "setup");
  renderAll();
}

init().catch((error) => {
  const note = document.querySelector("#setupMessage");
  if (note) note.textContent = error.message || "Could not open the broiler workspace.";
});
