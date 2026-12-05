// Behavioral tests for the extension.
// Runs the REAL content scripts / service worker / offscreen page inside jsdom
// with a simulated YouTube player, so ad-skip behaviour is actually executed.
// Each test below is a regression for a bug that was reported or reproduced.
import { JSDOM } from "jsdom";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const EXT = process.env.YT_EXT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (f) => fs.readFileSync(path.join(EXT, f), "utf8");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ chrome */
function pick(store, keys) {
  const out = {};
  if (keys == null) return { ...store };
  if (typeof keys === "string") { out[keys] = store[keys]; return out; }
  if (Array.isArray(keys)) { keys.forEach((k) => { if (k in store) out[k] = store[k]; }); return out; }
  for (const [k, dflt] of Object.entries(keys)) out[k] = k in store ? store[k] : dflt;
  return out;
}

function makeChrome({ sync = {}, local = {}, sendMessage } = {}) {
  const store = { sync: { ...sync }, local: { ...local } };
  const listen = { runtime: [], storage: [], installed: [] };
  const calls = { messages: [], tabsQuery: 0, captured: 0, offscreenDocs: 0 };
  const fireChanged = (area, obj) => {
    const changes = {};
    for (const [k, v] of Object.entries(obj)) changes[k] = { newValue: v, oldValue: store[area][k] };
    listen.storage.forEach((fn) => fn(changes, area));
  };
  const areaApi = (name) => ({
    get(keys, cb) {
      const out = pick(store[name], keys);
      if (typeof cb === "function") { cb(out); return; }
      return Promise.resolve(out);
    },
    set(obj, cb) {
      const changes = {};
      for (const [k, v] of Object.entries(obj)) { changes[k] = v; store[name][k] = v; }
      fireChanged(name, changes);
      if (typeof cb === "function") { cb(); return; }
      return Promise.resolve();
    },
    remove(keys, cb) { if (typeof cb === "function") cb(); return Promise.resolve(); },
    clear(cb) { if (typeof cb === "function") cb(); return Promise.resolve(); },
  });
  const chrome = {
    runtime: {
      id: "test",
      lastError: null,
      onMessage: { addListener: (fn) => listen.runtime.push(fn) },
      onInstalled: { addListener: (fn) => listen.installed.push(fn) },
      getURL: (p) => "extension://" + p,
      sendMessage(msg) {
        calls.messages.push(msg);
        if (sendMessage) {
          try { const r = sendMessage(msg); return Promise.resolve(r); } catch (e) { return Promise.reject(e); }
        }
        return Promise.resolve(undefined);
      },
      connect: undefined,
    },
    storage: {
      sync: areaApi("sync"),
      local: areaApi("local"),
      onChanged: { addListener: (fn) => listen.storage.push(fn) },
    },
    tabs: {
      query: async () => { calls.tabsQuery += 1; return [{ id: 1, url: "https://www.youtube.com/watch?v=abc123XYZ" }]; },
      sendMessage: async () => undefined,
      get: async () => undefined,
    },
    tabCapture: {
      getMediaStreamId: async () => { calls.captured += 1; return "stream-" + calls.captured; },
    },
    offscreen: {
      hasDocument: async () => calls.offscreenDocs > 0,
      createDocument: async () => { calls.offscreenDocs += 1; },
      closeDocument: async () => { calls.offscreenDocs = 0; },
    },
  };
  return { chrome, store, listen, calls };
}

/* -------------------------------------------------------------------- dom */
function makeDom({ html, url = "https://www.youtube.com/watch?v=abc123XYZ", sync, local, sendMessage }) {
  const dom = new JSDOM(html, { url, runScripts: "outside-only", pretendToBeVisual: true });
  const win = dom.window;
  const env = makeChrome({ sync, local, sendMessage });
  win.chrome = env.chrome;
  // jsdom has no layout: give every element a plausible box so visibility checks pass
  win.Element.prototype.getBoundingClientRect = function () {
    return { x: 10, y: 10, left: 10, top: 10, width: 180, height: 36, right: 190, bottom: 46, toJSON() { return {}; } };
  };
  env.run = (file) => vm.runInContext(src(file), dom.getInternalVMContext(), { filename: file });
  env.win = win;
  env.dom = dom;
  env.done = () => dom.window.close();
  return env;
}

