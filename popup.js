const KEYS = ["skipAds", "muteAds", "speedAds", "translateSubs", "showOriginal", "liveDub", "fontSize", "translatorEngine", "textModel"];
const DEFAULTS = {
  skipAds: true,
  muteAds: true,
  speedAds: true,
  translateSubs: true,
  showOriginal: false,
  liveDub: false,
  fontSize: 22,
  skippedCount: 0,
  translatorEngine: "youtube",
  textModel: "gemini-4-hydrogen",
  liveModel: "gemini-3.5-live-translate-preview"
};

function renderCount(value) {
  const el = document.getElementById("skippedCount");
  if (el) el.textContent = String(Math.max(0, Number(value) || 0));
}

function bind() {
  chrome.storage.sync.get({ ...DEFAULTS, skippedCount: 0 }, (data) => {
    KEYS.forEach((key) => {
      const el = document.getElementById(key);
      if (!el) return;
      if (el.type === "checkbox") el.checked = !!data[key];
      else if (el.type === "range") {
        el.value = data[key];
        const fontVal = document.getElementById("fontVal");
        if (fontVal) fontVal.textContent = data[key];
      } else if (el.tagName === "SELECT") {
        el.value = data[key] || el.options[0]?.value || "";
        // A model id stored from an older/newer release stays selectable.
        if (el.value !== data[key] && data[key]) {
          const opt = document.createElement("option");
          opt.value = data[key];
          opt.textContent = data[key];
          el.appendChild(opt);
          el.value = data[key];
        }
      } else {
        el.value = data[key] ?? "";
      }
    });
    renderCount(data.skippedCount);
  });
  chrome.storage.local.get({ geminiApiKey: "" }, ({ geminiApiKey }) => {
    const el = document.getElementById("geminiApiKey");
    if (el) el.value = geminiApiKey || "";
  });
  // Live counter: the service worker bumps skippedCount after every ad.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && Object.prototype.hasOwnProperty.call(changes, "skippedCount")) renderCount(changes.skippedCount.newValue);
  });
  KEYS.forEach((key) => {
    const el = document.getElementById(key);
    if (!el) return;
    el.addEventListener("change", () => {
      const value = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
      // liveDub is started/stopped by background.js through storage.onChanged;
      // sending a second START here would capture the tab twice.
      chrome.storage.sync.set({ [key]: value });
      if (key === "fontSize") {
        const fontVal = document.getElementById("fontVal");
        if (fontVal) fontVal.textContent = value;
      }
    });
    el.addEventListener("input", () => {
      if (el.type === "range") {
        const fontVal = document.getElementById("fontVal");
        if (fontVal) fontVal.textContent = el.value;
        chrome.storage.sync.set({ fontSize: Number(el.value) });
      }
    });
  });
  const keyEl = document.getElementById("geminiApiKey");
  if (keyEl) keyEl.addEventListener("change", () => chrome.storage.local.set({ geminiApiKey: keyEl.value.trim() }));
  const liveModelEl = document.getElementById("liveModel");
  if (liveModelEl) {
    liveModelEl.addEventListener("change", () => {
      const v = liveModelEl.value.trim().replace(/^models\//, "");
      chrome.storage.sync.set({ liveModel: v || DEFAULTS.liveModel });
    });
  }
}
document.addEventListener("DOMContentLoaded", bind);
