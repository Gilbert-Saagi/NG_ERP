import { getMeta, listOutbox, openLocalDb, setMeta, transactionDone } from "./db.js";

let syncing = false;
let syncTimer;
let retryTimer;
let retryCount = 0;
let csrfToken = "";
const statusNode = () => document.querySelector("#syncStatus");

function showStatus(label) {
  const node = statusNode();
  if (node) node.textContent = label;
}

async function requestCsrf() {
  const response = await fetch("/api/v1/auth/session", { cache: "no-store" });
  const result = await response.json();
  if (!result.authenticated) throw new Error("Sign in to sync changes.");
  csrfToken = result.csrf_token;
}

async function pushPending(farmId) {
  const queue = (await listOutbox()).filter((op) => op.status === "pending" && op.farm_id === farmId).slice(0, 100);
  if (!queue.length) return;
  const response = await fetch("/api/v1/sync/push", { method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ farm_id: farmId, operations: queue }) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || "Sync could not send your changes.");
  const db = await openLocalDb();
  const tx = db.transaction(["outbox", "conflicts", "batches"], "readwrite");
  const outbox = tx.objectStore("outbox");
  const batches = tx.objectStore("batches");
  const sent = new Map(queue.map((op) => [op.op_id, op]));
  const localRows = await requestRequest(batches.getAll());
  const localById = new Map(localRows.map((batch) => [batch.id, batch]));
  for (const result of data.results || []) {
    const operation = sent.get(result.op_id);
    const batch = operation && localById.get(operation.entity_id);
    if (batch && Number.isInteger(result.version)) {
      batch.version = result.version;
      batch.updated_at = new Date().toISOString();
      if (result.status === "conflict" || (result.status === "merged" && Object.keys(result.conflicts || {}).length)) {
        batch.sync_status = "attention";
      } else if (result.status === "applied" || result.status === "merged") {
        delete batch.sync_status;
      } else {
        batch.sync_status = "attention";
      }
      if (result.status === "applied" || result.status === "merged") {
        for (const field of result.applied_fields || Object.keys(operation.fields || {})) {
          if (field in (operation.fields || {})) batch[field] = operation.fields[field];
        }
      }
      if (operation.op === "delete" && result.status === "applied") batch.deleted_at = batch.updated_at;
      batches.put(batch);
    }
    if (result.status === "applied" || result.status === "merged" || result.status === "conflict") {
      outbox.delete(result.op_id);
      if (result.status === "conflict") tx.objectStore("conflicts").put({ id: result.op_id, ...result });
    } else {
      const op = sent.get(result.op_id);
      if (op) outbox.put({ ...op, status: "attention", reason: result.reason || "The server could not accept this change." });
    }
  }
  await transactionDone(tx);
  db.close();
}

function requestRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function pullChanges() {
  const farmResponse = await fetch("/api/v1/farms", { cache: "no-store" });
  const farmData = await farmResponse.json();
  if (!farmResponse.ok) throw new Error(farmData.detail || "Could not list your farms.");
  for (const farm of farmData.items || []) await pullFarmChanges(farm.id);
}