function media(el, init = {}) {
  const win = el.ownerDocument.defaultView;
  const s = { currentTime: 0, duration: 30, paused: false, muted: false, volume: 1, playbackRate: 1, ended: false, ...init };
  const calls = { play: 0, pause: 0, seeks: [] };
  const fire = (type) => el.dispatchEvent(new win.Event(type));
  const def = (k, get, set) => Object.defineProperty(el, k, { get, set, configurable: true });
  def("currentTime", () => s.currentTime, (v) => {
    calls.seeks.push({ from: s.currentTime, to: v, duration: s.duration });
    s.currentTime = v;
    fire("seeking"); fire("timeupdate"); fire("seeked");
  });
  def("duration", () => s.duration, (v) => { s.duration = v; });
  def("paused", () => s.paused, (v) => { s.paused = v; });
  def("muted", () => s.muted, (v) => { s.muted = v; fire("volumechange"); });
  def("volume", () => s.volume, (v) => { s.volume = v; fire("volumechange"); });
  def("playbackRate", () => s.playbackRate, (v) => { s.playbackRate = v; fire("ratechange"); });
  def("play", () => () => { calls.play += 1; s.paused = false; fire("play"); return Promise.resolve(); });
  def("pause", () => () => { calls.pause += 1; s.paused = true; fire("pause"); });
  return { s, calls, c: calls };
}

const PLAYER_HTML = (opts = {}) => `
<div id="movie_player" class="html5-video-player ${opts.ad ? "ad-showing" : ""}" tabindex="0">
  <div class="html5-video-container"><video class="html5-main-video" src="https://example.test/v.mp4"></video></div>
  <div class="ytp-chrome-bottom">
    <button class="ytp-play-button" title="Pause (k)"></button>
    ${opts.skipButton ? `<div class="ytp-ad-skip-button-container"><button class="ytp-skip-ad-button" aria-label="${opts.skipLabel || "Skip ad"}"><span class="ytp-skip-ad-button__text">${opts.skipLabel || "Skip"}</span></button></div>` : ""}
    ${opts.countdownButton ? `<button class="ytp-skip-ad-button" aria-label="Skip ad in 5 seconds">Skip in 5</button>` : ""}
    ${opts.premiumButton ? `<button aria-label="Skip ads with YouTube Premium">Skip ads with Premium</button>` : ""}
    ${opts.hiddenSkip ? `<div style="display:none"><button class="ytp-ad-skip-button-modern">Skip</button></div>` : ""}
  </div>
  <div class="ytp-caption-window-container"></div>
</div>`;

/* ------------------------------------------------------------------ runner */
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const results = [];

function assert(cond, msg) { if (!cond) throw new Error(msg); }

// Counts *actions*: a real click means (pointerdown..click + el.click()) inside
// one tick, so clicks on the same element within 80ms are merged into one action.
function clickSpy(win) {
  const acts = [];
  win.document.addEventListener("click", (ev) => {
    let el = ev.target;
    if (el && el.closest) el = el.closest("button,[role='button']") || el;
    if (!el || !el.tagName) return;
    const label = String((el.getAttribute && (el.getAttribute("aria-label") || el.textContent)) || "").trim().slice(0, 48);
    const now = Date.now();
    const last = acts[acts.length - 1];
    if (last && last.el === el && now - last.t < 80) { last.t = now; return; }
    acts.push({ el, label, t: now });
  }, true);
  return acts;
}

const withTimeout = (p, ms, name) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("TIMEOUT after " + ms + "ms")), ms))]);

