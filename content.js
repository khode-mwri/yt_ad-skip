(() => {
  "use strict";

  const OVERLAY_AD_SELECTORS = [
    ".ytp-ad-overlay-close-button",
    ".ytp-ad-overlay-close-container button",
    ".ytp-ad-overlay-close-container"
  ].join(",");
  const PREMIUM_DISMISS_SELECTORS = [
    "ytd-mealbar-promo-renderer #dismiss-button button",
    "ytd-mealbar-promo-renderer #dismiss-button",
    "yt-mealbar-promo-renderer #dismiss-button button",
    "ytd-banner-promo-renderer-background #dismiss-button",
    "ytd-popup-container ytd-mealbar-promo-renderer button",
    ".ytp-premium-overlay .ytp-premium-overlay-close-button",
    ".ytp-ad-overlay-close-button"
  ].join(",");
  const CAPTION_SELECTORS = ".ytp-caption-segment,.caption-window .ytp-caption-segment,.ytp-caption-window-container .ytp-caption-segment";
  const DEFAULTS = {
    skipAds: true, muteAds: true, speedAds: true, adSpeed: 16,
    translateSubs: true, showOriginal: false, dubVoice: false, fontSize: 22,
    translatorEngine: "youtube"
  };

  let settings = { ...DEFAULTS };
  let adActive = false, userRate = 1, userMuted = false, userVolume = 1, lastDismissAt = 0, lastPlayNudgeAt = 0;
  let wasPlayingBeforeAd = false, userPauseRequested = false;
  let lastSpoken = "", lastCaptionKey = "", pendingCaption = "", captionSettleAt = 0;
  const cache = new Map();
  let overlayEl = null, observer = null, boundVideo = null;
  let cueList = [], cueIndex = 0, activeVideoId = "", captionState = "", loadToken = 0, useLiveFallback = false;

  chrome.storage.sync.get(DEFAULTS, (stored) => { settings = { ...DEFAULTS, ...stored }; applyOverlayStyle(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    for (const [k, v] of Object.entries(changes)) if (k in settings || k in DEFAULTS) settings[k] = v.newValue;
    applyOverlayStyle();
    if (!settings.translateSubs) hideOverlay();
    if (!settings.dubVoice) window.speechSynthesis?.cancel();
  });

  function getPlayer() { return document.querySelector("#movie_player") || document.querySelector(".html5-video-player"); }
  function getVideo() {
    const player = getPlayer();
    if (player) { const v = player.querySelector("video.html5-main-video, video"); if (v) return v; }
    return document.querySelector("video.html5-main-video");
  }
  function isVisible(el) {
    if (!el) return false;
    if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return false;
    const r = el.getBoundingClientRect(), style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    if (Number(style.opacity) === 0) return false;
    return r.width > 1 && r.height > 1;
  }
  function nodeText(el) {
    return ((el.innerText || el.textContent || "") + " " + (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "")).toLowerCase();
  }
  function isPremiumUpsell(el) {
    if (!el) return false;
    const t = nodeText(el);
    if (/premium|subscribe|trial|upgrade|youtube tv|get premium|try it free|پریمیوم|اشتراک/.test(t)) return true;
    return !!(el.closest && el.closest("ytd-mealbar-promo-renderer, yt-mealbar-promo-renderer, ytd-premium-intro-renderer, .ytp-premium-overlay"));
  }
  function looksLikeSkip(el) {
    if (!el || isPremiumUpsell(el)) return false;
    const t = nodeText(el).replace(/\s+/g, " ").trim();
    if (!t) return false;
    if (/premium|subscribe|trial|upgrade/.test(t)) return false;
    return /skip\s*(ad|ads)?\b|رد\s*(کردن|تبلیغ)|عبور|пропуст|saltar|überspring|passer|スキップ|건너뛰/.test(t);
  }
  function looksLikeDismiss(el) {
    if (!el) return false;
    const t = nodeText(el);
    return /\bno thanks\b|not now|dismiss|close|نه ممنون|بستن|بند نه|نه مرسی/.test(t);
  }
  function isAdPlaying() {
    const player = getPlayer();
    return !!(player && (player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting")));
  }
  function clickLikeHuman(el) {
    if (!el) return;
    try { el.disabled = false; el.removeAttribute("disabled"); el.removeAttribute("aria-disabled"); } catch (_) {}
    const rect = el.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, view: window, clientX: rect.left + Math.max(2, rect.width / 2), clientY: rect.top + Math.max(2, rect.height / 2), buttons: 1 };
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      try { el.dispatchEvent(new PointerEvent(type, { ...opts, pointerId: 1, pointerType: "mouse" })); }
      catch (_) { try { el.dispatchEvent(new MouseEvent(type, opts)); } catch (__) {} }
    }
    try { el.click(); } catch (_) {}
  }
  function dismissPremiumAndOverlays() {
    const now = Date.now();
    if (now - lastDismissAt < 900) return;
    const nodes = new Set();
    try { document.querySelectorAll(PREMIUM_DISMISS_SELECTORS).forEach((n) => nodes.add(n)); } catch (_) {}
    try { document.querySelectorAll(OVERLAY_AD_SELECTORS).forEach((n) => nodes.add(n)); } catch (_) {}
    document.querySelectorAll("ytd-mealbar-promo-renderer button, yt-mealbar-promo-renderer button").forEach((b) => {
      if (looksLikeDismiss(b) || /dismiss|no thanks|نه/.test(nodeText(b))) nodes.add(b);
    });
    let clicked = false;
    nodes.forEach((el) => {
      const target = el.tagName === "BUTTON" || el.getAttribute("role") === "button" ? el : (el.querySelector("button") || el);
      if (isVisible(target) && !looksLikeSkip(target)) {
        clickLikeHuman(target);
        clicked = true;
      }
    });
    if (clicked) lastDismissAt = now;
  }
  // Only resume playback that *we* interrupted: the content was playing when the
  // ad started and the user has not asked for a pause. Otherwise leave the
  // player alone - this was the "video starts itself again" bug.
  function resumeAfterAd(video) {
    if (!video || isAdPlaying()) return;
    if (!video.paused) return;
    if (userPauseRequested) return;
    if (!wasPlayingBeforeAd) {
      // Content was not playing when the ad started: only act when YouTube's own
      // UI does not show a pause, i.e. the player is genuinely stuck.
      const p = getPlayer();
      if (!p || p.classList.contains("paused-mode") || p.classList.contains("unstarted-mode")) return;
    }
    const now = Date.now();
    if (now - lastPlayNudgeAt < 900) return;
    lastPlayNudgeAt = now;
    const p = video.play();
    if (p && p.catch) p.catch(() => {});
  }
  function bindVideo(video) {
    if (!video || video === boundVideo) return;
    boundVideo = video;
    if (!adActive) {
      userRate = video.playbackRate && video.playbackRate <= 2 ? video.playbackRate : 1;
      userMuted = video.muted; userVolume = video.volume;
    }
    video.addEventListener("ratechange", () => { if (!adActive && video.playbackRate > 0 && video.playbackRate <= 2) userRate = video.playbackRate; });
    video.addEventListener("volumechange", () => { if (!adActive) { userMuted = video.muted; userVolume = video.volume; } });
    video.addEventListener("play", () => { userPauseRequested = false; });
  }
  function restoreUserPlayback(video) {
    if (!video) return;
    try { video.playbackRate = userRate || 1; } catch (_) {}
    video.muted = userMuted;
    video.volume = userVolume;
  }
  function handleAds() {
    const video = getVideo();
    if (video) bindVideo(video);
    const playingAd = isAdPlaying();
    dismissPremiumAndOverlays();
    if (playingAd && !adActive && video) {
      adActive = true;
      wasPlayingBeforeAd = !video.paused;
      if (video.playbackRate && video.playbackRate <= 2) userRate = video.playbackRate;
      userMuted = video.muted; userVolume = video.volume;
      if (settings.muteAds) video.muted = true;
      if (settings.speedAds) { try { video.playbackRate = Math.min(16, Math.max(2, Number(settings.adSpeed) || 16)); } catch (_) {} }
    }
    if (!playingAd) {
      if (adActive && video) {
        adActive = false;
        restoreUserPlayback(video);
        resumeAfterAd(video);
      } else if (video && video.playbackRate > 2) {
        restoreUserPlayback(video);
      }
    }
  }

  // The overlay must live inside the player: in fullscreen everything outside the
  // fullscreen element is simply not painted, so a body-level overlay vanished.
  function overlayHost() {
    const fsEl = document.fullscreenElement;
    if (fsEl && fsEl.nodeType === 1) return fsEl.tagName === "VIDEO" ? (fsEl.parentElement || document.body) : fsEl;
    return getPlayer() || document.body || document.documentElement;
  }
  function ensureOverlay() {
    if (!overlayEl || !overlayEl.isConnected) {
      overlayEl = document.createElement("div");
      overlayEl.id = "ytfarsi-overlay";
      overlayEl.innerHTML = '<div class="ytfarsi-status"></div><div class="ytfarsi-orig"></div><div class="ytfarsi-fa"></div>';
      applyOverlayStyle();
    }
    const host = overlayHost();
    if (host && overlayEl.parentNode !== host) host.appendChild(overlayEl);
    return overlayEl;
  }
  function applyOverlayStyle() {
    if (!overlayEl) return;
    overlayEl.style.setProperty("--ytfarsi-size", (settings.fontSize || 22) + "px");
    overlayEl.classList.toggle("show-orig", !!settings.showOriginal);
  }
  function hideOverlay() { if (overlayEl) overlayEl.classList.remove("visible"); }
  function setCaptionState(text) {
    captionState = text || "";
    const el = ensureOverlay();
    const st = el.querySelector(".ytfarsi-status");
    if (st) st.textContent = captionState;
    el.classList.toggle("visible", !!(captionState || el.querySelector(".ytfarsi-fa")?.textContent));
  }
  function showOverlay(original, translated) {
    const el = ensureOverlay();
    const st = el.querySelector(".ytfarsi-status");
    if (st) st.textContent = captionState || "";
    el.querySelector(".ytfarsi-orig").textContent = original || "";
    el.querySelector(".ytfarsi-fa").textContent = translated || "";
    el.classList.toggle("visible", !!(translated || (settings.showOriginal && original) || captionState));
  }
  function getVideoId() {
    const u = new URL(location.href);
    if (u.pathname === "/watch") return u.searchParams.get("v") || "";
    const id = u.pathname.match(/^\/(?:shorts|live|embed)\/([^/?]+)/);
    return id ? id[1] : "";
  }
  function extractJsonAfter(source, marker) {
    const i = source.indexOf(marker);
    if (i < 0) return null;
    const start = source.indexOf("{", i);
    if (start < 0) return null;
    let depth = 0, inStr = false, esc = false;
    for (let n = start; n < source.length; n++) {
      const ch = source[n];
      if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}") { depth -= 1; if (depth === 0) { try { return JSON.parse(source.slice(start, n + 1)); } catch (_) { return null; } } }
    }
    return null;
  }
  function getPlayerResponse() {
    try {
      const player = getPlayer();
      if (player && typeof player.getPlayerResponse === "function") {
        const pr = player.getPlayerResponse();
        if (pr?.captions || pr?.videoDetails) return pr;
      }
    } catch (_) {}
    if (window.ytInitialPlayerResponse?.captions) return window.ytInitialPlayerResponse;
    for (const s of document.querySelectorAll("script")) {
      const t = s.textContent || "";
      if (t.includes("ytInitialPlayerResponse")) {
        const pr = extractJsonAfter(t, "ytInitialPlayerResponse");
        if (pr?.captions || pr?.videoDetails) return pr;
      }
    }
    return null;
  }
  function pickCaptionTrack(pr) {
    const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    if (!tracks.length) return null;
    return tracks.map((t) => {
      const lang = (t.languageCode || "").toLowerCase();
      let score = 0;
      if (t.kind !== "asr") score += 5;
      if (lang.startsWith("en")) score += 4;
      if (lang.startsWith("fa") || lang.startsWith("pe")) score += 8;
      if (t.baseUrl) score += 2;
      return { t, score };
    }).sort((a, b) => b.score - a.score)[0].t;
  }

  async function translateText(text, fast) {
    if (cache.has(text)) return cache.get(text);
    try {
      const res = await chrome.runtime.sendMessage({ type: "TRANSLATE", texts: [text], fast: !!fast });
      const translated = res?.ok ? res.translations?.[0] || text : text;
      cache.set(text, translated);
      return translated;
    } catch (_) { return text; }
  }
  function speakFa(text) {
    if (!settings.dubVoice || !text || !window.speechSynthesis || text === lastSpoken) return;
    lastSpoken = text;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices() || [];
    const fa = voices.find((v) => /^fa/i.test(v.lang)) || voices.find((v) => /persian|farsi|iran/i.test(v.name));
    if (fa) u.voice = fa;
    u.lang = "fa-IR"; u.rate = 1.08;
    window.speechSynthesis.speak(u);
  }

  function nearestIndex(time) {
    if (!cueList.length) return 0;
    let lo = 0, hi = cueList.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cueList[mid].start <= time) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  // Persian lines are matched to the source track by time, not by index: the two
  // tracks can be split into a different number of lines, and index matching used
  // to show untranslated English on some lines.
  function nearestStartFn(starts) {
    return (start) => {
      let lo = 0, hi = starts.length - 1, best = -1, bestDelta = Infinity;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const delta = Math.abs(starts[mid] - start);
        if (delta < bestDelta) { bestDelta = delta; best = mid; }
        if (starts[mid] < start) lo = mid + 1;
        else if (starts[mid] > start) hi = mid - 1;
        else break;
      }
      return best;
    };
  }

  async function refineAroundPlayhead(token) {
    const engine = settings.translatorEngine || "youtube";
    const video = getVideo();
    const t = video ? video.currentTime || 0 : 0;
    const start = nearestIndex(t);
    const slice = cueList.slice(start, start + 24);
    const need = [];
    const seen = new Set();
    slice.forEach((c) => {
      if (!c.text) return;
      if (engine === "youtube" && c.fa) return; // already Persian (track or cache)
      if (cache.has(c.text)) { c.fa = cache.get(c.text); return; }
      if (seen.has(c.text)) return;
      seen.add(c.text); need.push(c.text);
    });
    if (!need.length) return;
    try {
      const tr = await chrome.runtime.sendMessage({ type: "TRANSLATE", texts: need, fast: engine !== "gemini" });
      if (token !== loadToken || !tr?.ok) return;
      need.forEach((src, n) => {
        const val = tr.translations?.[n] || "";
        if (!val) return;
        cache.set(src, val);
        cueList.forEach((c) => { if (c.text === src) c.fa = val; });
      });
    } catch (_) {}
  }

  async function loadCuesForVideo(videoId) {
    const token = ++loadToken;
    cueList = []; cueIndex = 0; useLiveFallback = false;
    setCaptionState("دریافت زیرنویس…");
    let pr = getPlayerResponse();
    for (let wait = 0; wait < 8 && !pickCaptionTrack(pr); wait += 1) {
      await new Promise((r) => setTimeout(r, 500));
      if (token !== loadToken) return;
      pr = getPlayerResponse();
    }
    const track = pickCaptionTrack(pr);
    if (!track?.baseUrl) {
      useLiveFallback = true;
      setCaptionState("ترک کامل نیست — CC را روشن کن");
      return;
    }
    const lang = (track.languageCode || "").toLowerCase();
    const alreadyFa = lang.startsWith("fa") || lang.startsWith("pe");
    setCaptionState("دانلود ترک فارسی یوتیوب…");
    const [origRes, faRes] = await Promise.all([
      chrome.runtime.sendMessage({ type: "FETCH_TIMEDTEXT", url: track.baseUrl }).catch(() => null),
      alreadyFa ? Promise.resolve(null) : chrome.runtime.sendMessage({ type: "FETCH_TIMEDTEXT", url: track.baseUrl, tlang: "fa" }).catch(() => null)
    ]);
    if (token !== loadToken) return;
    const orig = origRes?.cues || [];
    const fa = alreadyFa ? orig : (faRes?.cues || []);
    if (!orig.length && !fa.length) {
      useLiveFallback = true;
      setCaptionState("فایل کپشن نخوانده شد — CC را روشن کن");
      return;
    }
    const base = orig.length ? orig : fa;
    const faStarts = alreadyFa ? [] : fa.map((c) => c.start || 0);
    const matchFa = faStarts.length ? nearestStartFn(faStarts) : null;
    cueList = base.map((c) => {
      let faLine = "";
      if (alreadyFa) faLine = c.text;
      else if (matchFa) {
        const idx = matchFa(c.start || 0);
        const cand = fa[idx];
        // 0.9s is loose enough for restructured lines but rejects a wrong match.
        if (cand && Math.abs((cand.start || 0) - (c.start || 0)) < 0.9) faLine = cand.text;
      }
      return { start: c.start, end: c.end, text: c.text, fa: faLine };
    });
    setCaptionState(cueList.length + " خط آماده — همگام با پخش");
    setTimeout(() => { if (captionState.includes("همگام")) setCaptionState(""); }, 2200);
    refineAroundPlayhead(token).catch(() => {});
  }

  function findCue(time) {
    if (!cueList.length) return null;
    let i = nearestIndex(time);
    cueIndex = i;
    const c = cueList[i];
    if (c && time >= c.start - 0.12 && time <= c.end + 0.4) return c;
    return null;
  }
  function readNativeCaption() {
    return [...document.querySelectorAll(CAPTION_SELECTORS)].map((n) => (n.innerText || n.textContent || "").trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }
  function isGrowingCaption(prev, next) {
    if (!prev || !next || next === prev) return false;
    if (next.startsWith(prev)) return true;
    const pw = prev.split(/\s+/), nw = next.split(/\s+/);
    return nw.length > pw.length && next.startsWith(pw.slice(0, -1).join(" "));
  }
  // Live CC fallback: every line goes through a queue, so a line that is replaced
  // before it "settles" is still translated instead of being thrown away.
  let ccQueue = [], ccBusy = false, ccLastQueued = "";
  function queueLiveCaption(line) {
    const text = String(line || "").trim();
    if (!text || text === ccLastQueued) return;
    ccLastQueued = text;
    ccQueue.push(text);
    if (ccQueue.length > 12) ccQueue.shift();
    pumpLiveCaptions();
  }
  async function pumpLiveCaptions() {
    if (ccBusy) return;
    ccBusy = true;
    try {
      while (ccQueue.length) {
        const line = ccQueue.shift();
        const translated = await translateText(line, true);
        if (settings.translateSubs) showOverlay(line, translated);
        if (settings.dubVoice) speakFa(translated);
      }
    } finally {
      ccBusy = false;
    }
  }
  function handleLiveCaption() {
    const text = readNativeCaption();
    if (!text) return;
    if (text === pendingCaption) {
      if (Date.now() >= captionSettleAt) queueLiveCaption(text);
      return;
    }
    // A new line replaced the one we were waiting on: that one is final now.
    if (pendingCaption && !isGrowingCaption(pendingCaption, text)) queueLiveCaption(pendingCaption);
    pendingCaption = text;
    captionSettleAt = Date.now() + 320;
  }
  function handlePrefetchedCaption() {
    const video = getVideo();
    if (!video || !cueList.length) return;
    const cue = findCue(video.currentTime || 0);
    if (!cue) { if (!captionState) hideOverlay(); return; }
    if (cue.text === lastCaptionKey) { showOverlay(cue.text, cue.fa); return; }
    lastCaptionKey = cue.text;
    if (settings.translateSubs) showOverlay(cue.text, cue.fa);
    if (settings.dubVoice) speakFa(cue.fa);
  }
  function handleCaptions() {
    if (!settings.translateSubs && !settings.dubVoice) { hideOverlay(); return; }
    if (isAdPlaying()) { hideOverlay(); return; }
    const id = getVideoId();
    if (id && id !== activeVideoId) {
      activeVideoId = id;
      loadCuesForVideo(id).catch(() => { useLiveFallback = true; setCaptionState("CC را روشن کن"); });
    }
    if (cueList.length) { handlePrefetchedCaption(); maybeRefine(); }
    else if (useLiveFallback) handleLiveCaption();
  }
  // Long videos: keep translating a window ahead of the playhead. Without this,
  // every line past the first 24 cues stayed untranslated.
  let lastRefineAt = 0;
  function maybeRefine() {
    if (!cueList.length) return;
    const now = Date.now();
    if (now - lastRefineAt < 4000) return;
    const engine = settings.translatorEngine || "youtube";
    if (engine === "youtube" && !cueList.some((c) => !c.fa)) return;
    lastRefineAt = now;
    refineAroundPlayhead(loadToken).catch(() => {});
  }
  function tick() { try { handleAds(); } catch (_) {} try { handleCaptions(); } catch (_) {} }

  // Know when the pause was the user's idea (play/pause button, k or space).
  function markUserControl() {
    const player = getPlayer();
    const video = getVideo();
    const paused = (video && video.paused) || !!(player && (player.classList.contains("paused-mode") || player.classList.contains("unstarted-mode")));
    userPauseRequested = !paused;
  }
  document.addEventListener("click", (ev) => {
    const t = ev.target;
    if (!t || !t.closest) return;
    if (!t.closest(".ytp-play-button, .ytp-large-play-button, [data-title-no-tooltip='Pause'], [data-title-no-tooltip='Play']")) return;
    markUserControl();
  }, true);
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "k" && ev.key !== " " && ev.code !== "Space") return;
    const tag = (ev.target && ev.target.tagName) || "";
    if (/^(input|textarea|select)$/i.test(tag) || (ev.target && ev.target.isContentEditable)) return;
    markUserControl();
  }, true);
  document.addEventListener("fullscreenchange", () => { if (overlayEl) { try { ensureOverlay(); } catch (_) {} } }, true);

  function startObserver() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => handleAds());
    observer.observe(getPlayer() || document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  }
  setInterval(tick, 160);
  startObserver();
  document.addEventListener("yt-navigate-finish", () => {
    lastCaptionKey = ""; pendingCaption = ""; lastSpoken = ""; ccQueue = []; ccBusy = false; ccLastQueued = ""; lastRefineAt = 0;
    cueList = []; cueIndex = 0; activeVideoId = ""; captionState = ""; useLiveFallback = false; loadToken += 1;
    adActive = false; boundVideo = null; wasPlayingBeforeAd = false; userPauseRequested = false; hideOverlay();
    const video = getVideo();
    if (video && video.playbackRate > 2) restoreUserPlayback(video);
    setTimeout(startObserver, 200);
  });
  if (document.readyState === "complete" || document.readyState === "interactive") tick();
  else document.addEventListener("DOMContentLoaded", tick, { once: true });
})();
