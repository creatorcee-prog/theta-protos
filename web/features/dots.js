/* dots: Theta's dots, one engine for the whole app (the "Living Dots" design).
 * - The breath: every dot takes the same 5.5 s breath (breath(t)), so the app changes as one.
 * - dot(): one dot in the shape picked in Settings (ThetaOrb.dotPath); orb(): a small globe of dots for places too
 *   small for a full ThetaOrb (the typing bubble, the agents around Home's globe, workers).
 * - widget(canvas, draw): a canvas drawn by the shared loop. One loop for everything: 30 fps while only breathing,
 *   full rate while dots fly, paused while the page is hidden, and drawn once, still, with Reduce Motion.
 * - Moments, on ONE fixed overlay canvas (pointer-events none, screen blend, sized to the visual viewport):
 *   fly(from, to), absorb(el), emitTo(el), fold(el, point), unfold(point, el), burst(from, el). Each returns a
 *   promise that resolves when the dots have landed; with Reduce Motion nothing flies and it resolves at once.
 * - Receipts: "done becomes a dot". receipt({text, undo}) is the one-line receipt (a glowing dot in Theta's color,
 *   what happened, and Undo only when the action has a way back); foldCard(card, opts) folds a finished card into one
 *   and keeps the card to open again with a tap. Words never wait for dots: a receipt's text is readable at once.
 * Coordinates are CSS pixels in the viewport (getBoundingClientRect). DOM nodes only, never innerHTML. */
