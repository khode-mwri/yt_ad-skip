(() => {
  const DEFAULT_MODEL = "gemini-4-live-translate";
  const WS_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

  let ws = null;
  let stream = null;
  let proc = null;
  let srcNode = null;
  let monitor = null;
  let inCtx = null;
  let outCtx = null;
  let nextPlay = 0;
  let paused = false;
  let ready = false;

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "OFFSCREEN_START") start(msg).catch((e) => status("خطا: " + e.message));
    if (msg?.type === "OFFSCREEN_STOP") stop();
    if (msg?.type === "OFFSCREEN_PAUSE") paused = true;
    if (msg?.type === "OFFSCREEN_RESUME") paused = false;
  });

  function status(text) {
    chrome.runtime.sendMessage({ type: "DUB_STATUS", text }).catch(() => {});
  }

  function b64ToU8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function u8ToB64(u8) {
    let s = "";
    const step = 0x8000;
    for (let i = 0; i < u8.length; i += step) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    }
    return btoa(s);
  }

  function resampleMono16k(float32, fromRate) {
    if (!float32.length) return new Int16Array(0);
    const ratio = fromRate / 16000;
    const len = Math.max(1, Math.floor(float32.length / ratio));
    const out = new Int16Array(len);
    for (let i = 0; i < len; i++) {
      const x = i * ratio;
      const i0 = Math.floor(x);
      const i1 = Math.min(float32.length - 1, i0 + 1);
      const f = x - i0;
      let s = float32[i0] * (1 - f) + float32[i1] * f;
      if (s > 1) s = 1;
      if (s < -1) s = -1;
      out[i] = s < 0 ? s * 32768 : s * 32767;
    }
    return out;
  }

  function playPcm24(u8) {
    if (!u8 || u8.length < 4) return;
    // Int16Array needs an even byte offset; slice() when the view is unaligned.
    const bytes = u8.byteOffset % 2 === 0 ? u8 : u8.slice();
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    if (!outCtx) outCtx = new AudioContext({ sampleRate: 24000 });
    const buf = outCtx.createBuffer(1, samples.length, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < samples.length; i++) ch[i] = samples[i] / 32768;
    const node = outCtx.createBufferSource();
    node.buffer = buf;
    node.connect(outCtx.destination);
    const now = outCtx.currentTime;
    if (nextPlay < now) nextPlay = now;
    node.start(nextPlay);
    nextPlay += buf.duration;
  }

  async function start({ streamId, apiKey, model }) {
    stop();
    if (!apiKey) {
      status("کلید Gemini را در پاپ‌آپ بگذار");
      return;
    }
    const liveModel = "models/" + String(model || DEFAULT_MODEL).trim().replace(/^models\//, "");
    status("گرفتن صدای تب…");
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: streamId
        }
      },
      video: false
    });
    inCtx = new AudioContext();
    srcNode = inCtx.createMediaStreamSource(stream);
    // Chrome stops playing captured tab audio to the user, so monitor it back
    // quietly. Without this the video goes silent as soon as dub is enabled.
    monitor = inCtx.createGain();
    monitor.gain.value = 0.22;
    srcNode.connect(monitor);
    monitor.connect(inCtx.destination);

    // A ScriptProcessorNode only runs when its graph reaches the destination.
    // Without the silent sink below, onaudioprocess never fires and no audio is
    // ever sent to Gemini.
    proc = inCtx.createScriptProcessor(4096, 1, 1);
    srcNode.connect(proc);
    const sink = inCtx.createGain();
    sink.gain.value = 0;
    proc.connect(sink);
    sink.connect(inCtx.destination);

    status("وصل به Gemini Live (" + liveModel.replace(/^models\//, "") + ")…");
    ws = new WebSocket(WS_BASE + "?key=" + encodeURIComponent(apiKey));
    ws.binaryType = "arraybuffer";
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error("websocket"));
    });
    ws.send(JSON.stringify({
      setup: {
        model: liveModel,
        generationConfig: {
          responseModalities: ["AUDIO"],
          // The API rejects a setup that nests the transcription configs inside
          // generationConfig; they are siblings of it. translationConfig, on the
          // other hand, belongs to generationConfig.
          translationConfig: { targetLanguageCode: "fa", echoTargetLanguage: true }
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {}
      }
    }));

    let setupTimer = setTimeout(() => {
      if (ready) return;
      status("Gemini جواب نداد — مدل یا کلید را چک کن");
      try { ws && ws.close(); } catch (_) {}
    }, 9000);
    ws.onmessage = async (ev) => {
      let data = ev.data;
      if (typeof data !== "string") {
        try { data = data instanceof Blob ? await data.text() : new TextDecoder().decode(data); }
        catch (_) { return; }
      }
      let msg;
      try { msg = JSON.parse(data); } catch (_) { return; }
      if (msg.error) {
        clearTimeout(setupTimer);
        status("Gemini: " + (msg.error.message || msg.error.status || "خطای نامشخص"));
        try { ws && ws.close(); } catch (_) {}
        return;
      }
      if (msg.setupComplete) {
        clearTimeout(setupTimer);
        ready = true;
        status("دوبله زنده روشن است");
      }
      const sc = msg.serverContent || {};
      const parts = sc.modelTurn?.parts || [];
      parts.forEach((p) => {
        const inline = p.inlineData || p.inline_data;
        if (inline?.data) playPcm24(b64ToU8(inline.data));
      });
      const outT = sc.outputTranscription?.text || sc.output_transcription?.text;
      const inT = sc.inputTranscription?.text || sc.input_transcription?.text;
      if (outT) chrome.runtime.sendMessage({ type: "DUB_TEXT", original: inT || "", fa: outT }).catch(() => {});
      else if (inT) chrome.runtime.sendMessage({ type: "DUB_TEXT", original: inT, fa: "" }).catch(() => {});
    };
    ws.onclose = () => { ready = false; status("اتصال دوبله قطع شد"); };

    proc.onaudioprocess = (e) => {
      if (!ready || paused || !ws || ws.readyState !== 1) return;
      const input = e.inputBuffer.getChannelData(0);
      const pcm = resampleMono16k(input, e.inputBuffer.sampleRate || inCtx.sampleRate);
      if (!pcm.length) return;
      const bytes = new Uint8Array(pcm.buffer);
      ws.send(JSON.stringify({
        realtimeInput: {
          audio: { mimeType: "audio/pcm;rate=16000", data: u8ToB64(bytes) }
        }
      }));
    };
  }

  function stop() {
    ready = false;
    paused = false;
    try { ws && ws.close(); } catch (_) {}
    ws = null;
    try { proc && proc.disconnect(); } catch (_) {}
    try { srcNode && srcNode.disconnect(); } catch (_) {}
    try { monitor && monitor.disconnect(); } catch (_) {}
    try { stream && stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { inCtx && inCtx.close(); } catch (_) {}
    try { outCtx && outCtx.close(); } catch (_) {}
    proc = null; srcNode = null; monitor = null; stream = null; inCtx = null; outCtx = null; nextPlay = 0;
  }
})();