async function runAll() {
  for (const t of tests) {
    try { await withTimeout(t.fn(), 12000, t.name); results.push({ name: t.name, ok: true }); console.log("PASS", t.name); }
    catch (e) { results.push({ name: t.name, ok: false, err: e.message }); console.log("FAIL", t.name, "\n      ->", e.message); }
  }
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

/* ================================================================== TESTS */
// 1. A skippable ad must be skipped (click the real button).
test("skippable ad: skip button is clicked", async () => {
  const env = makeDom({ html: PLAYER_HTML({ ad: true, skipButton: true }), sync: { translateSubs: false } });
  const win = env.win;
  const video = win.document.querySelector("video");
  const m = media(video, { duration: 22, currentTime: 6 });
  const spy = clickSpy(win);
  env.run("skip-ads.js");
  env.run("content.js");
  await sleep(600);
  env.done();
  assert(spy.length >= 1, "skip button was never clicked");
  assert(spy.some((a) => /skip/i.test(a.label)), "a button was clicked but none of them was the Skip button: " + spy.map((a) => a.label).join(" | "));
  assert(m.s.currentTime > 20, `ad not pushed to its end (currentTime=${m.s.currentTime})`);
});

// 2. Countdown / premium buttons must NOT be treated as ready.
test("countdown + premium buttons are not clicked", async () => {
  const env = makeDom({ html: PLAYER_HTML({ ad: true, countdownButton: true, premiumButton: true }), sync: { translateSubs: false } });
  const win = env.win;
  const video = win.document.querySelector("video");
  media(video, { duration: 30, currentTime: 0.5 });
  const spy = clickSpy(win);
  env.run("skip-ads.js");
  env.run("content.js");
  await sleep(500);
  env.done();
  assert(spy.length === 0, "clicked a non-ready button: " + spy.map((a) => a.label).join(" | "));
});

// 3. skipAds=false must be honoured by EVERY skipper.
test("skipAds=false: nothing is clicked or seeked", async () => {
  const env = makeDom({ html: PLAYER_HTML({ ad: true, skipButton: true }), sync: { skipAds: false, translateSubs: false } });
  const win = env.win;
  const video = win.document.querySelector("video");
  const m = media(video, { duration: 22, currentTime: 6 });
  const spy = clickSpy(win);
  env.run("skip-ads.js");
  env.run("content.js");
  await sleep(600);
  env.done();
  assert(spy.length === 0, "skipAds=false but buttons were clicked: " + spy.map((a) => a.label).join(" | "));
  assert(m.calls.seeks.length === 0 && m.s.currentTime === 6, `skipAds=false but the ad was seeked to ${m.s.currentTime}`);
});

// 4. Race: the click ends the ad and swaps in the main video.
//    The extension must never drag the *content* video to its end.
test("race: skip click must not seek the content video to its end", async () => {
  const env = makeDom({ html: PLAYER_HTML({ ad: true, skipButton: true }), sync: { translateSubs: false } });
  const win = env.win;
  const player = win.document.querySelector("#movie_player");
  const video = win.document.querySelector("video");
  const m = media(video, { duration: 22, currentTime: 6 });
  let clicked = false;
  win.document.querySelector(".ytp-skip-ad-button").addEventListener("click", () => {
    if (clicked) return;
    clicked = true;
    // what YouTube really does: ad ends, same <video> is reused for the 10" video
    player.classList.remove("ad-showing");
    m.s.duration = 600; m.s.currentTime = 5; m.s.paused = false;
  });
  env.run("skip-ads.js");
  env.run("content.js");
  await sleep(800);
  const seeks = m.calls.seeks.map((x) => `${x.from}->${x.to}@${x.duration}`).join(", ");
  const end = m.s.currentTime;
  env.done();
  assert(end < 60, `content video was dragged to the end (currentTime=${end}; seeks: ${seeks})`);
});

// 5. Baseline: pausing during normal playback must never be overridden.
test("no ad: a user pause stays paused", async () => {
  const env = makeDom({ html: PLAYER_HTML({}), sync: { translateSubs: false } });
  const win = env.win;
  const video = win.document.querySelector("video");
  const m = media(video, { duration: 600, currentTime: 30, paused: true });
  env.run("skip-ads.js");
  env.run("content.js");
  await sleep(700);
  env.done();
  assert(m.calls.play === 0, `video was force-played ${m.calls.play}x while the user had paused it`);
});

// 6. After an ad, if the user pressed pause, we must not force playback.
test("after ad: a user pause must not be overridden", async () => {
  const env = makeDom({ html: PLAYER_HTML({ ad: true }), sync: { translateSubs: false } });
  const win = env.win;
  const player = win.document.querySelector("#movie_player");
  const video = win.document.querySelector("video");
  const m = media(video, { duration: 15, currentTime: 12, paused: false });
  env.run("skip-ads.js");
  env.run("content.js");
  await sleep(300); // extension sees the ad and mutes/speeds it
  // user hits the play/pause control the instant the ad ends
  player.classList.remove("ad-showing");
  m.s.duration = 600; m.s.currentTime = 90;
  win.document.querySelector(".ytp-play-button").dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  m.s.paused = true;
  await sleep(900);
  env.done();
  assert(m.calls.play === 0, `user paused after the ad but video.play() was called ${m.calls.play}x`);
});

// 6b. The legit case must still work: YouTube leaves the content paused after
//     an ad although the user never asked for a pause -> resume exactly once.
test("after ad: stuck player is resumed once", async () => {
  const env = makeDom({ html: PLAYER_HTML({ ad: true }), sync: { translateSubs: false } });
  const win = env.win;
  const player = win.document.querySelector("#movie_player");
  const video = win.document.querySelector("video");
  const m = media(video, { duration: 15, currentTime: 13, paused: false });
  env.run("skip-ads.js");
  env.run("content.js");
  await sleep(300);
  player.classList.remove("ad-showing");
  m.s.duration = 600; m.s.currentTime = 90; m.s.paused = true; // stuck
  await sleep(1200);
  env.done();
  assert(m.calls.play >= 1, "player stayed stuck after the ad (no play() call)");
  assert(m.calls.play === 1, `resumed ${m.calls.play}x, expected exactly once`);
});

// 6c. An unskippable ad has no button: it must be pushed to its end.
test("unskippable ad: seeked to its end", async () => {
  const env = makeDom({ html: PLAYER_HTML({ ad: true }), sync: { translateSubs: false } });
  const win = env.win;
  const video = win.document.querySelector("video");
  const m = media(video, { duration: 30, currentTime: 6 });
  env.run("skip-ads.js");
  env.run("content.js");
  await sleep(700);
  env.done();
  assert(m.s.currentTime > 28, `unskippable ad was not skipped (currentTime=${m.s.currentTime})`);
});

// 7. Subtitle overlay lives outside the player -> invisible in fullscreen.
test("overlay is rendered inside the player (fullscreen-safe)", async () => {
  const env = makeDom({ html: PLAYER_HTML({}), sync: { translateSubs: true } });
  const win = env.win;
  const video = win.document.querySelector("video");
  media(video, { duration: 600, currentTime: 0 });
  env.run("content.js");
  await sleep(400);
  win.document.querySelector("#movie_player").getBoundingClientRect();
  env.run("skip-ads.js");
  await sleep(2500); // let the caption path build the overlay
  const ov = win.document.getElementById("ytfarsi-overlay");
  const parent = ov && ov.parentElement ? ov.parentElement.id || ov.parentElement.tagName : "(none)";
  env.done();
  assert(ov, "overlay element was never created");
  assert(ov.closest("#movie_player"), `overlay parent is "${parent}" — it will disappear in fullscreen`);
});

// 8. Persian subtitles actually reach the overlay from the caption pipeline.
test("captions: fa cue reaches the overlay", async () => {
  const env = makeDom({
    html: PLAYER_HTML({}),
    sync: { translateSubs: true },
    sendMessage(msg) {
      if (msg.type === "FETCH_TIMEDTEXT") {
        if (msg.tlang === "fa") return { ok: true, cues: [{ start: 0, end: 3, text: "سلام" }, { start: 3, end: 6, text: "خداحافظ" }] };
        return { ok: true, cues: [{ start: 0, end: 3, text: "hello" }, { start: 3, end: 6, text: "goodbye" }] };
      }
      if (msg.type === "TRANSLATE") return { ok: true, translations: msg.texts.map(() => "ترجمه") };
      return { ok: true };
    },
  });
  const win = env.win;
  const player = win.document.querySelector("#movie_player");
  player.getPlayerResponse = () => ({
    videoDetails: { videoId: "abc123XYZ" },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: "en", baseUrl: "https://www.youtube.com/api/timedtext?v=abc123XYZ&lang=en" }] } },
  });
  const video = win.document.querySelector("video");
  const m = media(video, { duration: 600, currentTime: 1 });
  env.run("content.js");
  await sleep(900);
  m.s.currentTime = 1.2;
  await sleep(400);
  const fa = win.document.querySelector("#ytfarsi-overlay .ytfarsi-fa");
  const text = fa ? fa.textContent : "";
  env.done();
  assert(text.includes("سلام"), `overlay shows "${text}" instead of the Persian cue`);
});

