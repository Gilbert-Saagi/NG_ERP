import { getMeta, openLocalDb, saveLocalBatch, setMeta, uuid7 } from "./db.js";

const TYPES = {
  broiler: { label: "Broiler", icon: "🐔" },
  layer: { label: "Layer", icon: "🥚" },
  breeder: { label: "Breeder", icon: "🪺" },
};

const list = document.querySelector("#batchList");
const formPanel = document.querySelector("#formPanel");
const form = document.querySelector("#newBatchForm");
const filterButtons = [...document.querySelectorAll("[data-filter]")];
let batches = [];
let currentFilter = "all";
let farmId = null;
let farmReady = null;

function addText(parent, tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

async function readBatches() {
  const db = await openLocalDb();
  const rows = await new Promise((resolve, reject) => {
    const request = db.transaction("batches", "readonly").objectStore("batches").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return rows.filter((batch) => batch.farm_id === farmId && !batch.deleted_at)
    .sort((a, b) => String(b.placement_date || "").localeCompare(String(a.placement_date || "")));
}

function formatDate(value) {
  if (!value) return "Date not set";
  const date = new Date(`${value}T00:00:00`);
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(date);
}

function localDateValue() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

function renderCard(batch) {
  const type = TYPES[batch.batch_type] || TYPES.broiler;
  const card = document.createElement("article");
  card.className = `batch-card ${batch.batch_type || "broiler"}`;
  card.dataset.type = batch.batch_type || "broiler";
  if (batch.batch_type === "broiler") {
    card.tabIndex = 0;
    card.setAttribute("role", "link");
    card.setAttribute("aria-label", `Open broiler batch ${batch.name || "Unnamed flock"}`);
    const open = () => location.assign(`/broilers?batch=${encodeURIComponent(batch.id)}`);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
    });
  }

  addText(card, "span", type.icon, "batch-type-icon");
  const content = document.createElement("div");
  content.className = "batch-content";
  const topline = document.createElement("div");
  topline.className = "batch-topline";
  addText(topline, "span", type.label, "batch-type");
  content.append(topline);
  addText(content, "h3", batch.name || "Unnamed flock");
  const details = document.createElement("div");
  details.className = "batch-details";
  addText(details, "span", formatDate(batch.placement_date));
  if (batch.house_pen) addText(details, "span", batch.house_pen);
  content.append(details);
  card.append(content);
  if (Number(batch.initial_birds) > 0) {
    addText(card, "span", `${Number(batch.initial_birds).toLocaleString()} birds`, "batch-birds");
  }
  return card;
}

function render() {
  const visible = batches.filter((batch) => currentFilter === "all" || batch.batch_type === currentFilter);
  list.replaceChildren();
  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    addText(empty, "span", currentFilter === "all" ? "＋" : (TYPES[currentFilter]?.icon || "＋"), "empty-mark");
    addText(empty, "h3", currentFilter === "all" ? "Your flock register starts here" : `No ${TYPES[currentFilter]?.label.toLowerCase() || ""} flocks yet`);
    addText(empty, "p", "Create a flock to begin keeping your production records together.");
    const button = addText(empty, "button", "Start a flock", "button");
    button.type = "button";
    button.addEventListener("click", () => openForm(currentFilter === "all" ? "broiler" : currentFilter));
    list.append(empty);
  } else {
    visible.forEach((batch) => list.append(renderCard(batch)));
  }

  document.querySelector("#activeCount").textContent = String(batches.length);
  const birds = batches.reduce((total, batch) => total + Math.max(0, Number(batch.initial_birds) || 0), 0);
  document.querySelector("#birdCount").textContent = birds.toLocaleString();
  for (const type of Object.keys(TYPES)) {
    const count = batches.filter((batch) => batch.batch_type === type).length;
    const node = document.querySelector(`[data-count="${type}"]`);
    if (node) node.textContent = String(count);
  }
}

function setFilter(filter) {
  currentFilter = filter;
  for (const button of filterButtons) {
    const active = button.dataset.filter === filter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  render();
}

function openForm(type = "broiler") {
  form.elements.batch_type.value = TYPES[type] ? type : "broiler";
  formPanel.hidden = false;
  form.elements.name.focus();
  formPanel.scrollIntoView({ behavior: "smooth", block: "center" });
}

function closeForm() {
  formPanel.hidden = true;
  document.querySelector("#batchMessage").textContent = "";
}

async function initializeFarm() {
  let activeId = await getMeta("active_farm_id");
  let farm = await getMeta("farm");
  if (!activeId) activeId = uuid7();
  if (!farm || farm.id !== activeId) farm = { id: activeId, name: "My farm" };
  farmId = activeId;
  await setMeta("active_farm_id", activeId);
  await setMeta("farm", farm);
}

export function initBatchList() {
  if (!list || !form || !formPanel) return;

  document.querySelector("#newBatchButton").addEventListener("click", () => openForm());
  document.querySelector("#closeForm").addEventListener("click", closeForm);
  document.querySelector("#cancelForm").addEventListener("click", closeForm);
  for (const button of filterButtons) button.addEventListener("click", () => setFilter(button.dataset.filter));
  for (const button of document.querySelectorAll(".system-card[data-type-filter]")) {
    button.addEventListener("click", () => setFilter(button.dataset.typeFilter));
  }

  form.elements.placement_date.value = localDateValue();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = document.querySelector("#batchMessage");
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      await farmReady;
      const timestamp = new Date().toISOString();
      const batch = {
        id: uuid7(), farm_id: farmId, batch_type: values.batch_type,
        name: String(values.name).trim(), placement_date: values.placement_date || null,
        initial_birds: Number(values.initial_birds), house_pen: String(values.house_pen || "").trim() || null,
        status: "active", version: 0, created_by: null, updated_by: null,
        updated_at: timestamp, deleted_at: null,
      };
      await saveLocalBatch(batch);
      batches = await readBatches();
      render();
      setFilter("all");
      form.reset();
      form.elements.placement_date.value = localDateValue();
      closeForm();
    } catch (error) {
      message.textContent = error.message || "Could not save this flock in this browser.";
    }
  });

  farmReady = initializeFarm().then(async () => {
    batches = await readBatches();
    render();
  });
  farmReady.catch((error) => {
    document.querySelector("#batchMessage").textContent = error.message || "Could not open the local flock register.";
  });
}
