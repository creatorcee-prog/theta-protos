/* voicenote: Theta's voice messages in the chat (server/voicenote.py). The tool tells the model to put [voice:<id>] in
 * its reply; this swaps the marker for an iMessage-style voice bubble: play/pause, the waveform drawn as Theta's dots
 * (columns of dots, lit in Theta's color as it plays), the time, then "Show transcript" and Save under it.
 * The audio is fetched once and played from a blob (Safari plays blobs without range requests). While it plays the
 * header globe speaks. DOM nodes only, never innerHTML. Uses window.Theta (app.js). */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const MARK = /\[voice:([0-9a-f]{32})\]/g;
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const style = document.createElement("style");
  style.textContent = `
.vn { display: flex; flex-direction: column; gap: 6px; margin: 4px 0; width: 236px; max-width: 100%; }
.vn-b { display: flex; align-items: center; gap: 10px; padding: 8px 14px 8px 8px; border-radius: 22px; background: var(--im-gray, #262629); }
.vn-play { width: 36px; height: 36px; border-radius: 50%; border: 0; background: rgba(255,255,255,.12); color: #fff; display: grid; place-items: center; flex: none; }
.vn-play svg { width: 16px; height: 16px; fill: currentColor; }
.vn-wave { flex: 1; min-width: 0; height: 30px; display: block; }
.msg .vn-b { background: transparent; padding: 2px 0; }
.vn-time { font-size: var(--fs-xs); color: rgba(255,255,255,.75); font-variant-numeric: tabular-nums; min-width: 2.4em; text-align: right; }
.vn-row { display: flex; gap: 14px; padding-left: 6px; }
.vn-row button { border: 0; background: none; padding: 4px 0; color: var(--im-blue, #0a84ff); font: inherit; font-size: var(--fs-sm); font-weight: 500; }
.vn-text { font-size: var(--fs-sm); color: var(--text-2); padding: 0 6px; white-space: pre-wrap; }
.vn-gone { color: var(--muted); font-size: var(--fs-sm); }
`;
  document.head.append(style);
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const svg = d => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 16 16");
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", d); s.append(p); return s; };
  const PLAY = "M4 2.5v11l9.5-5.5z", PAUSE = "M3.5 2.5h3.2v11H3.5zM9.3 2.5h3.2v11H9.3z";
  const fmt = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  const hue = () => (window.ThetaOrb && ThetaOrb.look && ThetaOrb.look.hue) || 195;
  const dotPath = (g, x, y, r) => { g.beginPath(); if (window.ThetaOrb && ThetaOrb.dotPath) { try { ThetaOrb.dotPath(g, x, y, r); return; } catch (e) { /* plain */ } } g.arc(x, y, r, 0, 6.283); };
  let current = null;  // the note playing now (one at a time)

  function draw(cv, peaks, played, t) {
    const dpr = Math.min(2, devicePixelRatio || 1), w = cv.clientWidth || 150, h = cv.clientHeight || 30;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const n = peaks.length, step = w / n, mid = h / 2, H = hue();
    for (let i = 0; i < n; i++) {
      const x = step * (i + .5), lit = i / n < played, k = Math.max(1, Math.round(peaks[i] * 4));
      const pulse = lit && !RM.matches ? .15 * Math.sin(t * 6 - i * .5) : 0;
      g.fillStyle = lit ? `hsla(${H}, 85%, ${68 + 10 * pulse}%, 1)` : "rgba(255,255,255,.38)";
      for (let j = 0; j < k; j++) for (const s of j ? [-1, 1] : [0]) { dotPath(g, x, mid + s * j * 3.6, 1.25 + (lit ? pulse : 0)); g.fill(); }
    }
  }

  function bubble(id) {
    const box = el("div", "vn"), b = el("div", "vn-b"), play = el("button", "vn-play"), cv = el("canvas", "vn-wave"), time = el("span", "vn-time", "0:00");
    play.type = "button"; play.setAttribute("aria-label", "Play Theta's voice note"); play.append(svg(PLAY));
    cv.setAttribute("aria-hidden", "true"); b.append(play, cv, time);
    const row = el("div", "vn-row"), show = el("button", null, "Show transcript"), save = el("button", null, "Save"), words = el("div", "vn-text");
    show.type = save.type = "button"; words.hidden = true; row.append(show, save); box.append(b, row, words);
    const st = {peaks: new Array(48).fill(.3), secs: 0, audio: null, url: null, played: 0, raf: 0};
    const paint = () => draw(cv, st.peaks, st.played, performance.now() / 1000);
    requestAnimationFrame(paint);
    if (window.ResizeObserver) new ResizeObserver(() => paint()).observe(cv);  // drawn again once it's on screen at its real size
    if (T.state.demo) {  // no server in the demo: a made-up waveform, and it says so
      st.peaks = st.peaks.map((_, i) => .25 + .75 * Math.abs(Math.sin(i * .7) * Math.cos(i * .23))); st.secs = 6; time.textContent = fmt(6);
      words.textContent = "(a voice note's words would show here)"; requestAnimationFrame(paint);
    } else {
      T.api("/api/voice/" + id).then(m => {
        st.peaks = Array.isArray(m.peaks) && m.peaks.length ? m.peaks : st.peaks; st.secs = +m.secs || 0;
        time.textContent = fmt(st.secs); words.textContent = m.text || ""; requestAnimationFrame(paint);
      }).catch(() => { box.replaceWith(el("span", "vn-gone", "(the voice note isn't available)")); });
    }
    const tick = () => {
      if (!st.audio) return;
      st.played = st.audio.duration ? st.audio.currentTime / st.audio.duration : 0;
      time.textContent = fmt(st.audio.paused && !st.played ? st.secs : st.audio.currentTime);
      paint(); if (!st.audio.paused) st.raf = requestAnimationFrame(tick);
    };
    const setIcon = playing => { play.replaceChildren(svg(playing ? PAUSE : PLAY)); play.setAttribute("aria-label", playing ? "Pause" : "Play Theta's voice note"); };
    const speaking = on => { try { if (T.status) T.status(on ? "speaking" : "idle"); } catch (e) { /* optional */ } };
    async function blob() {
      const r = await fetch("/api/voice/" + id + ".wav", {credentials: "same-origin"});
      if (!r.ok) throw new Error("audio " + r.status);
      return r.blob();
    }
    play.addEventListener("click", async () => {
      if (T.state.demo) { T.toast("Demo mode: a voice note would play here."); return; }
      try {
        if (!st.audio) {
          st.url = URL.createObjectURL(await blob()); st.audio = new Audio(st.url);
          st.audio.addEventListener("ended", () => { st.played = 1; setIcon(false); speaking(false); paint(); setTimeout(() => { st.played = 0; time.textContent = fmt(st.secs); paint(); }, 600); });
          st.audio.addEventListener("pause", () => { setIcon(false); speaking(false); });
          st.audio.addEventListener("play", () => { setIcon(true); speaking(true); cancelAnimationFrame(st.raf); st.raf = requestAnimationFrame(tick); });
        }
        if (st.audio.paused) { if (current && current !== st.audio) current.pause(); current = st.audio; await st.audio.play(); }
        else st.audio.pause();
      } catch (e) { T.toast("Couldn't play it. Try again in a moment.", 3000); }
    });
    show.addEventListener("click", () => { words.hidden = !words.hidden; show.textContent = words.hidden ? "Show transcript" : "Hide transcript"; });
    save.addEventListener("click", async () => {
      if (T.state.demo) { T.toast("Demo mode: nothing to save."); return; }
      try {
        const file = new File([await blob()], `theta-voice-${id.slice(0, 8)}.wav`, {type: "audio/wav"});
        if (navigator.canShare && navigator.canShare({files: [file]})) { await navigator.share({files: [file]}); return; }
        const a = document.createElement("a"); a.href = "/api/voice/" + id + ".wav?dl=1"; a.download = file.name; document.body.append(a); a.click(); a.remove();
      } catch (e) { if (!e || e.name !== "AbortError") T.toast("Couldn't save it here.", 3000); }
    });
    return box;
  }

  function swap(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), hits = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\[voice:[0-9a-f]{32}\]/.test(n.nodeValue)) hits.push(n);
    for (const node of hits) {
      const text = node.nodeValue, frag = document.createDocumentFragment(); let last = 0;
      for (const m of text.matchAll(MARK)) {
        const before = text.slice(last, m.index); if (before.trim()) frag.append(document.createTextNode(before));
        frag.append(bubble(m[1])); last = m.index + m[0].length;
      }
      const after = text.slice(last); if (after.trim()) frag.append(document.createTextNode(after));
      node.replaceWith(frag);
    }
  }
  T.decorate((m, row, bubbleEl) => {
    if (!m || m.role !== "assistant" || !bubbleEl || !/\[voice:[0-9a-f]{32}\]/.test(m.text || "")) return;
    swap(bubbleEl);
  });
})();
