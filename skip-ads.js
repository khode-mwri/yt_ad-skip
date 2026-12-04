(() => {
  "use strict";

  // Single source of truth for skipping. content.js no longer clicks Skip or
  // seeks ads, so the two scripts can never fight over the <video> element.
  const SKIP_SEL = [
    ".ytp-skip-ad-button",
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-skip-ad button",
    ".ytp-ad-skip-button-container button",
    ".ytp-ad-skip-button-slot button",
    "button.ytp-skip-ad-button",
    "button.ytp-ad-skip-button-modern",
    ".videoAdUiSkipButton",
    'button[id^="skip-button"]',
    'button[aria-label^="Skip ad"]',
    'button[aria-label^="Skip ads"]'
  ].join(",");
  const SKIP_TEXT = /skip\s*(?:ad|ads)?\b|رد\s*(?:کردن|تبلیغ)|عبور|пропуст|saltar|überspring|passer|スキップ|건너뛰/i;

  let enabled = true;
  let lastAct = 0;
  let lastWide = 0;
  let countedThisAd = false;

  /* ------------------------------------------------------------- settings */
  function applySettings(s) {
    if (!s) return;
    if (typeof s.skipAds === "boolean") enabled = s.skipAds;
  }
  try {
    chrome.storage.sync.get({ skipAds: true }, applySettings);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "sync" && changes.skipAds) enabled = changes.skipAds.newValue !== false;
    });
  } catch (_) {}

  /* ----------------------------------------------------------- dom helpers */
  function player() {
    return document.querySelector("#movie_player") || document.querySelector(".html5-video-player");
  }
  function videoEl() {
    const p = player();
    return (p && p.querySelector("video")) || document.querySelector("video.html5-main-video");
  }
  function adOn() {
    const p = player();
    return !!(p && (p.classList.contains("ad-showing") || p.classList.contains("ad-interrupting")));
  }
  function txt(el) {
    return ((el && (el.innerText || el.textContent)) || "") + " " + ((el && el.getAttribute("aria-label")) || "");
  }
  function isPremium(el) {
    const t = txt(el).toLowerCase();
    if (/premium|subscribe|trial|upgrade|youtube tv|پریمیوم|اشتراک/.test(t)) return true;
    return !!(el && el.closest && el.closest("ytd-mealbar-promo-renderer, yt-mealbar-promo-renderer, .ytp-premium-overlay"));
  }
  function isCountdown(el) {
    return /skip(?:\s*ads?)?\s*in\s*\d|در\s*\d|\d+\s*(?:sec|s\b|ثانیه)/i.test(txt(el));
  }
  function isVisible(el) {
    if (!el) return false;
    if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    const st = getComputedStyle(el);
    return st.display !== "none" && st.visibility !== "hidden" && Number(st.opacity) !== 0;
  }
  function resolveBtn(el) {
    if (!el) return null;
    if (el.tagName === "BUTTON" || el.getAttribute("role") === "button") return el;
    return el.closest("button,[role='button']") || el.querySelector("button") || el;
  }
  function isReady(el) {
    const btn = resolveBtn(el);
    if (!btn || isPremium(btn) || isCountdown(btn)) return false;
    if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return false;
    if (!isVisible(btn)) return false;
    return true;
  }
  function clickBtn(el) {
    const btn = resolveBtn(el);
    if (!btn) return;
    try {
      btn.disabled = false;
      btn.removeAttribute("disabled");
      btn.removeAttribute("aria-disabled");
    } catch (_) {}
    const r = btn.getBoundingClientRect();
    const opts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: r.left + Math.max(4, r.width / 2),
      clientY: r.top + Math.max(4, r.height / 2),
      buttons: 1
    };
    ["pointerover", "pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach((type) => {
      try { btn.dispatchEvent(new PointerEvent(type, { ...opts, pointerId: 1, pointerType: "mouse" })); }
      catch (_) { try { btn.dispatchEvent(new MouseEvent(type, opts)); } catch (__) {} }
    });
    try { btn.click(); } catch (_) {}
  }

  // Only ever seek while the ad is *still* the current media. Clicking Skip can
  // end the ad synchronously and hand the same <video> back to the real video;
  // seeking then would drag the content video to its own end.
  function seekAdEnd(v, expectedDuration) {
    if (!v || !adOn()) return false;
    if (!v.duration || !isFinite(v.duration) || v.duration <= 0) return false;
    if (expectedDuration && Math.abs(v.duration - expectedDuration) > 0.5) return false;
    if (v.duration - v.currentTime <= 0.12) return false;
    try {
      v.currentTime = Math.max(0, v.duration - 0.04);
      return true;
    } catch (_) {
      return false;
    }
  }

  function countSkip() {
    if (countedThisAd) return;
    countedThisAd = true;
    try {
      const p = chrome.runtime.sendMessage({ type: "INCREMENT_SKIP" });
      if (p && p.catch) p.catch(() => {});
    } catch (_) {}
  }

  /* ---------------------------------------------------------- skip targets */
  function readySkips() {
    const root = player() || document;
    const out = [];
    try {
      root.querySelectorAll(SKIP_SEL).forEach((n) => {
        const b = resolveBtn(n);
        if (isReady(b)) out.push(b);
      });
    } catch (_) {}
    return out;
  }
  // Localised / restyled buttons without our classes. Kept out of the hot path
  // because it scans every button in the player.
  function taggedSkips() {
    const now = Date.now();
    if (now - lastWide < 500) return [];
    lastWide = now;
    const root = player() || document;
    const out = [];
    try {
      root.querySelectorAll("button,[role='button']").forEach((b) => {
        if (!SKIP_TEXT.test(txt(b))) return;
        if (!isReady(b)) return;
        out.push(b);
      });
    } catch (_) {}
    return out;
  }

  function tick() {
    if (!enabled) return;
    if (!adOn()) {
      countedThisAd = false;
      return;
    }
    const v = videoEl();
    const now = Date.now();
    const ready = readySkips();
    if (!ready.length) ready.push(...taggedSkips());
    if (ready.length) {
      if (now - lastAct < 280) return;
      const expected = v && isFinite(v.duration) ? v.duration : 0;
      lastAct = now;
      clickBtn(ready[0]);
      seekAdEnd(v, expected);
      countSkip();
      return;
    }
    if (v && v.currentTime >= 4.9 && now - lastAct > 400) {
      lastAct = now;
      seekAdEnd(v, v.duration);
    }
  }

  setInterval(tick, 180);
  let queued = false;
  const mo = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    Promise.resolve().then(() => { queued = false; tick(); });
  });
  const start = () => {
    try { mo.disconnect(); } catch (_) {}
    const p = player() || document.documentElement;
    try {
      mo.observe(p, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "aria-disabled", "disabled"] });
    } catch (_) {}
  };
  start();
  document.addEventListener("yt-navigate-finish", () => {
    countedThisAd = false;
    setTimeout(start, 200);
  });
})();
