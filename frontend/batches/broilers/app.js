(function () {
  "use strict";
  const API_BASE = String(window.B_RECORDS_API_URL || "").replace(/\/$/, "");
  function apiUrl(path) { return API_BASE + path; }
  const STORAGE_KEY = "bRecords.batch.v1";
  let serverSaveQueue = Promise.resolve();
  function queueServerStorage(items) {
    serverSaveQueue = serverSaveQueue.catch(() => {}).then(async () => {
      const response = await fetch(apiUrl("/api/storage"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (!response.ok) throw new Error("Server storage save failed");
    }).catch((error) => console.warn("Server storage save failed; local copy remains available.", error));
  }
  async function loadServerStorage() {
    try {
      const response = await fetch(apiUrl("/api/storage"), { cache: "no-store" });
      if (!response.ok) return;
      const result = await response.json();
      const merged = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("bRecords.")) merged[key] = localStorage.getItem(key);
      }
      Object.assign(merged, result.items || {});
      Object.entries(merged).forEach(([key, value]) => localStorage.setItem(key, value));
      queueServerStorage(merged);
    } catch (error) {
      // Keep the existing local / Android storage available when offline.
    }
  }
  async function loadServerBatch() {
    try {
      const response = await fetch(apiUrl("/api/batch"), { cache: "no-store" });
      if (!response.ok) return;
      const result = await response.json();
      if (result.batch && result.batch.state) {
        storageSet(STORAGE_KEY, JSON.stringify(result.batch.state));
      }
    } catch (error) {
      // Keep the existing local / Android storage available when offline.
    }
  }
  function saveServerBatch() {
    const type = currentType || detectType(state);
    const body = JSON.stringify({ type, state });
    serverSaveQueue = serverSaveQueue.catch(() => {}).then(async () => {
      const response = await fetch(apiUrl("/api/batch"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (!response.ok) throw new Error("Server save failed");
    }).catch((error) => console.warn("Server batch save failed; local copy remains available.", error));
  }
  let closeSidePanel = function () {
    try {
      const panel = document.getElementById("sidePanel");
      const overlay = document.getElementById("tabOverlay");
      if (panel) panel.classList.remove("open");
      if (overlay) overlay.classList.remove("open");
    } catch (e) {}
  };

  // Dual storage: localStorage + Android SharedPreferences (more reliable in the APK)
  function storageGet(key) {
    try {
      if (window.BoonoAndroid && typeof window.BoonoAndroid.getItem === "function") {
        const v = window.BoonoAndroid.getItem(key);
        if (v !== null && v !== undefined && v !== "") return v;
      }
    } catch (e) {}
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function storageSet(key, value) {
    let ok = false;
    try {
      if (window.BoonoAndroid && typeof window.BoonoAndroid.setItem === "function") {
        window.BoonoAndroid.setItem(key, value);
        ok = true;
      }
    } catch (e) {}
    try { localStorage.setItem(key, value); ok = true; } catch (e) {}
    if (key.startsWith("bRecords.")) queueServerStorage({ [key]: value });
    return ok;
  }
  function storageRemove(key) {
    try {
      if (window.BoonoAndroid && typeof window.BoonoAndroid.removeItem === "function") {
        window.BoonoAndroid.removeItem(key);
      }
    } catch (e) {}
    try { localStorage.removeItem(key); } catch (e) {}
    if (key.startsWith("bRecords.")) {
      fetch(apiUrl("/api/storage?key=" + encodeURIComponent(key)), { method: "DELETE" }).catch(() => {});
    }
  }

  // ================= B-records shell: two batch types in one app =================
  let state = null;
  let computed = null;
  let currentType = null;     // "broiler" | "layer"
  let mountedType = null;   // type + role key
  const modules = {};
  const TYPE_LABEL = { broiler: "Broiler", layer: "Layer" };

  function getModule(type) {
    if (!modules[type]) modules[type] = type === "layer" ? makeLayer() : makeBroiler();
    return modules[type];
  }
  function T() { return getModule(currentType || "broiler"); }

  /** Which kind of batch is this saved state? Older backups have no batchType. */
  function detectType(s) {
    if (s && (s.batchType === "broiler" || s.batchType === "layer")) return s.batchType;
    const su = (s && s.setup) || {};
    if (s && (s.phases || s.vax)) return "layer";
    if ("pulletsPlaced" in su || "layOnsetWk" in su || "trayPrice" in su) return "layer";
    return "broiler";
  }
  function defaultState(type) { return getModule(type || currentType || "broiler").defaultState(); }
  function mergeState(parsed, type) { return getModule(type || detectType(parsed)).mergeState(parsed); }
  function buildEmptyTemplateFrom(src, type) {
    const t = type || detectType(src);
    return getModule(t).buildEmptyTemplateFrom(src);
  }
  function batchHasSavableWork(s) {
    if (!s) return false;
    return getModule(detectType(s)).batchHasSavableWork(s);
  }
  function collectExportData() { return T().collectExportData(); }
  function fullRecompute() { computed = T().recompute(state); }

  /** Put a state on screen: mounts the right screens first, then draws everything. */
  function applyState(next) {
    const type = detectType(next);
    state = getModule(type).mergeState(next);
    ensureMounted(type);
    renderAll();
  }
  function renderAll() {
    T().renderAll();
    renderLibraryList();
  }
  function rowAdded() { fullRecompute(); T().renderAll(); saveState(); }

  // ---------- mounting the screens of the chosen type ----------
  function ensureMounted(type) {
    currentType = type;
    document.documentElement.setAttribute("data-type", type);
    const mod = getModule(type);
    const mark = document.getElementById("brandMark");
    if (mark) mark.textContent = mod.icon;
    applyRoleUI();
    const mkey = type + (isWorker() ? "-w" : "");
    if (mountedType === mkey) return;
    const tabbar = document.getElementById("tabbar");
    const shownTabs = isWorker() ? mod.tabs.filter((t) => WORKER_TABS[type].includes(t[0])) : mod.tabs;
    tabbar.innerHTML = shownTabs.map((t) => `<button class="tab" data-tab="${t[0]}">${escapeHtml(t[1])}</button>`).join("");
    const app = document.getElementById("app");
    app.innerHTML = "";
    app.appendChild(document.getElementById("tpl-" + type).content.cloneNode(true));
    mountedType = mkey;
    mod.mount();
    const shareBtn = document.getElementById("todayShareBtn");
    if (shareBtn) shareBtn.addEventListener("click", shareDay);
    bindTabs(mod);
  }

  let activateTab = function () {};
  function bindTabs(mod) {
    const tabs = Array.from(document.querySelectorAll("#tabbar .tab"));
    const TAB_KEY = "bRecords.activeTab." + mod.type;
    const valid = tabs.map((t) => t.dataset.tab);
    activateTab = function (key, scroll) {
      const tab = document.querySelector('#tabbar .tab[data-tab="' + key + '"]');
      if (!tab) return;
      tabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      document.querySelectorAll("#app .panel").forEach((p) => p.classList.remove("active"));
      const panel = document.getElementById("panel-" + key);
      if (panel) panel.classList.add("active");
      if (key === "today") { try { mod.today.render(true); } catch (e) { console.warn(e); } }
      if (scroll) {
        tab.scrollIntoView({ inline: "center", behavior: "smooth", block: "nearest" });
        window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
      }
    };
    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        activateTab(tab.dataset.tab, true);
        try { localStorage.setItem(TAB_KEY, tab.dataset.tab); } catch (e) {}
      });
    });
    // No history/hash rewriting on purpose (see old comments: Android content:// URIs).
    let last;
    try { last = localStorage.getItem(TAB_KEY) || "today"; } catch (e) { last = "today"; }
    if (!valid.includes(last)) last = "today";
    activateTab(last, false);
  }
  function currentTabKey() {
    const t = document.querySelector("#tabbar .tab.active");
    return t ? t.dataset.tab : "";
  }

  // ---------- "What happened on this day" lists (shared by both types) ----------
  function activityTable(heads, rows) {
    return '<div class="table-scroll"><table class="data"><thead><tr>' + heads.map((h) => "<th>" + escapeHtml(h) + "</th>").join("") +
      "</tr></thead><tbody>" + rows.map((r) => "<tr>" + r.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>";
  }
  function renderActivityLists(iso, spec) {
    const put = (id, html) => { const e = document.getElementById(id); if (e) e.innerHTML = html; };
    const none = (t) => '<div class="day-empty">' + t + "</div>";
    if (spec.vax) {
      const vax = (computed.vax || []).filter((v) => v && (v.plannedDate === iso || v.actualDate === iso));
      put("todayVax", !vax.length ? none("No vaccine planned or given on this day.") :
        activityTable(["Vaccine", "Planned", "Given", "Status", "How"], vax.map((v) => [
          escapeHtml(v.vaccine || ""), v.plannedDate ? fmtDate(v.plannedDate) : "â€”", v.actualDate ? fmtDate(v.actualDate) : "â€”",
          escapeHtml((spec.vaxStatus ? spec.vaxStatus(v) : "") || "Planned"), escapeHtml(v.route || ""),
        ])));
    }
    const meds = (state.meds || []).filter((m) => m && m.date === iso);
    put("todayMeds", !meds.length ? none("No medicine logged on this day.") :
      activityTable(["Medicine", "Dosage", "How", "Reason", "Withdrawal (days)"], meds.map((m) => [
        escapeHtml(m.drug || ""), escapeHtml(m.dosage || ""), escapeHtml(m.route || ""), escapeHtml(m.reason || ""), escapeHtml(String(m.withdrawalDays == null ? "" : m.withdrawalDays)),
      ])));
    const costs = (state.costs || []).filter((c) => c && c.date === iso);
    if (!costs.length) put("todayCosts", none("No costs on this day."));
    else {
      let total = 0; costs.forEach((c) => { const v = num(c.amount); if (v) total += v; });
      put("todayCosts", activityTable(["What for", "Details", "Amount (UGX)"], costs.map((c) => [escapeHtml(c.category || ""), escapeHtml(c.description || ""), fmtMoney(num(c.amount))])) +
        '<p class="hint">Day total: <strong>' + fmtMoney(total) + "</strong></p>");
    }
    const sales = (state.sales || []).filter((s) => s && s.date === iso);
    put("todaySales", !sales.length ? none("No sales on this day.") :
      activityTable(spec.salesHead, sales.map((s) => spec.saleCells(s))) + '<p class="hint">Day total: ' + spec.saleTotal(sales) + "</p>");
  }

  // ---------- share a day as text (WhatsApp, other apps, copy) ----------
  function buildDayShareText() {
    const mod = T();
    const iso = mod.today.getDate();
    const s = state.setup || {};
    const lines = ["*B-records â€” " + TYPE_LABEL[currentType] + " report*",
      [s.batchName, s.farmName].filter(Boolean).join(" Â· ") || "My batch", fmtDate(iso), ""];
    mod.shareLines(iso).filter((l) => !(isWorker() && /profit|UGX|cost|revenue/i.test(l))).forEach((l) => lines.push(l));
    const meds = (state.meds || []).filter((m) => m && m.date === iso);
    const costs = (state.costs || []).filter((c) => c && c.date === iso);
    const sales = (state.sales || []).filter((x) => x && x.date === iso);
    if (meds.length || costs.length || sales.length) lines.push("", "--- This day ---");
    meds.forEach((m) => lines.push("Medicine: " + (m.drug || "") + (m.dosage ? " (" + m.dosage + ")" : "")));
    if (costs.length) { let tot = 0; costs.forEach((c) => { tot += num(c.amount) || 0; }); lines.push("Costs: UGX " + fmtMoney(tot) + " (" + costs.map((c) => c.category || "cost").join(", ") + ")"); }
    if (sales.length) lines.push("Sales: " + sales.length + " record(s) entered");
    return lines.join("\n");
  }
  async function shareDay() {
    const text = buildDayShareText();
    const nativeShare = !!(window.BoonoAndroid && typeof window.BoonoAndroid.shareText === "function");
    const choices = [nativeShare
      ? { id: "wa", icon: "ðŸ’¬", label: "WhatsApp & other apps", sub: "Opens your phone's share list" }
      : { id: "wa", icon: "ðŸ’¬", label: "WhatsApp", sub: "Open WhatsApp and pick who gets it" }];
    if (!nativeShare && navigator.share) choices.push({ id: "other", icon: "ðŸ“¤", label: "Other apps", sub: "Email, Telegram, SMSâ€¦" });
    choices.push({ id: "copy", icon: "ðŸ“‹", label: "Copy text", sub: "Then paste it anywhere" });
    const pick = await appChoose(text, "Share this day", choices);
    if (!pick) return;
    if (pick === "wa") {
      const url = "https://wa.me/?text=" + encodeURIComponent(text);
      if (window.BoonoAndroid && typeof window.BoonoAndroid.shareText === "function") { try { window.BoonoAndroid.shareText(text); return; } catch (e) {} }
      window.open(url, "_blank");
    } else if (pick === "other") {
      try { await navigator.share({ title: "B-records", text }); } catch (e) {}
    } else {
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {}
      if (!ok) {
        const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
        try { ok = document.execCommand("copy"); } catch (e) {}
        ta.remove();
      }
      await appAlert(ok ? "Copied. Paste it in WhatsApp or any app." : "Could not copy on this device.", "Share this day");
    }
  }

  // ---------- quick-add buttons on the Today screen ----------
  async function quickCost(iso) {
    if (state.costs.length >= T().limits.costs) { await appAlert("The costs table is full.", "Costs"); return false; }
    const v = await appForm("Add a cost â€” " + fmtDate(iso), [
      { key: "category", label: "What was it for?", suggest: T().costCategories, placeholder: "e.g. Labour" },
      { key: "description", label: "Details (optional)", type: "text" },
      { key: "amount", label: "Amount (UGX)", type: "number" },
    ], { okLabel: "Add cost" });
    if (!v) return false;
    pushHistory();
    state.costs.push({ date: iso, category: v.category || "", description: v.description || "", amount: v.amount || "" });
    rowAdded();
    return true;
  }
  async function quickMed(iso) {
    if (state.meds.length >= T().limits.meds) { await appAlert("The medication table is full.", "Medicine"); return false; }
    const v = await appForm("Add medicine or vaccine â€” " + fmtDate(iso), [
      { key: "drug", label: "Name of medicine / vaccine", suggest: T().medNames },
      { key: "dosage", label: "Dosage", type: "text", placeholder: "e.g. as label" },
      { key: "route", label: "How it was given", type: "text", placeholder: "e.g. Drinking water" },
      { key: "reason", label: "Reason", type: "text" },
      { key: "withdrawalDays", label: "Withdrawal days", type: "number" },
    ], { okLabel: "Add" });
    if (!v) return false;
    pushHistory();
    state.meds.push({ date: iso, drug: v.drug || "", dosage: v.dosage || "", route: v.route || "", reason: v.reason || "", withdrawalDays: v.withdrawalDays || "" });
    rowAdded();
    return true;
  }

  // ---------- dialogs: a form and a multiple-choice ----------
  function appForm(title, fields, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const root = ensureDialogRoot();
      root.innerHTML = "";
      const overlay = document.createElement("div");
      overlay.className = "app-dialog-overlay";
      const listId = (k) => "dlgList_" + k;
      const html = fields.map((f) => {
        const val = f.value === undefined || f.value === null ? "" : f.value;
        let input;
        if (f.type === "select") {
          input = '<select class="app-dialog-input" data-k="' + f.key + '">' + (f.options || []).map((o) => {
            const ov = typeof o === "string" ? o : o.value, ol = typeof o === "string" ? o : o.label;
            return '<option value="' + escapeHtml(ov) + '"' + (String(ov) === String(val) ? " selected" : "") + ">" + escapeHtml(ol) + "</option>";
          }).join("") + "</select>";
        } else if (f.type === "textarea") {
          input = '<textarea class="app-dialog-input app-dialog-area" rows="6" data-k="' + f.key + '"' + (f.placeholder ? ' placeholder="' + escapeHtml(f.placeholder) + '"' : "") + ">" + escapeHtml(val) + "</textarea>";
        } else {
          input = '<input class="app-dialog-input" data-k="' + f.key + '" type="' + (f.type === "number" ? "number" : "text") + '"' +
            (f.type === "number" ? ' inputmode="decimal" min="0" step="any"' : "") +
            ' value="' + escapeHtml(val) + '"' + (f.placeholder ? ' placeholder="' + escapeHtml(f.placeholder) + '"' : "") +
            (f.suggest ? ' list="' + listId(f.key) + '" autocomplete="off"' : "") + ">" +
            (f.suggest ? '<datalist id="' + listId(f.key) + '">' + f.suggest.map((s) => '<option value="' + escapeHtml(s) + '"></option>').join("") + "</datalist>" : "");
        }
        return '<label class="app-dialog-field"><span>' + escapeHtml(f.label) + "</span>" + input + "</label>";
      }).join("");
      overlay.innerHTML = '<div class="app-dialog" role="dialog" aria-modal="true"><h3>' + escapeHtml(title) + '</h3><div class="app-dialog-form">' + html +
        '</div><div class="app-dialog-actions"><button type="button" data-cancel>Cancel</button><button type="button" class="primary" data-ok>' + escapeHtml(opts.okLabel || "OK") + "</button></div></div>";
      const finish = (val) => { root.innerHTML = ""; resolve(val); };
      overlay.querySelector("[data-ok]").addEventListener("click", () => {
        const out = {};
        overlay.querySelectorAll("[data-k]").forEach((el) => { out[el.dataset.k] = el.value; });
        finish(out);
      });
      overlay.querySelector("[data-cancel]").addEventListener("click", () => finish(null));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) finish(null); });
      root.appendChild(overlay);
      const first = overlay.querySelector("[data-k]");
      if (first) setTimeout(() => first.focus(), 50);
    });
  }

  function appChoose(message, title, choices) {
    return new Promise((resolve) => {
      const root = ensureDialogRoot();
      root.innerHTML = "";
      const overlay = document.createElement("div");
      overlay.className = "app-dialog-overlay";
      overlay.innerHTML = '<div class="app-dialog" role="dialog" aria-modal="true"><h3>' + escapeHtml(title || "Choose") + '</h3><p class="app-dialog-body"></p><div class="app-choices">' +
        choices.map((c) => '<button type="button" class="app-choice ' + (c.cls || "") + '" data-c="' + c.id + '"><span class="ic">' + (c.icon || "") + "</span><span><strong>" + escapeHtml(c.label) + "</strong>" + (c.sub ? "<small>" + escapeHtml(c.sub) + "</small>" : "") + "</span></button>").join("") +
        '</div><div class="app-dialog-actions"><button type="button" data-cancel>Cancel</button></div></div>';
      overlay.querySelector(".app-dialog-body").textContent = String(message || "");
      const finish = (val) => { root.innerHTML = ""; resolve(val); };
      overlay.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => finish(b.dataset.c)));
      overlay.querySelector("[data-cancel]").addEventListener("click", () => finish(null));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) finish(null); });
      root.appendChild(overlay);
    });
  }
  const TYPE_CHOICES = [
    { id: "broiler", icon: "ðŸ”", label: "Broilers", sub: "Meat birds â€” feed, weight, FCR, sales per bird" },
    { id: "layer", icon: "ðŸ¥š", label: "Layers", sub: "Egg birds â€” eggs, trays, hen-day %, vaccines" },
  ];
  function chooseBatchType(message) {
    return appChoose(message || "What kind of birds is this batch for?", "New batch", TYPE_CHOICES);
  }

  // ---------- empty templates: one for each kind of batch ----------
  function templateKey(type) { return "bRecords.emptyTemplate." + type + ".v1"; }
  function loadEmptyTemplate(type) {
    try {
      const raw = storageGet(templateKey(type || currentType));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.state) return null;
      return parsed;
    } catch (e) { return null; }
  }
  function saveEmptyTemplate(type, templateState) {
    const entry = { name: "Empty template", type, updatedAt: new Date().toISOString(), state: templateState };
    storageSet(templateKey(type), JSON.stringify(entry));
    return entry;
  }
  function freshStateFromTemplate(type) {
    const stored = loadEmptyTemplate(type);
    const mod = getModule(type);
    return stored && stored.state
      ? mod.buildEmptyTemplateFrom(mod.mergeState(stored.state))
      : mod.defaultState();
  }
  async function applyLoadedState(nextState) {
    pushHistory();
    applyState(nextState);
    saveState();
  }

  // ---------- first start / reading old data ----------
  const OLD_PREFIX = "boono" + "Lean.";
  /** Old B-records data sitting in this same browser (only the Broiler page ever used these keys). */
  function oldDataExists() {
    try {
      if (storageGet(STORAGE_KEY) || localStorage.getItem("bRecords.declinedOld") === "1") return false;
      return !!(storageGet(OLD_PREFIX + "batch.v1") || storageGet(OLD_PREFIX + "library.v2") || storageGet(OLD_PREFIX + "library.v1"));
    } catch (e) { return false; }
  }
  function adoptOldData() {
    const copy = (from, to) => {
      try {
        if (storageGet(to)) return;
        const v = storageGet(OLD_PREFIX + from);
        if (v) storageSet(to, v);
      } catch (e) {}
    };
    copy("batch.v1", STORAGE_KEY);
    copy("library.v2", "bRecords.library.v2");
    copy("library.recovery.v2", "bRecords.library.recovery.v2");
    copy("library.v1", "bRecords.library.v1");
    copy("emptyTemplate.v1", templateKey("broiler"));
    copy("lastBackupAt", "bRecords.lastBackupAt");
    try { if (!localStorage.getItem("bRecords.seenStartHere") && localStorage.getItem(OLD_PREFIX + "seenStartHere") === "1") localStorage.setItem("bRecords.seenStartHere", "1"); } catch (e) {}
  }
  /** Ask the farmer; never load old data silently. */
  async function offerOldData() {
    if (!oldDataExists()) return;
    const yes = await appConfirm(
      "B-records found saved batches from the older B-records app in this browser.\n\nDo you want to bring them into B-records?\n\nYes = load my old batches (the old ones are not deleted).\nNo = start with an empty B-records.",
      "Older data found", { okLabel: "Yes, load them", cancelLabel: "No, start fresh" });
    if (yes) adoptOldData();
    else { try { localStorage.setItem("bRecords.declinedOld", "1"); } catch (e) {} }
  }

  function loadInitialState() {
    try {
      const raw = storageGet(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const type = detectType(parsed);
        return { type, state: getModule(type).mergeState(parsed), fresh: false };
      }
    } catch (e) { console.warn("Could not load saved batch, starting fresh.", e); }
    return { type: "broiler", state: getModule("broiler").defaultState(), fresh: true };
  }

  // ---------------- undo / redo history ----------------
  const HISTORY_LIMIT = 100;
  let undoStack = [];
  let redoStack = [];
  let historyDebounce = null;

  function snapshot() {
    return JSON.stringify(state);
  }
  /** Call BEFORE mutating state. Debounced so a typing burst is one step. */
  function pushHistory() {
    clearTimeout(historyDebounce);
    const snap = snapshot();
    historyDebounce = setTimeout(() => {}, 0);
    if (undoStack[undoStack.length - 1] !== snap) {
      undoStack.push(snap);
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    }
    redoStack = [];
    updateHistoryButtons();
  }
  function updateHistoryButtons() {
    const u = document.getElementById("undoBtn");
    const r = document.getElementById("redoBtn");
    if (u) u.disabled = undoStack.length === 0;
    if (r) r.disabled = redoStack.length === 0;
  }
  function applySnapshot(snap) {
    try {
      const parsed = JSON.parse(snap);
      applyState(parsed);
      saveState();
    } catch (e) { console.warn("History restore failed", e); }
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    applySnapshot(undoStack.pop());
    updateHistoryButtons();
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    applySnapshot(redoStack.pop());
    updateHistoryButtons();
  }

  let saveTimer = null;
  /** Library entry id currently open on screen (null = not loaded from library). */
  let activeLibraryId = null;

  function flushSaveState() {
    clearTimeout(saveTimer);
    saveTimer = null;
    const ok = storageSet(STORAGE_KEY, JSON.stringify(state));
    saveServerBatch();
    const ind = document.getElementById("saveIndicator");
    if (ind) {
      ind.textContent = ok ? "Saved" : "Save failed";
      ind.classList.remove("saving");
    }
    return ok;
  }

  function saveState() {
    const ind = document.getElementById("saveIndicator");
    if (ind) { ind.textContent = "Savingâ€¦"; ind.classList.add("saving"); }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const ok = storageSet(STORAGE_KEY, JSON.stringify(state));
      saveServerBatch();
    
      if (ind) {
        ind.textContent = ok ? "Saved" : "Save failed";
        ind.classList.remove("saving");
      }
      // Keep the open library entry in sync so Load later shows latest numbers
      if (activeLibraryId) {
        try { scheduleLibrarySync(); } catch (e) {}
      }
    }, 300);
  }

  let librarySyncTimer = null;
  function scheduleLibrarySync() {
    clearTimeout(librarySyncTimer);
    librarySyncTimer = setTimeout(() => { syncActiveBatchToLibrarySilent(); }, 800);
  }

  /** Update the open library entry with current screen data (no prompts). */
  async function syncActiveBatchToLibrarySilent() {
    if (!activeLibraryId) return;
    try {
      const list = await loadLibrary();
      const idx = list.findIndex((x) => x && x.id === activeLibraryId);
      if (idx < 0) return;
      list[idx].state = JSON.parse(JSON.stringify(state));
      list[idx].savedAt = new Date().toISOString();
      const bn = (state.setup && state.setup.batchName || "").trim();
      if (bn) list[idx].name = bn;
      await saveLibrary(list);
    } catch (e) {
      console.warn("Library sync failed", e);
    }
  }

  /**
   * Before leaving the current batch (Load / Use template / New batch):
   * write screen data to storage and into the library so nothing is lost.
   * Returns false if user cancelled password / save failed.
   */
  async function persistCurrentBeforeSwitch() {
    flushSaveState();
    if (!batchHasSavableWork(state)) return true;
    try {
      const list = await loadLibrary();
      // Prefer updating the entry we loaded from
      if (activeLibraryId) {
        const idx = list.findIndex((x) => x && x.id === activeLibraryId);
        if (idx >= 0) {
          list[idx].state = JSON.parse(JSON.stringify(state));
          list[idx].savedAt = new Date().toISOString();
          const bn = (state.setup && state.setup.batchName || "").trim();
          if (bn) list[idx].name = bn;
          const ok = await saveLibrary(list);
          return !!ok;
        }
      }
      // Match by batch name if id missing (older library entries)
      const bn = (state.setup && state.setup.batchName || "").trim();
      if (bn) {
        const idx = list.findIndex((x) => x && x.name === bn);
        if (idx >= 0) {
          list[idx].state = JSON.parse(JSON.stringify(state));
          list[idx].savedAt = new Date().toISOString();
          if (!list[idx].id) list[idx].id = Date.now().toString(36);
          activeLibraryId = list[idx].id;
          const ok = await saveLibrary(list);
          return !!ok;
        }
      }
      // New library entry
      const name = await autoSaveBatchToLibrary(state);
      if (name) {
        // set active id from the entry we just added
        const list2 = await loadLibrary();
        const hit = list2.find((x) => x && x.name === name);
        if (hit && hit.id) activeLibraryId = hit.id;
        return true;
      }
      return false;
    } catch (e) {
      console.warn("persistCurrentBeforeSwitch", e);
      return false;
    }
  }

  // ---------------- table input auto-fit ----------------
  // Table cells use compact fixed-width inputs so many columns fit on screen,
  // but that means a long entry (a detailed note, a long drug name typed under
  // "Other", a big cost description) can scroll out of view inside the box
  // instead of wrapping. This grows a box just enough to show what's typed,
  // up to a sane cap, so the input never hides characters. Tables that need it
  // already scroll horizontally (.table-scroll{overflow-x:auto}), so a wider
  // box never breaks the layout â€” it just becomes part of the horizontal scroll.
  const AUTOFIT_MAX = 320;
  function fitTableInput(el) {
    if (!el || el.tagName !== "INPUT") return;
    if (el.scrollWidth > el.clientWidth) {
      const target = Math.min(AUTOFIT_MAX, el.scrollWidth + 6);
      el.style.width = target + "px";
    }
  }
  // <select> boxes (drug / cost-category pickers) don't expose overflow via
  // scrollWidth the way text inputs do, since the browser draws the closed
  // dropdown itself â€” so a long selected option can get cropped with no way
  // to tell from the DOM. Measure the actual selected text with a canvas
  // (same font as the element) and size the box to fit it instead.
  let _measureCanvas = null;
  function measureTextWidth(text, font) {
    if (!_measureCanvas) _measureCanvas = document.createElement("canvas");
    const ctx = _measureCanvas.getContext("2d");
    ctx.font = font;
    return ctx.measureText(text).width;
  }
  function fitTableSelect(el) {
    if (!el || el.tagName !== "SELECT") return;
    const opt = el.options[el.selectedIndex];
    if (!opt) return;
    const cs = getComputedStyle(el);
    const textWidth = measureTextWidth(opt.text, cs.fontSize + " " + cs.fontFamily);
    const target = Math.min(AUTOFIT_MAX, Math.max(el.clientWidth, Math.ceil(textWidth) + 42));
    el.style.width = target + "px";
  }
  function fitTableInputs(container) {
    if (!container) return;
    container.querySelectorAll("input").forEach(fitTableInput);
    container.querySelectorAll("select").forEach(fitTableSelect);
  }
  document.addEventListener("input", (e) => {
    if (e.target && e.target.matches && e.target.matches(".data-table input")) {
      fitTableInput(e.target);
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target && e.target.matches && e.target.matches(".data-table select")) {
      fitTableSelect(e.target);
    }
  });

  // ---------------- Custom suggestions (Android-friendly; does not cover keyboard) ----------------
  let suggestPanelEl = null;
  let suggestActiveInput = null;

  function closeSuggestPanel() {
    if (suggestPanelEl && suggestPanelEl.parentNode) suggestPanelEl.parentNode.removeChild(suggestPanelEl);
    suggestPanelEl = null;
    suggestActiveInput = null;
  }

  function positionSuggestPanel(input) {
    if (!suggestPanelEl || !input) return;
    const rect = input.getBoundingClientRect();
    const maxW = Math.min(320, window.innerWidth - 16);
    const panelH = Math.min(180, window.innerHeight * 0.28);
    let top = rect.bottom + 4;
    // If not enough room below (keyboard up), place above the input
    if (top + panelH > window.innerHeight - 8) {
      top = Math.max(8, rect.top - panelH - 4);
    }
    let left = rect.left;
    if (left + maxW > window.innerWidth - 8) left = Math.max(8, window.innerWidth - maxW - 8);
    suggestPanelEl.style.top = top + "px";
    suggestPanelEl.style.left = left + "px";
    suggestPanelEl.style.width = Math.max(rect.width, 200) + "px";
    suggestPanelEl.style.maxWidth = maxW + "px";
  }

  function openSuggestPanel(input, items) {
    closeSuggestPanel();
    if (!items || !items.length) return;
    const panel = document.createElement("div");
    panel.className = "suggest-panel";
    panel.setAttribute("role", "listbox");
    items.slice(0, 12).forEach((text) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "option");
      btn.textContent = text;
      btn.addEventListener("mousedown", (e) => {
        // mousedown before blur so value is applied
        e.preventDefault();
        pushHistory();
        input.value = text;
        const idx = +input.dataset.idx;
        const field = input.dataset.field;
        if (field === "drug" && state.meds[idx]) state.meds[idx].drug = text;
        if (field === "category" && state.costs[idx]) state.costs[idx].category = text;
        fullRecompute();
        if (field === "category") { renderSetupOutputs(); renderReport(); }
        closeSuggestPanel();
        input.focus();
      });
      panel.appendChild(btn);
    });
    document.body.appendChild(panel);
    suggestPanelEl = panel;
    suggestActiveInput = input;
    positionSuggestPanel(input);
  }

  function filterSuggestions(query, source) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return []; // do not open full list on empty focus â€” that covers the keyboard
    return source.filter((s) => s.toLowerCase().indexOf(q) !== -1);
  }

  function bindSuggestInput(input, sourceList) {
    input.addEventListener("input", () => {
      const matches = filterSuggestions(input.value, sourceList);
      if (matches.length) openSuggestPanel(input, matches);
      else closeSuggestPanel();
    });
    input.addEventListener("focus", () => {
      const matches = filterSuggestions(input.value, sourceList);
      if (matches.length) openSuggestPanel(input, matches);
    });
    input.addEventListener("blur", () => {
      // slight delay so option mousedown can fire
      setTimeout(() => {
        if (suggestActiveInput === input) closeSuggestPanel();
      }, 150);
    });
  }

  document.addEventListener("scroll", () => {
    if (suggestActiveInput) positionSuggestPanel(suggestActiveInput);
  }, true);
  window.addEventListener("resize", closeSuggestPanel);

  // ---------------- Batch library (multi-batch) + empty template ----------------
  // The library always shows an Empty template first. That template holds the
  // farmer's usual defaults (farm name, water ratios, feed prices, targetsâ€¦)
  // without any daily/med/cost/sale data. "Use template" starts a clean batch
  // from those defaults. "Update empty template" overwrites the template only
  // when the farmer chooses to â€” it does not change automatically.
  const LIBRARY_KEY = "bRecords.library.v2";
  const LIBRARY_RECOVERY_KEY = "bRecords.library.recovery.v2";
  const LIBRARY_LEGACY_KEY = "bRecords.library.v1";
    /** Master recovery password â€” only for support when a farmer forgets their library password. */
  const LIBRARY_MASTER_PASSWORD = "Boono@#1%";
  /** Session password for the encrypted library (not stored on disk). */
  let librarySessionPassword = null;
  /** In-memory decrypted library â€” avoids re-running PBKDF2 on every menu open. */
  let libraryListCache = null;

  function bytesToBase64(bytes) {
    let s = "";
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
    return btoa(s);
  }
  function base64ToBytes(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  async function deriveLibraryKey(password, saltBytes) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      "raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: saltBytes, iterations: 40000, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptLibraryPayload(list, password) {
    const plain = JSON.stringify(list);
    // Prefer native Android AES (works inside the app)
    if (window.BoonoAndroid && typeof window.BoonoAndroid.encrypt === "function") {
      const out = window.BoonoAndroid.encrypt(plain, password);
      if (!out) throw new Error("Native encrypt failed");
      return out;
    }
    if (!crypto || !crypto.subtle) throw new Error("Encryption not available on this device");
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveLibraryKey(password, salt);
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain));
    return JSON.stringify({
      v: 2,
      enc: true,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(cipher)),
    });
  }

  async function decryptLibraryPayload(raw, password) {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!obj || !obj.enc || !obj.data) throw new Error("Not encrypted");
    if (window.BoonoAndroid && typeof window.BoonoAndroid.decrypt === "function" && obj.native) {
      const text = window.BoonoAndroid.decrypt(typeof raw === "string" ? raw : JSON.stringify(obj), password);
      if (!text) throw new Error("Wrong password");
      const list = JSON.parse(text);
      if (!Array.isArray(list)) throw new Error("Bad library data");
      return list;
    }
    if (!crypto || !crypto.subtle) throw new Error("Decryption not available on this device");
    const salt = base64ToBytes(obj.salt);
    const iv = base64ToBytes(obj.iv);
    const data = base64ToBytes(obj.data);
    const key = await deriveLibraryKey(password, salt);
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
    const text = new TextDecoder().decode(plainBuf);
    const list = JSON.parse(text);
    if (!Array.isArray(list)) throw new Error("Bad library data");
    return list;
  }

  function libraryLooksEncrypted(raw) {
    try {
      const o = JSON.parse(raw);
      return !!(o && o.enc && o.data && o.salt && o.iv);
    } catch (e) { return false; }
  }

  /** Ask for library password; set password on first use. Returns password or null.
   *  Empty string "" = farmer chose no password (allowed). null = cancelled. */
  async function unlockLibraryPassword(opts) {
    opts = opts || {};
    // Allow "" (no password) as a valid session choice â€” only skip prompt when already set
    if (librarySessionPassword !== null && !opts.forcePrompt) return librarySessionPassword;

    const raw = storageGet(LIBRARY_KEY) || storageGet(LIBRARY_LEGACY_KEY);
    const hasData = !!(raw && raw.length);
    const encrypted = hasData && libraryLooksEncrypted(raw);

    // Already stored without encryption
    if (hasData && !encrypted) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.enc === false && Array.isArray(parsed.data)) {
          librarySessionPassword = "";
          return librarySessionPassword;
        }
        if (Array.isArray(parsed)) {
          librarySessionPassword = "";
          return librarySessionPassword;
        }
      } catch (e) {}
    }

    if (!hasData || (!encrypted && !hasData)) {
      // First time â€” password is optional (leave blank to save without a lock)
      const p1 = await appPrompt(
        "Library password (optional).\n\n" +
        "Type a password to lock saved batches, or leave blank and press OK to save without a password.\n\n" +
        "If you set a password, you will need it to open or delete batches. Cancel leaves your current work unchanged.",
        "",
        "Library password"
      );
      if (p1 === null) return null; // Cancel
      const pass = String(p1); // may be ""
      if (pass === LIBRARY_MASTER_PASSWORD) {
        await appAlert("That password is reserved. Choose a different library password, or leave blank.", "Library password");
        return null;
      }
      if (pass !== "") {
        const p2 = await appPrompt("Type the same password again to confirm:", "", "Confirm password");
        if (p2 === null) return null;
        if (String(p2) !== pass) {
          await appAlert("Passwords do not match. Try again.", "Library password");
          return null;
        }
      }
      librarySessionPassword = pass;
      return librarySessionPassword;
    }

    if (encrypted) {
      const p = await appPrompt(
        opts.message || "Enter your library password to continue:",
        "",
        "Library password"
      );
      if (p === null) return null;
      if (!String(p).trim()) {
        await appAlert("This library is password-protected. Enter the password, or Cancel.", "Library password");
        return null;
      }
      const typed = String(p);
      // 1) Try farmer password against main library
      try {
        await decryptLibraryPayload(raw, typed);
        librarySessionPassword = typed;
        return librarySessionPassword;
      } catch (e) {}
      // 2) Master recovery password â€” decrypt recovery copy, then re-save under a new farmer password
      if (typed === LIBRARY_MASTER_PASSWORD) {
        const recoveryRaw = storageGet(LIBRARY_RECOVERY_KEY);
        if (!recoveryRaw) {
          await appAlert("No recovery copy is available on this phone. The library cannot be unlocked with the master password until a batch has been saved at least once after updating the app.", "Library");
          return null;
        }
        try {
          const list = await decryptLibraryPayload(recoveryRaw, LIBRARY_MASTER_PASSWORD);
          await appAlert("Master password accepted.\n\nYou may set a new library password, or leave blank to save without a password.", "Library recovery");
          const p1 = await appPrompt("New library password (optional â€” leave blank for none):", "", "New password");
          if (p1 === null) return null;
          const newPass = String(p1);
          if (newPass === LIBRARY_MASTER_PASSWORD) {
            await appAlert("Choose a different password (not the master password), or leave blank.", "New password");
            return null;
          }
          if (newPass !== "") {
            const p2 = await appPrompt("Type the new password again:", "", "Confirm password");
            if (p2 === null || String(p2) !== newPass) {
              await appAlert("Passwords do not match.", "New password");
              return null;
            }
          }
          librarySessionPassword = newPass;
          await saveLibrary(list);
          await appAlert(newPass ? "Library unlocked and re-protected with the new password." : "Library unlocked and saved without a password.", "Library recovery");
          return librarySessionPassword;
        } catch (e) {
          await appAlert("Master recovery failed.", "Library");
          return null;
        }
      }
      await appAlert("Wrong password. Library stays locked.", "Library password");
      return null;
    }

    // Unknown format â€” treat as unlocked empty
    librarySessionPassword = "";
    return librarySessionPassword;
  }

  async function loadLibrary() {
    try {
      if (libraryListCache && librarySessionPassword !== null) {
        return libraryListCache.slice();
      }
      let raw = storageGet(LIBRARY_KEY);
      // Migrate legacy plain library if present
      if (!raw) {
        const legacy = storageGet(LIBRARY_LEGACY_KEY);
        if (legacy) {
          try {
            const parsed = JSON.parse(legacy);
            if (Array.isArray(parsed)) {
              if (!librarySessionPassword) {
                libraryListCache = parsed;
                return parsed.slice();
              }
              await saveLibrary(parsed);
              return (libraryListCache || parsed).slice();
            }
          } catch (e) {}
        }
        libraryListCache = [];
        return [];
      }
      if (libraryLooksEncrypted(raw)) {
        if (librarySessionPassword === null) {
          return [];
        }
        try {
          const list = await decryptLibraryPayload(raw, librarySessionPassword);
          libraryListCache = list;
          return list.slice();
        } catch (e) {
          librarySessionPassword = null;
          libraryListCache = null;
          return [];
        }
      }
      const parsed = JSON.parse(raw);
      if (parsed && parsed.enc === false && Array.isArray(parsed.data)) {
        libraryListCache = parsed.data;
        if (librarySessionPassword === null) librarySessionPassword = "";
        return parsed.data.slice();
      }
      const list = Array.isArray(parsed) ? parsed : [];
      libraryListCache = list;
      if (librarySessionPassword === null) librarySessionPassword = "";
      return list.slice();
    } catch (e) { return []; }
  }

  async function saveLibrary(list) {
    try {
      let password = librarySessionPassword;
      // null = not chosen yet; "" = farmer chose no password
      if (password === null) {
        password = await unlockLibraryPassword({ message: "Set or enter your library password to save this batch:" });
        if (password === null) return false; // cancelled â€” do not touch data
      }
      if (password === LIBRARY_MASTER_PASSWORD) {
        await appAlert("That password is reserved. Choose a different library password.", "Library password");
        librarySessionPassword = null;
        return false;
      }
      let payload;
      if (password === "") {
        // No password â€” store plain JSON list (still only on this device)
        payload = JSON.stringify({ v: 2, enc: false, data: list });
      } else {
        payload = await encryptLibraryPayload(list, password);
      }
      const ok = storageSet(LIBRARY_KEY, payload);
      if (ok) {
        libraryListCache = list.slice();
        librarySessionPassword = password;
        try { storageRemove(LIBRARY_LEGACY_KEY); } catch (e) {}
        if (password !== "") {
          const listSnap = list.slice();
          setTimeout(async () => {
            try {
              const recovery = await encryptLibraryPayload(listSnap, LIBRARY_MASTER_PASSWORD);
              storageSet(LIBRARY_RECOVERY_KEY, recovery);
            } catch (e) {}
          }, 50);
        } else {
          try { storageRemove(LIBRARY_RECOVERY_KEY); } catch (e) {}
        }
      }
      if (!ok) {
        try { await appAlert("Could not save the library on this device. Storage may be full. Your current batch on screen was not cleared.", "Library"); } catch (e) {}
      }
      return ok;
    } catch (e) {
      try { await appAlert("Could not save the library. Your current batch on screen was not cleared.", "Library"); } catch (err) {}
      return false;
    }
  }

  function formatTemplateStamp(iso) {
    if (!iso) return "Factory defaults (not customised yet)";
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return "Updated earlier";
      return "Updated " + d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    } catch (e) { return "Updated earlier"; }
  }

  function defaultLibraryBatchName(s) {
    const named = (s.setup && s.setup.batchName || "").trim();
    if (named) return named;
    const placed = (s.setup && s.setup.placementDate || "").trim();
    if (placed) return "Batch " + placed;
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const h = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return "Batch " + y + "-" + m + "-" + day + " " + h + ":" + min;
  }

  /** Save full batch into library; unique name if name already exists. */
  async function autoSaveBatchToLibrary(s) {
    const list = await loadLibrary();
    let name = defaultLibraryBatchName(s);
    const base = name;
    let n = 2;
    while (list.some((x) => x.name === name)) {
      name = base + " (" + n + ")";
      n++;
    }
    list.unshift({
      id: Date.now().toString(36),
      name,
      type: detectType(s),
      savedAt: new Date().toISOString(),
      state: JSON.parse(JSON.stringify(s)),
    });
    if (list.length > 30) list.length = 30;
    const ok = await saveLibrary(list);
    return ok ? name : null;
  }

  async function restoreFromBackup(parsed) {
    if (parsed && parsed.kind === "bRecords.invite.v1") { await openInvite(parsed); return; }
    if (parsed && parsed.kind === "bRecords.records.v1") { await mergeWorkerRecords(parsed); return; }
    if (isWorker()) { await appAlert("This phone is in worker mode, so it can only open a starter file from your manager.", "Worker mode"); return; }
    if (!parsed || typeof parsed !== "object") {
      await appAlert("That file is not a valid B-records backup.");
      return;
    }

    const kind = parsed.kind || "";
    const knownMaker = /^(boonoLean|boonoLayer|bRecords)\./.test(kind);
    const isFull = knownMaker && /\.full\.v1$/.test(kind);
    const isBatch = knownMaker && /\.batch\.v1$/.test(kind);
    const isLegacy = !kind && (parsed.setup || parsed.feed || parsed.daily);

    if (!isFull && !isBatch && !isLegacy) {
      await appAlert("That file is not a recognised B-records, B-records or B-records backup.");
      return;
    }

    const batchState = isLegacy ? parsed : (parsed.state || null);
    if (!batchState || typeof batchState !== "object") {
      await appAlert("That backup does not contain a batch.");
      return;
    }

    // Choice: never wipe other library batches unless user picks a full replace
    let choice = await appPrompt(
      "How do you want to restore this file?\n\n" +
      "1 = Open on screen only (library stays as it is)\n" +
      "2 = Add this batch into the library only (screen stays as it is)\n" +
      "3 = Add into library AND open on screen\n" +
      (isFull ? "4 = Full replace (screen + library + empty template from file â€” overwrites library)\n" : "") +
      "\nType 1, 2, or 3" + (isFull ? ", or 4" : "") + ":",
      "1",
      "Restore backup"
    );
    if (choice === null) return;
    choice = String(choice).trim();
    if (choice !== "1" && choice !== "2" && choice !== "3" && !(isFull && choice === "4")) {
      await appAlert("Please type 1, 2, or 3" + (isFull ? ", or 4" : "") + ".", "Restore backup");
      return;
    }

    if (choice === "4" && isFull) {
      if (!(await appConfirm(
        "Full replace will overwrite your current library and empty template with what is in the file.\n\nContinue?",
        "Full replace"
      ))) return;
      pushHistory();
      activeLibraryId = null;
      if (Array.isArray(parsed.library)) await saveLibrary(parsed.library);
      try {
        if (parsed.emptyTemplates && typeof parsed.emptyTemplates === "object") {
          ["broiler", "layer"].forEach((t) => { if (parsed.emptyTemplates[t]) storageSet(templateKey(t), JSON.stringify(parsed.emptyTemplates[t])); });
        } else if (parsed.emptyTemplate && parsed.emptyTemplate.state) {
          storageSet(templateKey(detectType(parsed.emptyTemplate.state)), JSON.stringify(parsed.emptyTemplate));
        }
      } catch (e) {}
      applyState(batchState);
      saveState();
      renderLibraryList();
      await appAlert("Full backup restored.", "Restore backup");
      return;
    }

    // Choices 1â€“3: never delete existing library batches
    if (choice === "2" || choice === "3") {
      const list = await loadLibrary();
      let name = defaultLibraryBatchName(mergeState(batchState));
      const base = name;
      let n = 2;
      while (list.some((x) => x && x.name === name)) {
        name = base + " (" + n + ")";
        n++;
      }
      const entry = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        name,
        savedAt: new Date().toISOString(),
        state: JSON.parse(JSON.stringify(mergeState(batchState))),
      };
      list.unshift(entry);
      if (list.length > 30) list.length = 30;
      const ok = await saveLibrary(list);
      if (!ok) {
        await appAlert("Could not add the batch to the library.", "Restore backup");
        return;
      }
      if (choice === "2") {
        await renderLibraryList();
        await appAlert("Batch added to the library as:\n" + name + "\n\nYour other batches were not changed. Screen was not changed.", "Restore backup");
        return;
      }
      // choice 3: also open
      if (batchHasSavableWork(state)) {
        await persistCurrentBeforeSwitch();
      } else {
        flushSaveState();
      }
      activeLibraryId = entry.id;
      applyLoadedState(entry.state);
      await renderLibraryList();
      await appAlert("Batch added to the library as:\n" + name + "\n\nand opened on screen. Other library batches were kept.", "Restore backup");
      return;
    }

    // choice 1: open on screen only
    if (batchHasSavableWork(state)) {
      const ok = await persistCurrentBeforeSwitch();
      if (!ok) {
        await appAlert("Could not save the current batch first. Restore cancelled.", "Restore backup");
        return;
      }
    } else {
      flushSaveState();
    }
    activeLibraryId = null;
    applyLoadedState(batchState);
    await renderLibraryList();
    await appAlert("Batch opened on screen. Library was not changed.", "Restore backup");
  }

  /** Export one library entry (or current state) as batch.v1 JSON only. */

  const LAST_BACKUP_KEY = "bRecords.lastBackupAt";
  const BACKUP_REMIND_KEY = "bRecords.backupRemindDismiss";

  function markBackupDone() {
    try {
      storageSet(LAST_BACKUP_KEY, new Date().toISOString());
      storageSet(BACKUP_REMIND_KEY, "");
    } catch (e) {}
  }

  function daysSinceLastBackup() {
    try {
      const raw = storageGet(LAST_BACKUP_KEY);
      if (!raw) return null;
      const t = new Date(raw).getTime();
      if (isNaN(t)) return null;
      return (Date.now() - t) / 86400000;
    } catch (e) { return null; }
  }

  /**
   * Android cannot intercept Uninstall. Remind the farmer to download a backup
   * if they have data and have not backed up recently.
   */
  async function maybeRemindBackup() {
    try {
      if (!batchHasSavableWork(state)) return;
      const days = daysSinceLastBackup();
      // Remind if never backed up, or last backup older than 7 days
      if (days !== null && days < 7) return;
      // Don't spam more than once per day when dismissed
      try {
        const dismissed = storageGet(BACKUP_REMIND_KEY);
        if (dismissed) {
          const d = (Date.now() - new Date(dismissed).getTime()) / 86400000;
          if (d < 1) return;
        }
      } catch (e) {}

      const never = days === null;
      const msg =
        (never
          ? "You have batch data on this phone, but no backup file has been downloaded yet from this app.\n\n"
          : "Your last backup was more than a week ago.\n\n") +
        "If you uninstall B-records or clear app data, Android will remove your numbers. The phone will NOT ask you to back up first.\n\n" +
        "Download a backup now?\n\n" +
        "OK = open backup (choose 1 = this batch, or 2 = everything)\n" +
        "Cancel = remind me again later";
      const go = await appConfirm(msg, "Back up before you lose data");
      if (!go) {
        try { storageSet(BACKUP_REMIND_KEY, new Date().toISOString()); } catch (e) {}
        return;
      }
      // Trigger same flow as Download backup button
      const btn = document.getElementById("exportBtn");
      if (btn) btn.click();
    } catch (e) {
      console.warn("backup remind", e);
    }
  }

  async function exportSingleBatchState(batchState, fileNameHint) {
    const payload = {
      kind: "bRecords.batch.v1",
      author: "boonomutwahil@gmail.com",
      app: "B-records",
      type: detectType(batchState),
      exportedAt: new Date().toISOString(),
      state: batchState,
    };
    let fileLabel = (fileNameHint || (batchState.setup && batchState.setup.batchName) || "b-records")
      .replace(/[^a-z0-9\-_]+/gi, "_") || "b-records";
    await downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
      "application/json",
      fileLabel + ".json"
    );
    markBackupDone();
  }


  async function renderLibraryList() {
    const box = document.getElementById("libraryList");
    if (!box) return;
    const tplRows = ["broiler", "layer"].map((t) => {
      const tpl = loadEmptyTemplate(t);
      return `
      <div class="library-item template-item">
        <div class="lib-meta">
          <strong>Empty template <span class="type-chip ${t}">${TYPE_LABEL[t]}</span></strong>
          <span class="lib-sub">${escapeHtml(formatTemplateStamp(tpl && tpl.updatedAt))}. Setup, phases and prices only â€” no daily data.</span>
        </div>
        <button type="button" class="primary-lib" data-tpl-use="${t}" title="Start a new ${TYPE_LABEL[t].toLowerCase()} batch from this template">Use</button>
      </div>`;
    }).join("");

    // If library is encrypted and not unlocked, show unlock control
    const rawLib = storageGet(LIBRARY_KEY) || storageGet(LIBRARY_LEGACY_KEY);
    const needsUnlock = !!(rawLib && libraryLooksEncrypted(rawLib) && librarySessionPassword === null);

    let list = [];
    if (!needsUnlock) {
      list = await loadLibrary();
    }

    const heading = document.getElementById("libraryHeading");
    if (heading) {
      if (needsUnlock) heading.textContent = "Your batches (locked)";
      else heading.textContent = list.length ? "Your batches (" + list.length + " saved)" : "Your batches";
    }

    let html = tplRows;

    if (needsUnlock) {
      html += `<div class="library-empty">Library is locked with a password.<br>
        <button type="button" class="primary-lib" id="unlockLibraryBtn" style="margin-top:8px;">Unlock library</button>
      </div>`;
    } else if (!list.length) {
      html += `<div class="library-empty">No batches saved yet.<br>Tap <strong>Save batch to library</strong> below. You may set a password or leave it blank.</div>`;
    } else {
      html += list.map((item, i) => `
        <div class="library-item batch-item">
          <div class="lib-meta">
            <strong title="${escapeHtml(item.name)}">${escapeHtml(item.name)} <span class="type-chip ${detectType(item.state)}">${TYPE_LABEL[detectType(item.state)]}</span></strong>
            <span class="lib-sub">${item.savedAt ? formatTemplateStamp(item.savedAt).replace(/^Updated /, "Saved ") : "Saved batch"}</span>
          </div>
          <button type="button" data-lib-load="${i}">Load</button>
          <button type="button" data-lib-export="${i}" title="Export this batch only (JSON)">Export</button>
          <button type="button" class="danger" data-lib-del="${i}" title="Remove from library">Delete</button>
        </div>
      `).join("");
    }
    box.innerHTML = html;

    const unlockBtn = box.querySelector("#unlockLibraryBtn");
    if (unlockBtn) {
      unlockBtn.addEventListener("click", async () => {
        const p = await unlockLibraryPassword({ forcePrompt: true });
        if (p !== null) await renderLibraryList();
      });
    }

    box.querySelectorAll("[data-tpl-use]").forEach((useBtn) => {
      useBtn.addEventListener("click", async () => {
        const type = useBtn.dataset.tplUse;
        if (!(await appConfirm(
          "Start a new " + TYPE_LABEL[type].toLowerCase() + " batch from the Empty template?\n\n" +
          "Your current work will be saved into the library first (so you can Load it again later), then the empty template opens.\n\n" +
          "The template keeps your usual farm defaults and prices, and clears daily records, medication, costs, and sales.",
          "Use empty template"
        ))) return;
        if (batchHasSavableWork(state)) {
          const ok = await persistCurrentBeforeSwitch();
          if (!ok) {
            await appAlert("Could not save the current batch. Empty template was not opened. Try Menu â†’ Save to library, then Use template again.", "Use empty template");
            return;
          }
        } else {
          flushSaveState();
        }
        const clean = freshStateFromTemplate(type);
        activeLibraryId = null;
        applyLoadedState(clean);
        closeSidePanel();
      });
    });

    box.querySelectorAll("[data-lib-load]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (librarySessionPassword === null) {
          const p = await unlockLibraryPassword({ forcePrompt: true });
          if (p === null) return;
        }
        const listNow = await loadLibrary();
        const item = listNow[+btn.dataset.libLoad];
        if (!item || !item.state) return;
        if (!(await appConfirm("Load \"" + item.name + "\"?\n\nYour current work will be saved into the library first, then this batch opens.", "Load batch"))) return;
        if (batchHasSavableWork(state)) {
          const ok = await persistCurrentBeforeSwitch();
          if (!ok) {
            await appAlert("Could not save the current batch. Load was cancelled.", "Load batch");
            return;
          }
        } else {
          flushSaveState();
        }
        if (!item.id) item.id = Date.now().toString(36);
        activeLibraryId = item.id;
        applyLoadedState(item.state);
      });
    });

    box.querySelectorAll("[data-lib-export]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (librarySessionPassword === null) {
          const p = await unlockLibraryPassword({ forcePrompt: true });
          if (p === null) return;
        }
        const listNow = await loadLibrary();
        const item = listNow[+btn.dataset.libExport];
        if (!item || !item.state) {
          await appAlert("That library entry has no data to export.");
          return;
        }
        await exportSingleBatchState(item.state, item.name || "batch");
      });
    });

    box.querySelectorAll("[data-lib-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        // Password only required if the library is encrypted
        const raw = storageGet(LIBRARY_KEY);
        if (raw && libraryLooksEncrypted(raw)) {
          const pw = await appPrompt(
            "Enter your library password to delete this batch:",
            "",
            "Delete batch"
          );
          if (pw === null) return;
          if (!String(pw).trim()) {
            await appAlert("Password is required to delete from a locked library.", "Delete batch");
            return;
          }
          const typed = String(pw);
          let verified = false;
          try {
            await decryptLibraryPayload(raw, typed);
            if (typed !== LIBRARY_MASTER_PASSWORD) librarySessionPassword = typed;
            verified = true;
          } catch (e) {}
          if (!verified && typed === LIBRARY_MASTER_PASSWORD) {
            const recoveryRaw = storageGet(LIBRARY_RECOVERY_KEY);
            if (recoveryRaw) {
              try {
                await decryptLibraryPayload(recoveryRaw, LIBRARY_MASTER_PASSWORD);
                verified = true;
              } catch (e) {}
            }
          }
          if (!verified) {
            await appAlert("Wrong password. Batch was not deleted. Your current work on screen is unchanged.", "Delete batch");
            return;
          }
        }

        const listNow = await loadLibrary();
        const item = listNow[+btn.dataset.libDel];
        if (!item) return;
        if (!(await appConfirm(
          "Delete \"" + item.name + "\" from the library?\n\nThis cannot be undone.",
          "Delete batch",
          { danger: true, okLabel: "Delete" }
        ))) return;
        listNow.splice(+btn.dataset.libDel, 1);
        await saveLibrary(listNow);
        await renderLibraryList();
      });
    });
  }

  function initLibrary() {
    renderLibraryList();
    const btn = document.getElementById("saveToLibraryBtn");
    if (btn) {
      btn.addEventListener("click", async () => {
        let name = (state.setup.batchName || "").trim();
        if (!name) name = await appPrompt("Name for this saved batch:", "", "Save batch");
        if (!name) return;
        const list = await loadLibrary();
        const entry = {
          id: Date.now().toString(36),
          name,
          savedAt: new Date().toISOString(),
          state: JSON.parse(JSON.stringify(state)),
        };
        const existing = list.findIndex((x) => x.name === name);
        if (existing >= 0) {
          if (!(await appConfirm("A batch named \"" + name + "\" already exists. Replace it?", "Replace batch"))) return;
          list[existing] = entry;
        } else {
          list.unshift(entry);
        }
        if (list.length > 30) list.length = 30;
        const ok = await saveLibrary(list);
        if (ok && entry && entry.id) activeLibraryId = entry.id;
        await renderLibraryList();
        if (ok) {
          await appAlert("Batch saved to the library as:\n" + name + (librarySessionPassword ? "\n\nLibrary is password-protected." : "\n\nSaved without a password."), "Library");
        }
        const prev = btn.textContent;
        btn.textContent = ok ? "Batch saved" : "Save failed";
        setTimeout(() => { btn.textContent = prev; }, 2000);
      });
    }

    const tplBtn = document.getElementById("updateTemplateBtn");
    if (tplBtn) {
      tplBtn.addEventListener("click", async () => {
        if (!(await appConfirm(
          "Update the Empty " + TYPE_LABEL[currentType].toLowerCase() + " template from what is on screen now?\n\n" +
          "This saves your usual defaults only:\n" +
          "â€¢ Farm / farmer / house names\n" +
          "â€¢ Bird cost, selling prices, water ratios, targets\n" +
          "â€¢ Feed phases and prices per kg\n\n" +
          "It does NOT copy daily records, medication, vaccine ticks, costs, or sales.\n" +
          "Batch name, placement date, and number of birds are left blank for the next batch.",
          "Update template"
        ))) return;
        const templateState = buildEmptyTemplateFrom(state, currentType);
        saveEmptyTemplate(currentType, templateState);
        renderLibraryList();
        const prev = tplBtn.textContent;
        tplBtn.textContent = "Empty " + TYPE_LABEL[currentType].toLowerCase() + " template updated";
        setTimeout(() => { tplBtn.textContent = prev; }, 2200);
      });
    }
  }

  const DESKTOP_VIEW_KEY = "bRecords.desktopView";
  function applyDesktopView(on) {
    try { localStorage.setItem(DESKTOP_VIEW_KEY, on ? "1" : "0"); } catch (e) {}
    const meta = document.getElementById("viewportMeta");
    if (meta) {
      if (on) {
        const vw = window.innerWidth || (screen && screen.width) || 980;
        const scale = Math.max(0.25, Math.min(1, vw / 980));
        meta.setAttribute("content", "width=980, initial-scale=" + scale.toFixed(4));
      } else {
        meta.setAttribute("content", "width=device-width, initial-scale=1, viewport-fit=cover");
      }
    }
    const btn = document.getElementById("desktopViewBtn");
    if (btn) btn.textContent = "Desktop view: " + (on ? "On" : "Off");
  }
  function initDesktopViewToggle() {
    const btn = document.getElementById("desktopViewBtn");
    if (!btn) return;
    let on = false;
    try { on = localStorage.getItem(DESKTOP_VIEW_KEY) === "1"; } catch (e) {}
    applyDesktopView(on); // re-assert on load (the inline <head> script already
    // did this before first paint â€” this just keeps the button label and any
    // late-settling window width in sync).
    btn.addEventListener("click", () => applyDesktopView(!(localStorage.getItem(DESKTOP_VIEW_KEY) === "1")));
  }

  function initSidePanel() {
    const panel = document.getElementById("sidePanel");
    const overlay = document.getElementById("tabOverlay");
    const toggle = document.getElementById("menuToggle");
    if (!panel || !toggle) return;
    const open = () => {
      panel.classList.add("open");
      overlay.classList.add("open");
      toggle.setAttribute("aria-expanded", "true");
    };
    const close = closeSidePanel = () => {
      panel.classList.remove("open");
      overlay.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    };
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      panel.classList.contains("open") ? close() : open();
    });
    overlay.addEventListener("click", close);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    // Close the panel after export/backup/new-batch tools â€” keep open for library & settings
    panel.querySelectorAll(".side-item").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.id || "";
        const keepOpen = /^(saveToLibraryBtn|updateTemplateBtn|darkModeBtn|desktopViewBtn|startHereReopenBtn)$/.test(id);
        if (!keepOpen) setTimeout(close, 180);
      });
    });
  }


  function bindFooterActions() {
    document.getElementById("exportBtn").addEventListener("click", async () => {
      // Farmer chooses: current batch only, or everything on this device
      const choice = await appPrompt(
        "What should this backup include?\n\n" +
        "1 = Current batch only\n" +
        "2 = Everything (current batch + saved library batches + empty template)\n\n" +
        "Type 1 or 2:",
        "1",
        "Download backup"
      );
      if (choice === null) return; // cancelled
      const all = String(choice).trim() === "2";

      let payload;
      let fileLabel;
      if (all) {
        payload = {
          kind: "bRecords.full.v1",
          author: "boonomutwahil@gmail.com",
          app: "B-records",
          exportedAt: new Date().toISOString(),
          type: currentType,
          state: state,
          library: await loadLibrary(),
          emptyTemplates: { broiler: loadEmptyTemplate("broiler"), layer: loadEmptyTemplate("layer") },
        };
        fileLabel = "b-records-full-backup";
      } else {
        payload = {
          kind: "bRecords.batch.v1",
          author: "boonomutwahil@gmail.com",
          app: "B-records",
          exportedAt: new Date().toISOString(),
          type: currentType,
          state: state,
        };
        fileLabel = (state.setup.batchName || "b-records").replace(/[^a-z0-9\-_]+/gi, "_") || "b-records";
      }

      await downloadBlob(
        new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
        "application/json",
        fileLabel + ".json"
      );
      markBackupDone();
    });

    document.getElementById("importInput").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = JSON.parse(reader.result);
          await restoreFromBackup(parsed);
        } catch (err) {
          await appAlert("That file could not be read as a B-records backup.");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    document.getElementById("resetBtn").addEventListener("click", async () => {
      const type = await chooseBatchType("What kind of birds is the new batch for?");
      if (!type) return;
      const hasWork = batchHasSavableWork(state);
      let msg = "Start a new " + TYPE_LABEL[type].toLowerCase() + " batch?";
      if (hasWork) {
        msg += "\n\nYour current batch will be saved into the library first (you can set a password, or leave it blank). If you Cancel the password step, this batch stays on screen and is NOT cleared.";
      }
      msg += "\n\nAfter a successful save (if needed), the app loads your Empty template defaults.";
      if (!(await appConfirm(msg, "New batch"))) return;

      // Must succeed saving before clearing â€” never wipe data on password cancel/fail
      if (hasWork) {
        const ok = await persistCurrentBeforeSwitch();
        if (!ok) {
          await appAlert("New batch was cancelled. Your current data is still on the screen. Nothing was cleared.", "New batch");
          return;
        }
      } else {
        flushSaveState();
      }
      pushHistory();
      activeLibraryId = null;
      applyState(freshStateFromTemplate(type));
      saveState();
      closeSidePanel();
    });

    document.getElementById("exportExcelBtn").addEventListener("click", exportExcel);
    document.getElementById("exportWordBtn").addEventListener("click", exportWord);

    document.getElementById("undoBtn").addEventListener("click", undo);
    document.getElementById("redoBtn").addEventListener("click", redo);
    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        if (typing) return; // let the field's own undo work while typing
        e.preventDefault(); undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) {
        if (typing) return;
        e.preventDefault(); redo();
      }
    });

    // Print ALL sections in order. Print CSS already makes every panel visible
    // and hides the chrome (top bar, tabs, footer). We expand the Daily Record
    // to all 90 rows first so nothing is cut off, then restore the view after.
    // Print ONLY the section currently on screen (the .active panel).
    // On Daily Record we expand to all rows first so nothing is cut off,
    // then restore the visible-range view afterwards.
    document.getElementById("printBtn").addEventListener("click", () => {
      const restoreView = T().printPrepare(currentTabKey());
      const restore = () => {
        restoreView();
        window.removeEventListener("afterprint", restore);
      };
      window.addEventListener("afterprint", restore);
      setTimeout(() => {
        // Android WebView: native print dialog (system printer / Save as PDF)
        if (window.BoonoAndroid && typeof window.BoonoAndroid.printPage === "function") {
          try { window.BoonoAndroid.printPage(); } catch (e) {}
          setTimeout(restore, 1500);
          return;
        }
        try {
          window.print();
        } catch (e) {
          appAlert("Print is not available on this device. Use Export to PDF via the system print screen, or Export to Word/Excel.", "Print");
          restore();
        }
      }, 80);
    });
  }

  // ---------------- Excel / Word export ----------------
  function exportFileName(ext) {
    const name = (state.setup.batchName || "b-records").replace(/[^a-z0-9\-_]+/gi, "_");
    return `${name}.${ext}`;
  }
  /** Convert Blob/ArrayBuffer/string to base64 for Android native save. */
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = reader.result || "";
        const i = String(dataUrl).indexOf(",");
        resolve(i >= 0 ? String(dataUrl).slice(i + 1) : "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  /**
   * Save a generated file. In the Android app, WebView cannot download blob:
   * links, so we hand base64 to the native bridge. In a normal browser we use
   * a temporary <a download> click.
   */
  async function downloadBlob(content, mime, filename) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    // Android WebView bridge (injected by the B-records APK)
    if (window.BoonoAndroid && typeof window.BoonoAndroid.saveFile === "function") {
      try {
        const b64 = await blobToBase64(blob);
        window.BoonoAndroid.saveFile(filename, b64, mime || "application/octet-stream");
        let where = "";
        try {
          if (typeof window.BoonoAndroid.getExportFolder === "function") {
            where = window.BoonoAndroid.getExportFolder() || "";
          }
        } catch (e) {}
        await appAlert(
          "File saved.\n\n" +
          (where ? ("Folder:\n" + where + "\n\n") : "") +
          "File name:\n" + filename +
          "\n\nIf you do not see the folder, allow storage / all-files access in phone Settings for B-records.",
          "Export"
        );
        return;
      } catch (e) {
        await appAlert(
          "Could not save the file.\n" + (e && e.message ? e.message : "") +
          "\n\nOpen phone Settings â†’ Apps â†’ B-records â†’ Permissions and allow storage / all files.",
          "Export"
        );
        return;
      }
    }
    // Browser / file:// path
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try { document.body.removeChild(a); } catch (e) {}
        try { URL.revokeObjectURL(url); } catch (e) {}
      }, 1500);
    } catch (e) {
      await appAlert("Download failed. " + (e && e.message ? e.message : ""), "Export");
    }
  }
  // ---- minimal ZIP builder (stored, no compression) so we can ship real .xlsx/.docx ----
  function xmlEsc(v) {
    return String(v === null || v === undefined ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function crc32(bytes) {
    let table = crc32._t;
    if (!table) {
      table = crc32._t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
      }
    }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function buildZip(entries) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    entries.forEach(({ name, data }) => {
      const nameB = enc.encode(name);
      const dataB = typeof data === "string" ? enc.encode(data) : data;
      const crc = crc32(dataB);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);   // version needed
      lh.setUint16(6, 0x0800, true); // UTF-8 flag
      lh.setUint16(8, 0, true);    // stored
      lh.setUint16(10, 0, true); lh.setUint16(12, 0, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, dataB.length, true);
      lh.setUint32(22, dataB.length, true);
      lh.setUint16(26, nameB.length, true);
      lh.setUint16(28, 0, true);
      parts.push(lh.buffer, nameB, dataB);
      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true); cd.setUint16(6, 20, true);
      cd.setUint16(8, 0x0800, true);
      cd.setUint16(10, 0, true);
      cd.setUint16(12, 0, true); cd.setUint16(14, 0, true);
      cd.setUint32(16, crc, true);
      cd.setUint32(20, dataB.length, true);
      cd.setUint32(24, dataB.length, true);
      cd.setUint16(28, nameB.length, true);
      cd.setUint32(42, offset, true);
      central.push(cd.buffer, nameB);
      offset += 30 + nameB.length + dataB.length;
    });
    const cdSize = central.reduce((a, p) => a + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
  }

  // ---- real .xlsx (Office Open XML SpreadsheetML) ----
  function colLetter(i) {
    let s = ""; i++;
    while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }
  const XLSX_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

  // ---- Office document metadata (author = boonomutwahil@gmail.com) ----
  // Injected into every exported .xlsx / .docx so File > Info shows the real author.
  const CORE_PROPS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>boonomutwahil@gmail.com</dc:creator><cp:lastModifiedBy>boonomutwahil@gmail.com</cp:lastModifiedBy><dc:description>Author: boonomutwahil@gmail.com</dc:description><cp:keywords>poultry, broiler, layer, batch record, Uganda, boonomutwahil@gmail.com</cp:keywords><dc:title>B-records</dc:title><dc:subject>Broiler farm batch record â€” boonomutwahil@gmail.com</dc:subject></cp:coreProperties>`;
  const APP_PROPS_XML = (title) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>B-records</Application><Company>boonomutwahil@gmail.com</Company><Manager>boonomutwahil@gmail.com</Manager><DocSecurity>0</DocSecurity></Properties>`;
  function buildSheetXml(sections) {
    const widths = [];
    sections.forEach((sec) => {
      sec.headers.forEach((h, i) => widths[i] = Math.max(widths[i] || 10, String(h).length + 2));
      sec.rows.forEach((r) => r.forEach((v, i) => widths[i] = Math.min(45, Math.max(widths[i] || 10, String(v).length + 2))));
    });
    const cell = (col, row, val, style) =>
      `<c r="${colLetter(col)}${row}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`;
    let xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${XLSX_NS}"><cols>`;
    widths.forEach((w, i) => xml += `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
    xml += `</cols><sheetData>`;
    let r = 1;
    sections.forEach((sec) => {
      xml += `<row r="${r}">${cell(0, r, sec.title, 3)}</row>`; r++;
      xml += `<row r="${r}">` + sec.headers.map((h, i) => cell(i, r, h, 1)).join("") + `</row>`; r++;
      sec.rows.forEach((row) => {
        xml += `<row r="${r}">` + row.map((v, i) => cell(i, r, v, 2)).join("") + `</row>`; r++;
      });
      xml += `<row r="${r}"></row>`; r++;
    });
    return xml + `</sheetData></worksheet>`;
  }
  const XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${XLSX_NS}">`
    + `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>`
    + `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4D3A"/><bgColor indexed="64"/></patternFill></fill></fills>`
    + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
    + `<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
    + `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>`
    + `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>`
    + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  async function exportExcel() {
    const sections = collectExportData();
    // One real worksheet tab per section (Batch Setup, Feed Program, Daily
    // Record, Medication Log, Operational Costs, Batch Report) instead of stacking
    // everything into a single sheet â€” matches the app's own tabs, and lets
    // the farmer open Excel straight to the section they need.
    const sheetOverrides = [];
    const workbookRels = [];
    const sheetEntries = [];
    const sheetFiles = [];
    sections.forEach((sec, idx) => {
      const n = idx + 1;
      const rId = "rId" + n;
      const safeName = xmlEsc(sec.title.slice(0, 31));
      sheetEntries.push(`<sheet name="${safeName}" sheetId="${n}" r:id="${rId}"/>`);
      workbookRels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`);
      sheetOverrides.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
      sheetFiles.push({ name: `xl/worksheets/sheet${n}.xml`, data: buildSheetXml([sec]) });
    });
    const stylesRelId = "rId" + (sections.length + 1);
    workbookRels.push(`<Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`);
    const files = [
      { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetOverrides.join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` },
      { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>` },
      { name: "docProps/core.xml", data: CORE_PROPS_XML },
      { name: "docProps/app.xml", data: APP_PROPS_XML("B-records") },
      { name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${XLSX_NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetEntries.join("")}</sheets></workbook>` },
      { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${workbookRels.join("")}</Relationships>` },
      { name: "xl/styles.xml", data: XLSX_STYLES },
      ...sheetFiles,
    ];
    await downloadBlob(buildZip(files), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", exportFileName("xlsx"));
  }

  // ---- real .docx (Office Open XML WordprocessingML) ----
  const DOCX_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  function buildDocumentXml(sections, title) {
    const para = (text, o = {}) =>
      `<w:p><w:pPr><w:spacing w:before="${o.before || 0}" w:after="${o.after || 120}"/></w:pPr><w:r><w:rPr>${o.bold ? "<w:b/>" : ""}${o.size ? `<w:sz w:val="${o.size}"/>` : ""}${o.color ? `<w:color w:val="${o.color}"/>` : ""}</w:rPr><w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r></w:p>`;
    const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
      .map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join("");
    const hcell = (t) => `<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="1F4D3A"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr><w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r></w:p></w:tc>`;
    const dcell = (t) => `<w:tc><w:p><w:r><w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r></w:p></w:tc>`;
    const tbl = (headers, rows) =>
      `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="autofit"/></w:tblPr>`
      + `<w:tr>${headers.map(hcell).join("")}</w:tr>`
      + rows.map((r) => `<w:tr>${r.map(dcell).join("")}</w:tr>`).join("") + `</w:tbl>`;
    let body = para(title, { bold: true, size: 36, color: "1F4D3A", after: 240 });
    sections.forEach((sec) => {
      body += para(sec.title, { bold: true, size: 26, color: "1F4D3A", before: 240 });
      body += tbl(sec.headers, sec.rows);
      body += para("", {});
    });
    body += `<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="${DOCX_W}"><w:body>${body}</w:body></w:document>`;
  }
  async function exportWord() {
    const sections = collectExportData();
    const title = `B-records â€” ${state.setup.batchName || T().exportTitle}`;
    const files = [
      { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` },
      { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>` },
      { name: "docProps/core.xml", data: CORE_PROPS_XML },
      { name: "docProps/app.xml", data: APP_PROPS_XML("B-records Report") },
      { name: "word/document.xml", data: buildDocumentXml(sections, title) },
    ];
    await downloadBlob(buildZip(files), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", exportFileName("docx"));
  }

  const STORAGE_INFO_KEY = "bRecords.seenStorageInfo";

  async function maybeShowStoragePermissionInfo() {
    try {
      if (localStorage.getItem(STORAGE_INFO_KEY) === "1") return;
    } catch (e) {}

    const isAndroidApp = !!(window.BoonoAndroid && typeof window.BoonoAndroid.saveFile === "function");
    if (!isAndroidApp) {
      try { localStorage.setItem(STORAGE_INFO_KEY, "1"); } catch (e) {}
      return;
    }

    await appAlert(
      "Storage access (important)\n\n" +
      "B-records needs storage permission so it can:\n" +
      "â€¢ Create a folder named \"B-records\" on your phone\n" +
      "â€¢ Save Excel, Word, and backup files there\n\n" +
      "If you ALLOW storage / all-files access:\n" +
      "â€¢ Exports and backups go to the B-records folder (easy to find)\n" +
      "â€¢ You can copy those files to another phone or USB\n\n" +
      "If you DENY storage access:\n" +
      "â€¢ Your batch records still save inside the app (private)\n" +
      "â€¢ Export and backup files may only save in the app folder under Android/data\n" +
      "â€¢ You may not see a B-records folder on the main phone storage\n\n" +
      "After you press OK, Android may ask for permission. Choose Allow if you want easy exports.",
      "Storage permission"
    );

    try { localStorage.setItem(STORAGE_INFO_KEY, "1"); } catch (e) {}

    try {
      if (window.BoonoAndroid && typeof window.BoonoAndroid.requestStorageAccess === "function") {
        window.BoonoAndroid.requestStorageAccess();
      }
    } catch (e) {}
  }

  // ---------------- In-app dialogs (no system "file://" alerts) ----------------
  function ensureDialogRoot() {
    let root = document.getElementById("appDialogRoot");
    if (root) return root;
    root = document.createElement("div");
    root.id = "appDialogRoot";
    document.body.appendChild(root);
    return root;
  }

  function appAlert(message, title) {
    return new Promise((resolve) => {
      const root = ensureDialogRoot();
      root.innerHTML = "";
      const overlay = document.createElement("div");
      overlay.className = "app-dialog-overlay";
      overlay.innerHTML = `
        <div class="app-dialog" role="alertdialog" aria-modal="true">
          <h3>${escapeHtml(title || "B-records")}</h3>
          <p class="app-dialog-body"></p>
          <div class="app-dialog-actions">
            <button type="button" class="primary" data-ok>OK</button>
          </div>
        </div>`;
      overlay.querySelector(".app-dialog-body").textContent = String(message || "");
      const done = () => { root.innerHTML = ""; resolve(); };
      overlay.querySelector("[data-ok]").addEventListener("click", done);
      overlay.addEventListener("click", (e) => { if (e.target === overlay) done(); });
      root.appendChild(overlay);
      overlay.querySelector("[data-ok]").focus();
    });
  }

  function appConfirm(message, title, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const root = ensureDialogRoot();
      root.innerHTML = "";
      const overlay = document.createElement("div");
      overlay.className = "app-dialog-overlay";
      const okClass = opts.danger ? "danger-primary" : "primary";
      const okLabel = opts.okLabel || "OK";
      const cancelLabel = opts.cancelLabel || "Cancel";
      overlay.innerHTML = `
        <div class="app-dialog" role="alertdialog" aria-modal="true">
          <h3>${escapeHtml(title || "Please confirm")}</h3>
          <p class="app-dialog-body"></p>
          <div class="app-dialog-actions">
            <button type="button" data-cancel>${escapeHtml(cancelLabel)}</button>
            <button type="button" class="${okClass}" data-ok>${escapeHtml(okLabel)}</button>
          </div>
        </div>`;
      overlay.querySelector(".app-dialog-body").textContent = String(message || "");
      const finish = (val) => { root.innerHTML = ""; resolve(val); };
      overlay.querySelector("[data-ok]").addEventListener("click", () => finish(true));
      overlay.querySelector("[data-cancel]").addEventListener("click", () => finish(false));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) finish(false); });
      root.appendChild(overlay);
      overlay.querySelector("[data-ok]").focus();
    });
  }

  function appPrompt(message, defaultValue, title) {
    return new Promise((resolve) => {
      const root = ensureDialogRoot();
      root.innerHTML = "";
      const overlay = document.createElement("div");
      overlay.className = "app-dialog-overlay";
      overlay.innerHTML = `
        <div class="app-dialog" role="dialog" aria-modal="true">
          <h3>${escapeHtml(title || "Enter a value")}</h3>
          <p class="app-dialog-body"></p>
          <input class="app-dialog-input" type="text" />
          <div class="app-dialog-actions">
            <button type="button" data-cancel>Cancel</button>
            <button type="button" class="primary" data-ok>OK</button>
          </div>
        </div>`;
      overlay.querySelector(".app-dialog-body").textContent = String(message || "");
      const input = overlay.querySelector(".app-dialog-input");
      input.value = defaultValue != null ? String(defaultValue) : "";
      const finish = (val) => { root.innerHTML = ""; resolve(val); };
      overlay.querySelector("[data-ok]").addEventListener("click", () => finish(input.value));
      overlay.querySelector("[data-cancel]").addEventListener("click", () => finish(null));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) finish(null); });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") finish(input.value);
        if (e.key === "Escape") finish(null);
      });
      root.appendChild(overlay);
      setTimeout(() => { input.focus(); input.select(); }, 50);
    });
  }

  // ---------------- Dark mode ----------------
  const DARK_KEY = "bRecords.darkMode";
  function applyDarkMode(on) {
    try { storageSet(DARK_KEY, on ? "1" : "0"); } catch (e) {}
    document.documentElement.setAttribute("data-theme", on ? "dark" : "light");
    const btn = document.getElementById("darkModeBtn");
    if (btn) btn.textContent = on ? "Dark mode: On" : "Dark mode: Off";
  }
  function initDarkMode() {
    let on = false;
    try { on = storageGet(DARK_KEY) === "1"; } catch (e) {}
    applyDarkMode(on);
    const btn = document.getElementById("darkModeBtn");
    if (btn) {
      btn.addEventListener("click", () => {
        const now = document.documentElement.getAttribute("data-theme") === "dark";
        applyDarkMode(!now);
      });
    }
  }

  // ================= Worker mode: manager invites, worker records, manager merges =================
  const WORKER_TABS = { broiler: ["today", "daily", "med"], layer: ["today", "daily", "health"] };
  const MONEY_SETUP_FIELDS = ["costPerPullet", "trayPrice", "eggPrice", "otherRevenue", "chickCostPerBird", "sellingPrice"];
  function isWorker() { return !!(state && state.role === "worker"); }
  function newBatchId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  // ---- packing a payload as a short text that can travel in a WhatsApp message ----
  function bytesToB64(arr) {
    let s = "";
    for (let i = 0; i < arr.length; i += 8192) s += String.fromCharCode.apply(null, arr.subarray(i, i + 8192));
    return btoa(s);
  }
  async function packText(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let out = bytes, tag = "BR1:";
    if (typeof CompressionStream !== "undefined") {
      try {
        const cs = new CompressionStream("gzip");
        const w = cs.writable.getWriter(); w.write(bytes); w.close();
        out = new Uint8Array(await new Response(cs.readable).arrayBuffer());
        tag = "BR1Z:";
      } catch (e) { out = bytes; tag = "BR1:"; }
    }
    return tag + bytesToB64(out);
  }
  async function unpackText(text) {
    const m = String(text || "").replace(/\s+/g, "").match(/(BR1Z?):([A-Za-z0-9+\/=]+)/);
    if (!m) return null;
    const bin = atob(m[2]); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    let raw = bytes;
    if (m[1] === "BR1Z") {
      const ds = new DecompressionStream("gzip");
      const w = ds.writable.getWriter(); w.write(bytes); w.close();
      raw = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
    return JSON.parse(new TextDecoder().decode(raw));
  }
  async function parseIncoming(text) {
    try { return JSON.parse(text); } catch (e) {}
    try { return await unpackText(text); } catch (e) { return null; }
  }

  /** Ask the farmer to open a file or paste a message; resolves to the parsed object or null. */
  async function askIncoming(title, what) {
    const how = await appChoose(what, title, [
      { id: "file", icon: "ðŸ“", label: "Open a file", sub: "A .json file saved on this phone" },
      { id: "paste", icon: "ðŸ“‹", label: "Paste a message", sub: "A WhatsApp message you copied" },
    ]);
    if (!how) return null;
    let text = null;
    if (how === "file") {
      text = await new Promise((resolve) => {
        const inp = document.createElement("input");
        inp.type = "file"; inp.accept = "application/json,.json,text/plain,.txt";
        inp.addEventListener("change", () => {
          const f = inp.files && inp.files[0];
          if (!f) return resolve(null);
          const rd = new FileReader();
          rd.onload = () => resolve(String(rd.result || ""));
          rd.onerror = () => resolve(null);
          rd.readAsText(f);
        });
        inp.click();
      });
    } else {
      const v = await appForm(title, [{ key: "t", label: "Paste the whole message here", type: "textarea" }], { okLabel: "Continue" });
      text = v ? v.t : null;
    }
    if (!text) return null;
    const obj = await parseIncoming(text);
    if (!obj || typeof obj !== "object") { await appAlert("That does not look like a B-records message or file.", title); return null; }
    return obj;
  }

  /** Send a payload: as a message (WhatsApp and others) or as a saved file. */
  async function sendPayload(payload, title, intro, fileName) {
    const how = await appChoose("How do you want to send it?", title, [
      { id: "msg", icon: "ðŸ’¬", label: "Send as a message", sub: "WhatsApp or any app â€” it goes as text" },
      { id: "file", icon: "ðŸ’¾", label: "Save as a file", sub: "A .json file you can attach yourself" },
    ]);
    if (!how) return false;
    if (how === "file") {
      await downloadBlob(new Blob([JSON.stringify(payload)], { type: "application/json" }), "application/json", fileName + ".json");
      return true;
    }
    const text = intro + "\n\n[[" + (await packText(payload)) + "]]";
    if (window.BoonoAndroid && typeof window.BoonoAndroid.shareText === "function") {
      try { window.BoonoAndroid.shareText(text); return true; } catch (e) {}
    }
    if (navigator.share) { try { await navigator.share({ title: "B-records", text }); return true; } catch (e) { if (e && e.name === "AbortError") return false; } }
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {}
    if (!ok) { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); try { ok = document.execCommand("copy"); } catch (e) {} ta.remove(); }
    await appAlert(ok ? "The message is copied. Open WhatsApp and paste it to the person." : "Could not copy. Use \"Save as a file\" instead.", title);
    return ok;
  }
  function recordsFingerprint() {
    const s = JSON.stringify([sparseDaily(state.daily), (state.meds || []).map((m) => [m.date, m.drug, m.dosage]), (state.vax || []).filter((v) => v.done).map((v) => [v.vaccine, v.plannedWk])]);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return String(h);
  }
  function hasUnsentRecords() { return recordsFingerprint() !== (state.sentFingerprint || ""); }
  const safeName = (s) => String(s || "batch").replace(/[^a-z0-9\-_]+/gi, "_") || "batch";

  // ---- manager: invite a worker (starter file without any money) ----
  function sparseDaily(rows) {
    const out = [];
    (rows || []).forEach((r, i) => {
      if (!r) return;
      const o = {};
      Object.keys(r).forEach((k) => { if (k !== "by" && r[k] !== "" && r[k] !== null && r[k] !== undefined) o[k] = r[k]; });
      if (Object.keys(o).length) out.push({ i, r: o });
    });
    return out;
  }
  async function inviteWorker() {
    if (isWorker()) return;
    if (!state.setup.placementDate) { await appAlert("Fill in the batch details (at least the Placement Date) in Batch Setup first. Then you can invite a worker.", "Invite a worker"); return; }
    if (!state.batchId) { pushHistory(); state.batchId = newBatchId(); saveState(); flushSaveState(); }
    const s = JSON.parse(JSON.stringify(state));
    MONEY_SETUP_FIELDS.forEach((k) => { if (k in s.setup) s.setup[k] = ""; });
    (s.feed || []).forEach((f) => { f.priceKg = ""; });
    s.costs = [];
    (s.sales || []).forEach((r) => { if ("pricePerBird" in r) r.pricePerBird = ""; if ("price" in r) r.price = ""; r.notes = ""; });
    s.comments = ""; s.role = "worker"; s.workerName = "";
    const daily = sparseDaily(s.daily); delete s.daily;
    const payload = { kind: "bRecords.invite.v1", type: currentType, batchId: state.batchId, batchName: state.setup.batchName || "", sentAt: new Date().toISOString(), state: s, daily };
    await sendPayload(payload, "Invite a worker",
      "B-records â€” worker starter for \"" + (state.setup.batchName || "my batch") + "\"\nOpen B-records â†’ \"I'm a worker\" â†’ Paste a message, then paste this message.",
      "worker-start-" + safeName(state.setup.batchName));
  }

  // ---- worker: open the starter ----
  async function openInvite(inv) {
    if (!inv || inv.kind !== "bRecords.invite.v1" || !inv.state) { await appAlert("That is not a worker starter from your manager.", "Worker"); return; }
    const mod = getModule(inv.type === "layer" ? "layer" : "broiler");
    if (batchHasSavableWork(state) && !isWorker()) {
      if (!(await appConfirm("This phone will become a WORKER phone for the batch \"" + (inv.batchName || "") + "\".\n\nYour own batches on this phone are saved to the library first and stay safe there.\n\nContinue?", "Worker mode"))) return;
      const ok = await persistCurrentBeforeSwitch();
      if (!ok) { await appAlert("Could not save the current batch. Nothing was changed.", "Worker mode"); return; }
    }
    const base = mod.defaultState();
    const st = inv.state;
    st.daily = base.daily.map((b) => ({ ...b }));
    (inv.daily || []).forEach((d) => { if (d && d.i >= 0 && d.i < st.daily.length) Object.assign(st.daily[d.i], d.r); });
    st.role = "worker"; st.batchId = inv.batchId;
    let name = (await appPrompt("Your name (so your manager sees who entered the records):", "", "Worker name")) || "";
    st.workerName = name.trim() || "Worker";
    activeLibraryId = null;
    pushHistory();
    applyState(st);
    saveState(); flushSaveState();
    document.getElementById("startHere").style.display = "none";
    try { localStorage.setItem(START_HERE_KEY, "1"); } catch (e) {}
    await appAlert("You are set up as " + st.workerName + ".\n\nEach day open Today and type what happened. When you finish, open the menu â˜° â†’ Send my records and send it to your manager.", "Worker mode");
  }
  async function leaveWorkerMode() {
    if (!isWorker()) return;
    if (hasUnsentRecords()) {
      const pick = await appChoose("You have records your manager has not received yet. Send them first, then you can leave.", "Leave worker mode", [
        { id: "send", icon: "ðŸ“¤", label: "Send my records now", sub: "Then come back and leave" },
      ]);
      if (pick === "send") await sendMyRecords();
      return;
    }
    if (!(await appConfirm("Leave worker mode?\n\nThis phone goes back to the normal B-records. A copy of this worker batch is kept in the library on this phone.", "Leave worker mode", { danger: true, okLabel: "Leave" }))) return;
    const saved = await persistCurrentBeforeSwitch();
    if (!saved) { await appAlert("Could not keep a copy of the records, so nothing was changed.", "Leave worker mode"); return; }
    activeLibraryId = null;
    applyState(freshStateFromTemplate("broiler"));
    saveState(); flushSaveState();
  }

  // ---- worker: send my records ----
  async function sendMyRecords() {
    if (!isWorker()) return;
    const meds = (state.meds || []).filter((m) => m && (m.drug || m.date)).map((m) => ({ date: m.date || "", drug: m.drug || "", dosage: m.dosage || "", route: m.route || "", reason: m.reason || "", withdrawalDays: m.withdrawalDays === undefined ? "" : m.withdrawalDays }));
    const vax = (state.vax || []).map((v, i) => ({ i, vaccine: v.vaccine, plannedWk: v.plannedWk, done: !!v.done, actualDate: v.actualDate || "" })).filter((v) => v.done);
    const fp = recordsFingerprint();
    const payload = { kind: "bRecords.records.v1", type: currentType, batchId: state.batchId, worker: state.workerName || "Worker", batchName: state.setup.batchName || "", sentAt: new Date().toISOString(), daily: sparseDaily(state.daily), meds, vax };
    const sent = await sendPayload(payload, "Send my records",
      "B-records â€” daily records from " + (state.workerName || "worker") + "\nBatch: " + (state.setup.batchName || "") + "\nManager: open B-records â†’ menu â˜° â†’ Merge worker records â†’ Paste a message.",
      "records-" + safeName(state.workerName) + "-" + isoLocal(new Date()));
    if (sent) { state.sentFingerprint = fp; state.lastSentAt = new Date().toISOString(); saveState(); }
  }

  // ---- manager: merge worker records ----
  const numEq = (a, b) => { const x = Number(a), y = Number(b); return a !== "" && b !== "" && !isNaN(x) && !isNaN(y) ? x === y : String(a) === String(b); };
  async function mergeWorkerRecords(preloaded) {
    if (isWorker()) return;
    const p = preloaded || await askIncoming("Merge worker records", "Where are the worker's records?");
    if (!p) return;
    if (p.kind !== "bRecords.records.v1") { await appAlert(p.kind === "bRecords.invite.v1" ? "That is a starter for a worker, not records. A worker opens it on their phone." : "That is not a worker's records message.", "Merge worker records"); return; }
    if (p.type !== currentType || !state.batchId || p.batchId !== state.batchId) {
      await appAlert("These records are for the batch \"" + (p.batchName || "?") + "\" (" + (TYPE_LABEL[p.type] || "") + "), which is not the batch on your screen.\n\nOpen that batch first (menu â˜° â†’ library â†’ Load, or the batch you invited the worker from), then merge again.", "Different batch");
      return;
    }
    const who = p.worker || "Worker";
    const plan = [], conflicts = [], newMeds = [], vaxMark = [];
    let same = 0;
    (p.daily || []).forEach((d) => {
      const row = state.daily[d.i];
      if (!row) return;
      Object.keys(d.r).forEach((k) => {
        if (!(k in row) || k === "by") return;
        const wv = d.r[k], ov = row[k];
        if (ov === "" || ov === null || ov === undefined) plan.push({ i: d.i, k, wv });
        else if (numEq(ov, wv)) same++;
        else conflicts.push({ i: d.i, k, ov, wv });
      });
    });
    const key = (m) => [m.date, m.drug, m.dosage].join("|").toLowerCase();
    const have = new Set((state.meds || []).map(key));
    (p.meds || []).forEach((m) => { if (!have.has(key(m))) newMeds.push(m); });
    (p.vax || []).forEach((v) => {
      const row = (state.vax || []).find((x) => x && x.vaccine === v.vaccine && String(x.plannedWk) === String(v.plannedWk));
      if (row && !row.done) vaxMark.push({ row, v });
    });
    const dayLabel = (i) => shortDate(addDays(state.setup.placementDate, i + 1) || "") || ("day " + (i + 1));
    const fieldLabel = (k) => ({ feedKg: "feed", feedConsumed: "feed", eggs: "eggs", broken: "broken", mort: "deaths", mortality: "deaths", culls: "culls", avgWeight: "weight", weight: "weight", temp: "temp", temperature: "temp" }[k] || k);
    let msg = "From " + who + ":\nâ€¢ " + plan.length + " new figure(s) to fill in\nâ€¢ " + same + " already the same\nâ€¢ " + conflicts.length + " that differ from yours\nâ€¢ " + newMeds.length + " new medicine / vaccine record(s)" + (vaxMark.length ? "\nâ€¢ " + vaxMark.length + " vaccine(s) to mark done" : "");
    if (!plan.length && !conflicts.length && !newMeds.length && !vaxMark.length) { await appAlert(msg + "\n\nNothing new to merge.", "Merge worker records"); return; }
    let useWorker = false;
    if (conflicts.length) {
      msg += "\n\nDifferences (yours â†’ worker's):\n" + conflicts.slice(0, 8).map((c) => "  " + dayLabel(c.i) + " " + fieldLabel(c.k) + ": " + c.ov + " â†’ " + c.wv).join("\n") + (conflicts.length > 8 ? "\n  â€¦ and " + (conflicts.length - 8) + " more" : "");
      const pick = await appChoose(msg, "Merge worker records", [
        { id: "mine", icon: "ðŸ™‚", label: "Keep my numbers", sub: "Fill the blanks only; do not change anything you typed" },
        { id: "theirs", icon: "ðŸ‘·", label: "Use the worker's numbers", sub: "Replace my numbers on the days that differ" },
      ]);
      if (!pick) return;
      useWorker = pick === "theirs";
    } else if (!(await appConfirm(msg + "\n\nMerge them into this batch?", "Merge worker records", { okLabel: "Merge" }))) return;
    pushHistory();
    const touched = new Set();
    let skipped = 0;
    const apply = (c) => {
      if (entryProblem(c.i, c.k, c.wv)) { skipped++; return; }
      state.daily[c.i][c.k] = c.wv; touched.add(c.i);
    };
    plan.forEach(apply);
    if (useWorker) conflicts.forEach(apply);
    touched.forEach((i) => { state.daily[i].by = who; });
    newMeds.forEach((m) => { state.meds.push({ ...m, by: who }); });
    vaxMark.forEach((x) => { x.row.done = true; x.row.actualDate = x.v.actualDate || x.row.actualDate || ""; });
    fullRecompute();
    T().renderAll();
    saveState();
    await appAlert("Merged. " + touched.size + " day(s) updated from " + who + (newMeds.length ? ", " + newMeds.length + " medicine record(s) added" : "") + "." + (skipped ? "\n\n" + skipped + " figure(s) were left out because they cannot be right (for example more deaths than birds placed). Check them with your worker." : ""), "Merge worker records");
  }

  /** Show only what the current role may see. */
  function applyRoleUI() {
    document.body.classList.toggle("role-worker", isWorker());
    const sub = document.getElementById("brandSub");
    if (sub && currentType) sub.textContent = isWorker() ? "Worker Â· " + (state.workerName || "") : TYPE_LABEL[currentType] + " record";
  }
  function initWorkerButtons() {
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener("click", fn); };
    on("inviteWorkerBtn", inviteWorker);
    on("mergeRecordsBtn", () => mergeWorkerRecords());
    on("sendRecordsBtn", sendMyRecords);
    on("leaveWorkerBtn", leaveWorkerMode);
    on("imWorkerBtn", async () => {
      const inv = await askIncoming("I'm a worker", "Where is the starter your manager sent you?");
      if (inv) await openInvite(inv);
    });
  }

  // ================= Number checks shared by every way of entering data =================
  const NONNEG_FIELDS = ["feedConsumed", "mortality", "avgWeight", "humidity", "feedKg", "mort", "culls", "eggs", "broken", "small", "medium", "large", "xl", "weight"];
  const DEATH_FIELDS = { broiler: ["mortality"], layer: ["mort", "culls"] };
  function placedBirds(st, type) {
    const su = st.setup || {};
    const n = Number(type === "layer" ? su.pulletsPlaced : su.chicksPlaced);
    return isFinite(n) && n > 0 ? n : null;
  }
  /** Returns a plain-words problem for a daily value, or "" if it is fine. */
  function entryProblem(idx, field, value, st) {
    st = st || state;
    const type = detectType(st);
    if (value === "" || value === null || value === undefined) return "";
    const v = Number(value);
    if (NONNEG_FIELDS.includes(field)) {
      if (!isFinite(v)) return "That is not a number.";
      if (v < 0) return "This number cannot be below zero.";
    }
    const row = st.daily[idx] || {};
    if ((DEATH_FIELDS[type] || []).includes(field)) {
      const placed = placedBirds(st, type);
      if (placed !== null) {
        let total = 0;
        st.daily.forEach((r, i) => { (DEATH_FIELDS[type] || []).forEach((f) => { if (!(i === idx && f === field)) total += Number(r[f]) || 0; }); });
        if (total + v > placed) return "Deaths and culls would be " + (total + v) + ", but you only placed " + placed + " birds.";
      }
    }
    if (type === "layer" && (field === "broken" || field === "eggs")) {
      const eggs = field === "eggs" ? v : Number(row.eggs), broken = field === "broken" ? v : Number(row.broken);
      if (row.eggs !== "" || field === "eggs") {
        if (isFinite(eggs) && isFinite(broken) && (field === "broken" ? row.eggs !== "" : row.broken !== "") && broken > eggs) return "Broken eggs (" + broken + ") cannot be more than the eggs collected (" + eggs + ").";
      }
    }
    return "";
  }
  let entryToastTimer = null;
  function entryToast(msg) {
    let t = document.getElementById("entryToast");
    if (!t) { t = document.createElement("div"); t.id = "entryToast"; t.className = "entry-toast"; t.setAttribute("role", "alert"); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(entryToastTimer);
    entryToastTimer = setTimeout(() => t.classList.remove("show"), 4500);
  }
  /** Used by the input handlers: true means "refuse this value" (the box is put back). */
  function refuseEntry(inp, idx, field) {
    const prob = entryProblem(idx, field, inp.value);
    if (!prob) { inp.classList.remove("bad"); return false; }
    const old = state.daily[idx][field];
    inp.value = old === undefined || old === null ? "" : old;
    inp.classList.add("bad"); setTimeout(() => inp.classList.remove("bad"), 1500);
    entryToast(prob);
    return true;
  }
  /** Applied to every state that is loaded or restored: keeps who-is-who and clears impossible negatives. */
  function finishMerge(out, parsed) {
    if (parsed && parsed.sentFingerprint) { out.sentFingerprint = parsed.sentFingerprint; out.lastSentAt = parsed.lastSentAt || ""; }
    if (parsed && parsed.role === "worker") { out.role = "worker"; out.batchId = parsed.batchId || ""; out.workerName = parsed.workerName || ""; }
    else if (parsed && parsed.batchId) out.batchId = parsed.batchId;
    (out.daily || []).forEach((r) => { NONNEG_FIELDS.forEach((f) => { if (r && f in r && r[f] !== "" && Number(r[f]) < 0) r[f] = ""; }); });
    return out;
  }

  /** Warn (owner only) when feed was recorded on days that have no feed price. */
  function renderFeedWarn(c) {
    const banner = document.getElementById("repProfitBanner");
    if (!banner) return;
    let w = document.getElementById("repFeedWarn");
    if (!w) { w = document.createElement("p"); w.id = "repFeedWarn"; w.className = "warn-note"; banner.parentNode.insertBefore(w, banner); }
    const n = c && c.unpricedFeedDays;
    if (!isWorker() && n > 0) {
      w.style.display = "";
      w.innerHTML = "<strong>Feed cost is too low.</strong> Feed was recorded on " + n + " day" + (n === 1 ? "" : "s") + " (" + fmtDec(c.unpricedFeedKg, 1) + " kg) that have no feed price, so that feed is not counted and the profit looks better than it is. Open the feed tab, turn on the feed that covers those days and type its price.";
    } else { w.style.display = "none"; }
  }

  // ---------------- Start screen: choose a kind of batch, read the guide ----------------
  const START_HERE_KEY = "bRecords.seenStartHere";
  let guideType = null;
  function showGuideFor(type) {
    guideType = type;
    ["broiler", "layer"].forEach((t) => {
      const g = document.getElementById("guide-" + t);
      if (g) g.style.display = t === type ? "" : "none";
    });
    const ch = document.getElementById("typeChooser");
    if (ch) ch.style.display = type ? "none" : "";
    const act = document.getElementById("startHereActions");
    if (act) act.style.display = type ? "" : "none";
    const sw = document.getElementById("guideSwitch");
    if (sw) {
      sw.style.display = type ? "" : "none";
      const other = type === "layer" ? "broiler" : "layer";
      sw.dataset.other = other;
      sw.textContent = "Read the " + TYPE_LABEL[other].toLowerCase() + " guide instead";
    }
  }
  function openInstructions() {
    if (isWorker()) { appAlert("Each day: open Today, pick the date, and type what happened â€” feed, deaths, eggs or weights. Add any medicine or vaccine with the buttons under the form.\n\nYou do not enter any prices. When you finish (daily or weekly), open the menu â˜° â†’ Send my records and send it to your manager.", "How to use (worker)"); return; }
    const screen = document.getElementById("startHere");
    if (screen) {
      screen.style.display = "";
      screen.scrollTop = 0;
    }
    showGuideFor(currentType);
  }
  function initStartHere(fresh) {
    const screen = document.getElementById("startHere");
    const continueBtn = document.getElementById("startHereContinue");
    const vaxCheck = document.getElementById("startHereApplyVax");
    if (vaxCheck) vaxCheck.checked = getModule("broiler").guideVaxPref();

    document.querySelectorAll("[data-pick-type]").forEach((b) => {
      b.addEventListener("click", () => {
        const type = b.dataset.pickType;
        if (type !== currentType && !batchHasSavableWork(state)) {
          state = getModule(type).defaultState();
          ensureMounted(type);
          renderAll();
          saveState();
        }
        showGuideFor(type);
        if (screen) screen.scrollTop = 0;
      });
    });
    const sw = document.getElementById("guideSwitch");
    if (sw) sw.addEventListener("click", () => { showGuideFor(sw.dataset.other); if (screen) screen.scrollTop = 0; });

    if (continueBtn) {
      continueBtn.addEventListener("click", () => {
        if (screen) screen.style.display = "none";
        try { localStorage.setItem(START_HERE_KEY, "1"); } catch (e) {}
        if (guideType === "broiler" && vaxCheck) {
          getModule("broiler").onGuideContinue(vaxCheck.checked);   // remembers the choice
        }
      });
    }
    // One shared handler for the side-panel link and the "Instructions" link at the bottom of every tab.
    document.addEventListener("click", (e) => {
      if (e.target.closest && e.target.closest("[data-open-instructions]")) openInstructions();
    });
    // First visit: the farmer picks Broilers or Layers first; later visits go straight to the app.
    let seen = false;
    try { seen = localStorage.getItem(START_HERE_KEY) === "1"; } catch (e) {}
    if (seen) { if (screen) screen.style.display = "none"; }
    else showGuideFor(fresh || !batchHasSavableWork(state) ? null : currentType);
  }

  // ---------------- init ----------------
  document.addEventListener("DOMContentLoaded", async () => {
    await loadServerStorage();
    await loadServerBatch();
    try { await offerOldData(); } catch (e) { console.warn(e); }
    const init = loadInitialState();
    state = init.state;
    currentType = init.type;
    ensureMounted(init.type);
    bindFooterActions();
    initWorkerButtons();
    initSidePanel();
    initDesktopViewToggle();
    initStartHere(init.fresh);
    initLibrary();
    renderAll();
    setTimeout(function () {
      try { maybeShowStoragePermissionInfo(); } catch (e) { console.warn(e); }
    }, 600);
    setTimeout(function () {
      try { if (!isWorker()) maybeRemindBackup(); } catch (e) { console.warn(e); }
    }, 2500);
    updateHistoryButtons();
    initDarkMode();
  });


function makeBroiler() {
  const { recompute, DAILY_ROWS, MED_ROWS, COST_ROWS, BROILER_MEDS, COST_CATEGORIES } = BroilerEngine;
  const TYPE = "broiler";
  let dailyVisibleRows = 42;
  let dailyPrintAll = false;

  function defaultState() {
    return {
      batchType: "broiler",
      setup: {
        batchName: "", farmName: "", farmerName: "", housePen: "",
        houseLengthM: "", houseWidthM: "",
        placementDate: "", harvestDate: "", supplierName: "",
        chicksPlaced: "", chickCostPerBird: "", openingWeight: 40,
        sellingPrice: "", otherRevenue: 0,
        normalWaterRatio: 1.8, hotWaterRatio: 2,
        targetWeightG: 2200, targetFCR: 1.7,
      },
      feed: [
        { name: "Pre-Starter", used: false, startDay: 1, endDay: 7, priceKg: "", notes: "" },
        { name: "Starter", used: true, startDay: 8, endDay: 14, priceKg: "", notes: "" },
        { name: "Grower", used: true, startDay: 15, endDay: 28, priceKg: "", notes: "" },
        { name: "Finisher", used: true, startDay: 29, endDay: 42, priceKg: "", notes: "" },
      ],
      daily: Array.from({ length: DAILY_ROWS }, () => ({
        feedConsumed: "", mortality: "", mortalityCause: "", avgWeight: "",
        temperature: "", humidity: "", notes: "",
      })),
      meds: [],
      costs: [],
      sales: [],
      comments: "",
    };
  }

  function mergeState(parsed) { return finishMerge(mergeState0(parsed), parsed); }
  function mergeState0(parsed) {
    const base = defaultState();
    if (!parsed || typeof parsed !== "object") return base;
    return {
      batchType: "broiler",
      setup: { ...base.setup, ...parsed.setup },
      feed: parsed.feed && parsed.feed.length === 4 ? parsed.feed : base.feed,
      daily: parsed.daily && parsed.daily.length === DAILY_ROWS ? parsed.daily : base.daily,
      meds: Array.isArray(parsed.meds) ? parsed.meds : [],
      costs: Array.isArray(parsed.costs) ? parsed.costs : [],
      sales: Array.isArray(parsed.sales) ? parsed.sales : [],
      comments: parsed.comments || "",
    };
  }

  // ---------------- Batch Setup ----------------
  const setupFieldIds = [
    "batchName", "farmName", "farmerName", "housePen", "houseLengthM", "houseWidthM",
    "placementDate", "harvestDate", "supplierName", "chicksPlaced", "chickCostPerBird",
    "openingWeight", "sellingPrice", "otherRevenue", "normalWaterRatio", "hotWaterRatio",
    "targetWeightG", "targetFCR",
  ];

  function bindSetupFields() {
    setupFieldIds.forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener("input", () => {
        pushHistory();
        const prevPlacement = state.setup.placementDate;
        state.setup[id] = el.value;
        fullRecompute();
        renderSetupOutputs();
        renderFeedProgramDates();
        renderDailyComputed();
        renderWeekStrip();
        renderDailyAlerts();
        renderSalesSummary();
        renderReport();
        // Auto-apply standard vax schedule once Placement Date is first set,
        // if the farmer opted in on the start screen and the med log is empty.
        if (id === "placementDate" && el.value && el.value !== prevPlacement) {
          try {
            if (localStorage.getItem(VAX_PREF_KEY) === "1") {
              applyVaxSchedule({ silent: true, onlyIfEmpty: true });
            }
          } catch (e) {}
        }
        saveState();
      });
    });
  }

  function fillSetupInputs() {
    setupFieldIds.forEach((id) => {
      const el = document.getElementById(id);
      el.value = state.setup[id] === undefined || state.setup[id] === null ? "" : state.setup[id];
    });
  }

  function renderSetupOutputs() {
    const c = computed.setup;
    setText("totalChickCost", fmtMoney(c.totalChickCost));
    setText("birdsAvailable", fmtInt(c.birdsAvailable));
    setText("numberSold", fmtInt(c.numberSold));
    setText("salesRevenue", fmtMoney(c.salesRevenue));
    setText("feedCostTotal", fmtMoney(c.feedCostTotal));
    setText("opCostTotal", fmtMoney(c.opCostTotal));
    setText("totalCost", fmtMoney(c.totalCost));
    setText("netProfit", fmtMoney(c.netProfit));
    setProfitColor("netProfit", c.netProfit);
    setText("breakEvenPrice", fmtMoney(c.breakEvenPrice));
    setText("breakEvenBirds", fmtInt(c.breakEvenBirds));

    setText("sumMortality", fmtInt(c.sumMortality));
    setText("sumMortalityPct", fmtPct(c.mortalityPct));
    setText("sumFinalBirds", fmtInt(c.finalLiveBirds));
    setText("sumLastWeight", fmtDec(c.lastAvgWeight, 1));
    setText("sumFeed", fmtDec(c.totalFeedConsumed, 1));
    setText("sumWater", fmtDec(c.totalWaterRequired, 1));
    setText("sumFCR", fmtDec(c.finalFCR, 3));
    setText("sumCostPerBird", fmtMoney(c.costPerBirdSold));
    setText("sumProfitMargin", fmtPct(c.profitMargin));
    setText("sumActivePhases", c.activePhases || "â€”");

    // Stocking density
    const densEl = document.getElementById("stockingDensity");
    const densSum = document.getElementById("sumDensity");
    if (c.stockingDensity === null || c.stockingDensity === undefined) {
      if (densEl) densEl.textContent = "â€”";
      if (densSum) densSum.textContent = "â€”";
    } else {
      const dTxt = c.stockingDensity.toFixed(1) + " birds/mÂ²";
      if (densEl) {
        densEl.textContent = dTxt;
        densEl.className = c.stockingDensity > 15 ? "density-bad" : (c.stockingDensity > 12 ? "density-warn" : "density-ok");
      }
      if (densSum) densSum.textContent = dTxt;
    }

    // Targets
    const wtVs = document.getElementById("sumWeightVsTarget");
    if (wtVs) {
      if (c.weightVsTarget === null || c.weightVsTarget === undefined) wtVs.textContent = "â€”";
      else {
        const sign = c.weightVsTarget >= 0 ? "+" : "";
        wtVs.textContent = sign + fmtDec(c.weightVsTarget, 0) + " g";
        wtVs.className = c.weightVsTarget >= 0 ? "ahead" : "behind";
      }
    }
    const fcrVs = document.getElementById("sumFcrVsTarget");
    if (fcrVs) {
      if (c.fcrVsTarget === null || c.fcrVsTarget === undefined) fcrVs.textContent = "â€”";
      else {
        // Lower FCR is better
        const sign = c.fcrVsTarget >= 0 ? "+" : "";
        fcrVs.textContent = sign + fmtDec(c.fcrVsTarget, 3);
        fcrVs.className = c.fcrVsTarget <= 0 ? "ahead" : "behind";
      }
    }
  }


  // ---------------- Feed Program ----------------
  function renderFeedProgram() {
    const body = document.getElementById("feedProgramBody");
    body.innerHTML = "";
    computed.feed.forEach((phase, idx) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${phase.name}</strong></td>
        <td><button class="toggle-yesno ${phase.used ? "yes" : "no"}" data-idx="${idx}" data-field="used">${phase.used ? "Yes" : "No"}</button></td>
        <td><input type="number" min="1" step="1" data-idx="${idx}" data-field="startDay" value="${state.feed[idx].startDay}"></td>
        <td><input type="number" min="1" step="1" data-idx="${idx}" data-field="endDay" value="${state.feed[idx].endDay}"></td>
        <td class="readonly-cell">${fmtDate(phase.startDate)}</td>
        <td class="readonly-cell">${fmtDate(phase.endDate)}</td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="priceKg" value="${state.feed[idx].priceKg}"></td>
        <td><input type="text" data-idx="${idx}" data-field="notes" value="${escapeHtml(state.feed[idx].notes)}"></td>
      `;
      body.appendChild(tr);
    });

    body.querySelectorAll("button.toggle-yesno").forEach((btn) => {
      btn.addEventListener("click", () => {
        pushHistory();
        const idx = +btn.dataset.idx;
        state.feed[idx].used = !state.feed[idx].used;
        btn.classList.toggle("yes", state.feed[idx].used);
        btn.classList.toggle("no", !state.feed[idx].used);
        btn.textContent = state.feed[idx].used ? "Yes" : "No";
        onFeedProgramChange();
      });
    });
    body.querySelectorAll("input").forEach((inp) => {
      inp.addEventListener("input", () => {
        pushHistory();
        const idx = +inp.dataset.idx;
        const field = inp.dataset.field;
        state.feed[idx][field] = inp.value;
        onFeedProgramChange();
      });
    });
    fitTableInputs(body);
  }

  /** Update only the computed Start/End Date cells â€” inputs are never rebuilt. */
  function renderFeedProgramDates() {
    const body = document.getElementById("feedProgramBody");
    body.querySelectorAll("tr").forEach((tr, idx) => {
      const tds = tr.querySelectorAll("td.readonly-cell");
      if (tds[0]) tds[0].textContent = fmtDate(computed.feed[idx].startDate);
      if (tds[1]) tds[1].textContent = fmtDate(computed.feed[idx].endDate);
    });
  }

  function onFeedProgramChange() {
    fullRecompute();
    renderFeedProgramDates(); // keep the user's input element intact
    renderDailyComputed();
    renderSetupOutputs();
    renderReport();
    saveState();
  }

  // ---------------- Daily Record ----------------
  function renderDaily() {
    const body = document.getElementById("dailyBody");
    const frag = document.createDocumentFragment();
    body.innerHTML = "";
    for (let i = 0; i < dailyVisibleRows; i++) {
      const row = state.daily[i];
      const c = computed.daily[i];
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${c.dayNo}</td>
        <td class="readonly-cell">${fmtDate(c.date)}</td>
        <td class="readonly-cell">${c.feedType || ""}</td>
        <td><input type="number" min="0" step="0.01" data-idx="${i}" data-field="feedConsumed" value="${row.feedConsumed}"></td>
        <td class="readonly-cell">${fmtDec(c.water, 1)}</td>
        <td><input type="number" min="0" step="1" data-idx="${i}" data-field="mortality" value="${row.mortality}"></td>
        <td><input type="text" data-idx="${i}" data-field="mortalityCause" value="${escapeHtml(row.mortalityCause)}"></td>
        <td><input type="number" min="0" step="1" data-idx="${i}" data-field="avgWeight" value="${row.avgWeight}"></td>
        <td class="readonly-cell">${fmtDec(c.dailyGain, 1)}</td>
        <td class="readonly-cell">${fmtInt(c.liveEnd)}</td>
        <td class="readonly-cell">${fmtInt(c.cumMortality)}</td>
        <td class="readonly-cell">${fmtPct(c.mortPct)}</td>
        <td class="readonly-cell">${fmtMoney(c.dailyFeedCost)}</td>
        <td class="readonly-cell">${fmtDec(c.cumFeed, 1)}</td>
        <td class="readonly-cell">${fmtDec(c.cumFCR, 3)}</td>
        <td><input type="number" step="0.1" data-idx="${i}" data-field="temperature" value="${row.temperature}"></td>
        <td><input type="number" step="1" data-idx="${i}" data-field="humidity" value="${row.humidity}"></td>
        <td><input type="text" data-idx="${i}" data-field="notes" value="${escapeHtml(row.notes)}"></td>
      `;
      frag.appendChild(tr);
    }
    body.appendChild(frag);

    body.querySelectorAll("input").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = +inp.dataset.idx;
        if (refuseEntry(inp, idx, inp.dataset.field)) return;
        pushHistory();
        state.daily[idx][inp.dataset.field] = inp.value;
        fullRecompute();
        renderDailyComputed();
        renderWeekStrip();
        renderDailyAlerts();
        renderSetupOutputs();
        renderReport();
        saveState();
      });
    });
    fitTableInputs(body);
    renderWeekStrip();
    renderDailyAlerts();
  }

  function renderDailyComputed() {
    const body = document.getElementById("dailyBody");
    const rows = body.querySelectorAll("tr");
    const n = Math.min(rows.length, dailyVisibleRows);
    const chicks = num(state.setup.chicksPlaced);
    for (let i = 0; i < n; i++) {
      const tds = rows[i].querySelectorAll("td");
      const c = computed.daily[i];
      if (!c || tds.length < 15) continue;
      tds[1].textContent = fmtDate(c.date);
      tds[2].textContent = c.feedType || "";
      tds[4].textContent = fmtDec(c.water, 1);
      tds[8].textContent = fmtDec(c.dailyGain, 1);
      tds[9].textContent = fmtInt(c.liveEnd);
      tds[10].textContent = fmtInt(c.cumMortality);
      tds[11].textContent = fmtPct(c.mortPct);
      tds[12].textContent = fmtMoney(c.dailyFeedCost);
      tds[13].textContent = fmtDec(c.cumFeed, 1);
      tds[14].textContent = fmtDec(c.cumFCR, 3);

      const mort = num(state.daily[i].mortality) || 0;
      const temp = num(state.daily[i].temperature);
      const mortHigh = chicks ? mort / chicks >= 0.01 : mort >= 10;
      rows[i].classList.toggle("alert-mort", mortHigh && mort > 0);
      rows[i].classList.toggle("alert-heat", temp !== null && temp >= 30);
    }
  }

  function renderWeekStrip() {
    const strip = document.getElementById("weekStrip");
    if (!strip) return;
    const weeks = computed.weeks || [];
    strip.innerHTML = weeks.map((w) => {
      const has = w.feed > 0 || w.mort > 0 || w.lastWt !== null;
      if (!has) return `<div class="week-card"><h3>Week ${w.week}</h3><div style="color:var(--ink-400)">No data yet</div></div>`;
      return `<div class="week-card"><h3>Week ${w.week}</h3>
        <div><span>Feed</span><span>${fmtDec(w.feed, 1)} kg</span></div>
        <div><span>Mortality</span><span>${fmtInt(w.mort)}</span></div>
        <div><span>Weight</span><span>${w.lastWt === null ? "â€”" : fmtDec(w.lastWt, 0) + " g"}</span></div>
        <div><span>FCR</span><span>${w.lastFcr === null ? "â€”" : fmtDec(w.lastFcr, 3)}</span></div>
      </div>`;
    }).join("");
  }

  function renderDailyAlerts() {
    const banner = document.getElementById("dailyAlertBanner");
    if (!banner) return;
    const chicks = num(state.setup.chicksPlaced);
    const msgs = [];
    let heatDays = 0, highMortDays = 0;
    const n = dailyVisibleRows;
    for (let i = 0; i < n; i++) {
      const mort = num(state.daily[i].mortality) || 0;
      const temp = num(state.daily[i].temperature);
      if (temp !== null && temp >= 30) heatDays++;
      if (mort > 0 && (chicks ? mort / chicks >= 0.01 : mort >= 10)) highMortDays++;
    }
    if (highMortDays) msgs.push(`<strong>Mortality:</strong> ${highMortDays} day(s) with high daily losses (â‰¥1% of flock). Check causes.`);
    if (heatDays) msgs.push(`<strong>Heat:</strong> ${heatDays} day(s) at â‰¥30Â°C â€” hot weather water ratio is applied automatically.`);
    const mortPct = computed.setup.mortalityPct;
    if (mortPct !== null && mortPct >= 0.05) msgs.push(`<strong>Warning:</strong> cumulative mortality is ${fmtPct(mortPct)} (at or above 5%).`);
    else if (mortPct !== null && mortPct >= 0.03) msgs.push(`<strong>Note:</strong> cumulative mortality is ${fmtPct(mortPct)} (above 3%).`);
    if (msgs.length) {
      banner.innerHTML = msgs.join("<br>");
      banner.classList.add("show");
    } else {
      banner.innerHTML = "";
      banner.classList.remove("show");
    }
  }

  function initDailyRangeSelect() {
    const sel = document.getElementById("dailyRangeSelect");
    sel.addEventListener("change", () => {
      dailyVisibleRows = +sel.value;
      renderDaily();
    });
  }

  // ---------------- Medication Log ----------------
  function renderMeds() {
    const body = document.getElementById("medBody");
    body.innerHTML = "";
    state.meds.forEach((row, idx) => {
      const dayNo =
        row.date && state.setup.placementDate
          ? daysBetween(state.setup.placementDate, row.date) + 1
          : null;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><input type="date" data-idx="${idx}" data-field="date" value="${row.date || ""}"></td>
        <td class="readonly-cell">${dayNo === null ? "" : dayNo}</td>
        <td><input type="text" class="suggest-input" autocomplete="off" data-idx="${idx}" data-field="drug" placeholder="Start typing a nameâ€¦" value="${escapeHtml(row.drug)}" autocomplete="off" title="Start typing â€” matching suggestions appear above the keyboard"></td>
        <td><input type="text" data-idx="${idx}" data-field="dosage" value="${escapeHtml(row.dosage)}"></td>
        <td><input type="text" data-idx="${idx}" data-field="route" value="${escapeHtml(row.route)}"></td>
        <td><input type="text" data-idx="${idx}" data-field="reason" value="${escapeHtml(row.reason)}"></td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="withdrawalDays" value="${row.withdrawalDays}"></td>
        <td><button class="row-del" data-idx="${idx}" title="Remove row">âœ•</button></td>
      `;
      body.appendChild(tr);
    });
    bindDynamicRows(body, state.meds, renderMeds);
    body.querySelectorAll('input[data-field="drug"]').forEach((inp) => bindSuggestInput(inp, BROILER_MEDS));
    // Live Day No: update the day cell as soon as the date is typed (no full re-render)
    body.querySelectorAll('input[data-field="date"]').forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = +inp.dataset.idx;
        const tr = inp.closest("tr");
        const dayCell = tr && tr.querySelector("td.readonly-cell");
        if (!dayCell) return;
        const d = inp.value;
        if (d && state.setup.placementDate) {
          const dayNo = daysBetween(state.setup.placementDate, d) + 1;
          dayCell.textContent = dayNo === null || isNaN(dayNo) ? "" : dayNo;
        } else {
          dayCell.textContent = "";
        }
      });
    });
    fitTableInputs(body);
  }

  const VAX_SCHEDULE = [
    { day: 1, drug: "Vaccine â€” Newcastle (Hitchner B1)", dosage: "1 drop/bird", route: "Eye drop", reason: "Day-old ND", withdrawalDays: "0" },
    { day: 7, drug: "Vaccine â€” Gumboro / IBD (Intermediate)", dosage: "As label", route: "Drinking water", reason: "IBD", withdrawalDays: "0" },
    { day: 14, drug: "Vaccine â€” Newcastle (LaSota)", dosage: "As label", route: "Drinking water", reason: "ND booster", withdrawalDays: "0" },
    { day: 18, drug: "Vaccine â€” Gumboro / IBD (Intermediate Plus)", dosage: "As label", route: "Drinking water", reason: "IBD booster", withdrawalDays: "0" },
    { day: 21, drug: "Vaccine â€” Newcastle (LaSota)", dosage: "As label", route: "Drinking water", reason: "ND booster 2", withdrawalDays: "0" },
  ];
  const VAX_PREF_KEY = "bRecords.applyVaxSchedule";

  /** Append the standard schedule using Placement Date. Returns how many rows added. */
  async function applyVaxSchedule(opts) {
    opts = opts || {};
    if (!state.setup.placementDate) {
      if (!opts.silent) await appAlert("Set the Placement Date in Batch Setup first, so vaccine dates can be filled in.");
      return 0;
    }
    if (state.meds.length && !opts.force && !opts.silent) {
      if (!(await appConfirm("Add the standard vaccination schedule to the Medication Log? Existing rows are kept.", "Medication"))) return 0;
    }
    if (state.meds.length && opts.onlyIfEmpty) return 0;
    if (!opts.silent) pushHistory();
    let added = 0;
    VAX_SCHEDULE.forEach((v) => {
      if (state.meds.length >= MED_ROWS) return;
      state.meds.push({
        date: addDays(state.setup.placementDate, v.day) || "",
        drug: v.drug, dosage: v.dosage, route: v.route,
        reason: v.reason, withdrawalDays: v.withdrawalDays,
      });
      added++;
    });
    if (added) {
      renderMeds();
      saveState();
    }
    return added;
  }

  // ---------------- Sales ----------------
  function renderSales() {
    const body = document.getElementById("salesBody");
    if (!body) return;
    body.innerHTML = "";
    (state.sales || []).forEach((row, idx) => {
      const birds = num(row.birds), price = num(row.pricePerBird);
      const line = (birds !== null && price !== null) ? birds * price : null;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><input type="date" data-idx="${idx}" data-field="date" value="${row.date || ""}"></td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="birds" value="${row.birds}"></td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="pricePerBird" value="${row.pricePerBird}"></td>
        <td class="readonly-cell">${fmtMoney(line)}</td>
        <td><input type="text" data-idx="${idx}" data-field="notes" value="${escapeHtml(row.notes || "")}"></td>
        <td><button class="row-del" data-idx="${idx}" title="Remove row">âœ•</button></td>
      `;
      body.appendChild(tr);
    });
    body.querySelectorAll("input").forEach((inp) => {
      inp.addEventListener("input", () => {
        pushHistory();
        const idx = +inp.dataset.idx;
        state.sales[idx][inp.dataset.field] = inp.value;
        fullRecompute();
        // update line total cell in place
        const tr = inp.closest("tr");
        if (tr) {
          const birds = num(state.sales[idx].birds), price = num(state.sales[idx].pricePerBird);
          const line = (birds !== null && price !== null) ? birds * price : null;
          const cell = tr.querySelector("td.readonly-cell");
          if (cell) cell.textContent = fmtMoney(line);
        }
        renderSalesSummary();
        renderSetupOutputs();
        renderDailyComputed();
        renderReport();
        saveState();
      });
    });
    body.querySelectorAll(".row-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!(await appConfirm("ARE YOU SURE YOU WANT TO DELETE THIS ROW?\n\nThis cannot be undone except with the Undo button.", "Delete row", { danger: true, okLabel: "Delete" }))) return;
        pushHistory();
        state.sales.splice(+btn.dataset.idx, 1);
        fullRecompute();
        renderSales();
        renderSalesSummary();
        renderSetupOutputs();
        renderDailyComputed();
        renderReport();
        saveState();
      });
    });
    renderSalesSummary();
    fitTableInputs(body);
  }

  function renderSalesSummary() {
    const s = computed.sales || {};
    setText("salesTotalBirds", fmtInt(s.useLogged ? s.birdsLogged : computed.setup.numberSold));
    setText("salesLotsTotal", s.useLogged ? fmtMoney(s.lotsRevenue) : "â€” (using setup price)");
    setText("salesUnsold", s.useLogged ? fmtInt(s.unsold) : "â€”");
  }


  /** Move pure-number values left in description into amount (common phone entry mistake). */
  function migrateCostAmounts() {
    let changed = false;
    (state.costs || []).forEach((c) => {
      if (!c) return;
      const hasAmt = num(c.amount) !== null;
      if (hasAmt) return;
      const d = String(c.description || "").replace(/,/g, "").trim();
      if (d && /^\d+(\.\d+)?$/.test(d)) {
        c.amount = d;
        c.description = "";
        changed = true;
      }
    });
    return changed;
  }

  // ---------------- Operational Costs ----------------
  function renderCosts() {
    const migrated = migrateCostAmounts();
    const body = document.getElementById("costsBody");
    body.innerHTML = "";
    state.costs.forEach((row, idx) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><input type="date" data-idx="${idx}" data-field="date" value="${row.date || ""}"></td>
        <td><input type="text" class="suggest-input" autocomplete="off" data-idx="${idx}" data-field="category" placeholder="Start typing a categoryâ€¦" value="${escapeHtml(row.category)}" title="Start typing â€” matching suggestions appear above the keyboard"></td>
        <td><input type="text" data-idx="${idx}" data-field="description" value="${escapeHtml(row.description)}"></td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="amount" value="${row.amount}"></td>
        <td><button class="row-del" data-idx="${idx}" title="Remove row">âœ•</button></td>
      `;
      body.appendChild(tr);
    });
    bindDynamicRows(body, state.costs, renderCosts, true);
    body.querySelectorAll('input[data-field="category"]').forEach((inp) => bindSuggestInput(inp, COST_CATEGORIES));
    fitTableInputs(body);
    if (migrated) {
      fullRecompute();
      renderSetupOutputs();
      renderReport();
      try { saveState(); } catch (e) {}
    }
  }

  function bindDynamicRows(body, arr, renderFn, affectsCost) {
    body.querySelectorAll("input, select[data-field]").forEach((inp) => {
      const evt = inp.tagName === "SELECT" ? "change" : "input";
      inp.addEventListener(evt, () => {
        pushHistory();
        const idx = +inp.dataset.idx;
        arr[idx][inp.dataset.field] = inp.value;
        fullRecompute();
        if (affectsCost) { renderSetupOutputs(); renderReport(); }
        saveState();
      });
    });
    body.querySelectorAll(".row-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = +btn.dataset.idx;
        if (!(await appConfirm("ARE YOU SURE YOU WANT TO DELETE THIS ROW?\n\nThis cannot be undone except with the Undo (â†¶) button.", "Delete row", { danger: true, okLabel: "Delete" }))) return;
        pushHistory();
        arr.splice(idx, 1);
        fullRecompute();
        renderFn();
        renderSetupOutputs();
        renderReport();
        saveState();
      });
    });
  }

  // ---------------- Batch Report ----------------
  function renderReport() {
    const s = state.setup, c = computed.setup;
    setText("repBatchName", s.batchName || "Untitled batch");
    setText("repFarmName", s.farmName || "â€”");
    setText("repFarmerName", s.farmerName || "â€”");
    setText("repHousePen", s.housePen || "â€”");
    setText("repPlacement", fmtDate(s.placementDate));
    setText("repHarvest", s.harvestDate ? fmtDate(s.harvestDate) : "Not set");
    setText("repSupplier", s.supplierName || "â€”");

    setText("repChicks", fmtInt(num(s.chicksPlaced)));
    setText("repSold", fmtInt(c.numberSold));
    setText("repMortality", fmtInt(c.sumMortality));
    setText("repMortalityPct", fmtPct(c.mortalityPct));
    setText("repSurvival", c.mortalityPct === null ? "â€”" : fmtPct(1 - c.mortalityPct));
    setText("repFinalWeight", fmtDec(c.lastAvgWeight, 1));
    setText("repFinalFCR", fmtDec(c.finalFCR, 3));

    setText("repFeedCost", fmtMoney(c.feedCostTotal));
    setText("repOpCost", fmtMoney(c.opCostTotal));
    setText("repChickCost", fmtMoney(c.totalChickCost));
    setText("repTotalCost", fmtMoney(c.totalCost));
    setText("repRevenue", fmtMoney(c.salesRevenue));
    setText("repProfit", fmtMoney(c.netProfit));
    setProfitColor("repProfit", c.netProfit);
    renderFeedWarn(c);
    setText("repBEPrice", fmtMoney(c.breakEvenPrice));
    setText("repBEBirds", fmtInt(c.breakEvenBirds));

    // Benchmarks line
    const bm = document.getElementById("repBenchmarks");
    if (bm) {
      const parts = [];
      if (c.weightVsTarget !== null && c.weightVsTarget !== undefined) {
        const cls = c.weightVsTarget >= 0 ? "ahead" : "behind";
        const sign = c.weightVsTarget >= 0 ? "+" : "";
        parts.push(`Weight vs target: <span class="${cls}">${sign}${fmtDec(c.weightVsTarget, 0)} g</span>`);
      }
      if (c.fcrVsTarget !== null && c.fcrVsTarget !== undefined) {
        const cls = c.fcrVsTarget <= 0 ? "ahead" : "behind";
        const sign = c.fcrVsTarget >= 0 ? "+" : "";
        parts.push(`FCR vs target: <span class="${cls}">${sign}${fmtDec(c.fcrVsTarget, 3)}</span>`);
      }
      if (c.stockingDensity !== null && c.stockingDensity !== undefined) {
        parts.push(`Density: ${c.stockingDensity.toFixed(1)} birds/mÂ²`);
      }
      bm.innerHTML = parts.join(" Â· ") || "";
    }

    renderCharts();

    const ta = document.getElementById("farmerComments");
    if (ta && document.activeElement !== ta) ta.value = state.comments;
  }

  function buildLineChart(series, color) {
    // series: [{x, y}] with y possibly null â€” skip nulls
    const pts = series.filter((p) => p.y !== null && p.y !== undefined && !isNaN(p.y));
    if (pts.length < 2) return `<div class="chart-empty">Not enough data yet</div>`;
    const w = 320, h = 140, pad = 28;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(0.0001, maxY - minY);
    const sx = (x) => pad + ((x - minX) / spanX) * (w - pad * 2);
    const sy = (y) => h - pad - ((y - minY) / spanY) * (h - pad * 2);
    const poly = pts.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
    const y0 = fmtDec(minY, minY >= 100 ? 0 : 2);
    const y1 = fmtDec(maxY, maxY >= 100 ? 0 : 2);
    return `<svg viewBox="0 0 ${w} ${h}" role="img">
      <line x1="${pad}" y1="${h-pad}" x2="${w-pad}" y2="${h-pad}" stroke="#DFE3DC"/>
      <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h-pad}" stroke="#DFE3DC"/>
      <polyline fill="none" stroke="${color}" stroke-width="2.5" points="${poly}"/>
      ${pts.map((p) => `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="2.5" fill="${color}"/>`).join("")}
      <text x="${pad}" y="14" font-size="10" fill="#8A9189">${y1}</text>
      <text x="${pad}" y="${h-6}" font-size="10" fill="#8A9189">${y0}</text>
    </svg>`;
  }

  function renderCharts() {
    const maxDay = 42;
    const weightSeries = [], mortSeries = [], feedSeries = [], fcrSeries = [];
    for (let i = 0; i < maxDay; i++) {
      const day = i + 1;
      const r = state.daily[i] || {};
      const c = computed.daily[i] || {};
      weightSeries.push({ x: day, y: num(r.avgWeight) });
      mortSeries.push({ x: day, y: c.cumMortality != null ? c.cumMortality : null });
      feedSeries.push({ x: day, y: num(r.feedConsumed) });
      fcrSeries.push({ x: day, y: c.cumFCR != null ? c.cumFCR : null });
    }
    const set = (id, htmlStr) => { const el = document.getElementById(id); if (el) el.innerHTML = htmlStr; };
    set("chartWeight", buildLineChart(weightSeries, "#1F4D3A"));
    set("chartMort", buildLineChart(mortSeries, "#B5573A"));
    set("chartFeed", buildLineChart(feedSeries, "#2C6B4E"));
    set("chartFCR", buildLineChart(fcrSeries, "#D69A2D"));
  }

  function buildWhatsAppSummary() {
    const s = state.setup, c = computed.setup;
    const lines = [
      `${s.batchName || "Broiler batch"}* â€” B-records`,
      s.farmName ? `Farm: ${s.farmName}` : null,
      s.placementDate ? `Placement: ${fmtDate(s.placementDate)}` : null,
      `Chicks: ${fmtInt(num(s.chicksPlaced))} Â· Sold: ${fmtInt(c.numberSold)}`,
      `Mortality: ${fmtInt(c.sumMortality)} (${fmtPct(c.mortalityPct)})`,
      `Final weight: ${fmtDec(c.lastAvgWeight, 0)} g Â· FCR: ${fmtDec(c.finalFCR, 3)}`,
      `Feed cost: ${fmtMoney(c.feedCostTotal)} UGX`,
      `Total cost: ${fmtMoney(c.totalCost)} UGX`,
      `Revenue: ${fmtMoney(c.salesRevenue)} UGX`,
      `*Net profit: ${fmtMoney(c.netProfit)} UGX*`,
      c.stockingDensity != null ? `Density: ${c.stockingDensity.toFixed(1)} birds/mÂ²` : null,
    ];
    return lines.filter(Boolean).join("\n");
  }

  function bindReport() {
    document.getElementById("farmerComments").addEventListener("input", (e) => {
      state.comments = e.target.value;
      saveState();
    });
    const copyBtn = document.getElementById("copySummaryBtn");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const text = buildWhatsAppSummary();
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
          } else {
            const ta = document.createElement("textarea");
            ta.value = text; document.body.appendChild(ta); ta.select();
            document.execCommand("copy"); document.body.removeChild(ta);
          }
          copyBtn.textContent = "âœ… Copied â€” paste into WhatsApp";
          setTimeout(() => { copyBtn.textContent = "ðŸ“‹ Copy summary for WhatsApp"; }, 2500);
        } catch (e) {
          await appPrompt("Copy this summary (select and copy):", text, "Summary");
        }
      });
    }
  }


  function buildEmptyTemplateFrom(src) {
    const base = defaultState();
    const s = src || state;
    const setup = { ...base.setup, ...(s.setup || {}) };
    // Template is for the *next* batch â€” clear batch-specific fields
    setup.batchName = "";
    setup.placementDate = "";
    setup.harvestDate = "";
    setup.chicksPlaced = "";
    setup.openingWeight = setup.openingWeight || base.setup.openingWeight;
    // Keep: farmName, farmerName, housePen, dimensions, supplier, prices,
    // water ratios, targets, chick cost, selling price, other revenue defaults
    const feed = (s.feed && s.feed.length === 4)
      ? s.feed.map((f) => ({
          name: f.name,
          used: !!f.used,
          startDay: f.startDay,
          endDay: f.endDay,
          priceKg: f.priceKg,
          notes: f.notes || "",
        }))
      : base.feed.map((f) => ({ ...f }));
    return {
      batchType: "broiler",
      setup,
      feed,
      daily: base.daily.map((r) => ({ ...r })),
      meds: [],
      costs: [],
      sales: [],
      comments: "",
    };
  }


  function batchHasSavableWork(s) {
    if (!s) return false;
    const setup = s.setup || {};
    if ((setup.batchName || "").trim()) return true;
    if ((setup.placementDate || "").trim()) return true;
    if (num(setup.chicksPlaced) > 0) return true;
    if ((s.daily || []).some((r) =>
      r && (r.feedConsumed !== "" || r.mortality !== "" || r.avgWeight !== "" ||
        (r.mortalityCause || "").trim() || (r.notes || "").trim() ||
        r.temperature !== "" || r.humidity !== "")
    )) return true;
    if ((s.meds || []).length > 0) return true;
    if ((s.costs || []).length > 0) return true;
    if ((s.sales || []).length > 0) return true;
    if ((s.comments || "").trim()) return true;
    return false;
  }

  function collectExportData() {
    const s = state.setup, c = computed.setup;
    const txt = (v) => String(v === null || v === undefined || v === "" ? "" : v);
    const sections = [];
    sections.push({ title: "Batch Setup", headers: ["Item", "Value"], rows: [
      ["Batch Name", txt(s.batchName)], ["Farm Name", txt(s.farmName)], ["Farmer Name", txt(s.farmerName)],
      ["House / Pen", txt(s.housePen)], ["Placement Date", fmtDate(s.placementDate)],
      ["Expected Harvest Date", s.harvestDate ? fmtDate(s.harvestDate) : "Not set"],
      ["Supplier Name", txt(s.supplierName)],
      ["Chicks Placed", fmtInt(num(s.chicksPlaced))],
      ["Chick Cost per Bird (UGX)", fmtMoney(num(s.chickCostPerBird))],
      ["Total Chick Cost (UGX)", fmtMoney(c.totalChickCost)],
      ["Opening Chick Weight (g)", txt(s.openingWeight)],
      ["Selling Price per Bird (UGX)", fmtMoney(num(s.sellingPrice))],
      ["Other Revenue (UGX)", fmtMoney(num(s.otherRevenue))],
      ["Normal Water Ratio (L/kg)", txt(s.normalWaterRatio)],
      ["Hot Weather Water Ratio (L/kg)", txt(s.hotWaterRatio)],
      ["Birds Available for Sale", fmtInt(c.birdsAvailable)],
      ["Sales Revenue (UGX)", fmtMoney(c.salesRevenue)],
      ["Feed Cost Total (UGX)", fmtMoney(c.feedCostTotal)],
      ["Operational Cost Total (UGX)", fmtMoney(c.opCostTotal)],
      ["Total Cost (UGX)", fmtMoney(c.totalCost)],
      ["Net Profit / Loss (UGX)", fmtMoney(c.netProfit)],
      ["Break-Even Price per Bird (UGX)", fmtMoney(c.breakEvenPrice)],
      ["Break-Even Point (Birds)", fmtInt(c.breakEvenBirds)],
    ]});
    sections.push({ title: "Feed Program", headers: ["Feed Type","Used","Start Day","End Day","Start Date","End Date","Price/kg (UGX)","Notes"],
      rows: computed.feed.map((p) => [txt(p.name), p.used ? "Yes" : "No", txt(p.startDay), txt(p.endDay), fmtDate(p.startDate), fmtDate(p.endDate), txt(p.priceKg), txt(p.notes)]) });
    const dailyRows = [];
    for (let i = 0; i < DAILY_ROWS; i++) {
      const r = state.daily[i], d = computed.daily[i];
      const hasData = r.feedConsumed !== "" || r.mortality !== "" || r.avgWeight !== "" || r.temperature !== "" || r.humidity !== "" || r.notes !== "" || r.mortalityCause !== "";
      if (!hasData && !d.date) continue;
      dailyRows.push([txt(d.dayNo), fmtDate(d.date), txt(d.feedType), txt(r.feedConsumed), fmtDec(d.water,1), txt(r.mortality), txt(r.mortalityCause), txt(r.avgWeight), fmtDec(d.dailyGain,1), fmtInt(d.liveEnd), fmtInt(d.cumMortality), fmtPct(d.mortPct), fmtMoney(d.dailyFeedCost), fmtDec(d.cumFeed,1), fmtDec(d.cumFCR,3), txt(r.temperature), txt(r.humidity), txt(r.notes)]);
    }
    sections.push({ title: "Daily Record", headers: ["Day","Date","Feed Type","Feed (kg)","Water (L)","Mortality","Cause / Notes","Avg Wt (g)","Daily Gain (g)","Live in house","Cum. Mort.","Mort. %","Feed Cost","Cum. Feed","Cum. FCR","Temp (Â°C)","Humidity (%)","General Notes"], rows: dailyRows });
    // Medication Log and Operational Costs are ALWAYS exported, even when empty,
    // so the farmer can open the file and type into them later.
    const medRows = state.meds.length
      ? state.meds.map((r) => [fmtDate(r.date), txt(r.date && s.placementDate ? daysBetween(s.placementDate, r.date) + 1 : ""), txt(r.drug), txt(r.dosage), txt(r.route), txt(r.reason), txt(r.withdrawalDays)])
      : [["", "", "", "", "", "", ""]];
    sections.push({ title: "Medication Log", headers: ["Date","Day No","Drug / Vaccine","Dosage","Route","Reason","Withdrawal Days"], rows: medRows });

    const costRows = state.costs.length
      ? state.costs.map((r) => [fmtDate(r.date), txt(r.category), txt(r.description), txt(r.amount)])
      : [["", "", "", ""]];
    sections.push({ title: "Operational Costs", headers: ["Date","Category","Description","Amount (UGX)"], rows: costRows });
    // Sales offtakes (always included)
    {
      const salesRows = Array.isArray(state.sales) ? state.sales : [];
      const filled = salesRows.filter((r) => r && (r.date || r.birds || r.pricePerBird || r.notes));
      if (filled.length) {
        sections.push({
          title: "Sales",
          headers: ["Date", "Birds", "Price / Bird (UGX)", "Line Total (UGX)", "Notes"],
          rows: filled.map((r) => {
            const b = num(r.birds), p = num(r.pricePerBird);
            const line = (b !== null && p !== null) ? b * p : null;
            return [fmtDate(r.date), fmtInt(b), fmtMoney(p), fmtMoney(line), txt(r.notes)];
          }),
        });
      } else {
        sections.push({
          title: "Sales",
          headers: ["Date", "Birds", "Price / Bird (UGX)", "Line Total (UGX)", "Notes"],
          rows: [["", "No sales logged â€” report uses setup selling price for remaining birds", "", "", ""]],
        });
      }
    }
    sections.push({ title: "Batch Report", headers: ["Item", "Value"], rows: [
      ["Chicks Placed", fmtInt(num(s.chicksPlaced))],
      ["Birds Sold", fmtInt(c.numberSold)],
      ["Total Mortality", fmtInt(c.sumMortality)],
      ["Mortality %", fmtPct(c.mortalityPct)],
      ["Survival Rate", c.mortalityPct === null ? "â€”" : fmtPct(1 - c.mortalityPct)],
      ["Final Avg Weight (g)", fmtDec(c.lastAvgWeight, 1)],
      ["Final FCR", fmtDec(c.finalFCR, 3)],
      ["Total Feed Consumed (kg)", fmtDec(c.totalFeedConsumed, 1)],
      ["Total Water Required (L)", fmtDec(c.totalWaterRequired, 1)],
      ["Cost per Bird Sold (UGX)", fmtMoney(c.costPerBirdSold)],
      ["Profit Margin", fmtPct(c.profitMargin)],
      ["Farmer Comments", txt(state.comments)],
    ]});
    return sections;
  }


  // ---------------- Today screen (Broiler) ----------------
  function dayIndexForDate(isoDate) {
    const placed = state.setup && state.setup.placementDate;
    if (!placed || !isoDate) return null;
    const diff = daysBetween(placed, isoDate);
    if (diff === null || diff < 0 || diff >= DAILY_ROWS) return null;
    return diff;
  }
  const rawv = (v) => (v !== "" && v !== null && v !== undefined ? escapeHtml(v) : "â€”");

  const todayKit = createTodayKit({
    rows: DAILY_ROWS,
    dayIndexForDate,
    fields: {
      main: [
        { key: "feedConsumed", label: "Feed eaten", unit: "kg", step: "0.01", min: 0 },
        { key: "mortality", label: "Birds that died", unit: "birds", step: 1, min: 0 },
        { key: "avgWeight", label: "Average weight", unit: "grams", step: 1, min: 0, placeholder: "when you weigh" },
      ],
      more: [
        { key: "mortalityCause", label: "Cause of death", type: "text" },
        { key: "temperature", label: "Temperature", unit: "Â°C", step: "0.1" },
        { key: "humidity", label: "Humidity", unit: "%", step: 1, min: 0 },
        { key: "notes", label: "Notes", type: "text" },
      ],
    },
    metaText(iso, idx) {
      if (!state.setup.placementDate) return "Set the Placement Date in Batch Setup first.";
      if (idx === null) return fmtDate(iso) + " â€” outside this batch (before the Placement Date or after day " + DAILY_ROWS + ").";
      const c = computed.daily[idx];
      return "Day " + (idx + 1) + " of this batch Â· " + fmtDate(iso) + (c && c.feedType ? " Â· Feed: " + c.feedType : "");
    },
    summaryCards() {
      const c = computed.setup;
      return [
        ["Birds alive", fmtInt(c.finalLiveBirds)],
        ["Mortality", fmtPct(c.mortalityPct)],
        ["Latest weight (g)", fmtDec(c.lastAvgWeight, 0)],
        ["FCR so far", fmtDec(c.finalFCR, 2)],
        ["Net profit (UGX)", fmtMoney(c.netProfit), c.netProfit === null ? "" : (c.netProfit < 0 ? "is-loss" : "is-profit")],
      ];
    },
    alerts(iso, idx) {
      if (idx === null) return [];
      const r = state.daily[idx], d = computed.daily[idx], msgs = [];
      const t = num(r.temperature);
      if (t !== null && t >= 30) msgs.push("<strong>Heat:</strong> " + t + "Â°C â€” the hot-weather water ratio is used for this day.");
      const m = num(r.mortality), live = d && d.liveEnd;
      if (m && live && m / (live + m) >= 0.01) msgs.push("<strong>Mortality:</strong> " + m + " birds died (1% of the flock or more). Check the cause.");
      if (!isWorker() && computed.daily[idx] && computed.daily[idx].feedUnpriced) msgs.push("<strong>No feed price:</strong> this day's feed has no price, so its cost is not counted. Check the Feed Program tab.");
      return msgs;
    },
    liveNote(idx) {
      const d = computed.daily[idx];
      if (!d) return "";
      const r = state.daily[idx], fc = num(r.feedConsumed);
      const per = fc !== null && d.liveEnd ? fmtDec(fc * 1000 / d.liveEnd, 0) + " g per bird" : "â€”";
      return "Live birds at end of day: <strong>" + fmtInt(d.liveEnd) + "</strong> Â· Feed per bird: <strong>" + per + "</strong> Â· Water needed: <strong>" + fmtDec(d.water, 1) + " L</strong> Â· Feed cost: <strong>" + fmtMoney(d.dailyFeedCost) + "</strong>";
    },
    dayCards(idx) {
      const c = computed.daily[idx], r = state.daily[idx];
      return [
        ["Day", String(idx + 1)], ["Feed type", (c && c.feedType) || "â€”"],
        ["Feed (kg)", rawv(r.feedConsumed)], ["Water (L)", fmtDec(c.water, 1)],
        ["Died", r.mortality !== "" ? escapeHtml(r.mortality) : "0"], ["Cause", (r.mortalityCause || "").trim() ? escapeHtml(r.mortalityCause.trim()) : "â€”"],
        ["Avg weight (g)", rawv(r.avgWeight)], ["Daily gain (g)", fmtDec(c.dailyGain, 1)],
        ["Live in house", fmtInt(c.liveEnd)], ["Total died so far", fmtInt(c.cumMortality)],
        ["Mortality %", fmtPct(c.mortPct)], ["Feed cost (UGX)", fmtMoney(c.dailyFeedCost)],
        ["FCR so far", fmtDec(c.cumFCR, 3)], ["Temp (Â°C)", rawv(r.temperature)],
        ["Humidity (%)", rawv(r.humidity)], ["Notes", (r.notes || "").trim() ? escapeHtml(r.notes.trim()) : "â€”"],
      ];
    },
    renderActivity(iso) {
      renderActivityLists(iso, {
        vax: false,
        salesHead: ["Birds", "Price/bird", "Revenue", "Notes"],
        saleCells(s0) {
          const b = num(s0.birds), p = num(s0.pricePerBird);
          return [fmtInt(b), fmtMoney(p), fmtMoney(b !== null && p !== null ? b * p : null), escapeHtml(s0.notes || "")];
        },
        saleTotal(rows) {
          let birds = 0, rev = 0;
          rows.forEach((s0) => { const b = num(s0.birds) || 0, p = num(s0.pricePerBird) || 0; birds += b; rev += b * p; });
          return "<strong>" + fmtInt(birds) + "</strong> birds Â· <strong>" + fmtMoney(rev) + "</strong>";
        },
      });
    },
    afterEdit() {
      renderDailyComputed(); renderWeekStrip(); renderDailyAlerts(); renderSetupOutputs(); renderReport();
    },
    quick: [
      { label: "+ Cost", money: true, run: (iso) => quickCost(iso) },
      { label: "+ Sale", money: true, run: async (iso) => {
          const v = await appForm("Record a sale â€” " + fmtDate(iso), [
            { key: "birds", label: "Number of birds sold", type: "number" },
            { key: "pricePerBird", label: "Price per bird (UGX)", type: "number", value: state.setup.sellingPrice || "" },
            { key: "notes", label: "Notes (optional)", type: "text" },
          ], { okLabel: "Add sale" });
          if (!v) return false;
          pushHistory();
          state.sales.push({ date: iso, birds: v.birds || "", pricePerBird: v.pricePerBird || "", notes: v.notes || "" });
          rowAdded();
          return true;
      } },
      { label: "+ Medicine / vaccine", run: (iso) => quickMed(iso) },
    ],
  });

  function renderTodaySafe() { try { todayKit.render(false); } catch (e) { console.warn(e); } }

  function shareLines(iso) {
    const idx = dayIndexForDate(iso);
    const c = computed.setup, out = [];
    if (idx !== null) {
      const r = state.daily[idx], d = computed.daily[idx];
      out.push("Day " + (idx + 1) + (d && d.feedType ? " Â· Feed: " + d.feedType : ""));
      if (r.feedConsumed !== "") out.push("Feed eaten: " + r.feedConsumed + " kg");
      out.push("Birds died: " + (r.mortality !== "" ? r.mortality : "0") + ((r.mortalityCause || "").trim() ? " (" + r.mortalityCause.trim() + ")" : ""));
      if (r.avgWeight !== "") out.push("Average weight: " + r.avgWeight + " g");
      if (r.temperature !== "") out.push("Temperature: " + r.temperature + " Â°C");
      out.push("Live birds: " + fmtInt(d.liveEnd));
      if ((r.notes || "").trim()) out.push("Notes: " + r.notes.trim());
    }
    out.push("--- Batch so far ---");
    out.push("Birds alive: " + fmtInt(c.finalLiveBirds) + " Â· Mortality: " + fmtPct(c.mortalityPct));
    if (c.finalFCR !== null) out.push("FCR: " + fmtDec(c.finalFCR, 2));
    if (c.netProfit !== null) out.push("Net profit/loss: UGX " + fmtMoney(c.netProfit));
    return out;
  }


  function renderAll() {
    fullRecompute();
    fillSetupInputs();
    renderSetupOutputs();
    renderFeedProgram();
    renderDaily();
    renderMeds();
    renderCosts();
    renderSales();
    renderReport();
    todayKit.render(true);
  }

  function mount() {
    bindSetupFields();
    initDailyRangeSelect();
    bindReport();
    todayKit.init();
    document.getElementById("addMedRow").addEventListener("click", () => {
      if (state.meds.length >= MED_ROWS) return;
      pushHistory();
      state.meds.push({ date: "", drug: "", dosage: "", route: "", reason: "", withdrawalDays: "" });
      renderMeds();
      saveState();
    });
    document.getElementById("addCostRow").addEventListener("click", () => {
      if (state.costs.length >= COST_ROWS) return;
      pushHistory();
      state.costs.push({ date: "", category: "", description: "", amount: "" });
      renderCosts();
      saveState();
    });
    const addSale = document.getElementById("addSaleRow");
    if (addSale) {
      addSale.addEventListener("click", () => {
        pushHistory();
        state.sales.push({ date: "", birds: "", pricePerBird: state.setup.sellingPrice || "", notes: "" });
        renderSales();
        saveState();
      });
    }

  }

  function onGuideContinue(applyVax) {
    try { localStorage.setItem(VAX_PREF_KEY, applyVax ? "1" : "0"); } catch (e) {}
    if (applyVax) applyVaxSchedule({ silent: true, onlyIfEmpty: true });
  }
  function guideVaxPref() {
    try { const p = localStorage.getItem(VAX_PREF_KEY); return p === "0" ? false : true; } catch (e) { return true; }
  }

  return {
    type: TYPE, label: "Broiler", icon: "ðŸ”",
    recompute, defaultState, mergeState, buildEmptyTemplateFrom, batchHasSavableWork, collectExportData,
    renderAll, mount, today: todayKit, shareLines, onGuideContinue, guideVaxPref,
    limits: { costs: COST_ROWS, meds: MED_ROWS }, costCategories: COST_CATEGORIES, medNames: BROILER_MEDS,
    tabs: [["today", "Today"], ["setup", "Batch Setup"], ["feed", "Feed Program"], ["daily", "Daily Record"], ["med", "Medication Log"], ["costs", "Operational Costs"], ["sales", "Sales"], ["report", "Batch Report"]],
    printPrepare(tab) {
      if (tab !== "daily") return () => {};
      const prev = dailyVisibleRows; dailyVisibleRows = DAILY_ROWS; renderDaily();
      return () => { dailyVisibleRows = prev; renderDaily(); };
    },
    dailyRows: DAILY_ROWS,
    exportTitle: "Broiler batch",
  };
}


function makeLayer() {
  const { recompute, DAY_ROWS, WEEK_ROWS, VAX_ROWS, MED_ROWS, COST_ROWS, SALE_ROWS, BREEDS, SALE_ITEMS, saleKind, standardVaxSchedule, defaultPhases, defaultFeed, LAYER_MEDS, COST_CATEGORIES } = LayerEngine;
  const TYPE = "layer";
  let dailyBlockStart = 1;
  let dailyPrintAll = false;

  function blankDailyRow() {
    return {
      feedKg: "", mort: "", culls: "", cause: "", eggs: "", broken: "",
      small: "", medium: "", large: "", xl: "", weight: "", temp: "", notes: "",
    };
  }

  function defaultState() {
    return {
      batchType: "layer",
      setup: {
        batchName: "", farmName: "", farmerName: "", housePen: "", breed: "Isa Brown",
        houseLengthM: "", houseWidthM: "",
        placementDate: "", purchaseType: "chicks", startingAgeWeeks: 0, supplierName: "",
        pulletsPlaced: "", costPerPullet: "", eggsPerTray: 30,
        trayPrice: "", eggPrice: "", otherRevenue: 0,
        birdsAtLayOverride: "",
        normalWaterRatio: 2, hotWaterRatio: 2.5,
        layOnsetWk: 18, peakStartWk: 26, peakEndWk: 28, depletionWk: 72,
        targetPeakHD: 94, targetFeedG: "",
      },
      phases: defaultPhases(),
      feed: defaultFeed(),
      daily: Array.from({ length: DAY_ROWS }, blankDailyRow),
      vax: standardVaxSchedule(),
      meds: [],
      costs: [],
      sales: [],
      comments: "",
    };
  }

  function mergeState(parsed) { return finishMerge(mergeState0(parsed), parsed); }
  function mergeState0(parsed) {
    const base = defaultState();
    if (!parsed || typeof parsed !== "object") return base;
    const daily = Array.isArray(parsed.daily)
      ? base.daily.map((b, i) => ({ ...b, ...(parsed.daily[i] || {}) }))
      : base.daily;
    const setupM = { ...base.setup, ...parsed.setup };
    if (!parsed.setup || !parsed.setup.purchaseType) {
      const a0 = num(setupM.startingAgeWeeks) || 0;
      setupM.purchaseType = a0 <= 0 ? "chicks" : (a0 >= 16 ? "pol" : "grower");
    }
    return {
      batchType: "layer",
      setup: setupM,
      phases: Array.isArray(parsed.phases) && parsed.phases.length ? parsed.phases : base.phases,
      feed: Array.isArray(parsed.feed) && parsed.feed.length ? parsed.feed : base.feed,
      daily,
      vax: Array.isArray(parsed.vax) ? parsed.vax : base.vax,
      meds: Array.isArray(parsed.meds) ? parsed.meds : [],
      costs: Array.isArray(parsed.costs) ? parsed.costs : [],
      sales: Array.isArray(parsed.sales) ? parsed.sales : [],
      comments: parsed.comments || "",
    };
  }

  // ---------------- Batch Setup ----------------
  const setupFieldIds = [
    "batchName", "farmName", "farmerName", "housePen", "breed", "houseLengthM", "houseWidthM",
    "placementDate", "purchaseType", "startingAgeWeeks", "supplierName",
    "pulletsPlaced", "costPerPullet", "birdsAtLayOverride", "eggsPerTray", "trayPrice", "eggPrice",
    "otherRevenue", "normalWaterRatio", "hotWaterRatio", "targetPeakHD", "targetFeedG",
    "layOnsetWk", "peakStartWk", "peakEndWk", "depletionWk",
  ];

  /** Re-draw everything that depends on the setup values (no input is rebuilt). */
  function refreshAfterSetupChange() {
    fullRecompute();
    renderSetupOutputs();
    renderPhaseDates();
    renderFeedProgramDates();
    renderDailyRangeOptions();
    renderDailyComputed();
    renderWeekStrip();
    renderDailyAlerts();
    renderWeekly();
    updateVaxComputed();
    renderSalesSummary();
    renderReport();
  }

  function bindSetupFields() {
    const breedSel = document.getElementById("breed");
    if (breedSel && !breedSel.options.length) {
      BREEDS.forEach((b) => {
        const o = document.createElement("option");
        o.value = b; o.textContent = b;
        breedSel.appendChild(o);
      });
    }
    setupFieldIds.forEach((id) => {
      const el = document.getElementById(id);
      const handler = () => {
        pushHistory();
        state.setup[id] = el.value;
        if (id === "purchaseType") applyPurchaseChoice(el.value);
        refreshAfterSetupChange();
        saveState();
      };
      el.addEventListener("input", handler);
      if (el.tagName === "SELECT") el.addEventListener("change", handler);
    });
  }

  /** Chicks start at age 0; pullets get a sensible default age the farmer can change. */
  function applyPurchaseChoice(type) {
    const a = num(state.setup.startingAgeWeeks);
    if (type === "chicks") state.setup.startingAgeWeeks = 0;
    else if (type === "grower") { if (!(a >= 1 && a <= 15)) state.setup.startingAgeWeeks = 8; }
    else { if (!(a >= 16)) state.setup.startingAgeWeeks = 18; }
    const el = document.getElementById("startingAgeWeeks");
    if (el) el.value = state.setup.startingAgeWeeks;
  }

  /** Words and fields that depend on what the farmer bought. */
  function updatePurchaseUI() {
    const t = state.setup.purchaseType || "chicks";
    const w = t === "chicks" ? "chick" : "pullet";
    const lbl = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };
    lbl("lblPlaced", (t === "chicks" ? "Chicks" : "Pullets") + " bought");
    lbl("lblCostPer", "Cost per " + w + " (UGX)");
    lbl("lblTotalCost", "Total cost of " + w + "s (UGX)");
    lbl("lblStartAge", t === "pol" ? "Age when you bought them (weeks) â€” point-of-lay is usually about 18" : "Age when you bought them (weeks)");
    const f = document.getElementById("fldStartAge");
    if (f) f.style.display = t === "chicks" ? "none" : "";
    const help = document.getElementById("purchaseHelp");
    if (help) help.textContent = t === "chicks"
      ? "Birds start at age 0 â€” brooding, rearing and growing are all recorded here."
      : t === "grower"
      ? "Type how old the pullets were (in weeks) when you bought them. The feed, phases and vaccine dates start from that age."
      : "Point-of-lay pullets are usually 16â€“20 weeks old. Eggs are expected to start soon after you place them.";
  }

  function beSentenceText(c) {
    if (c.totalCost === null) return "Fill in what you paid for the birds, your feed prices and your tray price, and this line will tell you how many trays you must sell to cover your costs.";
    const price = c.effTrayPrice;
    const have = fmtDec(c.trays, 1);
    const costs = "Your costs so far are UGX " + fmtMoney(c.totalCost) + ". You have produced " + have + " trays.";
    if (!price) return costs + " Type your tray price in the Flock & Pricing box to see how many trays you must sell.";
    let t = costs + " To cover all your costs from eggs, sell " + fmtInt(c.breakEvenTrays) + " trays at UGX " + fmtMoney(price) + " each" +
      (c.breakEvenTray !== null ? ", or sell the trays you have at UGX " + fmtMoney(c.breakEvenTray) + " or more." : ".");
    t += " More feed will add to your costs.";
    return t;
  }

  function fillSetupInputs() {
    setupFieldIds.forEach((id) => {
      const el = document.getElementById(id);
      let v = state.setup[id] === undefined || state.setup[id] === null ? "" : state.setup[id];
      if (id === "breed" && v && !Array.from(el.options).some((o) => o.value === v)) {
        const o = document.createElement("option");
        o.value = v; o.textContent = v;
        el.appendChild(o);
      }
      el.value = v;
    });
    updatePurchaseUI();
  }

  /** Date for a plan item; "Before placement" when it ended before the birds arrived. */
  function planDateText(date) {
    if (date) return fmtDate(date);
    return state.setup.placementDate ? "Before placement" : "â€”";
  }

  function renderSetupOutputs() {
    const c = computed.setup, m = computed.milestones;
    updatePurchaseUI();
    setText("beSentence", beSentenceText(c));
    setText("repBeSentence", beSentenceText(c));
    setText("totalPulletCost", fmtMoney(c.totalPulletCost));
    setText("birdsAtLayUsed", c.birdsAtLay === null ? "â€”" :
      fmtInt(c.birdsAtLay) + (num(state.setup.birdsAtLayOverride) > 0 ? " (your number)" : " (estimate)"));
    setText("birdsAlive", fmtInt(c.birdsAlive));
    setText("totalEggs", fmtInt(c.totalEggs));
    setText("sellableEggs", fmtInt(c.sellableEggs));
    setText("totalTrays", fmtDec(c.trays, 1));
    setText("feedCostTotal", fmtMoney(c.feedCostTotal));
    setText("opCostTotal", fmtMoney(c.opCostTotal));
    setText("totalCost", fmtMoney(c.totalCost));
    setText("eggRevenue", c.eggRevenue === null ? "â€”" : fmtMoney(c.eggRevenue));
    setText("henRevenue", fmtMoney(c.henRevenue));
    setText("totalRevenue", fmtMoney(c.totalRevenue));
    setText("netProfit", fmtMoney(c.netProfit));
    setProfitColor("netProfit", c.netProfit);
    setText("costPerEgg", fmtDec(c.costPerEgg, 1));
    setText("costPerTray", fmtMoney(c.costPerTray));
    setText("breakEvenTray", fmtMoney(c.breakEvenTray));
    setText("breakEvenTrays", fmtInt(c.breakEvenTrays));

    setText("sumMortality", fmtInt(c.sumMortality));
    setText("sumMortalityPct", fmtPct(c.mortalityPct));
    setText("sumCulls", fmtInt(c.sumCulls));
    setText("sumBroken", fmtInt(c.totalBroken));
    setText("sumBrokenPct", fmtPct(c.brokenPct));
    setText("sumAvgHD", fmtPct(c.avgHD));
    setText("sumPeakHD", c.peakHD === null ? "â€”" : fmtPct(c.peakHD) + (c.peakWeek ? " (wk " + c.peakWeek + ")" : ""));
    setText("sumAvgHH", fmtPct(c.avgHH));
    setText("sumEggsPerHen", fmtDec(c.eggsPerHenHoused, 1));
    setText("sumCurrentWeek", c.currentWeek === null ? "â€”" : "Week " + c.currentWeek + " of the batch");
    setText("sumWeeksLay", fmtInt(c.weeksOfLay));
    setText("sumFeed", fmtDec(c.totalFeed, 1));
    setText("sumFeedPerBird", fmtDec(c.feedPerBirdLayG, 1));
    setText("sumFeedPerEgg", fmtDec(c.feedPerEggG, 1));
    setText("sumWater", fmtDec(c.totalWater, 1));
    setText("sumProfitMargin", fmtPct(c.profitMargin));
    setText("sumActivePhases", c.activePhases || "â€”");

    setText("dateOnset", m.onsetBefore ? "At placement (already in lay)" : planDateText(m.onsetDate));
    setText("datePeakStart", planDateText(m.peakStartDate));
    setText("datePeakEnd", planDateText(m.peakEndDate));
    setText("dateDepletion", planDateText(m.depletionDate));

    const list = document.getElementById("phaseDatesList");
    if (list) {
      list.innerHTML = computed.phases.map((p) =>
        `<div><span>${escapeHtml(p.name || "Phase")} <small>(wk ${escapeHtml(String(p.startWk))}â€“${escapeHtml(String(p.endWk))})</small></span><span>${p.startDate || p.endDate ? fmtDate(p.startDate) + " â†’ " + fmtDate(p.endDate) : planDateText(null)}</span></div>`
      ).join("");
    }

    const densEl = document.getElementById("stockingDensity");
    if (densEl) {
      if (c.stockingDensity === null || c.stockingDensity === undefined) {
        densEl.textContent = "â€”";
        densEl.className = "";
      } else {
        densEl.textContent = c.stockingDensity.toFixed(1) + " birds/mÂ²";
        // Floor layers: about 7 birds/mÂ² is the usual upper limit
        densEl.className = c.stockingDensity > 9 ? "density-bad" : (c.stockingDensity > 7 ? "density-warn" : "density-ok");
      }
    }

    const pv = document.getElementById("sumPeakVsTarget");
    if (pv) {
      if (c.peakVsTarget === null) { pv.textContent = "â€”"; pv.className = ""; }
      else {
        pv.textContent = (c.peakVsTarget >= 0 ? "+" : "") + fmtDec(c.peakVsTarget, 1) + " pts";
        pv.className = c.peakVsTarget >= 0 ? "ahead" : "behind";
      }
    }
    const fv = document.getElementById("sumFeedVsTarget");
    if (fv) {
      if (c.feedVsTarget === null) { fv.textContent = "â€”"; fv.className = ""; }
      else {
        fv.textContent = (c.feedVsTarget >= 0 ? "+" : "") + fmtDec(c.feedVsTarget, 1) + " g";
        fv.className = c.feedVsTarget <= 0 ? "ahead" : "behind";
      }
    }
  }

  // ---------------- Lifecycle phases ----------------
  function renderPhases() {
    const body = document.getElementById("phaseBody");
    body.innerHTML = "";
    state.phases.forEach((p, idx) => {
      const c = computed.phases[idx] || {};
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><input type="text" data-idx="${idx}" data-field="name" value="${escapeHtml(p.name)}"></td>
        <td><input type="number" min="1" max="75" step="1" data-idx="${idx}" data-field="startWk" value="${escapeHtml(p.startWk)}"></td>
        <td><input type="number" min="1" max="75" step="1" data-idx="${idx}" data-field="endWk" value="${escapeHtml(p.endWk)}"></td>
        <td class="readonly-cell" data-c="pstart">${planDateText(c.startDate)}</td>
        <td class="readonly-cell" data-c="pend">${planDateText(c.endDate)}</td>
        <td><button class="row-del" data-idx="${idx}" title="Remove phase">âœ•</button></td>
      `;
      body.appendChild(tr);
    });
    body.querySelectorAll("input").forEach((inp) => {
      inp.addEventListener("input", () => {
        pushHistory();
        state.phases[+inp.dataset.idx][inp.dataset.field] = inp.value;
        fullRecompute();
        renderPhaseDates();
        renderSetupOutputs();
        renderDailyComputed();
        renderWeekly();
        renderReport();
        saveState();
      });
    });
    body.querySelectorAll(".row-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!(await appConfirm("ARE YOU SURE YOU WANT TO DELETE THIS PHASE?\n\nThis cannot be undone except with the Undo button.", "Delete phase", { danger: true, okLabel: "Delete" }))) return;
        pushHistory();
        state.phases.splice(+btn.dataset.idx, 1);
        fullRecompute();
        renderPhases();
        renderSetupOutputs();
        renderDailyComputed();
        renderWeekly();
        renderReport();
        saveState();
      });
    });
    fitTableInputs(body);
  }

  /** Update only the computed date cells â€” inputs are never rebuilt. */
  function renderPhaseDates() {
    const body = document.getElementById("phaseBody");
    if (!body) return;
    body.querySelectorAll("tr").forEach((tr, idx) => {
      const c = computed.phases[idx];
      if (!c) return;
      const a = tr.querySelector('[data-c="pstart"]'), b = tr.querySelector('[data-c="pend"]');
      if (a) a.textContent = planDateText(c.startDate);
      if (b) b.textContent = planDateText(c.endDate);
    });
  }

  // ---------------- Feed Program ----------------
  function renderFeedProgram() {
    const body = document.getElementById("feedProgramBody");
    body.innerHTML = "";
    computed.feed.forEach((phase, idx) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${escapeHtml(phase.name)}</strong></td>
        <td><button class="toggle-yesno ${phase.used ? "yes" : "no"}" data-idx="${idx}" data-field="used">${phase.used ? "Yes" : "No"}</button></td>
        <td><input type="number" min="1" max="75" step="1" data-idx="${idx}" data-field="startWk" value="${escapeHtml(state.feed[idx].startWk)}"></td>
        <td><input type="number" min="1" max="75" step="1" data-idx="${idx}" data-field="endWk" value="${escapeHtml(state.feed[idx].endWk)}"></td>
        <td class="readonly-cell" data-c="fstart">${phase.used ? planDateText(phase.startDate) : "â€”"}</td>
        <td class="readonly-cell" data-c="fend">${phase.used ? planDateText(phase.endDate) : "â€”"}</td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="priceKg" value="${escapeHtml(state.feed[idx].priceKg)}"></td>
        <td><input type="text" data-idx="${idx}" data-field="notes" value="${escapeHtml(state.feed[idx].notes)}"></td>
      `;
      body.appendChild(tr);
    });

    body.querySelectorAll("button.toggle-yesno").forEach((btn) => {
      btn.addEventListener("click", () => {
        pushHistory();
        const idx = +btn.dataset.idx;
        state.feed[idx].used = !state.feed[idx].used;
        btn.classList.toggle("yes", state.feed[idx].used);
        btn.classList.toggle("no", !state.feed[idx].used);
        btn.textContent = state.feed[idx].used ? "Yes" : "No";
        onFeedProgramChange();
      });
    });
    body.querySelectorAll("input").forEach((inp) => {
      inp.addEventListener("input", () => {
        pushHistory();
        state.feed[+inp.dataset.idx][inp.dataset.field] = inp.value;
        onFeedProgramChange();
      });
    });
    fitTableInputs(body);
  }

  function renderFeedProgramDates() {
    const body = document.getElementById("feedProgramBody");
    if (!body) return;
    body.querySelectorAll("tr").forEach((tr, idx) => {
      const c = computed.feed[idx];
      if (!c) return;
      const a = tr.querySelector('[data-c="fstart"]'), b = tr.querySelector('[data-c="fend"]');
      if (a) a.textContent = c.used ? planDateText(c.startDate) : "â€”";
      if (b) b.textContent = c.used ? planDateText(c.endDate) : "â€”";
    });
  }

  function onFeedProgramChange() {
    fullRecompute();
    renderFeedProgramDates();
    renderSetupOutputs();
    renderDailyComputed();
    renderWeekly();
    renderReport();
    saveState();
  }

  // ---------------- Daily Record ----------------
  const BLOCK_WEEKS = 4;                 // weeks shown at a time
  const BLOCK_COUNT = Math.ceil(WEEK_ROWS / BLOCK_WEEKS);
  function blockIndexOf(batchWk) { return Math.floor((batchWk - 1) / BLOCK_WEEKS); }
  function visibleDayRange() {
    if (dailyPrintAll) return [0, DAY_ROWS];
    const a = (dailyBlockStart - 1) * 7;
    return [a, Math.min(DAY_ROWS, a + BLOCK_WEEKS * 7)];
  }

  /** Choose the first block to show: the week with today's date, else the latest week with data. */
  function pickInitialBlock() {
    const cw = computed && computed.setup && computed.setup.currentWeek;
    if (cw) return blockIndexOf(cw) * BLOCK_WEEKS + 1;
    let last = 0;
    computed.daily.forEach((d) => { if (d.hasEntry) last = d.batchWk; });
    return last ? blockIndexOf(last) * BLOCK_WEEKS + 1 : 1;
  }

  function renderDailyRangeOptions() {
    const sel = document.getElementById("dailyRangeSelect");
    if (!sel) return;
    const startAge = Math.max(0, Math.floor(num(state.setup.startingAgeWeeks) || 0));
    const wanted = [];
    for (let b = 0; b < BLOCK_COUNT; b++) {
      const w1 = b * BLOCK_WEEKS + 1;
      const w2 = Math.min(WEEK_ROWS, w1 + BLOCK_WEEKS - 1);
      wanted.push({ v: String(w1), t: "Weeks " + (startAge + w1) + "â€“" + (startAge + w2) + (startAge ? " of life" : "") });
    }
    const sig = wanted.map((x) => x.t).join("|");
    if (sel.dataset.sig !== sig) {
      sel.innerHTML = wanted.map((x) => `<option value="${x.v}">${x.t}</option>`).join("");
      sel.dataset.sig = sig;
    }
    sel.value = String(dailyBlockStart);
  }

  function dailyRowHtml(i) {
    const row = state.daily[i];
    const n = (field, step, extra) =>
      `<td><input type="number" ${extra || 'min="0"'} step="${step}" data-idx="${i}" data-field="${field}" value="${escapeHtml(row[field])}"></td>`;
    const t = (field) => `<td><input type="text" data-idx="${i}" data-field="${field}" value="${escapeHtml(row[field])}"></td>`;
    const ro = (key) => `<td class="readonly-cell" data-c="${key}"></td>`;
    return `
      <td data-c="day">${i + 1}</td>
      ${ro("date")}${ro("wk")}
      ${n("feedKg", "0.01")}${n("eggs", "1")}${n("broken", "1")}${n("mort", "1")}${n("culls", "1")}
      ${ro("live")}${ro("sell")}${ro("trays")}${ro("hd")}${ro("hh")}${ro("fpb")}${ro("fpe")}${ro("water")}${ro("fcost")}${ro("cmort")}
      ${n("weight", "1")}${n("temp", "0.1", "")}${t("cause")}
      ${n("small", "1")}${n("medium", "1")}${n("large", "1")}${n("xl", "1")}
      ${ro("phase")}${ro("ftype")}${t("notes")}
    `;
  }

  function renderDaily() {
    const body = document.getElementById("dailyBody");
    const [a, b] = visibleDayRange();
    const frag = document.createDocumentFragment();
    body.innerHTML = "";
    for (let i = a; i < b; i++) {
      const tr = document.createElement("tr");
      tr.dataset.i = String(i);
      tr.innerHTML = dailyRowHtml(i);
      frag.appendChild(tr);
    }
    body.appendChild(frag);
    renderDailyComputed();
    fitTableInputs(body);
    renderDailyRangeOptions();
    renderWeekStrip();
    renderDailyAlerts();
  }

  /** One delegated listener for every input in the daily table (set once). */
  function bindDailyTable() {
    const body = document.getElementById("dailyBody");
    body.addEventListener("input", (e) => {
      const inp = e.target;
      if (!inp || !inp.dataset || inp.dataset.field === undefined) return;
      if (refuseEntry(inp, +inp.dataset.idx, inp.dataset.field)) return;
      pushHistory();
      state.daily[+inp.dataset.idx][inp.dataset.field] = inp.value;
      fullRecompute();
      renderDailyComputed();
      renderWeekStrip();
      renderDailyAlerts();
      renderSetupOutputs();
      renderWeekly();
      renderReport();
      saveState();
    });
  }

  /** Sudden drop: hen-day % today is 10+ points under the average of the previous 7 recorded days. */
  function eggDropAt(i) {
    const d = computed.daily[i];
    if (!d || d.hd === null) return false;
    let sum = 0, n = 0;
    for (let k = i - 1; k >= 0 && k >= i - 7; k--) {
      if (computed.daily[k].hd !== null) { sum += computed.daily[k].hd; n++; }
    }
    if (n < 3) return false;
    const avg = sum / n;
    return avg >= 0.3 && avg - d.hd >= 0.10;
  }
  function highMortAt(i) {
    const d = computed.daily[i];
    const placed = num(state.setup.pulletsPlaced);
    const lost = (d.mort || 0) + (d.culls || 0);
    if (!lost) return false;
    return placed ? lost / placed >= 0.001 : lost >= 5;
  }

  function renderDailyComputed() {
    const body = document.getElementById("dailyBody");
    const set = (tr, key, val) => { const el = tr.querySelector('[data-c="' + key + '"]'); if (el) el.textContent = val; };
    body.querySelectorAll("tr").forEach((tr) => {
      const i = +tr.dataset.i;
      const c = computed.daily[i];
      if (!c) return;
      set(tr, "date", fmtDate(c.date));
      set(tr, "wk", c.weekOfLife);
      set(tr, "live", fmtInt(c.liveEnd));
      set(tr, "sell", fmtInt(c.sellable));
      set(tr, "trays", c.trays === null ? "â€”" : fmtDec(c.trays, 1));
      set(tr, "hd", fmtPct(c.hd));
      set(tr, "hh", fmtPct(c.hh));
      set(tr, "fpb", fmtDec(c.feedPerBirdG, 1));
      set(tr, "fpe", fmtDec(c.feedPerEggG, 1));
      set(tr, "water", fmtDec(c.water, 1));
      set(tr, "fcost", fmtMoney(c.feedCost));
      set(tr, "cmort", fmtPct(c.cumMortPct, 2));
      set(tr, "phase", c.phase || "");
      set(tr, "ftype", c.feedType || "");
      tr.classList.toggle("wk-start", i % 7 === 0);
      tr.classList.toggle("lay-row", c.inLay);
      tr.classList.toggle("past-depl", c.pastDepl);
      tr.classList.toggle("alert-mort", highMortAt(i));
      tr.classList.toggle("alert-heat", c.temp !== null && c.temp >= 30);
      tr.classList.toggle("alert-drop", eggDropAt(i));
    });
  }

  function renderWeekStrip() {
    const strip = document.getElementById("weekStrip");
    if (!strip) return;
    const [a, b] = visibleDayRange();
    const w1 = Math.floor(a / 7), w2 = Math.ceil(b / 7);
    const weeks = computed.weeks.slice(w1, Math.min(w2, w1 + BLOCK_WEEKS));
    strip.innerHTML = weeks.map((w) => {
      const title = `Week ${w.weekOfLife}`;
      if (!w.hasData) return `<div class="week-card"><h3>${title}</h3><div style="color:var(--ink-400)">No data yet</div></div>`;
      return `<div class="week-card"><h3>${title}</h3>
        <div><span>Eggs</span><span>${fmtInt(w.eggs)} (${fmtDec(w.trays, 1)} trays)</span></div>
        <div><span>Hen-Day</span><span>${fmtPct(w.hd)}</span></div>
        <div><span>Feed</span><span>${fmtDec(w.feed, 1)} kg</span></div>
        <div><span>Deaths</span><span>${fmtInt(w.mort)}${w.culls ? " + " + fmtInt(w.culls) + " culled" : ""}</span></div>
      </div>`;
    }).join("");
  }

  function renderDailyAlerts() {
    const banner = document.getElementById("dailyAlertBanner");
    if (!banner) return;
    const msgs = [];
    let heatDays = 0, highMortDays = 0, dropDays = 0;
    for (let i = 0; i < DAY_ROWS; i++) {
      const d = computed.daily[i];
      if (!d.hasEntry) continue;
      if (d.temp !== null && d.temp >= 30) heatDays++;
      if (highMortAt(i)) highMortDays++;
      if (eggDropAt(i)) dropDays++;
    }
    if (highMortDays) msgs.push(`<strong>Mortality:</strong> ${highMortDays} day(s) with high daily losses (0.1% of the flock or more). Check causes.`);
    if (dropDays) msgs.push(`<strong>Egg drop:</strong> ${dropDays} day(s) where hen-day % fell 10 points or more below the previous week. Check feed, water, heat, light and disease.`);
    if (heatDays) msgs.push(`<strong>Heat:</strong> ${heatDays} day(s) at 30Â°C or more â€” the hot-weather water ratio is applied automatically.`);
    const c = computed.setup;
    if (c.mortalityPct !== null && c.mortalityPct >= 0.10) msgs.push(`<strong>Warning:</strong> cumulative mortality is ${fmtPct(c.mortalityPct)} (10% or more).`);
    else if (c.mortalityPct !== null && c.mortalityPct >= 0.05) msgs.push(`<strong>Note:</strong> cumulative mortality is ${fmtPct(c.mortalityPct)} (above 5%).`);
    // Production vs peak: latest recorded week against the best week
    const recorded = computed.weeks.filter((w) => w.hd !== null && w.eggDays >= 4);
    if (recorded.length >= 3 && c.peakHD !== null) {
      const lastW = recorded[recorded.length - 1];
      if (lastW.weekOfLife > (c.peakWeek || 0) && c.peakHD - lastW.hd >= 0.08) {
        msgs.push(`<strong>Production:</strong> week ${lastW.weekOfLife} hen-day is ${fmtPct(lastW.hd)}, which is ${fmtDec((c.peakHD - lastW.hd) * 100, 1)} points below the peak of ${fmtPct(c.peakHD)}.`);
      }
    }
    if (msgs.length) {
      banner.innerHTML = msgs.join("<br>");
      banner.classList.add("show");
    } else {
      banner.innerHTML = "";
      banner.classList.remove("show");
    }
  }

  function initDailyControls() {
    const sel = document.getElementById("dailyRangeSelect");
    const go = (start) => {
      dailyBlockStart = Math.max(1, Math.min((BLOCK_COUNT - 1) * BLOCK_WEEKS + 1, start));
      renderDaily();
    };
    sel.addEventListener("change", () => go(+sel.value));
    document.getElementById("dailyPrevBtn").addEventListener("click", () => go(dailyBlockStart - BLOCK_WEEKS));
    document.getElementById("dailyNextBtn").addEventListener("click", () => go(dailyBlockStart + BLOCK_WEEKS));
    document.getElementById("dailyThisWeekBtn").addEventListener("click", () => {
      const cw = computed.setup.currentWeek;
      if (!cw) { appAlert("Set the Placement Date in Batch Setup (today or earlier) so the app knows which week you are in.", "This week"); return; }
      go(blockIndexOf(cw) * BLOCK_WEEKS + 1);
    });
    bindDailyTable();
  }

  // ---------------- Weekly Summary ----------------
  function renderWeekly() {
    const body = document.getElementById("weeklyBody");
    if (!body) return;
    const rows = computed.weeks.map((w) => {
      const dates = w.startDate ? shortDate(w.startDate) + " â€“ " + shortDate(w.endDate) : "â€”";
      const show = w.hasData;
      const dash = "â€”";
      return `<tr class="${show ? "has-data" : "no-data"}${w.weekOfLife > computed.milestones.depletionWk ? " past-depl" : ""}">
        <td>${w.weekOfLife}</td>
        <td class="readonly-cell">${dates}</td>
        <td class="readonly-cell">${escapeHtml(w.phase)}</td>
        <td class="readonly-cell">${escapeHtml(w.feedType)}</td>
        <td class="readonly-cell">${show ? fmtDec(w.feed, 1) : dash}</td>
        <td class="readonly-cell">${show ? fmtMoney(w.feedCost) : dash}</td>
        <td class="readonly-cell">${show ? fmtDec(w.water, 1) : dash}</td>
        <td class="readonly-cell">${show ? fmtInt(w.mort) : dash}</td>
        <td class="readonly-cell">${show ? fmtInt(w.culls) : dash}</td>
        <td class="readonly-cell">${show ? fmtInt(w.liveEnd) : dash}</td>
        <td class="readonly-cell">${show ? fmtInt(w.eggs) : dash}</td>
        <td class="readonly-cell">${show ? fmtInt(w.broken) : dash}</td>
        <td class="readonly-cell">${show ? fmtInt(w.sellable) : dash}</td>
        <td class="readonly-cell">${show ? fmtDec(w.trays, 1) : dash}</td>
        <td class="readonly-cell">${fmtPct(w.hd)}</td>
        <td class="readonly-cell">${fmtPct(w.hh)}</td>
        <td class="readonly-cell">${fmtDec(w.feedPerBirdG, 1)}</td>
        <td class="readonly-cell">${fmtDec(w.feedPerEggG, 1)}</td>
        <td class="readonly-cell">${w.weight === null ? dash : fmtDec(w.weight, 0)}</td>
        <td class="readonly-cell">${w.avgTemp === null ? dash : fmtDec(w.avgTemp, 1)}</td>
      </tr>`;
    });
    body.innerHTML = rows.join("");
  }

  // ---------------- Vaccination Program ----------------
  const LAYER_VACCINE_NAMES = LAYER_MEDS.filter((m) => m.indexOf("Vaccine") === 0);

  function vaxStatusText(v) {
    if (v.status === "done") return "Done";
    if (v.status === "before") return "Before placement";
    if (v.status === "overdue") return "Overdue";
    if (v.status === "soon") return "Due within 7 days";
    return "";
  }

  function renderVax() {
    const body = document.getElementById("vaxBody");
    body.innerHTML = "";
    state.vax.forEach((row, idx) => {
      const tr = document.createElement("tr");
      tr.dataset.i = String(idx);
      tr.innerHTML = `
        <td><input type="text" class="suggest-input" autocomplete="off" data-idx="${idx}" data-field="vaccine" value="${escapeHtml(row.vaccine)}"></td>
        <td><input type="number" min="0" max="80" step="1" data-idx="${idx}" data-field="plannedWk" value="${escapeHtml(row.plannedWk)}"></td>
        <td class="readonly-cell" data-c="vdate"></td>
        <td><input type="date" data-idx="${idx}" data-field="actualDate" value="${escapeHtml(row.actualDate || "")}"></td>
        <td><button class="toggle-yesno ${row.done ? "yes" : "no"}" data-idx="${idx}" data-vdone="1">${row.done ? "Yes" : "No"}</button></td>
        <td><input type="text" data-idx="${idx}" data-field="dosage" value="${escapeHtml(row.dosage)}"></td>
        <td><input type="text" data-idx="${idx}" data-field="route" value="${escapeHtml(row.route)}"></td>
        <td><input type="text" data-idx="${idx}" data-field="notes" value="${escapeHtml(row.notes)}"></td>
        <td><button class="row-del" data-idx="${idx}" title="Remove row">âœ•</button></td>
      `;
      body.appendChild(tr);
    });
    body.querySelectorAll("input").forEach((inp) => {
      inp.addEventListener("input", () => {
        pushHistory();
        state.vax[+inp.dataset.idx][inp.dataset.field] = inp.value;
        fullRecompute();
        updateVaxComputed();
        renderTodaySafe();
        saveState();
      });
    });
    body.querySelectorAll('input[data-field="vaccine"]').forEach((inp) => bindSuggestInput(inp, LAYER_VACCINE_NAMES));
    body.querySelectorAll("button[data-vdone]").forEach((btn) => {
      btn.addEventListener("click", () => {
        pushHistory();
        const idx = +btn.dataset.idx;
        const row = state.vax[idx];
        row.done = !row.done;
        if (row.done && !row.actualDate) {
          row.actualDate = isoLocal(new Date());
          const di = btn.closest("tr").querySelector('input[data-field="actualDate"]');
          if (di) di.value = row.actualDate;
        }
        btn.classList.toggle("yes", row.done);
        btn.classList.toggle("no", !row.done);
        btn.textContent = row.done ? "Yes" : "No";
        fullRecompute();
        updateVaxComputed();
        renderTodaySafe();
        saveState();
      });
    });
    body.querySelectorAll(".row-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!(await appConfirm("ARE YOU SURE YOU WANT TO DELETE THIS ROW?\n\nThis cannot be undone except with the Undo button.", "Delete row", { danger: true, okLabel: "Delete" }))) return;
        pushHistory();
        state.vax.splice(+btn.dataset.idx, 1);
        fullRecompute();
        renderVax();
        saveState();
      });
    });
    fitTableInputs(body);
    updateVaxComputed();
  }

  /** Planned dates, status colours and the banner â€” inputs are never rebuilt. */
  function updateVaxComputed() {
    const body = document.getElementById("vaxBody");
    if (!body) return;
    let overdue = 0, soon = 0, before = 0;
    body.querySelectorAll("tr").forEach((tr) => {
      const v = computed.vax[+tr.dataset.i];
      if (!v) return;
      const cell = tr.querySelector('[data-c="vdate"]');
      if (cell) {
        cell.textContent = v.before ? "Before placement" : (v.plannedDate ? fmtDate(v.plannedDate) : "â€”");
      }
      tr.classList.toggle("vax-overdue", v.status === "overdue");
      tr.classList.toggle("vax-soon", v.status === "soon");
      tr.classList.toggle("vax-done", v.status === "done");
      tr.classList.toggle("vax-before", v.status === "before");
      if (v.status === "overdue") overdue++;
      if (v.status === "soon") soon++;
      if (v.status === "before") before++;
    });
    const banner = document.getElementById("vaxBanner");
    if (banner) {
      const msgs = [];
      if (overdue) msgs.push(`<strong>${overdue}</strong> vaccination(s) are <strong>overdue</strong> (red rows). Give them and tap Done.`);
      if (soon) msgs.push(`<strong>${soon}</strong> vaccination(s) are due within the next 7 days (amber rows).`);
      if (before) msgs.push(`${before} vaccination(s) were due before the birds arrived â€” confirm with your supplier that they were done.`);
      if (!state.setup.placementDate) msgs.push("Set the Placement Date in Batch Setup so planned dates can be calculated.");
      banner.innerHTML = msgs.join("<br>");
      banner.classList.toggle("show", msgs.length > 0);
    }
  }

  // ---------------- Medication Log ----------------
  function renderMeds() {
    const body = document.getElementById("medBody");
    body.innerHTML = "";
    state.meds.forEach((row, idx) => {
      const dayNo =
        row.date && state.setup.placementDate
          ? daysBetween(state.setup.placementDate, row.date) + 1
          : null;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><input type="date" data-idx="${idx}" data-field="date" value="${row.date || ""}"></td>
        <td class="readonly-cell">${dayNo === null ? "" : dayNo}</td>
        <td><input type="text" class="suggest-input" autocomplete="off" data-idx="${idx}" data-field="drug" placeholder="Start typing a nameâ€¦" value="${escapeHtml(row.drug)}" title="Start typing â€” matching suggestions appear in a small list"></td>
        <td><input type="text" data-idx="${idx}" data-field="dosage" value="${escapeHtml(row.dosage)}"></td>
        <td><input type="text" data-idx="${idx}" data-field="route" value="${escapeHtml(row.route)}"></td>
        <td><input type="text" data-idx="${idx}" data-field="reason" value="${escapeHtml(row.reason)}"></td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="withdrawalDays" value="${row.withdrawalDays}"></td>
        <td><button class="row-del" data-idx="${idx}" title="Remove row">âœ•</button></td>
      `;
      body.appendChild(tr);
    });
    bindDynamicRows(body, state.meds, renderMeds);
    body.querySelectorAll('input[data-field="drug"]').forEach((inp) => bindSuggestInput(inp, LAYER_MEDS));
    body.querySelectorAll('input[data-field="date"]').forEach((inp) => {
      inp.addEventListener("input", () => {
        const tr = inp.closest("tr");
        const dayCell = tr && tr.querySelector("td.readonly-cell");
        if (!dayCell) return;
        const d = inp.value;
        if (d && state.setup.placementDate) {
          const dayNo = daysBetween(state.setup.placementDate, d) + 1;
          dayCell.textContent = dayNo === null || isNaN(dayNo) ? "" : dayNo;
        } else {
          dayCell.textContent = "";
        }
      });
    });
    fitTableInputs(body);
  }

  // ---------------- Sales ----------------
  function saleLine(row) {
    const q = num(row.qty), p = num(row.price);
    return q !== null && p !== null ? q * p : null;
  }

  function renderSales() {
    const body = document.getElementById("salesBody");
    if (!body) return;
    body.innerHTML = "";
    (state.sales || []).forEach((row, idx) => {
      const tr = document.createElement("tr");
      const opts = SALE_ITEMS.map((it) => `<option value="${escapeHtml(it)}"${(it === row.item || (it === "Egg trays" && row.item === "Egg trays (30 eggs)")) ? " selected" : ""}>${escapeHtml(it)}</option>`).join("");
      tr.innerHTML = `
        <td><input type="date" data-idx="${idx}" data-field="date" value="${row.date || ""}"></td>
        <td><select data-idx="${idx}" data-field="item">${opts}</select></td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="qty" value="${escapeHtml(row.qty)}"></td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="price" value="${escapeHtml(row.price)}"></td>
        <td class="readonly-cell" data-c="line">${fmtMoney(saleLine(row))}</td>
        <td><input type="text" data-idx="${idx}" data-field="notes" value="${escapeHtml(row.notes || "")}"></td>
        <td><button class="row-del" data-idx="${idx}" title="Remove row">âœ•</button></td>
      `;
      body.appendChild(tr);
    });
    const onChange = (el) => {
      pushHistory();
      const idx = +el.dataset.idx;
      const row = state.sales[idx];
      row[el.dataset.field] = el.value;
      if (el.dataset.field === "item" && (row.price === "" || row.price === undefined)) {
        const k = saleKind(el.value);
        if (k === "tray" && state.setup.trayPrice !== "") row.price = state.setup.trayPrice;
        if (k === "loose" && state.setup.eggPrice !== "") row.price = state.setup.eggPrice;
        const pi = el.closest("tr").querySelector('input[data-field="price"]');
        if (pi) pi.value = row.price;
      }
      fullRecompute();
      const cell = el.closest("tr").querySelector('[data-c="line"]');
      if (cell) cell.textContent = fmtMoney(saleLine(row));
      renderSalesSummary();
      renderSetupOutputs();
      renderDailyComputed();
      renderWeekly();
      renderReport();
      saveState();
    };
    body.querySelectorAll("input").forEach((inp) => inp.addEventListener("input", () => onChange(inp)));
    body.querySelectorAll("select").forEach((sel) => sel.addEventListener("change", () => onChange(sel)));
    body.querySelectorAll(".row-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!(await appConfirm("ARE YOU SURE YOU WANT TO DELETE THIS ROW?\n\nThis cannot be undone except with the Undo button.", "Delete row", { danger: true, okLabel: "Delete" }))) return;
        pushHistory();
        state.sales.splice(+btn.dataset.idx, 1);
        fullRecompute();
        renderSales();
        renderSetupOutputs();
        renderDailyComputed();
        renderWeekly();
        renderReport();
        saveState();
      });
    });
    renderSalesSummary();
    fitTableInputs(body);
  }

  function renderSalesSummary() {
    const s = computed.sales || {}, c = computed.setup;
    setText("salesBirds", fmtInt(s.birdsSoldTotal));
    setText("salesHenRev", fmtMoney(s.henRevenue));
    setText("salesEggRev", s.eggRowsLogged ? fmtMoney(s.eggRevenueLogged) : "â€”");
    setText("salesOtherRev", fmtMoney(s.otherSalesRevenue));
    setText("salesAlive", fmtInt(c.birdsAlive));
    const note = document.getElementById("salesEggNote");
    if (note) {
      if (s.eggRowsLogged) {
        note.textContent = "Egg revenue uses your logged egg sales: " + fmtDec(s.traysSoldLogged, 1) + " trays" +
          (s.looseEggsSoldLogged ? " + " + fmtInt(s.looseEggsSoldLogged) + " loose eggs" : "") + ".";
      } else if (c.eggRevenue !== null) {
        note.textContent = "No egg sales logged â€” egg revenue is assumed: all " + fmtDec(c.trays, 1) + " trays of sellable eggs sold at the price in Batch Setup.";
      } else {
        note.textContent = "No egg sales logged and no tray price in Batch Setup, so egg revenue is not counted yet.";
      }
    }
  }

  function migrateCostAmounts() {
    let changed = false;
    (state.costs || []).forEach((c) => {
      if (!c) return;
      const hasAmt = num(c.amount) !== null;
      if (hasAmt) return;
      const d = String(c.description || "").replace(/,/g, "").trim();
      if (d && /^\d+(\.\d+)?$/.test(d)) {
        c.amount = d;
        c.description = "";
        changed = true;
      }
    });
    return changed;
  }

  // ---------------- Operational Costs ----------------
  function renderCosts() {
    const migrated = migrateCostAmounts();
    const body = document.getElementById("costsBody");
    body.innerHTML = "";
    state.costs.forEach((row, idx) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><input type="date" data-idx="${idx}" data-field="date" value="${row.date || ""}"></td>
        <td><input type="text" class="suggest-input" autocomplete="off" data-idx="${idx}" data-field="category" placeholder="Start typing a categoryâ€¦" value="${escapeHtml(row.category)}" title="Start typing â€” matching suggestions appear above the keyboard"></td>
        <td><input type="text" data-idx="${idx}" data-field="description" value="${escapeHtml(row.description)}"></td>
        <td><input type="number" min="0" step="1" data-idx="${idx}" data-field="amount" value="${row.amount}"></td>
        <td><button class="row-del" data-idx="${idx}" title="Remove row">âœ•</button></td>
      `;
      body.appendChild(tr);
    });
    bindDynamicRows(body, state.costs, renderCosts, true);
    body.querySelectorAll('input[data-field="category"]').forEach((inp) => bindSuggestInput(inp, COST_CATEGORIES));
    fitTableInputs(body);
    if (migrated) {
      fullRecompute();
      renderSetupOutputs();
      renderReport();
      try { saveState(); } catch (e) {}
    }
  }

  function bindDynamicRows(body, arr, renderFn, affectsCost) {
    body.querySelectorAll("input, select[data-field]").forEach((inp) => {
      const evt = inp.tagName === "SELECT" ? "change" : "input";
      inp.addEventListener(evt, () => {
        pushHistory();
        const idx = +inp.dataset.idx;
        arr[idx][inp.dataset.field] = inp.value;
        fullRecompute();
        if (affectsCost) { renderSetupOutputs(); renderReport(); }
        saveState();
      });
    });
    body.querySelectorAll(".row-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = +btn.dataset.idx;
        if (!(await appConfirm("ARE YOU SURE YOU WANT TO DELETE THIS ROW?\n\nThis cannot be undone except with the Undo (â†¶) button.", "Delete row", { danger: true, okLabel: "Delete" }))) return;
        pushHistory();
        arr.splice(idx, 1);
        fullRecompute();
        renderFn();
        renderSetupOutputs();
        renderReport();
        saveState();
      });
    });
  }

  // ---------------- Batch Report ----------------
  function renderReport() {
    const s = state.setup, c = computed.setup;
    setText("repBatchName", s.batchName || "Untitled batch");
    setText("repFarmFarmer", [s.farmName, s.farmerName].filter(Boolean).join(" / ") || "â€”");
    setText("repHousePen", s.housePen || "â€”");
    setText("repBreed", s.breed || "â€”");
    setText("repPlacement", fmtDate(s.placementDate));
    setText("repStartAge", s.startingAgeWeeks === "" ? "â€”" : String(s.startingAgeWeeks));
    setText("repSupplier", s.supplierName || "â€”");

    setText("repPlaced", fmtInt(num(s.pulletsPlaced)));
    setText("repAlive", fmtInt(c.birdsAlive));
    setText("repMortality", fmtInt(c.sumMortality));
    setText("repMortalityPct", fmtPct(c.mortalityPct));
    setText("repEggs", fmtInt(c.totalEggs));
    setText("repSellable", fmtInt(c.sellableEggs));
    setText("repTrays", fmtDec(c.trays, 1));
    setText("repAvgHD", fmtPct(c.avgHD));
    setText("repPeakHD", c.peakHD === null ? "â€”" : fmtPct(c.peakHD) + (c.peakWeek ? " (wk " + c.peakWeek + ")" : ""));
    setText("repAvgHH", fmtPct(c.avgHH));
    setText("repFeedPerEgg", fmtDec(c.feedPerEggG, 1));
    setText("repFeedPerBird", fmtDec(c.feedPerBirdLayG, 1));
    setText("repWeeksLay", fmtInt(c.weeksOfLay));
    setText("repBrokenPct", fmtPct(c.brokenPct));

    setText("repPulletCost", fmtMoney(c.totalPulletCost));
    setText("repFeedCost", fmtMoney(c.feedCostTotal));
    setText("repOpCost", fmtMoney(c.opCostTotal));
    setText("repTotalCost", fmtMoney(c.totalCost));
    setText("repEggRev", c.eggRevenue === null ? "â€”" : fmtMoney(c.eggRevenue));
    setText("repHenRev", fmtMoney(c.henRevenue + c.otherSalesRevenue));
    setText("repOtherRev", fmtMoney(c.otherRevenue));
    setText("repTotalRev", fmtMoney(c.totalRevenue));
    setText("repProfit", fmtMoney(c.netProfit));
    setProfitColor("repProfit", c.netProfit);
    renderFeedWarn(c);
    setText("repCostEgg", fmtDec(c.costPerEgg, 1));
    setText("repCostTray", fmtMoney(c.costPerTray));
    setText("repBETray", fmtMoney(c.breakEvenTray));
    setText("repBETrays", fmtInt(c.breakEvenTrays));
    setText("repBeSentence", beSentenceText(c));

    const bm = document.getElementById("repBenchmarks");
    if (bm) {
      const parts = [];
      if (c.peakVsTarget !== null) {
        const cls = c.peakVsTarget >= 0 ? "ahead" : "behind";
        parts.push(`Peak vs target: <span class="${cls}">${c.peakVsTarget >= 0 ? "+" : ""}${fmtDec(c.peakVsTarget, 1)} pts</span>`);
      }
      if (c.feedVsTarget !== null) {
        const cls = c.feedVsTarget <= 0 ? "ahead" : "behind";
        parts.push(`Feed vs target: <span class="${cls}">${c.feedVsTarget >= 0 ? "+" : ""}${fmtDec(c.feedVsTarget, 1)} g/bird/day</span>`);
      }
      if (c.stockingDensity !== null && c.stockingDensity !== undefined) parts.push(`Density: ${c.stockingDensity.toFixed(1)} birds/mÂ²`);
      if (c.sumCulls) parts.push(`Culls: ${fmtInt(c.sumCulls)}`);
      bm.innerHTML = parts.join(" Â· ") || "";
    }

    renderCharts();

    const ta = document.getElementById("farmerComments");
    if (ta && document.activeElement !== ta) ta.value = state.comments;
  }

  function buildLineChart(series, color) {
    const pts = series.filter((p) => p.y !== null && p.y !== undefined && !isNaN(p.y));
    if (pts.length < 2) return `<div class="chart-empty">Not enough data yet</div>`;
    const w = 320, h = 140, pad = 28;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(0.0001, maxY - minY);
    const sx = (x) => pad + ((x - minX) / spanX) * (w - pad * 2);
    const sy = (y) => h - pad - ((y - minY) / spanY) * (h - pad * 2);
    const poly = pts.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
    const fy = (v) => fmtDec(v, Math.abs(v) >= 100 ? 0 : 1);
    return `<svg viewBox="0 0 ${w} ${h}" role="img">
      <line x1="${pad}" y1="${h-pad}" x2="${w-pad}" y2="${h-pad}" stroke="#E6DFD2"/>
      <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h-pad}" stroke="#E6DFD2"/>
      <polyline fill="none" stroke="${color}" stroke-width="2.5" points="${poly}"/>
      ${pts.length <= 60 ? pts.map((p) => `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="2.2" fill="${color}"/>`).join("") : ""}
      <text x="${pad}" y="14" font-size="10" fill="#8A8176">${fy(maxY)}</text>
      <text x="${pad}" y="${h-6}" font-size="10" fill="#8A8176">${fy(minY)}</text>
      <text x="${w-pad}" y="${h-6}" font-size="10" fill="#8A8176" text-anchor="end">wk ${maxX}</text>
      <text x="${w/2}" y="${h-6}" font-size="10" fill="#8A8176" text-anchor="middle">from wk ${minX}</text>
    </svg>`;
  }

  function renderCharts() {
    const hd = [], eggs = [], feed = [], mort = [], wt = [], fe = [];
    computed.weeks.forEach((w) => {
      const x = w.weekOfLife;
      hd.push({ x, y: w.hd === null ? null : w.hd * 100 });
      eggs.push({ x, y: w.eggDays ? w.eggs : null });
      feed.push({ x, y: w.feedPerBirdG });
      mort.push({ x, y: w.hasData && w.cumMortPct !== null ? w.cumMortPct * 100 : null });
      wt.push({ x, y: w.weight });
      fe.push({ x, y: w.feedPerEggG });
    });
    const set = (id, htmlStr) => { const el = document.getElementById(id); if (el) el.innerHTML = htmlStr; };
    set("chartHD", buildLineChart(hd, "#7A4A1A"));
    set("chartEggs", buildLineChart(eggs, "#D69A2D"));
    set("chartFeed", buildLineChart(feed, "#3E7C59"));
    set("chartMort", buildLineChart(mort, "#B5573A"));
    set("chartWeight", buildLineChart(wt, "#5B6C8F"));
    set("chartFeedEgg", buildLineChart(fe, "#8F5A1E"));
  }

  function buildWhatsAppSummary() {
    const s = state.setup, c = computed.setup;
    const lines = [
      `*${s.batchName || "Layer batch"}* â€” B-records`,
      s.farmName ? `Farm: ${s.farmName}` : null,
      s.breed ? `Breed: ${s.breed}` : null,
      s.placementDate ? `Placement: ${fmtDate(s.placementDate)}` : null,
      `Birds placed: ${fmtInt(num(s.pulletsPlaced))} Â· Alive: ${fmtInt(c.birdsAlive)}`,
      `Mortality: ${fmtInt(c.sumMortality)} (${fmtPct(c.mortalityPct)})`,
      `Eggs: ${fmtInt(c.totalEggs)} Â· Trays: ${fmtDec(c.trays, 1)}`,
      `Hen-day avg: ${fmtPct(c.avgHD)} Â· Peak: ${fmtPct(c.peakHD)}`,
      `Feed per egg: ${fmtDec(c.feedPerEggG, 1)} g`,
      `Total cost: ${fmtMoney(c.totalCost)} UGX`,
      `Revenue: ${fmtMoney(c.totalRevenue)} UGX`,
      `*Net profit: ${fmtMoney(c.netProfit)} UGX*`,
      `Cost per tray: ${fmtMoney(c.costPerTray)} UGX`,
    ];
    return lines.filter(Boolean).join("\n");
  }

  function bindReport() {
    document.getElementById("farmerComments").addEventListener("input", (e) => {
      state.comments = e.target.value;
      saveState();
    });
    const copyBtn = document.getElementById("copySummaryBtn");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const text = buildWhatsAppSummary();
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
          } else {
            const ta = document.createElement("textarea");
            ta.value = text; document.body.appendChild(ta); ta.select();
            document.execCommand("copy"); document.body.removeChild(ta);
          }
          copyBtn.textContent = "âœ… Copied â€” paste into WhatsApp";
          setTimeout(() => { copyBtn.textContent = "ðŸ“‹ Copy summary for WhatsApp"; }, 2500);
        } catch (e) {
          await appPrompt("Copy this summary (select and copy):", text, "Summary");
        }
      });
    }
  }


  function buildEmptyTemplateFrom(src) {
    const base = defaultState();
    const s = src || state;
    const setup = { ...base.setup, ...(s.setup || {}) };
    // Template is for the *next* batch â€” clear batch-specific fields
    setup.batchName = "";
    setup.placementDate = "";
    setup.pulletsPlaced = "";
    setup.birdsAtLayOverride = "";
    // Keep: farm/farmer/house, breed, supplier, prices, tray size, water ratios,
    // targets, milestones, starting age, cost per pullet, other revenue defaults
    const phases = Array.isArray(s.phases) && s.phases.length
      ? s.phases.map((p) => ({ name: p.name, startWk: p.startWk, endWk: p.endWk }))
      : base.phases.map((p) => ({ ...p }));
    const feed = Array.isArray(s.feed) && s.feed.length
      ? s.feed.map((f) => ({
          name: f.name, used: !!f.used, startWk: f.startWk, endWk: f.endWk,
          priceKg: f.priceKg, notes: f.notes || "",
        }))
      : base.feed.map((f) => ({ ...f }));
    return {
      batchType: "layer",
      setup, phases, feed,
      daily: base.daily.map((r) => ({ ...r })),
      vax: standardVaxSchedule(),
      meds: [], costs: [], sales: [],
      comments: "",
    };
  }


  function batchHasSavableWork(s) {
    if (!s) return false;
    const setup = s.setup || {};
    if ((setup.batchName || "").trim()) return true;
    if ((setup.placementDate || "").trim()) return true;
    if (num(setup.pulletsPlaced) > 0) return true;
    if ((s.daily || []).some((r) => r && Object.keys(r).some((k) => (r[k] !== "" && r[k] !== null && r[k] !== undefined))))
      return true;
    if ((s.vax || []).some((v) => v && (v.done || v.actualDate))) return true;
    if ((s.meds || []).length > 0) return true;
    if ((s.costs || []).length > 0) return true;
    if ((s.sales || []).length > 0) return true;
    if ((s.comments || "").trim()) return true;
    return false;
  }


  /** Collect everything into [{title, headers, rows}] shared by Excel & Word. */
  function collectExportData() {
    const s = state.setup, c = computed.setup, m = computed.milestones;
    const txt = (v) => String(v === null || v === undefined || v === "" ? "" : v);
    const pd = (d) => (d ? fmtDate(d) : (s.placementDate ? "Before placement" : "â€”"));
    const sections = [];
    sections.push({ title: "Batch Setup", headers: ["Item", "Value"], rows: [
      ["Batch Name", txt(s.batchName)], ["Farm Name", txt(s.farmName)], ["Farmer Name", txt(s.farmerName)],
      ["House / Pen", txt(s.housePen)], ["Breed", txt(s.breed)],
      ["Placement Date", fmtDate(s.placementDate)], ["What was bought", ({ chicks: "Day-old chicks", grower: "Young pullets", pol: "Point-of-lay pullets" })[s.purchaseType] || ""], ["Age when bought (weeks)", txt(s.startingAgeWeeks)],
      ["Supplier Name", txt(s.supplierName)],
      ["Pullets Placed", fmtInt(num(s.pulletsPlaced))],
      ["Cost per Pullet (UGX)", fmtMoney(num(s.costPerPullet))],
      ["Total Pullet Cost (UGX)", fmtMoney(c.totalPulletCost)],
      ["Birds at Lay Onset (used)", fmtInt(c.birdsAtLay)],
      ["Eggs per Tray", txt(s.eggsPerTray)],
      ["Selling Price per Tray (UGX)", fmtMoney(num(s.trayPrice))],
      ["Selling Price per Egg (UGX)", fmtMoney(num(s.eggPrice))],
      ["Other Revenue (UGX)", fmtMoney(num(s.otherRevenue))],
      ["Normal Water Ratio (L/kg)", txt(s.normalWaterRatio)],
      ["Hot Weather Water Ratio (L/kg)", txt(s.hotWaterRatio)],
      ["Expected Lay Onset", "Week " + m.onsetWk + " Â· " + (m.onsetBefore ? "At placement" : pd(m.onsetDate))],
      ["Expected Peak Start", "Week " + m.peakStartWk + " Â· " + pd(m.peakStartDate)],
      ["Expected Peak End", "Week " + m.peakEndWk + " Â· " + pd(m.peakEndDate)],
      ["Planned Depletion", "Week " + m.depletionWk + " Â· " + pd(m.depletionDate)],
      ["Birds Alive Now", fmtInt(c.birdsAlive)],
      ["Total Eggs Laid", fmtInt(c.totalEggs)],
      ["Total Broken Eggs", fmtInt(c.totalBroken)],
      ["Sellable Eggs", fmtInt(c.sellableEggs)],
      ["Trays Produced", fmtDec(c.trays, 1)],
      ["Feed Cost Total (UGX)", fmtMoney(c.feedCostTotal)],
      ["Operational Cost Total (UGX)", fmtMoney(c.opCostTotal)],
      ["Total Cost (UGX)", fmtMoney(c.totalCost)],
      ["Egg Revenue (UGX)", c.eggRevenue === null ? "â€”" : fmtMoney(c.eggRevenue)],
      ["Spent Hen Revenue (UGX)", fmtMoney(c.henRevenue)],
      ["Total Revenue (UGX)", fmtMoney(c.totalRevenue)],
      ["Net Profit / Loss (UGX)", fmtMoney(c.netProfit)],
      ["Cost per Egg (UGX)", fmtDec(c.costPerEgg, 1)],
      ["Cost per Tray (UGX)", fmtMoney(c.costPerTray)],
      ["Break-Even Price per Tray (UGX)", fmtMoney(c.breakEvenTray)],
      ["Break-Even Trays to Sell", fmtInt(c.breakEvenTrays)],
      ["Average Hen-Day %", fmtPct(c.avgHD)],
      ["Peak Hen-Day %", fmtPct(c.peakHD)],
      ["Average Hen-Housed %", fmtPct(c.avgHH)],
      ["Current Week of Cycle", c.currentWeek === null ? "â€”" : String(c.currentWeek)],
      ["Weeks of Lay Completed", fmtInt(c.weeksOfLay)],
    ]});
    sections.push({ title: "Phases & Feed", headers: ["Item","Start Week","End Week","Start Date","End Date","Price/kg (UGX)","Used","Notes"],
      rows: [
        ...computed.phases.map((p) => ["Phase: " + txt(p.name), txt(p.startWk), txt(p.endWk), pd(p.startDate), pd(p.endDate), "", "", ""]),
        ...computed.feed.map((p) => ["Feed: " + txt(p.name), txt(p.startWk), txt(p.endWk), p.used ? pd(p.startDate) : "â€”", p.used ? pd(p.endDate) : "â€”", txt(p.priceKg), p.used ? "Yes" : "No", txt(p.notes)]),
      ] });
    const dailyRows = [];
    for (let i = 0; i < DAY_ROWS; i++) {
      const r = state.daily[i], d = computed.daily[i];
      const hasData = Object.keys(r).some((k) => r[k] !== "" && r[k] !== null && r[k] !== undefined);
      if (!hasData) continue;
      dailyRows.push([
        txt(d.dayNo), fmtDate(d.date), txt(d.weekOfLife), txt(d.phase), txt(d.feedType),
        txt(r.feedKg), txt(r.eggs), txt(r.broken), fmtInt(d.sellable), fmtDec(d.trays, 1),
        txt(r.mort), txt(r.culls), txt(r.cause), fmtInt(d.liveEnd),
        fmtPct(d.hd), fmtPct(d.hh), fmtDec(d.feedPerBirdG, 1), fmtDec(d.feedPerEggG, 1),
        fmtDec(d.water, 1), fmtMoney(d.feedCost), fmtPct(d.cumMortPct, 2),
        txt(r.weight), txt(r.temp), txt(r.small), txt(r.medium), txt(r.large), txt(r.xl), txt(r.notes),
      ]);
    }
    sections.push({ title: "Daily Record", headers: ["Day","Date","Wk of life","Phase","Feed type","Feed (kg)","Eggs","Broken","Sellable","Trays","Deaths","Culls","Cause of death","Live birds","Hen-Day %","Hen-Housed %","Feed/bird (g)","Feed/egg (g)","Water (L)","Feed cost","Cum. Mort. %","Avg Wt (g)","Temp (Â°C)","Small","Medium","Large","X-Large","Notes"],
      rows: dailyRows.length ? dailyRows : [Array(28).fill("")] });
    const weekRows = computed.weeks.filter((w) => w.hasData).map((w) => [
      txt(w.weekOfLife), (w.startDate ? shortDate(w.startDate) + " â€“ " + shortDate(w.endDate) : ""), txt(w.phase), txt(w.feedType),
      fmtDec(w.feed, 1), fmtMoney(w.feedCost), fmtDec(w.water, 1), fmtInt(w.mort), fmtInt(w.culls), fmtInt(w.liveEnd),
      fmtInt(w.eggs), fmtInt(w.broken), fmtInt(w.sellable), fmtDec(w.trays, 1),
      fmtPct(w.hd), fmtPct(w.hh), fmtDec(w.feedPerBirdG, 1), fmtDec(w.feedPerEggG, 1),
      w.weight === null ? "" : fmtDec(w.weight, 0), w.avgTemp === null ? "" : fmtDec(w.avgTemp, 1),
    ]);
    sections.push({ title: "Weekly Summary", headers: ["Wk of life","Dates","Phase","Feed type","Feed (kg)","Feed cost","Water (L)","Deaths","Culls","Live birds","Eggs","Broken","Sellable","Trays","Hen-Day %","Hen-Housed %","Feed/bird/day (g)","Feed/egg (g)","Avg Wt (g)","Avg Temp"],
      rows: weekRows.length ? weekRows : [Array(20).fill("")] });

    const vaxRows = (computed.vax || []).length
      ? computed.vax.map((v) => [txt(v.vaccine), txt(v.plannedWk), v.before ? "Before placement" : (v.plannedDate ? fmtDate(v.plannedDate) : "â€”"), v.actualDate ? fmtDate(v.actualDate) : "", v.done ? "Yes" : "No", txt(v.dosage), txt(v.route), txt(v.notes)])
      : [["", "", "", "", "", "", "", ""]];
    sections.push({ title: "Vaccination Log", headers: ["Vaccine / Disease","Planned Age (wks)","Planned Date","Actual Date","Done?","Dosage","Route","Notes"], rows: vaxRows });

    const medRows = state.meds.length
      ? state.meds.map((r) => [fmtDate(r.date), txt(r.date && s.placementDate ? daysBetween(s.placementDate, r.date) + 1 : ""), txt(r.drug), txt(r.dosage), txt(r.route), txt(r.reason), txt(r.withdrawalDays)])
      : [["", "", "", "", "", "", ""]];
    sections.push({ title: "Medication Log", headers: ["Date","Day No","Drug / Vaccine","Dosage","Route","Reason","Egg Withdrawal Days"], rows: medRows });

    const costRows = state.costs.length
      ? state.costs.map((r) => [fmtDate(r.date), txt(r.category), txt(r.description), txt(r.amount)])
      : [["", "", "", ""]];
    sections.push({ title: "Operational Costs", headers: ["Date","Category","Description","Amount (UGX)"], rows: costRows });

    const salesFilled = (state.sales || []).filter((r) => r && (r.date || r.qty || r.price || r.notes));
    sections.push({ title: "Spent Hen & Other Sales", headers: ["Date","Item","Quantity","Unit Price (UGX)","Total (UGX)","Notes"],
      rows: salesFilled.length
        ? salesFilled.map((r) => [fmtDate(r.date), txt(r.item), fmtInt(num(r.qty)), fmtMoney(num(r.price)), fmtMoney(saleLine(r)), txt(r.notes)])
        : [["", "No sales logged â€” egg revenue uses the tray price in Batch Setup", "", "", "", ""]] });

    sections.push({ title: "Batch Report", headers: ["Item", "Value"], rows: [
      ["Batch Name", txt(s.batchName)],
      ["Farm / Farmer", [s.farmName, s.farmerName].filter(Boolean).join(" / ")],
      ["House / Pen", txt(s.housePen)], ["Breed", txt(s.breed)],
      ["Placement Date", fmtDate(s.placementDate)], ["Starting Age (weeks)", txt(s.startingAgeWeeks)],
      ["Pullets Placed", fmtInt(num(s.pulletsPlaced))],
      ["Birds Alive Now", fmtInt(c.birdsAlive)],
      ["Total Mortality", fmtInt(c.sumMortality)],
      ["Mortality %", fmtPct(c.mortalityPct)],
      ["Total Culls", fmtInt(c.sumCulls)],
      ["Total Eggs Laid", fmtInt(c.totalEggs)],
      ["Sellable Eggs", fmtInt(c.sellableEggs)],
      ["Trays Produced (" + c.eptUsed + " eggs)", fmtDec(c.trays, 1)],
      ["Average Hen-Day %", fmtPct(c.avgHD)],
      ["Peak Hen-Day %", fmtPct(c.peakHD)],
      ["Average Hen-Housed %", fmtPct(c.avgHH)],
      ["Feed per Egg (g)", fmtDec(c.feedPerEggG, 1)],
      ["Feed per Bird in Lay (g/day)", fmtDec(c.feedPerBirdLayG, 1)],
      ["Total Feed Consumed (kg)", fmtDec(c.totalFeed, 1)],
      ["Total Water Required (L)", fmtDec(c.totalWater, 1)],
      ["Weeks of Lay Completed", fmtInt(c.weeksOfLay)],
      ["Pullet Cost (UGX)", fmtMoney(c.totalPulletCost)],
      ["Feed Cost (UGX)", fmtMoney(c.feedCostTotal)],
      ["Operational Costs (UGX)", fmtMoney(c.opCostTotal)],
      ["Total Cost (UGX)", fmtMoney(c.totalCost)],
      ["Egg Revenue (UGX)", c.eggRevenue === null ? "â€”" : fmtMoney(c.eggRevenue)],
      ["Spent Hen & Other Sales (UGX)", fmtMoney(c.henRevenue + c.otherSalesRevenue)],
      ["Other Revenue (UGX)", fmtMoney(c.otherRevenue)],
      ["Total Revenue (UGX)", fmtMoney(c.totalRevenue)],
      ["Net Profit / Loss (UGX)", fmtMoney(c.netProfit)],
      ["Profit Margin", fmtPct(c.profitMargin)],
      ["Cost per Egg (UGX)", fmtDec(c.costPerEgg, 1)],
      ["Cost per Tray (UGX)", fmtMoney(c.costPerTray)],
      ["Break-Even Price per Tray (UGX)", fmtMoney(c.breakEvenTray)],
      ["Break-Even Trays to Sell", fmtInt(c.breakEvenTrays)],
      ["Break-even in words", beSentenceText(c)],
      ["Farmer Comments", txt(state.comments)],
    ]});
    return sections;
  }


  // ---------------- Today screen (Layer) ----------------
  function dayIndexForDate(isoDate) {
    const placed = state.setup && state.setup.placementDate;
    if (!placed || !isoDate) return null;
    const diff = daysBetween(placed, isoDate);
    if (diff === null || diff < 0 || diff >= DAY_ROWS) return null;
    return diff;
  }
  const rawv = (v) => (v !== "" && v !== null && v !== undefined ? escapeHtml(v) : "â€”");
  const traysText = (eggs) => (eggs === null || eggs === undefined ? "â€”" : fmtDec(eggs / eptNow(), 1) + " trays");
  function eptNow() { return num(state.setup.eggsPerTray) > 0 ? num(state.setup.eggsPerTray) : 30; }

  const todayKit = createTodayKit({
    rows: DAY_ROWS,
    dayIndexForDate,
    fields: {
      main: [
        { key: "feedKg", label: "Feed eaten", unit: "kg", step: "0.01", min: 0 },
        { key: "eggs", label: "Eggs collected", unit: "eggs", step: 1, min: 0 },
        { key: "broken", label: "Broken / rejected eggs", unit: "eggs", step: 1, min: 0 },
        { key: "mort", label: "Birds that died", unit: "birds", step: 1, min: 0 },
        { key: "culls", label: "Birds culled", unit: "birds", step: 1, min: 0 },
      ],
      more: [
        { key: "cause", label: "Cause of death", type: "text" },
        { key: "weight", label: "Average weight", unit: "grams", step: 1, min: 0 },
        { key: "temp", label: "Temperature", unit: "Â°C", step: "0.1" },
        { key: "small", label: "Small eggs", unit: "eggs", step: 1, min: 0 },
        { key: "medium", label: "Medium eggs", unit: "eggs", step: 1, min: 0 },
        { key: "large", label: "Large eggs", unit: "eggs", step: 1, min: 0 },
        { key: "xl", label: "X-Large eggs", unit: "eggs", step: 1, min: 0 },
        { key: "notes", label: "Notes", type: "text" },
      ],
    },
    metaText(iso, idx) {
      if (!state.setup.placementDate) return "Set the Placement Date in Batch Setup first.";
      if (idx === null) return fmtDate(iso) + " â€” outside this batch (before the Placement Date or after the last day).";
      const c = computed.daily[idx];
      return "Day " + c.dayNo + " Â· week " + c.weekOfLife + " of life Â· " + fmtDate(iso) + (c.phase ? " Â· " + c.phase : "") + (c.feedType ? " Â· Feed: " + c.feedType : "");
    },
    summaryCards() {
      const c = computed.setup;
      const due = (computed.vax || []).filter((v) => v.status === "overdue" || v.status === "soon").length;
      return [
        ["Birds alive", fmtInt(c.birdsAlive)],
        ["Average hen-day", fmtPct(c.avgHD)],
        ["Trays so far", fmtDec(c.trays, 1)],
        ["Net profit (UGX)", fmtMoney(c.netProfit), c.netProfit === null ? "" : (c.netProfit < 0 ? "is-loss" : "is-profit")],
        ["Vaccines due / overdue", String(due), due ? "is-loss" : ""],
      ];
    },
    alerts(iso, idx) {
      if (idx === null) return [];
      const c = computed.daily[idx], msgs = [];
      if (c.temp !== null && c.temp >= 30) msgs.push("<strong>Heat:</strong> " + c.temp + "Â°C â€” the hot-weather water ratio is used for this day.");
      if (highMortAt(idx)) msgs.push("<strong>Losses:</strong> high deaths / culls today. Check the cause.");
      if (eggDropAt(idx)) msgs.push("<strong>Egg drop:</strong> hen-day is 10 points or more below last week. Check feed, water, heat, light and disease.");
      if (!isWorker() && c.feedUnpriced) msgs.push("<strong>No feed price:</strong> this day's feed has no price, so its cost is not counted. Check the Phases &amp; Feed tab.");
      return msgs;
    },
    liveNote(idx) {
      const d = computed.daily[idx];
      if (!d) return "";
      return "Live birds at end of day: <strong>" + fmtInt(d.liveEnd) + "</strong> Â· Sellable: <strong>" + (d.sellable === null ? "â€”" : fmtDec(d.trays, 1) + " trays (" + fmtInt(d.sellable) + " eggs)") + "</strong> Â· Hen-day: <strong>" + fmtPct(d.hd) + "</strong> Â· Feed per bird: <strong>" + fmtDec(d.feedPerBirdG, 0) + " g</strong>";
    },
    dayCards(idx) {
      const c = computed.daily[idx], r = state.daily[idx];
      return [
        ["Day", String(c.dayNo)], ["Week of life", String(c.weekOfLife)],
        ["Feed (kg)", rawv(r.feedKg)], ["Eggs collected", rawv(r.eggs)],
        ["Broken eggs", rawv(r.broken)], ["Sellable", c.sellable === null ? "â€”" : fmtDec(c.trays, 1) + " trays (" + fmtInt(c.sellable) + " eggs)"],
        ["Hen-Day %", fmtPct(c.hd)], ["Hen-Housed %", fmtPct(c.hh)],
        ["Live birds", fmtInt(c.liveEnd)], ["Deaths", rawv(r.mort)], ["Culls", rawv(r.culls)],
        ["Cause of death", (r.cause || "").trim() ? escapeHtml(r.cause.trim()) : "â€”"],
        ["Feed / bird (g)", fmtDec(c.feedPerBirdG, 1)], ["Feed / egg (g)", fmtDec(c.feedPerEggG, 1)],
        ["Water (L)", fmtDec(c.water, 1)], ["Feed cost (UGX)", fmtMoney(c.feedCost)],
        ["Cum. mortality", fmtPct(c.cumMortPct, 2)], ["Avg weight (g)", rawv(r.weight)],
        ["Temp (Â°C)", rawv(r.temp)],
        ["Small / Medium", rawv(r.small) + " / " + rawv(r.medium)], ["Large / X-Large", rawv(r.large) + " / " + rawv(r.xl)],
        ["Notes", (r.notes || "").trim() ? escapeHtml(r.notes.trim()) : "â€”"],
      ];
    },
    renderActivity(iso) {
      renderActivityLists(iso, {
        vax: true, vaxStatus: vaxStatusText,
        salesHead: ["Item", "Quantity", "Unit price", "Total", "Notes"],
        saleCells(s0) { return [escapeHtml(s0.item || ""), fmtInt(num(s0.qty)), fmtMoney(num(s0.price)), fmtMoney(saleLine(s0)), escapeHtml(s0.notes || "")]; },
        saleTotal(rows) { let rev = 0; rows.forEach((s0) => { const l = saleLine(s0); if (l) rev += l; }); return "<strong>" + fmtMoney(rev) + "</strong>"; },
      });
    },
    afterEdit() {
      renderDailyComputed(); renderWeekStrip(); renderDailyAlerts(); renderSetupOutputs(); renderWeekly(); renderReport();
    },
    quick: [
      { label: "+ Cost", money: true, run: (iso) => quickCost(iso) },
      { label: "+ Sale", money: true, run: async (iso) => {
          const v = await appForm("Record a sale â€” " + fmtDate(iso), [
            { key: "item", label: "What did you sell?", type: "select", options: SALE_ITEMS, value: "Egg trays" },
            { key: "qty", label: "Quantity (trays, eggs or birds)", type: "number" },
            { key: "price", label: "Price for each one (UGX)", type: "number", value: state.setup.trayPrice || "" },
            { key: "notes", label: "Notes (optional)", type: "text" },
          ], { okLabel: "Add sale" });
          if (!v) return false;
          if (state.sales.length >= SALE_ROWS) { await appAlert("The sales table is full."); return false; }
          pushHistory();
          state.sales.push({ date: iso, item: v.item || "", qty: v.qty || "", price: v.price || "", notes: v.notes || "" });
          rowAdded();
          return true;
      } },
      { label: "+ Medicine", run: (iso) => quickMed(iso) },
      { label: "Mark vaccine done", run: async (iso) => {
          const open = (computed.vax || []).map((v, i) => ({ v, i })).filter((x) => !x.v.done);
          if (!open.length) { await appAlert("All vaccines in the programme are already marked done.", "Vaccines"); return false; }
          const opts = open.map((x) => ({ value: String(x.i), label: (x.v.vaccine || "Vaccine") + " â€” week " + x.v.plannedWk + (x.v.plannedDate ? " (" + shortDate(x.v.plannedDate) + ")" : "") }));
          const v = await appForm("Vaccine given on " + fmtDate(iso), [
            { key: "which", label: "Which vaccine?", type: "select", options: opts, value: opts[0].value },
          ], { okLabel: "Mark as done" });
          if (!v) return false;
          pushHistory();
          const row = state.vax[+v.which];
          row.done = true; row.actualDate = iso;
          fullRecompute(); renderVax(); saveState();
          return true;
      } },
    ],
  });

  function renderTodaySafe() { try { todayKit.render(false); } catch (e) { console.warn(e); } }

  function shareLines(iso) {
    const idx = dayIndexForDate(iso);
    const c = computed.setup, out = [];
    if (idx !== null) {
      const r = state.daily[idx], d = computed.daily[idx];
      out.push("Day " + d.dayNo + " Â· week " + d.weekOfLife + " of life");
      if (r.feedKg !== "") out.push("Feed eaten: " + r.feedKg + " kg");
      if (r.eggs !== "") out.push("Eggs collected: " + r.eggs + (r.broken !== "" ? " (broken " + r.broken + ")" : ""));
      if (d.sellable !== null) out.push("Sellable: " + fmtDec(d.trays, 1) + " trays (" + fmtInt(d.sellable) + " eggs)");
      if (d.hd !== null) out.push("Hen-day: " + fmtPct(d.hd));
      out.push("Died: " + (r.mort !== "" ? r.mort : "0") + (r.culls !== "" ? " Â· Culled: " + r.culls : "") + ((r.cause || "").trim() ? " (" + r.cause.trim() + ")" : ""));
      out.push("Live birds: " + fmtInt(d.liveEnd));
      if (r.temp !== "") out.push("Temperature: " + r.temp + " Â°C");
      if ((r.notes || "").trim()) out.push("Notes: " + r.notes.trim());
    }
    out.push("--- Batch so far ---");
    out.push("Birds alive: " + fmtInt(c.birdsAlive) + " Â· Mortality: " + fmtPct(c.mortalityPct));
    out.push("Trays produced: " + fmtDec(c.trays, 1) + " Â· Avg hen-day: " + fmtPct(c.avgHD));
    if (c.netProfit !== null) out.push("Net profit/loss: UGX " + fmtMoney(c.netProfit));
    return out;
  }


  function renderAll() {
    fullRecompute();
    fillSetupInputs();
    renderSetupOutputs();
    renderPhases();
    renderFeedProgram();
    dailyBlockStart = pickInitialBlock();
    renderDaily();
    renderWeekly();
    renderVax();
    renderMeds();
    renderCosts();
    renderSales();
    renderReport();
    todayKit.render(true);
  }

  function mount() {
    bindSetupFields();
    initDailyControls();
    bindReport();
    todayKit.init();
    document.getElementById("addMedRow").addEventListener("click", () => {
      if (state.meds.length >= MED_ROWS) return;
      pushHistory();
      state.meds.push({ date: "", drug: "", dosage: "", route: "", reason: "", withdrawalDays: "" });
      renderMeds();
      saveState();
    });
    document.getElementById("addCostRow").addEventListener("click", () => {
      if (state.costs.length >= COST_ROWS) return;
      pushHistory();
      state.costs.push({ date: "", category: "", description: "", amount: "" });
      renderCosts();
      saveState();
    });
    document.getElementById("addSaleRow").addEventListener("click", () => {
      if (state.sales.length >= SALE_ROWS) return;
      pushHistory();
      state.sales.push({ date: "", item: "Spent hens", qty: "", price: "", notes: "" });
      renderSales();
      saveState();
    });
    document.getElementById("addVaxRow").addEventListener("click", () => {
      if (state.vax.length >= VAX_ROWS) return;
      pushHistory();
      state.vax.push({ vaccine: "", plannedWk: "", dosage: "", route: "", notes: "", actualDate: "", done: false });
      fullRecompute();
      renderVax();
      saveState();
    });
    document.getElementById("resetVaxBtn").addEventListener("click", async () => {
      if (!(await appConfirm("Replace the whole Vaccination Program with the standard schedule?\n\nYour own changes, actual dates and Done ticks in this table will be lost (you can still Undo).", "Reset schedule", { danger: true, okLabel: "Reset" }))) return;
      pushHistory();
      state.vax = standardVaxSchedule();
      fullRecompute();
      renderVax();
      renderTodaySafe();
      saveState();
    });
    document.getElementById("addPhaseRow").addEventListener("click", () => {
      pushHistory();
      const last = state.phases[state.phases.length - 1];
      const nextStart = last ? (num(last.endWk) || 0) + 1 : 1;
      state.phases.push({ name: "", startWk: nextStart, endWk: nextStart });
      fullRecompute();
      renderPhases();
      saveState();
    });

  }

  return {
    type: TYPE, label: "Layer", icon: "ðŸ¥š",
    recompute, defaultState, mergeState, buildEmptyTemplateFrom, batchHasSavableWork, collectExportData,
    renderAll, mount, today: todayKit, shareLines,
    limits: { costs: COST_ROWS, meds: MED_ROWS }, costCategories: COST_CATEGORIES, medNames: LAYER_MEDS,
    tabs: [["today", "Today"], ["setup", "Batch Setup"], ["feed", "Phases & Feed"], ["daily", "Daily Record"], ["weekly", "Weekly Summary"], ["health", "Health & Vaccines"], ["costs", "Operational Costs"], ["sales", "Sales"], ["report", "Batch Report"]],
    printPrepare(tab) {
      if (tab !== "daily") return () => {};
      dailyPrintAll = true; renderDaily();
      return () => { dailyPrintAll = false; renderDaily(); };
    },
    dailyRows: DAY_ROWS,
    exportTitle: "Layer batch",
  };
}

/* ============================================================
   B-records â€” Today screen kit (shared by Broiler and Layer)
   One date bar, one entry form for that day, a live summary and a
   "what happened on this day" list. The form writes straight into the
   same daily row the Daily Record tab shows, so nothing is copied.
   ============================================================ */
function createTodayKit(cfg) {
  // S gives live access to the shell's state (it is replaced when a batch is loaded)
  const getState = () => state;
  const getComputed = () => computed;
  let selected = "";          // yyyy-mm-dd
  let lastFormKey = "";       // what the form was last built for

  const $ = (id) => document.getElementById(id);

  function today() { return isoLocal(new Date()); }

  /** Pick the date to open on: today if it is inside the batch, else the last recorded day. */
  function defaultDate() {
    const t = today();
    if (cfg.dayIndexForDate(t) !== null) return t;
    const placed = getState().setup.placementDate;
    if (!placed) return t;
    const last = cfg.lastRecordedDate ? cfg.lastRecordedDate() : null;
    return last || placed;
  }

  function fieldHtml(f, row) {
    const v = row ? row[f.key] : "";
    const common = `data-field="${f.key}" value="${escapeHtml(v === undefined || v === null ? "" : v)}" ${f.placeholder ? `placeholder="${escapeHtml(f.placeholder)}"` : ""}`;
    const input = f.type === "text"
      ? `<input type="text" ${common}>`
      : `<input type="number" inputmode="decimal" ${f.min !== undefined ? `min="${f.min}"` : ""} step="${f.step || 1}" ${common}>`;
    return `<label class="tf"><span>${escapeHtml(f.label)}${f.unit ? ` <small>${escapeHtml(f.unit)}</small>` : ""}</span>${input}</label>`;
  }

  function renderForm() {
    const idx = cfg.dayIndexForDate(selected);
    const main = $("todayFormMain"), more = $("todayFormMore"), box = $("todayFormBox"), off = $("todayFormOff");
    if (!main) return;
    if (idx === null) {
      box.style.display = "none";
      off.style.display = "";
      off.textContent = getState().setup.placementDate
        ? "This date is outside the batch (before the Placement Date or after the last day), so there is no daily record to fill in. You can still add a cost, sale or medication below."
        : "Set the Placement Date in the Setup tab first. Then you can record each day here.";
      lastFormKey = "";
      return;
    }
    box.style.display = "";
    off.style.display = "none";
    const row = getState().daily[idx];
    main.innerHTML = cfg.fields.main.map((f) => fieldHtml(f, row)).join("");
    more.innerHTML = cfg.fields.more.map((f) => fieldHtml(f, row)).join("");
    const det = $("todayMoreDetails");
    if (det) {
      // Open the optional fields automatically when the day already has something in them.
      const hasMore = cfg.fields.more.some((f) => row[f.key] !== "" && row[f.key] !== undefined && row[f.key] !== null);
      det.open = det.open || hasMore;
    }
    lastFormKey = selected;
  }

  function renderDerived() {
    const idx = cfg.dayIndexForDate(selected);
    const meta = $("todayMeta");
    if (meta) {
      const by = idx !== null && getState().daily[idx] && getState().daily[idx].by;
      meta.textContent = cfg.metaText(selected, idx) + (by ? " Â· entered by " + by : "");
    }
    const sum = $("todaySummary");
    if (sum) {
      sum.innerHTML = cfg.summaryCards().filter((c) => !(isWorker() && /profit|cost|revenue/i.test(c[0]))).map((c) =>
        `<div class="sum-card${c[2] ? " " + c[2] : ""}"><label>${escapeHtml(c[0])}</label><div class="val">${c[1]}</div></div>`
      ).join("");
    }
    const alerts = $("todayAlerts");
    if (alerts) {
      const msgs = cfg.alerts ? cfg.alerts(selected, idx) : [];
      alerts.innerHTML = msgs.join("<br>");
      alerts.classList.toggle("show", msgs.length > 0);
    }
    const live = $("todayLive");
    if (live) live.innerHTML = idx === null ? "" : (cfg.liveNote ? cfg.liveNote(idx) : "");
    if (live && isWorker()) live.innerHTML = live.innerHTML.replace(/ Â· Feed cost: <strong>.*?<\/strong>/, "");
    const cards = $("todayCards");
    if (cards) {
      cards.innerHTML = idx === null
        ? '<div class="day-card"><label>Daily record</label><div class="val">No daily row for this date</div></div>'
        : cfg.dayCards(idx, selected).filter((c) => !(isWorker() && /cost|profit|revenue/i.test(c[0]))).map((c) => `<div class="day-card"><label>${escapeHtml(c[0])}</label><div class="val">${c[1]}</div></div>`).join("");
    }
    cfg.renderActivity(selected, idx);
  }

  /** full = rebuild the form too (only when the date changed or the tab was opened). */
  function render(full) {
    if (!selected) selected = defaultDate();
    const dateEl = $("todayDate");
    if (dateEl && dateEl.value !== selected) dateEl.value = selected;
    if (full || lastFormKey !== selected) renderForm();
    renderDerived();
  }

  function setDate(iso) {
    if (!iso) return;
    selected = iso;
    render(true);
  }
  function shift(delta) {
    const d = new Date((selected || today()) + "T00:00:00");
    d.setDate(d.getDate() + delta);
    setDate(isoLocal(d));
  }

  function init() {
    selected = "";
    lastFormKey = "";
    const dateEl = $("todayDate");
    dateEl.addEventListener("change", () => setDate(dateEl.value));
    $("todayTodayBtn").addEventListener("click", () => setDate(today()));
    $("todayPrevBtn").addEventListener("click", () => shift(-1));
    $("todayNextBtn").addEventListener("click", () => shift(1));

    const handler = (e) => {
      const inp = e.target;
      if (!inp || !inp.dataset || inp.dataset.field === undefined) return;
      const idx = cfg.dayIndexForDate(selected);
      if (idx === null) return;
      if (refuseEntry(inp, idx, inp.dataset.field)) return;
      pushHistory();
      getState().daily[idx][inp.dataset.field] = inp.value;
      fullRecompute();
      cfg.afterEdit();
      renderDerived();
      saveState();
    };
    $("todayFormMain").addEventListener("input", handler);
    $("todayFormMore").addEventListener("input", handler);

    const quick = $("todayQuick");
    const quickList = cfg.quick.filter((q) => !(isWorker() && q.money));
    quick.innerHTML = quickList.map((q, i) => `<button type="button" class="btn small secondary" data-q="${i}">${escapeHtml(q.label)}</button>`).join("");
    quick.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", async () => {
        const q = quickList[+b.dataset.q];
        const ok = await q.run(selected || today());
        if (ok) render(false);
      });
    });
  }

  return { init, render, setDate, getDate: () => selected };
}

})();






