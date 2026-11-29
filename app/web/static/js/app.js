import { initBatchList } from "./batch-list.js";

initBatchList();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
