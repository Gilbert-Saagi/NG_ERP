const DB_NAME = "b-records-v2";
const DB_VERSION = 1;

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function openLocalDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("batches")) db.createObjectStore("batches", { keyPath: "id" });
      if (!db.objectStoreNames.contains("outbox")) {
        const store = db.createObjectStore("outbox", { keyPath: "op_id" });
        store.createIndex("queued_at", "queued_at");
        store.createIndex("entity_id", "entity_id");
      }
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
      if (!db.objectStoreNames.contains("conflicts")) db.createObjectStore("conflicts", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function uuid7() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let timestamp = BigInt(Date.now());
  for (let i = 5; i >= 0; i -= 1) { bytes[i] = Number(timestamp & 255n); timestamp >>= 8n; }
  bytes[6] = (bytes[6] & 15) | 0x70;
  bytes[8] = (bytes[8] & 63) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function saveLocalBatch(batch) {
  const db = await openLocalDb();
  const tx = db.transaction("batches", "readwrite");
  tx.objectStore("batches").put(batch);
  await transactionDone(tx);
  db.close();
}

export async function getLocalBatch(id) {
  const db = await openLocalDb();
  const value = await requestResult(db.transaction("batches").objectStore("batches").get(id));
  db.close();
  return value || null;
}

export async function listOutbox() {
  const db = await openLocalDb();
  const rows = await requestResult(db.transaction("outbox").objectStore("outbox").getAll());
  db.close();
  return rows.sort((a, b) => a.queued_at.localeCompare(b.queued_at));
}

export async function queueOperation({ farm_id, entity, entity_id, op = "upsert", fields = {}, base_version = 0 }) {
  const db = await openLocalDb();
  const queued_at = new Date().toISOString();
  const operation = { op_id: uuid7(), farm_id, entity, entity_id, op, fields, base_version,
    client_ts: queued_at, queued_at, status: "pending" };
  const tx = db.transaction("outbox", "readwrite");
  tx.objectStore("outbox").add(operation);
  await transactionDone(tx);
  db.close();
  notifyOutbox();
  return operation;
}

export async function saveBatchAndQueue(batch, fields, op = "upsert") {
  const db = await openLocalDb();
  const queued_at = new Date().toISOString();
  const operation = { op_id: uuid7(), farm_id: batch.farm_id, entity: "batch", entity_id: batch.id, op, fields,
    base_version: Number(batch.version || 0), client_ts: queued_at, queued_at, status: "pending" };
  const tx = db.transaction(["batches", "outbox"], "readwrite");
  tx.objectStore("batches").put(batch);
  tx.objectStore("outbox").add(operation);
  await transactionDone(tx);
  db.close();
  notifyOutbox();
  return operation;
}

export async function getMeta(key) {
  const db = await openLocalDb();
  const value = await requestResult(db.transaction("meta").objectStore("meta").get(key));
  db.close();
  return value?.value ?? null;
}

export async function setMeta(key, value) {
  const db = await openLocalDb();
  const tx = db.transaction("meta", "readwrite");
  tx.objectStore("meta").put({ key, value });
  await transactionDone(tx);
  db.close();
}

export async function mutateStores(storeNames, mutate) {
  const db = await openLocalDb();
  const tx = db.transaction(storeNames, "readwrite");
  await mutate(tx);
  await transactionDone(tx);
  db.close();
}

export function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error("Local save failed."));
    tx.onerror = () => reject(tx.error || new Error("Local save failed."));
  });
}

function notifyOutbox() {
  window.dispatchEvent(new Event("b-records:outbox"));
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.ready.then((registration) => registration.sync?.register("b-records-sync")).catch(() => {});
  }
}