// 9. Popup must show the real number of skipped ads.
test("popup: skipped count is rendered", async () => {
  const html = fs.readFileSync(path.join(EXT, "popup.html"), "utf8");
  const env = makeDom({ html, url: "chrome-extension://test/popup.html", sync: { skippedCount: 7 }, local: { geminiApiKey: "k" } });
  const win = env.win;
  win.document.dispatchEvent(new win.Event("DOMContentLoaded"));
  env.run("popup.js");
  await sleep(200);
  const shown = win.document.getElementById("skippedCount").textContent.trim();
  env.done();
  assert(shown === "7", `popup shows "${shown}" instead of 7`);
});

// 10. Toggling liveDub must not start tab capture twice.
async function liveDubStartCount() {
  const env = makeDom({ html: "<html><body></body></html>", url: "chrome-extension://test/p.html", local: { geminiApiKey: "KEY" } });
  env.run("background.js");
  const onMessage = env.listen.runtime[0];
  const send = (msg) => new Promise((res) => onMessage(msg, {}, res));
  // popup.js does both of these on a single toggle
  await env.chrome.storage.sync.set({ liveDub: true });
  await send({ type: "START_LIVE_DUB" });
  await sleep(200);
  const n = env.calls.captured;
  env.done();
  return n;
}
test("live dub: one toggle starts capture once", async () => {
  const n = await liveDubStartCount();
  assert(n === 1, `tabCapture.getMediaStreamId was called ${n}x for one user action`);
});