(() => {
  "use strict";
  const T = window.Theta;
  const TAU = Math.PI * 2, HDR = window.ThetaHDR || null;
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const still = () => RM.matches;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const ease = x => { x = clamp(x); return x < .5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2; };
  const easeOut = x => 1 - (1 - clamp(x)) ** 3;
  const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
  const breath = t => .5 + .5 * Math.sin(t * TAU / 5.5 - Math.PI / 2);
  const now = () => performance.now() / 1000;
  function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const col = (h, s, l, a) => HDR ? HDR.hsla(h, s, l, a) : `hsla(${((h % 360) + 360) % 360},${s}%,${l}%,${clamp(a)})`;
  const hue = () => (window.ThetaOrb && ThetaOrb.look && ThetaOrb.look.hue) || 195;
  // a hex color (an agent's) -> its hue
  function hexHue(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "")); if (!m) return hue();
    const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < .08) return 210;
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360;
  }
  // ---- ONE shared dot language (dot-unification, PR #11 follow-up) -------------------------
  // Home's grid, the monthly dot-density and the 24 h dial all draw from this one palette and
  // this one glowing-dot painter, so a cyan dot means the same thing everywhere. The colors are
  // the design board's: cyan / violet / mint — no orange anywhere any more.
  const DOT_COLORS = {cyan: "#4fd3ff", violet: "#b18cff", mint: "#3fe6a8"};
  const DOT_ORDER = ["cyan", "violet", "mint"];
  const dotColor = name => DOT_COLORS[name] || DOT_COLORS.cyan;
  // one glowing dot: a solid core with a soft halo in the same color (drawn "lighter", so dots
  // over black bloom the way the board's do). Canvas arcs, not dot(): the matrix stays round
  // dots whatever dot shape Settings picks for the globes.
  function glowDot(g, x, y, r, color, alpha = 1) {
    g.save(); g.globalCompositeOperation = "lighter";
    g.shadowColor = color; g.shadowBlur = Math.max(4, r * 3);
    g.fillStyle = color; g.globalAlpha = clamp(alpha);
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    g.restore();
  }
  // the flat dot-matrix grid from the design board: 11 x 7 round dots on pure black, denser and
  // brighter toward the center, dim toward the edges, all breathing on the shared 5.5 s breath.
  // Living Dots: the breath is a slow radial wave (phase grows with distance from the center) with
  // a small per-dot phase jitter, so the field shimmers organically in luminance instead of
  // pulsing as one flat sheet. It also reacts, subtly and center-weighted: typing in Ask Theta...
  // (fieldPulse, once per keystroke) sends a gentle brightening ripple toward the center that
  // decays over ~3 s, and while voice input is held (fieldVoice(true)) the center glows
  // steadily. Both are skipped with Reduce Motion (still() draws one fixed frame).
  const fieldReact = {typeAt: -1e9, voice: false};
  const fieldPulse = () => { fieldReact.typeAt = now(); };
  const fieldVoice = v => { fieldReact.voice = !!v; };
  function gridField(g, W, H, t, o = {}) {
    const cols = o.cols || 11, rows = o.rows || 7, hc = o.hue ?? 195;
    const padX = 10, padY = 8, sx = (W - padX * 2) / (cols - 1), sy = (H - padY * 2) / (rows - 1);
    // reaction strength this frame (0 when still): typing ripple decays, voice is a held glow
    let react = 0;
    if (!still()) {
      const sinceType = t - fieldReact.typeAt;
      const typing = sinceType >= 0 && sinceType < 3 ? Math.exp(-sinceType * 1.15) : 0;
      const voice = fieldReact.voice ? .55 + .15 * Math.sin(t * 2) : 0;
      react = Math.min(1, typing + voice);
    }
    g.save(); g.globalCompositeOperation = "lighter";
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const x = padX + i * sx, y = padY + j * sy;
      const dx = (x - W / 2) / (W / 2), dy = (y - H / 2) / (H / 2), d = Math.min(1, Math.hypot(dx, dy));
      const near = 1 - d, b = breath(t - d * 1.4 - .35 * Math.sin(i * 1.7 + j * 2.3));
      const shim = .5 + .5 * Math.sin(t * .7 + i * 1.3 - j * 1.1);  // slow luminance shimmer
      // the pulse (owner, Dec 2): a ripple runs out from the center every 2.75 s, half the breath
      const pl = still() ? 0 : Math.pow(.5 + .5 * Math.sin(t * TAU / 2.75 - d * 3.2), 3);
      const r = 1.5 + 1.7 * near + .5 * b * near + react * .9 * near + .9 * pl * (.35 + near);
      const a = .16 + .74 * Math.pow(near, 1.5) + .1 * b * near + .06 * shim * near + react * .28 * near + .22 * pl * (.3 + near);
      // center dots read almost white-cyan, edge dots dim cyan — all the same hue family
      g.fillStyle = near > .72 ? col(hc, 95, 88, a) : col(hc, 92, 66, a);
      g.shadowColor = col(hc, 95, 65, 1); g.shadowBlur = 3 + 7 * near;
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    g.restore();
  }
  function dot(g, x, y, r, rot) {
    if (window.ThetaOrb && ThetaOrb.dotPath) ThetaOrb.dotPath(g, x, y, r, rot || 0); else { g.beginPath(); g.arc(x, y, r, 0, TAU); }
    if (window.ThetaOrb && ThetaOrb.shape === "glow") {  // Home's dot: its own color as a soft halo
      g.shadowColor = g.fillStyle; g.shadowBlur = Math.max(3, r * 3); g.fill(); g.shadowBlur = 0; return;
    }
    if (window.ThetaOrb && (ThetaOrb.shape === "node" || ThetaOrb.shape === "mote")) {  // Nodes: a point of light with a glow in the next color along
      g.shadowColor = typeof g.fillStyle === "string" && /hsla?\(/.test(g.fillStyle) ? g.fillStyle.replace(/hsla?\(\s*([\d.]+)/, (m, h) => m.replace(h, String(+h + 60))) : g.fillStyle;
      g.shadowBlur = Math.max(4, r * (ThetaOrb.shape === "mote" ? 9 : 5)); g.fill(); g.shadowBlur = 0; return;
    }
    g.fill();
  }
  // ---- a small globe: a Fibonacci sphere of dots, depth sorted, breathing with the clock (from the design's orb())
  const SPH = {};
  function sphere(n) { if (SPH[n]) return SPH[n]; const a = []; for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + .5) / n, q = Math.sqrt(1 - y * y), th = i * 2.39996; a.push([Math.cos(th) * q, y, Math.sin(th) * q]); } return SPH[n] = a; }
  function orb(g, cx, cy, R, t, o = {}) {
    // Gen 10: the small globes are archived; the matrix (matrix.js) draws in their place
    if (window.ThetaMatrix && ThetaMatrix.ON) { ThetaMatrix.mini(g, cx, cy, R * 1.25, t, {state: o.state, hue: o.hue ?? hue(), alpha: o.alpha,
      rings: o.pulse ? [{age: .45 * (1 - o.pulse)}] : []}); return; }
    const st = o.state || "idle", h = o.hue ?? hue(), br = breath(t), pulse = o.pulse || 0, a0 = o.alpha ?? 1;
    const Rr = R * (1 + .05 * br + .22 * pulse), spin = t * (st === "thinking" ? 1.2 : .22), cs = Math.cos(spin), sn = Math.sin(spin), ct = Math.cos(.38), stl = Math.sin(.38);
    g.save(); g.globalCompositeOperation = "lighter";
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, Rr * 2.4);
    gr.addColorStop(0, col(h, 90, 60, (.14 + .08 * br + .3 * pulse) * a0)); gr.addColorStop(1, col(h, 90, 60, 0));
    g.fillStyle = gr; g.fillRect(cx - Rr * 2.4, cy - Rr * 2.4, Rr * 4.8, Rr * 4.8);
    const pts = [];
    for (const [x, y, z] of sphere(o.n || 60)) { const X = x * cs + z * sn, Z0 = -x * sn + z * cs, Y = y * ct - Z0 * stl, Z = y * stl + Z0 * ct; pts.push([X, Y, Z]); }
    pts.sort((a, b) => a[2] - b[2]);
    for (const [X, Y, Z] of pts) { const d = (Z + 1) / 2; g.fillStyle = col(h + d * 14, 88, 52 + 26 * d, (.12 + .88 * d * (.78 + .22 * br)) * a0); dot(g, cx + X * Rr, cy + Y * Rr, (o.size || 1) * (.45 + .8 * d), X * 2); }
    g.restore();
  }

  // ---------------------------------------------------------------- the loop
  const widgets = new Set(), flights = [];
  let raf = 0, last = 0, overlay = null, og = null;
  const dprOf = () => Math.min(3, devicePixelRatio || 1);
  const ctxOf = cv => (HDR && HDR.ctx ? HDR.ctx(cv) : cv.getContext("2d"));
  function schedule() { if (!raf && document.visibilityState !== "hidden" && !still() && (flights.length || widgets.size)) raf = requestAnimationFrame(frame); }
  function frame(ms) {
    raf = 0;
    if (!flights.length && ms - last < 32) { schedule(); return; }  // 30 fps while only breathing
    last = ms; const t = ms / 1000;
    if (overlay) drawOverlay(t);
    for (const w of widgets) w.draw(t);
    schedule();
  }
  document.addEventListener("visibilitychange", schedule);
  RM.addEventListener && RM.addEventListener("change", () => { for (const w of widgets) w.draw(6.2, true); schedule(); });
  class Widget {
    constructor(cv, fn, o) { this.cv = cv; this.fn = fn; this.o = o || {}; this.g = ctxOf(cv); widgets.add(this); requestAnimationFrame(() => this.draw(still() ? 6.2 : now(), true)); schedule();
      // drawn again when its size changes: a canvas made while its page was hidden (0 x 0) gets its picture once it
      // shows, which matters with Reduce Motion, where nothing redraws it on the next frame
      if (window.ResizeObserver) { this.ro = new ResizeObserver(() => this.draw(still() ? 6.2 : now(), true)); this.ro.observe(cv); } }
    draw(t, force) {
      const cv = this.cv;
      if (!cv.isConnected) { if (this.seen) this.destroy(); return; }
      this.seen = true;
      const r = cv.getBoundingClientRect();
      if (!r.width || !r.height || (!force && (r.bottom < -40 || r.top > innerHeight + 40))) return;
      const k = dprOf(), W = Math.round(r.width * k), H = Math.round(r.height * k);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      const g = this.g; g.setTransform(k, 0, 0, k, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; g.clearRect(0, 0, r.width, r.height);
      try { this.fn(g, still() ? 6.2 : t, r.width, r.height, r); } catch (e) { console.error(e); this.destroy(); }
    }
    kick() { this.draw(still() ? 6.2 : now(), true); schedule(); }
    destroy() { widgets.delete(this); if (this.ro) this.ro.disconnect(); }
  }
  const widget = (cv, fn, o) => new Widget(cv, fn, o);

  // ---------------------------------------------------------------- the overlay, for flying dots
  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement("canvas"); overlay.className = "dots-overlay"; overlay.setAttribute("aria-hidden", "true");
    overlay.style.cssText = "position:fixed;left:0;top:0;pointer-events:none;z-index:60;mix-blend-mode:screen";
    document.body.append(overlay); og = ctxOf(overlay); fitOverlay();
  }
  function fitOverlay() {
    if (!overlay) return;
    const vv = window.visualViewport, w = vv ? vv.width : innerWidth, h = vv ? vv.height : innerHeight, k = dprOf();
    overlay.style.width = w + "px"; overlay.style.height = h + "px";
    overlay.style.transform = vv ? `translate(${vv.offsetLeft}px, ${vv.offsetTop}px)` : "";
    overlay.width = Math.round(w * k); overlay.height = Math.round(h * k); overlay._ox = vv ? vv.offsetLeft : 0; overlay._oy = vv ? vv.offsetTop : 0;
  }
  if (window.visualViewport) { visualViewport.addEventListener("resize", fitOverlay); visualViewport.addEventListener("scroll", fitOverlay); }
  addEventListener("resize", fitOverlay);
  function drawOverlay(t) {
    const k = dprOf(), g = og; g.setTransform(k, 0, 0, k, -overlay._ox * k, -overlay._oy * k);
    g.clearRect(overlay._ox, overlay._oy, overlay.width / k, overlay.height / k);
    g.globalCompositeOperation = "lighter";
    for (let i = flights.length - 1; i >= 0; i--) {
      const f = flights[i], lt = t - f.t0;
      let alive = false;
      for (const p of f.pts) {
        if (lt < p.t0) { alive = true; continue; }
        const u = (f.ease || ease)((lt - p.t0) / p.dur), v = 1 - u, af = lt - p.t0 - p.dur;
        const a = (af > 0 ? 1 - clamp(af / .3) : clamp((lt - p.t0) / .08)) * (f.alpha ?? .9);
        if (a <= 0) continue; alive = true;
        const x = v * v * p.x0 + 2 * v * u * p.cx + u * u * p.x1, y = v * v * p.y0 + 2 * v * u * p.cy + u * u * p.y1;
        const h = f.hueTo == null ? f.hue : f.hue + (f.hueTo - f.hue) * u;
        g.fillStyle = col(h, 85, f.light || 70, a); dot(g, x, y, (f.size || 1.3) * (1 + .3 * Math.sin(u * Math.PI)), p.s * 6);
      }
      if (!f.landed && lt > f.landAt) { f.landed = true; f.resolve(); }
      if (!alive) { flights.splice(i, 1); if (!f.landed) f.resolve(); }
    }
    if (!flights.length) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, overlay.width, overlay.height); }
  }

  // ---------------------------------------------------------------- where dots come from and go to
  const rectOf = x => x && x.getBoundingClientRect ? x.getBoundingClientRect() : x;
  const centerOf = r => ({x: r.left + r.width / 2, y: r.top + r.height / 2});
  function headPoint() { const h = document.getElementById("head-orb"); const r = h && h.getBoundingClientRect(); return r && r.width ? centerOf(r) : {x: innerWidth / 2, y: 40}; }
  // points spread over a rect: a jittered grid, with some on the edge so a card's outline is traced
  function rectPoints(r, n, seed = 7) {
    const R = rng(seed), out = [], top = Math.max(r.top, -20), bot = Math.min(r.bottom, innerHeight + 20), h = Math.max(1, bot - top), w = Math.max(1, r.width);
    const edge = Math.round(n * .35), cols = Math.max(1, Math.round(Math.sqrt((n - edge) * w / h)));
    for (let i = 0; i < n - edge; i++) out.push({x: r.left + ((i % cols) + R()) / cols * w, y: top + R() * h});
    for (let i = 0; i < edge; i++) { const s = R() * 2 * (w + h); let x, y; if (s < w) { x = r.left + s; y = top; } else if (s < w + h) { x = r.left + w; y = top + s - w; } else if (s < 2 * w + h) { x = r.left + 2 * w + h - s; y = bot; } else { x = r.left; y = top + 2 * (w + h) - s; } out.push({x, y}); }
    return out;
  }
  // points on an element's lines of text (so dots land on the words)
  function textPoints(elm, n, seed = 3) {
    const R = rng(seed), rg = document.createRange(); rg.selectNodeContents(elm);
    const lines = [...rg.getClientRects()].filter(r => r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < innerHeight).slice(0, 12);
    if (!lines.length) return rectPoints(elm.getBoundingClientRect(), n, seed);
    const total = lines.reduce((s, r) => s + r.width, 0), out = [];
    for (let i = 0; i < n; i++) { let k = R() * total, j = 0; while (j < lines.length - 1 && k > lines[j].width) { k -= lines[j].width; j++; } const r = lines[j]; out.push({x: r.left + k, y: r.top + r.height * (.3 + .4 * R())}); }
    return out;
  }
  // points in a narrow band straddling a bubble's leading edge (the left edge for an assistant bubble, the
  // right edge for one of yours), spread down its height: dots land on the bubble's edge, never on its words
  function edgePoints(elm, n, seed = 5) {
    const R = rng(seed), r = elm.getBoundingClientRect(), out = [];
    const left = !elm.classList.contains("u"), lead = left ? r.left : r.right;
    const top = Math.max(r.top, -20), bot = Math.min(r.bottom, innerHeight + 20), h = Math.max(1, bot - top);
    for (let i = 0; i < n; i++) out.push({x: lead + (left ? 1 : -1) * (R() * 10 - 6), y: top + R() * h});
    return out;
  }
  function pointsOf(x, n, o, seed) {
    if (Array.isArray(x)) return x.length ? Array.from({length: n}, (_, i) => x[i % x.length]) : [];
    if (x && typeof x.x === "number" && x.width == null) return Array.from({length: n}, () => ({x: x.x, y: x.y}));
    if (x && x.nodeType === 1 && o && o.edge) return edgePoints(x, n, seed);
    if (x && x.nodeType === 1 && o && o.text) return textPoints(x, n, seed);
    const r = rectOf(x); return r && r.width ? rectPoints(r, n, seed) : [];
  }
  // dots fly from one place to another: a quadratic arc with a sideways bow (the design's fly() and at())
  function fly(from, to, o = {}) {
    if (still() || document.visibilityState === "hidden") return Promise.resolve();
    const n = o.n || 90, R = rng(o.seed || 11), A = pointsOf(from, n, o.fromText ? {text: true} : null, 5), B = pointsOf(to, n, o.toText ? {text: true} : o.edge ? {edge: true} : null, 9);
    if (!A.length || !B.length) return Promise.resolve();
    const dur = o.dur || .6, spread = o.spread ?? .25, arc = o.arc ?? 30;
    const pts = A.map((a, i) => { const b = B[i % B.length], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, k = (R() - .5) * 2 * arc;
      return {x0: a.x, y0: a.y, x1: b.x, y1: b.y, cx: (a.x + b.x) / 2 - dy / len * k, cy: (a.y + b.y) / 2 + dx / len * k, t0: R() * spread, dur: dur * (.85 + .3 * R()), s: R()}; });
    ensureOverlay(); fitOverlay();
    return new Promise(resolve => {
      flights.push({pts, t0: now(), hue: o.hue ?? hue(), hueTo: o.hueTo, light: o.light, size: o.size, alpha: o.alpha, ease: o.ease, landAt: spread + dur, resolve});
      schedule();
    });
  }
  const absorb = (elm, o) => fly(elm, headPoint(), Object.assign({arc: 60, dur: .7}, o));
  const emitTo = (elm, o) => fly(headPoint(), elm, Object.assign({arc: 60, dur: .75}, o));
  const fold = (elm, to, o) => fly(elm, to, Object.assign({dur: .55, arc: 20, n: 120}, o));
  const unfold = (from, elm, o) => fly(from, elm, Object.assign({dur: .55, arc: 24, n: 110, spread: .15}, o));
  // the typing globes burst into dots that land on a reply bubble's leading edge while it fades in. Only a
  // .msg bubble ever gets one: an ask card, a receipt or an undo card is not a bubble, so the burst never
  // targets one, and the dots never land on legible text (they used to sample the bubble's text lines, which
  // speckled streaming words and card text). Anything else resolves at once, with nothing flown.
  const burst = (from, elm, o) => {
    const msg = elm && elm.nodeType === 1 ? (elm.classList.contains("msg") ? elm : elm.querySelector(".msg")) : null;
    if (!msg || msg.closest(".card, .cards-ask, .dr, .dr-wrap, .dr-uc")) return Promise.resolve();
    return fly(from, msg, Object.assign({dur: .42, arc: 26, n: 110, spread: .08, edge: true, ease: easeOut, size: 1.1}, o));
  };

  // ---------------------------------------------------------------- receipts: done becomes a dot
  const css = document.createElement("style");
  css.textContent = `
.dr { display: flex; align-items: center; gap: 9px; min-height: 30px; padding: 0 4px 0 9px; margin: -1px 0 0; font-size: var(--fs-sm); color: #cfcfd4;
  text-align: left; max-width: 100%; align-self: flex-start; animation: drIn .3s ease both; }
.dr-tap { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 30px; text-align: left; color: inherit; }
.dr-tap > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dr-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--accent);
  box-shadow: 0 0 7px 2px color-mix(in srgb, var(--accent) 45%, transparent); animation: drBreath 5.5s ease-in-out infinite; }
.dr.land .dr-dot { animation: drLand .5s ease, drBreath 5.5s ease-in-out infinite .5s; }
.dr-undo { flex: none; color: var(--im-blue, #0a84ff); font-weight: 500; min-height: 30px; padding: 0 6px; }
.dr-wrap { display: flex; flex-direction: column; gap: 8px; align-self: stretch; min-width: 0; }
.dr-wrap.card { background: none; width: auto; border-radius: 0; overflow: visible; }
.dr-wrap > .card { align-self: flex-start; }
.dr-uc { align-self: flex-start; width: min(100%, 300px); background: var(--im-gray, #262629); border-radius: 18px; padding: 12px 14px; display: grid; gap: 6px; font-size: var(--fs-sm); animation: drIn .3s ease both; }
.dr-uc small { font-size: var(--fs-2xs); font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); }
.dr-uc .dr-why { color: var(--bad-text); }
@keyframes drIn { from { opacity: 0; } to { opacity: 1; } }
@keyframes drBreath { 0%, 100% { transform: scale(.85); opacity: .8; } 50% { transform: scale(1.1); opacity: 1; } }
@keyframes drLand { 0% { transform: scale(1); } 40% { transform: scale(1.8); } 100% { transform: scale(1); } }
@media (prefers-reduced-motion: reduce) { .dr, .dr-dot, .dr.land .dr-dot, .dr-uc { animation: none; } }
`;
  document.head.append(css);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const syncBreath = d => { d.style.animationDelay = `${-(now() % 5.5).toFixed(2)}s`; };  // every dot on the same breath
  // one line: a dot, what happened, and Undo when there's a way back. undo: {run: async () => text, what, label}
  function receipt(o) {
    const r = el("div", "dr"); r.setAttribute("role", "status");
    const tap = el(o.onTap ? "button" : "div", "dr-tap"), d = el("i", "dr-dot"), t = el("span", null, o.text || "Done");
    syncBreath(d); tap.append(d, t); if (o.onTap) { tap.type = "button"; tap.setAttribute("aria-label", (o.text || "Done") + ". Show what this was"); tap.addEventListener("click", o.onTap); }
    r.append(tap);
    if (o.undo && typeof o.undo.run === "function") {
      const u = el("button", "dr-undo", o.undo.label || "Undo"); u.type = "button"; u.setAttribute("aria-label", "Undo: " + (o.text || ""));
      u.addEventListener("click", () => runUndo(r, o)); r.append(u);
    }
    r._dot = d; return r;
  }
  const dotPoint = r => { const d = r._dot || r.querySelector(".dr-dot"); const b = d && d.getBoundingClientRect(); return b && b.width ? centerOf(b) : centerOf(r.getBoundingClientRect()); };
  const landed = r => { r.classList.remove("land"); void r.offsetWidth; r.classList.add("land"); };
  // a receipt that keeps the card it came from (hidden), to open again with a tap
  function receiptWrap(card, o) {
    const wrap = el("div", "dr-wrap"); card.classList.add("card"); card.hidden = true;
    const rc = receipt(Object.assign({}, o, {onTap: () => toggle(wrap)}));
    wrap.append(rc, card); wrap._card = card; wrap._r = rc; return wrap;
  }
  async function toggle(wrap) {
    const card = wrap._card, rc = wrap._r; if (!card || wrap._busy) return;
    wrap._busy = true;
    if (card.hidden) { const from = dotPoint(rc); card.hidden = false; await unfold(from, card); }
    else { const r = card.getBoundingClientRect(); card.hidden = true; await fold(r, dotPoint(rc)); landed(rc); }
    wrap._busy = false;
  }
  // a finished card folds into one dot and a receipt; the receipt's words show at once
  function foldCard(card, o) {
    if (!card || !card.isConnected) return null;
    const r = card.getBoundingClientRect(), framed = card.classList.contains("card"), spot = el("i");
    // o.after: the receipt goes under that element (a draft framed inside Theta's bubble folds out under the bubble)
    if (o.after && o.after !== card && o.after.contains(card)) { o.after.after(spot); card.remove(); } else card.replaceWith(spot);
    const wrap = receiptWrap(card, o); if (framed) wrap.classList.add("card");
    spot.replaceWith(wrap);
    fold(r, dotPoint(wrap._r)).then(() => landed(wrap._r));
    return wrap;
  }
  // a row (or any element) turns into a receipt line in its place
  function foldInto(node, o) {
    if (!node || !node.isConnected) return null;
    const r = node.getBoundingClientRect(), rc = receipt(o); node.replaceWith(rc);
    fold(r, dotPoint(rc), {n: 70}).then(() => landed(rc));
    return rc;
  }
  // Undo unfolds: the dot opens into a small card that says what's being put back, then folds into a new receipt
  async function runUndo(r, o) {
    const u = o.undo, card = el("div", "dr-uc"), line = el("span", null, u.what || o.text);
    card.append(el("small", null, u.head || "Putting it back"), line);
    r.after(card); r.querySelectorAll("button").forEach(b => { b.disabled = true; }); r.style.opacity = ".4";
    await unfold(dotPoint(r), card);
    let text;
    try { text = await u.run(); }
    catch (e) {
      card.append(el("span", "dr-why", (e && e.message) || "That didn't go back. Try again.")); r.style.opacity = ""; r.querySelectorAll("button").forEach(b => { b.disabled = false; });
      setTimeout(() => card.remove(), 3200); return;
    }
    const nr = receipt({text: text || "Undone"}); card.replaceWith(nr); r.remove();
    fold(rectOf(nr), dotPoint(nr), {n: 60}).then(() => landed(nr));
  }

  window.ThetaDots = {TAU, clamp, ease, easeOut, bump, breath, rng, col, hue, hexHue, dot, orb, sphere, widget, still,
    DOT_COLORS, DOT_ORDER, dotColor, glowDot, gridField, fieldPulse, fieldVoice,
    fly, absorb, emitTo, fold, unfold, burst, headPoint, rectPoints, textPoints, edgePoints, centerOf,
    receipt, receiptWrap, foldCard, foldInto, landed, dotPoint};
  if (T) T.dots = window.ThetaDots;
})();
