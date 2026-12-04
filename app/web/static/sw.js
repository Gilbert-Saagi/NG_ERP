const CACHE = "saagi-successor-shell-v12";
const SHELL = ["/", "/classic", "/broilers", "/successor", "/sign-in", "/register", "/static/offline.html", "/static/css/app.css", "/static/css/broiler.css",
  "/static/css/successor.css", "/static/js/successor.js",
  "/static/js/successor-store.js", "/static/js/auth.js",
  "/static/js/app.js", "/static/js/db.js", "/static/js/sync.js", "/static/js/batch-list.js",
  "/static/js/broiler-workspace.js", "/static/manifest.webmanifest", "/static/icons/icon.svg",
  "/static/icons/saagi-logo.svg"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(async () => (await caches.match(url.pathname)) || caches.match("/static/offline.html")));
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
    if (response.ok && url.pathname.startsWith("/static/")) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    }
    return response;
  })));
});
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});
self.addEventListener("sync", (event) => {
  if (event.tag === "b-records-sync") event.waitUntil(backgroundPush());
});

async function backgroundPush() {
  const sessionResponse = await fetch("/api/v1/auth/session", { cache: "no-store" });
  const session = await sessionResponse.json();
  if (!session.authenticated) return;
  const db = await openLocalDb();
  const tx = db.transaction("outbox", "readonly");
  const rows = await readRequest(tx.objectStore("outbox").getAll());
  await completeTransaction(tx);
  db.close();
  const pending = rows.filter((row) => row.status === "pending");
  const byFarm = new Map();
  for (const row of pending) {
    if (!row.farm_id) continue;
    const group = byFarm.get(row.farm_id) || [];
    group.push(row);
    byFarm.set(row.farm_id, group);
  }
  for (const [farmId, operations] of byFarm) {
    for (let start = 0; start < operations.length; start += 100) {
      const response = await fetch("/api/v1/sync/push", { method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrf_token },
        body: JSON.stringify({ farm_id: farmId, operations: operations.slice(start, start + 100) }) });
      if (!response.ok) throw new Error("Background sync request failed.");
      const data = await response.json();
      const local = await openLocalDb();
      const write = local.transaction(["outbox", "conflicts", "batches"], "readwrite");
      const outbox = write.objectStore("outbox");
      const batchStore = write.objectStore("batches");
      const batchRows = await readRequest(batchStore.getAll());
      const batchMap = new Map(batchRows.map((batch) => [batch.id, batch]));
      const sent = new Map(operations.slice(start, start + 100).map((operation) => [operation.op_id, operation]));
      for (const result of data.results || []) {
        const operation = sent.get(result.op_id);
        const batch = operation && batchMap.get(operation.entity_id);
        if (batch && Number.isInteger(result.version)) {
          batch.version = result.version;
          if (result.status === "applied" || result.status === "merged") {
            for (const field of result.applied_fields || Object.keys(operation.fields || {})) {
              if (field in (operation.fields || {})) batch[field] = operation.fields[field];
            }
          }
          if (operation.op === "delete" && result.status === "applied") batch.deleted_at = new Date().toISOString();
          batchStore.put(batch);
        }
        if (["applied", "merged", "conflict"].includes(result.status)) {
          outbox.delete(result.op_id);
          if (result.status === "conflict") write.objectStore("conflicts").put({ id: result.op_id, ...result });
        } else {
          const operationToMark = sent.get(result.op_id);
          if (operationToMark) outbox.put({ ...operationToMark, status: "attention", reason: result.reason });
        }
      }
      await completeTransaction(write);
      local.close();
    }
  }
}

function openLocalDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("b-records-v2", 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function readRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function completeTransaction(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error("Background save failed."));
    tx.onerror = () => reject(tx.error || new Error("Background save failed."));
  });
}