// 11. Offscreen page must build an audio graph that actually reaches the speakers.
test("offscreen: captured audio is processed and forwarded", async () => {
  const env = makeDom({ html: '<!doctype html><html><body><script src="offscreen.js"></script></body></html>' });
  const win = env.win;
  const graph = { edges: [] };
  class FakeNode {
    constructor(kind) { this.kind = kind; }
    connect(dest) { graph.edges.push([this.kind, dest && dest.kind ? dest.kind : "sink"]); return dest; }
    disconnect() {}
  }
  class FakeGain extends FakeNode { constructor() { super("gain"); this.gain = { value: 1 }; } }
  class FakeCtx {
    constructor() { this.sampleRate = 48000; this.destination = new FakeNode("destination"); }
    createMediaStreamSource() { const n = new FakeNode("source"); return n; }
    createScriptProcessor() {
      const n = new FakeNode("script");
      n.onaudioprocess = null;
      graph.script = n;
      return n;
    }
    createGain() { return new FakeGain(); }
    createBuffer(ch, len, rate) { return { duration: len / rate, getChannelData: () => new Float32Array(len), length: len }; }
    createBufferSource() { const n = new FakeNode("bufferSource"); n.start = () => { graph.started = (graph.started || 0) + 1; }; return n; }
    close() {}
  }
  win.AudioContext = FakeCtx;
  win.webkitAudioContext = FakeCtx;
  const sent = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; sent.push(this); setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 5); }
    send(data) { if (this.readyState === 1) sent.push(data); }
    close() { this.readyState = 3; }
  }
  win.WebSocket = FakeWS;
  win.navigator.mediaDevices = {
    getUserMedia: async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [{}] }),
  };
  win.atob = (s) => Buffer.from(s, "base64").toString("binary");
  win.btoa = (s) => Buffer.from(s, "binary").toString("base64");
  env.run("offscreen.js");
  const listener = env.listen.runtime[0];
  listener({ type: "OFFSCREEN_START", streamId: "sid", apiKey: "KEY" }, {}, () => {});
  await sleep(300);
  const ws = sent.find((x) => x instanceof FakeWS);
  assert(ws, "no websocket was opened");
  assert(/generativelanguage/.test(ws.url), "websocket does not point at the Live API");

  // The setup frame must match the schema the API accepts. Nesting the
  // transcription configs inside generationConfig makes the server close the
  // socket, which is why dubbing used to stay silent.
  const setupFrame = sent.find((x) => typeof x === "string" && x.includes('"setup"'));
  assert(setupFrame, "no setup frame was sent");
  const setupJson = JSON.parse(setupFrame).setup;
  assert(setupJson.model === "models/gemini-4-live-translate", "default live model is " + setupJson.model);
  assert(setupJson.generationConfig.translationConfig.targetLanguageCode === "fa", "translationConfig is missing");
  assert(setupJson.generationConfig.inputAudioTranscription === undefined, "inputAudioTranscription must not be nested in generationConfig");
  assert(setupJson.inputAudioTranscription !== undefined, "inputAudioTranscription must be a sibling of generationConfig");
  assert(setupJson.outputAudioTranscription !== undefined, "outputAudioTranscription must be a sibling of generationConfig");
  // server says setup complete, then a chunk of audio arrives
  ws.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
  const proc = graph.edges.find((e) => e[0] === "script");
  assert(proc, "no ScriptProcessorNode was created");
  const reaches = (() => { // does the script node path end at a destination?
    let frontier = ["script"], seen = new Set(["script"]);
    while (frontier.length) {
      const node = frontier.pop();
      for (const [from, to] of graph.edges) {
        if (from !== node) continue;
        if (to === "destination") return true;
        if (!seen.has(to)) { seen.add(to); frontier.push(to); }
      }
    }
    return false;
  })();
  graph.script.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(1600), sampleRate: 48000 } });
  await sleep(50);
  const textFrames = sent.filter((x) => typeof x === "string" && x.includes("realtimeInput"));
  env.done();
  assert(textFrames.length > 0, "no realtimeInput frame was sent to Gemini after a chunk of tab audio");
  assert(reaches, "ScriptProcessorNode never reaches AudioContext.destination -> onaudioprocess never fires, no audio is captured");
});