async function pullFarmChanges(farmId) {
  let cursor = Number(await getMeta(`cursor:${farmId}`) || 0);
  let more = true;
  while (more) {
    const response = await fetch(`/api/v1/sync/pull?farm=${encodeURIComponent(farmId)}&cursor=${cursor}&limit=200`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Could not download farm changes.");
    const db = await openLocalDb();
    const tx = db.transaction(["batches", "outbox"], "readwrite");
    const batches = tx.objectStore("batches");
    const [batchRows, pendingRows] = await Promise.all([
      requestRequest(batches.getAll()), requestRequest(tx.objectStore("outbox").getAll()),
    ]);
    const batchMap = new Map(batchRows.map((batch) => [batch.id, batch]));
    const pendingFields = new Map();
    for (const op of pendingRows) {
      if (op.entity !== "batch" || op.status !== "pending") continue;
      const fields = pendingFields.get(op.entity_id) || new Set();
      Object.keys(op.fields || {}).forEach((field) => fields.add(field));
      pendingFields.set(op.entity_id, fields);
    }
    for (const change of data.items || []) {
      if (change.entity !== "batch") continue;
      const current = batchMap.get(change.entity_id) || { id: change.entity_id, farm_id: farmId };
      const blocked = pendingFields.get(change.entity_id) || new Set();
      if (change.op === "delete") current.deleted_at = change.updated_at;
      else Object.entries(change.fields || {}).forEach(([key, value]) => { if (!blocked.has(key)) current[key] = value; });
      current.version = change.version;
      current.updated_at = change.updated_at;
      current.updated_by = change.updated_by;
      batchMap.set(change.entity_id, current);
    }
    for (const batch of batchMap.values()) batches.put(batch);
    await transactionDone(tx);
    db.close();
    cursor = Number(data.cursor ?? cursor);
    await setMeta(`cursor:${farmId}`, cursor);
    more = Boolean(data.has_more);
  }
}

export async function syncNow() {
  if (syncing) return;
  if (!navigator.onLine) {
    const queue = await listOutbox();
    showStatus(`Offline (${queue.filter((op) => op.status === "pending").length} waiting)`);
    return;
  }
  syncing = true;
  showStatus("Syncing…");
  try {
    await requestCsrf();
    let pending = (await listOutbox()).filter((op) => op.status === "pending");
    while (pending.length) {
      if (!pending[0].farm_id) throw new Error("A queued change is missing its farm.");
      await pushPending(pending[0].farm_id);
      const remaining = (await listOutbox()).filter((op) => op.status === "pending");
      if (remaining.length === pending.length && remaining[0]?.farm_id === pending[0].farm_id) break;
      pending = remaining;
    }
    await pullChanges();
    const queue = await listOutbox();
    const db = await openLocalDb();
    const conflictRows = await requestRequest(db.transaction("conflicts").objectStore("conflicts").getAll());
    db.close();
    const attention = queue.some((op) => op.status === "attention") || conflictRows.length > 0;
    showStatus(attention ? "Needs attention" : queue.length ? `Saved here (${queue.length} waiting)` : "Synced");
    await setMeta("last_sync_at", new Date().toISOString());
    window.dispatchEvent(new Event("b-records:synced"));
    retryCount = 0;
  } catch (error) {
    const queue = await listOutbox();
    if (String(error.message).startsWith("Sign in")) {
      showStatus(queue.length ? `Saved on this device (${queue.length} waiting)` : "Saved on this device");
      syncing = false;
      return;
    }
    showStatus(navigator.onLine ? `Sync paused (${queue.length} waiting)` : `Offline (${queue.length} waiting)`);
    console.info("Sync will retry when the connection is available.", error);
    clearTimeout(retryTimer);
    const delay = Math.min(60_000, 1_000 * (2 ** Math.min(retryCount, 6)));
    retryCount += 1;
    retryTimer = setTimeout(syncNow, delay);
  } finally { syncing = false; }
}

export function scheduleSync(delay = 600) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}

export function initSync() {
  statusNode()?.addEventListener("click", syncNow);
  window.addEventListener("b-records:outbox", () => scheduleSync());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") scheduleSync(0); });
  window.addEventListener("online", syncNow);
  window.addEventListener("offline", async () => {
    const queue = await listOutbox();
    showStatus(`Offline (${queue.filter((op) => op.status === "pending").length} waiting)`);
  });
  const initialize = async () => {
    if (!navigator.onLine) {
      const queue = await listOutbox();
      showStatus(`Offline (${queue.filter((op) => op.status === "pending").length} waiting)`);
      return;
    }
    try {
      const sessionResponse = await fetch("/api/v1/auth/session", { cache: "no-store" });
      const session = await sessionResponse.json();
      if (!session.authenticated) {
        const queue = await listOutbox();
        showStatus(queue.length ? `Saved on this device (${queue.length} waiting)` : "Saved on this device");
        return;
      }
      const previousUser = await getMeta("active_user_id");
      if (previousUser && previousUser !== session.user.id) {
        const previousQueue = await listOutbox();
        if (previousQueue.length) {
          showStatus("Other account data is waiting to sync");
          return;
        }
        const localDb = await openLocalDb();
        const clearTx = localDb.transaction(["batches", "conflicts", "meta"], "readwrite");
        clearTx.objectStore("batches").clear();
        clearTx.objectStore("conflicts").clear();
        clearTx.objectStore("meta").clear();
        await transactionDone(clearTx);
        localDb.close();
      }
      await setMeta("active_user_id", session.user.id);
      const farmsResponse = await fetch("/api/v1/farms", { cache: "no-store" });
      const farms = await farmsResponse.json();
      if (farms.items?.length && !(await getMeta("active_farm_id"))) {
        await setMeta("active_farm_id", farms.items[0].id);
      }
      scheduleSync(0);
    } catch {
      showStatus("Offline — changes stay on this device");
    }
  };
  return initialize();
}
