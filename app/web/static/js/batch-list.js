import { getMeta, listOutbox, openLocalDb, saveBatchAndQueue, setMeta, transactionDone, uuid7 } from "./db.js";
import { scheduleSync } from "./sync.js";

const panel = document.querySelector("#batchPanel");
const list = document.querySelector("#batchList");
const form = document.querySelector("#newBatchForm");
const createButton = document.querySelector("#newBatchButton");
const actions = document.querySelector("#accountActions");
const farmLabel = document.querySelector("#farmLabel");
const offlineNotice = document.querySelector("#offlineNotice");

function addText(parent, tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

async function listBatches(farmId) {
  const db = await openLocalDb();
  const tx = db.transaction("batches", "readonly");
  const rows = await new Promise((resolve, reject) => {
    const request = tx.objectStore("batches").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return rows.filter((batch) => batch.farm_id === farmId && !batch.deleted_at)
    .sort((a, b) => String(b.placement_date || "").localeCompare(String(a.placement_date || "")));
}

function renderBatches(batches) {
  list.replaceChildren();
  if (!batches.length) {
    addText(list, "p", "No batches saved on this phone yet.", "empty-state");
    return;
  }
  for (const batch of batches) {
    const card = document.createElement("article");
    card.className = `batch-card ${batch.batch_type === "layer" ? "layer" : "broiler"}`;
    const type = batch.batch_type === "layer" ? "Layer" : "Broiler";
    addText(card, "span", type, "batch-type");
    addText(card, "h3", batch.name || "Untitled batch");
    const details = [batch.placement_date, batch.farmer_name].filter(Boolean).join(" · ");
    if (details) addText(card, "p", details, "batch-details");
    if (batch.sync_status === "waiting") addText(card, "span", "Waiting to sync", "batch-pending");
    if (batch.sync_status === "attention") addText(card, "span", "Needs review", "batch-attention");
    list.append(card);
  }
}

async function boot() {
  let farm = null;
  let userId = await getMeta("active_user_id");
  let canUseCache = !navigator.onLine;
  const queued = await listOutbox();
  if (navigator.onLine) {
    try {
      const sessionResponse = await fetch("/api/v1/auth/session", { cache: "no-store" });
      const session = await sessionResponse.json();
      if (session.authenticated) {
        if (userId && userId !== session.user.id && queued.length) {
          actions.hidden = false;
          farmLabel.hidden = false;
          farmLabel.textContent = "Sign back in to the account with changes waiting to sync.";
          return;
        }
        userId = session.user.id;
        await setMeta("active_user_id", userId);
        const response = await fetch("/api/v1/farms", { cache: "no-store" });
        const result = await response.json();
        const farms = result.items || [];
        const stored = await getMeta("active_farm_id");
        farm = farms.find((item) => item.id === stored) || farms[0] || null;
        if (farm) {
          await setMeta("active_farm_id", farm.id);
          await setMeta("farm", { ...farm, user_id: userId });
        }
      } else {
        actions.hidden = false;
      }
    } catch { canUseCache = true; /* A cached farm can still be opened when the network drops. */ }
  }

  if (!farm && canUseCache) {
    const farmId = await getMeta("active_farm_id");
    const cached = await getMeta("farm");
    if (farmId && cached?.id === farmId && (!userId || cached.user_id === userId)) farm = cached;
  }
  if (!farm) {
    actions.hidden = false;
    if (!navigator.onLine) offlineNotice.hidden = false;
    return;
  }
  panel.hidden = false;
  actions.hidden = true;
  farmLabel.hidden = false;
  farmLabel.textContent = `${farm.name}${navigator.onLine ? "" : " · Offline"}`;
  const role = farm.role || (await getMeta("farm_role")) || "owner";
  await setMeta("farm_role", role);
  createButton.hidden = role === "worker";
  renderBatches(await listBatches(farm.id));
  window.addEventListener("b-records:synced", async () => renderBatches(await listBatches(farm.id)));
  createButton.addEventListener("click", () => { form.hidden = !form.hidden; if (!form.hidden) form.querySelector("[name=name]").focus(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = document.querySelector("#batchMessage");
    const values = Object.fromEntries(new FormData(form).entries());
    const timestamp = new Date().toISOString();
    const id = uuid7();
    const batch = {
      id, farm_id: farm.id, batch_type: values.batch_type, name: String(values.name).trim(),
      placement_date: values.placement_date || null, farmer_name: String(values.farmer_name || "").trim() || null,
      house_pen: null, house_length_m: null, house_width_m: null, supplier_name: null,
      status: "active", comments: null, version: 0, created_by: userId || null,
      updated_by: userId || null, updated_at: timestamp, deleted_at: null,
    };
    const fields = { batch_type: batch.batch_type, name: batch.name,
      placement_date: batch.placement_date, farmer_name: batch.farmer_name };
    batch.sync_status = "waiting";
    try {
      await saveBatchAndQueue(batch, fields);
    } catch (error) {
      message.textContent = "Could not save this batch on the phone. Your form is still here; try again.";
      console.warn("Local batch save failed.", error);
      return;
    }
    renderBatches(await listBatches(farm.id));
    form.reset();
    form.hidden = true;
    message.textContent = "Saved on this phone. It will sync when you have signal.";
    scheduleSync();
  });
}

export function initBatchList() {
  if (!panel) return;
  boot().catch((error) => {
    const message = document.querySelector("#batchMessage");
    if (message) message.textContent = error.message || "Could not open this farm on the phone.";
  });
}