// 12. The selected Gemini text model must be the one actually called.
test("gemini engine: selected text model is used", async () => {
  const env = makeDom({
    html: "<html><body></body></html>",
    url: "chrome-extension://test/b.html",
    sync: { translatorEngine: "gemini", textModel: "gemini-3.8-flash" },
    local: { geminiApiKey: "KEY" },
  });
  const win = env.win;
  const urls = [];
  win.fetch = async (url) => {
    urls.push(String(url));
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "1. سلام" }] } }] }) };
  };
  env.run("background.js");
  const onMessage = env.listen.runtime[0];
  const res = await new Promise((resolve) => onMessage({ type: "TRANSLATE", texts: ["hello"], fast: false }, {}, resolve));
  env.done();
  assert(res && res.ok, "translate failed: " + JSON.stringify(res));
  assert(urls.length >= 1, "no Gemini request was made");
  assert(/\/models\/gemini-3\.8-flash:generateContent/.test(urls[0]), "wrong model in request: " + urls[0]);
});

// 13. The selected live model must reach the offscreen page.
test("live dub: selected live model is passed to offscreen", async () => {
  const env = makeDom({
    html: "<html><body></body></html>",
    url: "chrome-extension://test/b.html",
    sync: { liveModel: "models/gemini-custom-live" },
    local: { geminiApiKey: "KEY" },
  });
  env.run("background.js");
  const onMessage = env.listen.runtime[0];
  await new Promise((resolve) => onMessage({ type: "START_LIVE_DUB" }, {}, resolve));
  await sleep(200);
  const start = env.calls.messages.find((m) => m.type === "OFFSCREEN_START");
  env.done();
  assert(start, "OFFSCREEN_START was never sent");
  assert(start.model === "gemini-custom-live", "offscreen received model " + JSON.stringify(start.model));
});

