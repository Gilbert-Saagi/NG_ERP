import { setMeta } from "./db.js";
import { initSync } from "./sync.js";
import { initBatchList } from "./batch-list.js";

const statusEl = document.querySelector("#syncStatus");
initSync().then(initBatchList).catch(initBatchList);
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").then((registration) => {
    const showUpdate = () => {
      const button = document.createElement("button");
      button.className = "update-ready";
      button.textContent = "Update ready — reload";
      button.addEventListener("click", () => registration.waiting?.postMessage({ type: "SKIP_WAITING" }));
      document.body.append(button);
    };
    if (registration.waiting) showUpdate();
    registration.addEventListener("updatefound", () => registration.installing?.addEventListener("statechange", () => {
      if (registration.installing?.state === "installed" && navigator.serviceWorker.controller) showUpdate();
    }));
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!refreshing) { refreshing = true; location.reload(); }
    });
  }).catch(() => {
    if (statusEl) statusEl.textContent = "Offline shell unavailable";
  });
}
if (navigator.storage?.persist) navigator.storage.persist().then((persistent) => {
  if (!persistent && statusEl) statusEl.textContent = "Device may clear offline data";
}).catch(() => {
  if (statusEl) statusEl.textContent = "Device may clear offline data";
});

const form = document.querySelector("#authForm");
if (form) {
  const message = document.querySelector("#formMessage");
  let csrf = "";
  const csrfReady = fetch("/api/v1/auth/csrf").then((r) => r.json()).then((data) => { csrf = data.csrf_token; });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await csrfReady;
    const data = Object.fromEntries(new FormData(form).entries());
    if (form.dataset.mode === "register") {
      if (!data.email) data.email = null;
      if (!data.phone) data.phone = null;
    }
    if (form.dataset.mode === "register" && (!data.email && !data.phone)) {
      message.textContent = "Enter an email address or phone number.";
      return;
    }
    try {
      const response = await fetch(form.dataset.endpoint, { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(data) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Unable to complete this request.");
      if (result.farm_id) await setMeta("active_farm_id", result.farm_id);
      if (form.dataset.mode === "login") {
        const farmsResponse = await fetch("/api/v1/farms", { cache: "no-store" });
        const farms = await farmsResponse.json();
        if (farms.items?.length) await setMeta("active_farm_id", farms.items[0].id);
      }
      message.textContent = result.message || "Done. Opening your farm…";
      if (form.dataset.mode === "login" || form.dataset.mode === "register") location.assign("/");
      else if (form.dataset.mode === "reset") location.assign("/sign-in");
    } catch (error) { message.textContent = error.message; }
  });
}
