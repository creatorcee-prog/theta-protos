/* matrix: the Gen 10 avatar (docs/avatar-lab/gen10-lab.html). Home's dot matrix is every avatar now (owner, Dec 2,
 * "at least for testing"): Theta's head, the voice screen, the login, an agent's chip, the typing bubble.
 * Every dot is someone: the center dot is the one this avatar belongs to, and on Theta's own avatar each agent gets a
 * dot in its color with its workers beside it. States are drawn across the whole grid: idle breathes, thinking sweeps,
 * speaking rises in columns, waiting glows amber at the edge, an ack or done sends a ripple, the opening gathers the dots.
 * The globes (orb.js styles, orb8.js, orb9.js) and the acting props (features/props.js) are archived: orb.js hands
 * every draw here while MATRIX is on, and props.js does nothing.
 * render(g, W, H, t, o): o = {state, hue, open (0..1 while opening, else null), rings: [{age, hue}], level, agents}
 * mini(g, cx, cy, R, t, o): the same matrix in a circle of radius R (dots.js orb()'s place). */
(() => {
  "use strict";
  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const breath = t => .5 + .5 * Math.sin(t * TAU / 5.5 - Math.PI / 2);
  const hsl = (h, s, l, a) => `hsla(${((h % 360) + 360) % 360},${s}%,${l}%,${clamp(a)})`;

  // one glowing dot as a cached sprite per color: a bright core inside a soft halo (far cheaper than shadowBlur)
  const SPR = new Map();
  function sprite(h, l) {
    const key = (Math.round(h / 4) * 4) + "|" + (Math.round(l / 4) * 4); let c = SPR.get(key); if (c) return c;
    c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, hsl(h, 95, Math.min(96, l + 18), 1)); grd.addColorStop(.2, hsl(h, 95, l, 1)); grd.addColorStop(.27, hsl(h, 95, l, .5));
    grd.addColorStop(.5, hsl(h, 95, l - 8, .14)); grd.addColorStop(1, hsl(h, 95, l - 10, 0));
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64); SPR.set(key, c); return c;
  }

  // the grid for a size: few big dots when small, Home's 11 x 7 field when wide
  const GRIDS = new Map();
  function grid(cols, rows) {
    const key = cols + "x" + rows; let G = GRIDS.get(key); if (G) return G;
    const dots = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const u = cols === 1 ? 0 : i / (cols - 1) * 2 - 1, v = rows === 1 ? 0 : j / (rows - 1) * 2 - 1;
      dots.push({i, j, u, v, d: Math.min(1, Math.hypot(u, v) / Math.SQRT2 * 1.25), ph: i * 1.7 + j * 2.3});
    }
    const near = (u, v, skip) => dots.filter(d => !skip.has(d)).sort((a, b) => Math.hypot(a.u - u, a.v - v) - Math.hypot(b.u - u, b.v - v))[0];
    const used = new Set(), center = near(0, 0, used); used.add(center);
    const anchors = [[-.6, -.45], [.6, -.45], [0, .62]].map(([u, v]) => { const d = near(u, v, used); used.add(d); return d; });
    const workers = anchors.map(a => dots.filter(d => !used.has(d)).sort((x, y) => Math.hypot(x.u - a.u, x.v - a.v) - Math.hypot(y.u - a.u, y.v - a.v)).slice(0, cols >= 9 ? 3 : 1));
    workers.flat().forEach(d => used.add(d));
    G = {cols, rows, dots, center, anchors, workers}; GRIDS.set(key, G); return G;
  }
  const gridFor = (W, H, dpr) => {
    const w = W / dpr, h = H / dpr, m = Math.min(w, h);
    if (m < 44) return grid(5, 5);
    if (w > h * 1.35) return grid(11, 7);
    return m < 120 ? grid(7, 7) : grid(9, 9);
  };

  // the dot's look this frame: [brightness, size factor, hue, lightness]
  function shade(G, d, t, o) {
    const st = o.state || "idle", near = 1 - d.d, T = t;
    let b = .18 + .55 * Math.pow(near, 1.4) + .12 * breath(T - d.d * 1.4 - .35 * Math.sin(d.ph)) * near;
    let r = .75 + .55 * near, h = o.hue, l = near > .72 ? 86 : 66;
    const ai = G.anchors.indexOf(d), wi = G.workers.findIndex(w => w.includes(d));
    const ag = o.agents || [];
    if (d === G.center) { b = .95; r = 1.6; l = 88; }
    else if (ai >= 0 && ag[ai] != null) { h = ag[ai]; b = Math.max(b, .7); r = 1.3; }
    else if (wi >= 0 && ag[wi] != null) { h = ag[wi]; b = Math.max(b, .36); }
    const pulse = Math.pow(.5 + .5 * Math.sin(T * TAU / 2.75 - d.d * 3.2), 3);  // the app's pulse ripple
    b += .18 * pulse * (.3 + near); r *= 1 + .18 * pulse;
    const lv = o.level || 0;
    if (st === "thinking" || st === "working") {
      const a = Math.atan2(d.v, d.u), sweep = ((a - T * 2.2) % TAU + TAU) % TAU, w = Math.exp(-sweep * 2.4);
      b += .7 * w * (.3 + d.d); r *= 1 + .4 * w;
      if (st === "working" && wi >= 0) b = .45 + .4 * Math.abs(Math.sin(T * 3 + d.ph));
    } else if (st === "speaking") {
      const lev = .3 + .35 * Math.abs(Math.sin(T * 7 + Math.abs(d.u) * 5) * Math.sin(T * 3.1 + Math.abs(d.u) * 2)) + .45 * lv;
      b = Math.abs(d.v) <= lev ? Math.max(b, .55 + .4 * (1 - Math.abs(d.v) / Math.max(.1, lev))) : b * .35;
    } else if (st === "listening") {
      const v = .5 + .5 * Math.sin(T * 6.2) * Math.sin(T * 2.3); b += .5 * v * near * near; r *= 1 + .5 * v * near * near;
    } else if (st === "waiting") {
      const p = .5 + .5 * Math.sin(T * TAU / 1.6), edge = Math.pow(d.d, 2.2);
      if (d !== G.center && ai < 0) { h = 32; l = 62; } b = b * .6 + .7 * edge * p;
    }
    if (o.open != null) {  // the opening: the dots gather from the dark, center first
      const k = clamp(o.open * 1.5 - (1 - near) * .45 - .08 * Math.sin(d.ph)); b = b * k + .5 * (1 - Math.abs(k * 2 - 1)) * (k > 0 && k < 1 ? 1 : 0); r *= .4 + .6 * k;
    }
    for (const rg of o.rings || []) {  // an ack or done: a ripple runs out from the center
      const u = rg.age * 1.6, w = Math.exp(-(((d.d - u) / .14) ** 2)) * (1 - rg.age / .9);
      if (w > 0) { b += 1.1 * w; r *= 1 + .5 * w; }
    }
    return [clamp(b, 0, 1.3), r, h, l];
  }

  function render(g, W, H, t, o) {
    const dpr = o.dpr || 1, G = gridFor(W, H, dpr);
    const pad = Math.min(W, H) * (G.cols <= 5 ? .14 : .1);
    const sx = (W - pad * 2) / Math.max(1, G.cols - 1), sy = (H - pad * 2) / Math.max(1, G.rows - 1), s = Math.min(sx, sy);
    const ox = W / 2 - s * (G.cols - 1) / 2, oy = H / 2 - s * (G.rows - 1) / 2, R0 = s * .16;
    g.save(); g.globalCompositeOperation = "lighter";
    for (const d of G.dots) {
      const [b, r, h, l] = shade(G, d, t, o); if (b < .01) continue;
      const size = Math.max(2.4 * dpr, R0 * r) * (4.4 + 1.4 * Math.min(1, b));
      g.globalAlpha = Math.min(1, b) * (o.alpha == null ? 1 : o.alpha);
      g.drawImage(sprite(h, Math.min(88, l + 4 * b)), ox + d.i * s - size / 2, oy + d.j * s - size / 2, size, size);
    }
    g.globalAlpha = 1; g.restore();
  }
  // a small matrix in a circle (where dots.js drew a small globe): 5 x 5, the corners dropped
  function mini(g, cx, cy, R, t, o) {
    const G = grid(5, 5), s = R * 2 / 4.6, R0 = s * .2;
    g.save(); g.globalCompositeOperation = "lighter";
    for (const d of G.dots) {
      if (Math.abs(d.u) === 1 && Math.abs(d.v) === 1) continue;
      const [b, r, h, l] = shade(G, d, t, o);
      const size = Math.max(2, R0 * r) * (4.4 + 1.4 * Math.min(1, b));
      g.globalAlpha = Math.min(1, b) * (o.alpha == null ? 1 : o.alpha);
      g.drawImage(sprite(h, Math.min(88, l + 4 * b)), cx + (d.i - 2) * s - size / 2, cy + (d.j - 2) * s - size / 2, size, size);
    }
    g.globalAlpha = 1; g.restore();
  }
  // the agents' hues for Theta's own avatar (their dots and their workers' dots)
  function agentHues() {
    const T = window.Theta; if (!T || !T.agents || !T.agents.list) return [145, 44, 275];
    const hx = c => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || "")); if (!m) return null;
      const n = parseInt(m[1], 16), r = (n >> 16) / 255, gg = ((n >> 8) & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, gg, b), d = mx - Math.min(r, gg, b);
      if (d < .08) return 210; const h = mx === r ? ((gg - b) / d) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4; return (h * 60 + 360) % 360; };
    const list = (T.agents.list() || []).filter(a => a.id !== "theta").slice(0, 3).map(a => a.color ? hx(a.color) : null).filter(h => h != null);
    return list.length ? list : [145, 44, 275];
  }
  window.ThetaMatrix = {render, mini, agentHues, ON: true};
})();