// 14. A source line without a Persian counterpart must be translated, never
//     shown in the source language (index matching used to leak English lines).
test("captions: untranslated line is never shown in the source language", async () => {
  const env = makeDom({
    html: PLAYER_HTML({}),
    sync: { translateSubs: true },
    sendMessage(msg) {
      if (msg.type === "FETCH_TIMEDTEXT") {
        if (msg.tlang === "fa") return { ok: true, cues: [{ start: 0, end: 3, text: "سلام" }, { start: 6, end: 9, text: "خداحافظ" }] };
        return { ok: true, cues: [{ start: 0, end: 3, text: "hello" }, { start: 3, end: 6, text: "middle line" }, { start: 6, end: 9, text: "goodbye" }] };
      }
      if (msg.type === "TRANSLATE") return { ok: true, translations: msg.texts.map(() => "متن ترجمه‌شده") };
      return { ok: true };
    },
  });
  const win = env.win;
  win.document.querySelector("#movie_player").getPlayerResponse = () => ({
    videoDetails: { videoId: "abc123XYZ" },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: "en", baseUrl: "https://www.youtube.com/api/timedtext?v=abc123XYZ&lang=en" }] } },
  });
  const m = media(win.document.querySelector("video"), { duration: 60, currentTime: 3.5 });
  env.run("content.js");
  await sleep(1200);
  m.s.currentTime = 4;
  await sleep(500);
  const fa = win.document.querySelector("#ytfarsi-overlay .ytfarsi-fa");
  const text = fa ? fa.textContent.trim() : "";
  env.done();
  assert(!/middle line|hello|goodbye/i.test(text), `source text leaked into the Persian line: "${text}"`);
  assert(text.includes("متن ترجمه"), `missing line was not translated (overlay="${text}")`);
});

// 15. Live-CC fallback: a line replaced before it "settles" must still be
//     translated instead of being dropped.
test("captions: quickly replaced live line is still translated", async () => {
  const asked = [];
  const html = PLAYER_HTML({}).replace(
    '<div class="ytp-caption-window-container"></div>',
    '<div class="ytp-caption-window-container"><span class="ytp-caption-segment" id="cc"></span></div>'
  );
  const env = makeDom({
    html,
    sync: { translateSubs: true },
    sendMessage(msg) {
      if (msg.type === "FETCH_TIMEDTEXT") return { ok: false, cues: [] };
      if (msg.type === "TRANSLATE") { asked.push(...msg.texts); return { ok: true, translations: msg.texts.map((t) => "fa:" + t) }; }
      return { ok: true };
    },
  });
  const win = env.win;
  win.document.querySelector("#movie_player").getPlayerResponse = () => ({
    videoDetails: { videoId: "abc123XYZ" },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: "en", baseUrl: "https://www.youtube.com/api/timedtext?v=abc123XYZ&lang=en" }] } },
  });
  media(win.document.querySelector("video"), { duration: 600, currentTime: 1 });
  env.run("content.js");
  await sleep(900);
  const cc = win.document.getElementById("cc");
  cc.textContent = "hello";
  await sleep(220);
  cc.textContent = "hello there";
  await sleep(220);
  cc.textContent = "goodbye now";
  await sleep(900);
  const fa = win.document.querySelector("#ytfarsi-overlay .ytfarsi-fa");
  const shown = fa ? fa.textContent.trim() : "";
  env.done();
  assert(asked.includes("hello there"), `superseded line was dropped (asked: ${JSON.stringify(asked)})`);
  assert(!/^(hello|goodbye)/.test(shown), `overlay kept the source language: "${shown}"`);
});

await runAll();
