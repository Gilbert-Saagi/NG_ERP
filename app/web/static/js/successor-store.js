const DB_NAME = "saagi-shared-workspace";
const DB_VERSION = 1;

function dbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error("Could not save this record."));
    tx.onerror = () => reject(tx.error || new Error("Could not save this record."));
  });
}

async function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("records")) {
        const store = db.createObjectStore("records", { keyPath: "id" });
        store.createIndex("farm_id", "farm_id");
      }
      if (!db.objectStoreNames.contains("outbox")) {
        const store = db.createObjectStore("outbox", { keyPath: "op_id" });
        store.createIndex("farm_id", "farm_id");
      }
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function localRecords(farmId) {
  const db = await openDb();
  const rows = await dbRequest(db.transaction("records").objectStore("records").index("farm_id").getAll(farmId));
  db.close();
  return rows;
}

export async function pendingRecords(farmId) {
  const db = await openDb();
  const rows = await dbRequest(db.transaction("outbox").objectStore("outbox").index("farm_id").getAll(farmId));
  db.close();
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function saveRecordLocal(record) {
  const db = await openDb();
  const tx = db.transaction(["records", "outbox"], "readwrite");
  tx.objectStore("records").put(record);
  tx.objectStore("outbox").put({
    op_id: crypto.randomUUID(), farm_id: record.farm_id, record_id: record.id,
    body: { id: record.id, kind: record.kind, payload: record.payload, deleted: Boolean(record.deleted) },
    created_at: new Date().toISOString(),
  });
  await txDone(tx);
  db.close();
}

export async function mergeRemoteRecords(farmId, remoteRows) {
  const db = await openDb();
  const tx = db.transaction(["records", "outbox"], "readwrite");
  const done = txDone(tx);
  const records = tx.objectStore("records");
  const [pending, local] = await Promise.all([
    dbRequest(tx.objectStore("outbox").index("farm_id").getAll(farmId)),
    dbRequest(records.index("farm_id").getAll(farmId)),
  ]);
  const pendingIds = new Set(pending.map((row) => row.record_id));
  const localMap = new Map(local.map((row) => [row.id, row]));
  for (const remote of remoteRows) {
    if (pendingIds.has(remote.id)) continue;
    const row = { farm_id: farmId, ...remote };
    records.put(row);
    localMap.set(row.id, row);
  }
  await done;
  db.close();
  return [...localMap.values()];
}

export async function removePending(farmId, operationId, serverRecord) {
  const db = await openDb();
  const tx = db.transaction(["records", "outbox"], "readwrite");
  tx.objectStore("outbox").delete(operationId);
  if (serverRecord) tx.objectStore("records").put({ farm_id: farmId, ...serverRecord });
  await txDone(tx);
  db.close();
}

export async function getLocalMeta(key) {
  const db = await openDb();
  const row = await dbRequest(db.transaction("meta").objectStore("meta").get(key));
  db.close();
  return row?.value ?? null;
}

export async function setLocalMeta(key, value) {
  const db = await openDb();
  const tx = db.transaction("meta", "readwrite");
  tx.objectStore("meta").put({ key, value });
  await txDone(tx);
  db.close();
}

export function newRecordId() {
  return crypto.randomUUID();
}
