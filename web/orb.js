/* orb: ThetaOrb, the avatar on a canvas. Since Gen 10 (Dec 2) every avatar is the dot matrix (web/matrix.js); the
 * globes, Marble (orb8.js), Forms (orb9.js) and their dot shapes and openings are retired and kept in
 * docs/archive/avatars/. This keeps ThetaOrb's API so the app's callers don't change:
 *   ThetaOrb.mount(canvas, {color, radiusPx, maxDpr, ...}) -> {setState, pulse, ring, ack, done, opening, destroy, opt}
 *   ThetaOrb.look (the theme color's hue), setColor(c), and style/shape getters that now always say "matrix"/"glow".
 * One shared loop draws every mounted avatar: 30 frames a second at rest, full rate while something moves, nothing
 * while it's hidden or under an open sheet, one still frame with Reduce Motion. */
(() => {
  "use strict";
  const TAU = Math.PI * 2;
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
  const reduceQ = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : {matches: false};
  const HDR = window.ThetaHDR || null;

  // the theme color as a hue (white and greys read as a silver blue)
  function hexHue(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "")); if (!m) return null;
    const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    if (d < 0.08) return {hue: 210, sat: 8};
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return {hue: (h * 60 + 360) % 360, sat: 95};
  }
  const lookFor = c => { const h = hexHue(c) || {hue: 195, sat: 95}; return {hue: h.hue, sat: h.sat, light: 62}; };
  const LOOK = {hue: 195, sat: 95, light: 62};
  try { const c = localStorage.getItem("theta:accent"); if (c) Object.assign(LOOK, lookFor(c)); } catch (e) { /* no storage */ }

  const orbs = new Set();
  let raf = 0, lastLoop = 0;
  function loop(ms) {
    raf = 0;
    if (!document.hidden && ms - lastLoop >= 40) {
      lastLoop = ms;
      for (const o of orbs) o._frame(ms);
    }
    if (orbs.size) raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf && orbs.size) raf = requestAnimationFrame(loop); };

  class Orb {
    constructor(canvas, opt) {
      this.cv = canvas; this.g = HDR && HDR.ctx ? HDR.ctx(canvas) : canvas.getContext("2d");
      this.opt = Object.assign({maxDpr: 2}, opt || {});
      this.state = "idle"; this.level = 0; this.burst = 0; this.rings = []; this.open = null; this.fade = 1;
      this.clock = Math.random() * 20; this.last = 0; this.W = 0; this.H = 0; this.dpr = 1; this.visible = true;
      if (window.IntersectionObserver) { this.io = new IntersectionObserver(es => { this.visible = es[es.length - 1].isIntersecting; }); this.io.observe(canvas); }
      orbs.add(this); kick();
    }
    _L() { return this.opt.color ? (this._lk || (this._lk = lookFor(this.opt.color))) : LOOK; }
    setState(s) { if (s !== this.state) { this.state = s; this._restDrawn = false; if (s === "speaking") this.burst = 0.5; kick(); } }
    pulse(amount) { this.burst = Math.min(1, this.burst + (amount == null ? 0.35 : amount)); kick(); }
    ring(hue) { this.rings.push({t0: this.clock, hue: hue == null ? this._L().hue : hue}); kick(); }
    ack() { this.ring(); }
    done() { this.ring(); this.setState("idle"); }
    destroy() { orbs.delete(this); if (this.io) this.io.disconnect(); }
    // the opening: the matrix's dots gather from the dark, then done() runs
    opening(kind, done, speed) { this.open = {t0: performance.now(), done, speed: speed > 0 ? speed : 1}; kick(); }
    _size() {
      const r = this.cv.getBoundingClientRect(), dpr = Math.min(this.opt.maxDpr, window.devicePixelRatio || 1);
      const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
      if (W !== this.W || H !== this.H) { this.cv.width = W; this.cv.height = H; this.W = W; this.H = H; this.dpr = dpr; }
    }
    _frame(ms) {
      const cv = this.cv;
      if (!cv.isConnected) { this.destroy(); return; }
      if (cv.offsetParent === null && getComputedStyle(cv).position !== "fixed") return;
      if (document.hidden || cv.closest("[inert]")) return;
      const r = cv.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const busy = this.state !== "idle" || this.rings.length || this.open || this.burst > 0.01 || this.level > 0.02;
      if (!busy) {
        if (ms - (this._drawnAt || 0) < 1000 / 30 - 2) return;  // smooth 30fps breathing at rest
      }
      this._restDrawn = !busy; this._drawnAt = ms;
      this._size();
      const dt = Math.min(0.05, (ms - (this.last || ms)) / 1000); this.last = ms;
      this.clock += dt * (reduceQ.matches ? 0.35 : 1);
      const t = this.clock;
      const target = this.state === "speaking" ? 0.18 + 0.25 * Math.max(0, Math.sin(t * 13) * Math.sin(t * 5.3 + 1.2)) + 0.75 * this.burst : this.state === "thinking" ? 0.1 : 0;
      this.burst *= Math.pow(0.04, dt);
      this.level += (Math.min(1, target) - this.level) * Math.min(1, dt * 10);
      const g = this.g; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.W, this.H);
      let open = null; const op = this.open;
      if (op) {
        const ot = (performance.now() - op.t0) / 1000 * op.speed, END = reduceQ.matches ? 0.3 : 1.6;
        open = Math.min(1, ot / END);
        if (ot > END + 0.2) { const d = op.done; this.open = null; open = null; if (d) setTimeout(d, 0); }
      }
      this.rings = this.rings.filter(r => t - r.t0 < 0.9);
      if (!window.ThetaMatrix) return;
      ThetaMatrix.render(g, this.W, this.H, t, {state: this.state, hue: this._L().hue, level: this.level, open, dpr: this.dpr,
        rings: this.rings.map(r => ({age: t - r.t0, hue: r.hue})), agents: this.opt.color ? [] : ThetaMatrix.agentHues(), alpha: this.fade});
    }
  }

  window.ThetaOrb = {
    mount: (canvas, opt) => new Orb(canvas, opt),
    // the old pickers' names: one look now
    shapes: ["glow"], get shape() { return "glow"; }, setShape() {},
    styles: ["matrix"], get style() { return "matrix"; }, setStyle() {},
    setColor(c) { Object.assign(LOOK, lookFor(c)); for (const o of orbs) o._lk = null; kick(); },
    dotPath(g, x, y, r) { g.beginPath(); g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); },
    look: LOOK,
  };
  void store;
})();
