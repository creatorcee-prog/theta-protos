/* Theta's Generation 9 avatars (from the Avatar Lab, docs/avatar-lab/gen9-lab.html), the "Forms" family: grid, rain
 * (Lattice), facet, shards (Crystal), flock, fireflies (Swarm), field, strings (Wave), atom, orrery (Orbits). web/orb.js
 * hands a frame to ThetaOrb9.draw when one of these styles is chosen; the orb's eased states drive them (idle,
 * thinking, speaking, and "waiting on you" as listening) and its color is the theme color. Each one has its own opening
 * (ThetaOrb9.draw with an intro from 0 to 1, see INTRO below), played on the splash and in the look picker. The engine
 * and styles are the lab's; edit the lab, then copy them here. The canvas stays transparent (no trails, no fill).
 */
(function () {
  "use strict";
  const TAU = Math.PI * 2;
  const cur = {hue: 195, sat: 95, light: 62, speed: 1, jitter: 0, bounce: 0}, st = {energy: 1};
  const moodW = {calm: 1, focused: 0, happy: 0, concerned: 0, sleepy: 0, proud: 0};
  let W = {idle: 1, listening: 0, thinking: 0, speaking: 0};
  const SIT = {success: 0, alert: 0, working: 0}; const sitT = 0;
  const HDR = window.ThetaHDR && window.ThetaHDR.p3 ? window.ThetaHDR : null;  // Display P3 colors (web/hdr.js)
  const hsla = (h, s, l, a) => HDR ? HDR.hsla(h, Math.max(0, Math.min(100, s)), Math.max(0, Math.min(97, l)), Math.max(0, Math.min(1, a)))
    : `hsla(${(h % 360 + 360) % 360},${Math.max(0, Math.min(100, s))}%,${Math.max(0, Math.min(97, l))}%,${Math.max(0, Math.min(1, a))})`;
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const smooth = k => { k = clamp(k); return k * k * (3 - 2 * k); };
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const mix3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  const rotY = (p, a) => [p[0] * Math.cos(a) + p[2] * Math.sin(a), p[1], -p[0] * Math.sin(a) + p[2] * Math.cos(a)];
  const rotX = (p, a) => [p[0], p[1] * Math.cos(a) - p[2] * Math.sin(a), p[1] * Math.sin(a) + p[2] * Math.cos(a)];
  const basis = n => { n = norm(n); const u = norm(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)); return [u, cross(n, u)]; };
  const circ = (n, r, a) => { const [u, v] = basis(n); return [r * (Math.cos(a) * u[0] + Math.sin(a) * v[0]), r * (Math.cos(a) * u[1] + Math.sin(a) * v[1]), r * (Math.cos(a) * u[2] + Math.sin(a) * v[2])]; };
  function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
  function fib(n) { const a = []; for (let i = 0; i < n; i++) { const y = 1 - (i + 0.5) / n * 2, r = Math.sqrt(1 - y * y), th = i * 2.399963; a.push([Math.cos(th) * r, y, Math.sin(th) * r]); } return a; }

  // ---------------------------------------------------------------- the light engine (shared by every style)
  // Each style gives points in its own space ([-1, 1]); the engine springs every point toward where the style wants
  // it (each with its own pace, so nothing moves like a machine), turns the camera, colors by mood and moment, and
  // draws everything as soft light: glow sprites with depth fog, layered filaments, a haze and a bloom pass.
  const sprites = {};
  function sprite(h, l) {
    const key = (Math.round(((h % 360) + 360) % 360 / 5) * 5) + "|" + Math.round(l / 6) * 6; if (sprites[key]) return sprites[key];
    const [hh, ll] = key.split("|").map(Number), cv = document.createElement("canvas"); cv.width = cv.height = 64;
    const x = cv.getContext("2d"), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, hsla(hh, 70, Math.min(92, ll + 22), 1)); gr.addColorStop(0.18, hsla(hh, 92, ll + 6, 0.75));
    gr.addColorStop(0.45, hsla(hh, 95, ll - 6, 0.22)); gr.addColorStop(1, hsla(hh, 95, ll - 12, 0));
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return (sprites[key] = cv);
  }
  function glow(g, x, y, r, h, l, a) { if (a <= 0.004 || r <= 0.3) return; g.globalAlpha = Math.min(1, a); g.drawImage(sprite(h, l), x - r, y - r, 2 * r, 2 * r); }
  // a filament: a line of light, three soft passes (never a hard stroke)
  function filament(g, x1, y1, x2, y2, h, a, w) {
    if (a <= 0.004) return; g.globalAlpha = 1; g.lineCap = "round";
    for (const [lw, k, dl] of [[3.2, 0.1, -4], [1.6, 0.22, 4], [0.55, 0.5, 18]]) {
      g.strokeStyle = hsla(h, 90, cur.light + dl, a * k); g.lineWidth = Math.max(0.5, w * lw);
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    }
  }
  let bloomCv = null;
  function bloom(g, Wc, Hc, a) {
    if (!bloomCv) { bloomCv = document.createElement("canvas"); bloomCv.width = bloomCv.height = 64; }
    const b = bloomCv.getContext("2d"); b.globalCompositeOperation = "copy"; b.globalAlpha = 1; b.drawImage(g.canvas, 0, 0, 64, 64);
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "lighter"; g.globalAlpha = a; g.imageSmoothingQuality = "high";
    g.drawImage(bloomCv, 0, 0, Wc, Hc); g.restore();
  }
  // the moments, on any point: success sends a green wave out from the middle, alert flickers amber
  const hueTo = (h, target, w) => { let d = (((target - h) % 360) + 540) % 360 - 180; return h + d * w; };
  function moment(h, x, y, z, i) {
    let b = 0;
    if (SIT.success > 0.01) { const w = Math.pow(Math.max(0, Math.sin(Math.hypot(x, y, z) * 5 - sitT * 5)), 3) * SIT.success; h = hueTo(h, 145, w); b += 0.6 * w; }
    if (SIT.alert > 0.01) { const e = (0.55 + 0.45 * Math.sin(sitT * 9 + i * 0.7)) * SIT.alert; h = hueTo(h, 36, e * 0.9); b += 0.35 * e * (0.5 + 0.5 * Math.sin(sitT * 6)); }
    return [h, b];
  }
  // the mood bends every shape a little: concerned shivers, happy bounces, sleepy sinks and dims, focused tightens
  function moodBend(p, i, t) {
    let [x, y, z] = p;
    if (moodW.concerned > 0.01) { const j = 0.018 * moodW.concerned; x += j * Math.sin(t * 31 + i * 1.7); y += j * Math.sin(t * 27 + i * 2.3); }
    if (moodW.focused > 0.01) { const k = 1 - 0.08 * moodW.focused; x *= k; y *= k; z *= k; }
    if (moodW.sleepy > 0.01) y += 0.05 * moodW.sleepy * (1 + 0.5 * Math.sin(t * 0.8));
    return [x, y, z];
  }

  function render(g, box, t, lv, me, style, intro) {
    const S = box.S;
    const dt = Math.min(0.05, Math.max(0, t - (me.lt ?? t))); me.lt = t;
    const sp = cur.speed * st.energy, small = box.small, bold = box.bold;
    if (!me.P || me.style !== style) { me.style = style; me.P = []; me.d = {}; style.init(me); }
    // camera: drifts; listening stops and faces you; thinking spins it up (each style can ask for its own tilt)
    me.camv = lerp(me.camv ?? 0.16, (0.16 + 0.55 * W.thinking) * (1 - 0.85 * W.listening) * sp * (style.spin ?? 1), Math.min(1, dt * 2));
    me.yaw = (me.yaw || 0) + dt * me.camv;
    const pitch = (style.pitch ?? 0.32) + 0.05 * Math.sin(t * 0.3) - 0.1 * W.listening * (style.pitch ?? 0.32);
    const cy = Math.cos(me.yaw), sy = Math.sin(me.yaw), cp = Math.cos(pitch), spn = Math.sin(pitch);
    const view = p => { const x1 = p[0] * cy - p[2] * sy, z1 = p[0] * sy + p[2] * cy; return [x1, p[1] * cp - z1 * spn, p[1] * spn + z1 * cp]; };
    // the world direction toward the viewer (view -z), for styles that turn to face you while listening
    me.toward = [-cp * sy, -spn, -cp * cy];
    // the style moves its points (targets), the engine springs them
    style.step(me, t, dt * sp, lv);
    if (intro != null && intro < 1 && INTRO[style.name]) {  // its own opening; the first frames jump to where it starts
      const u = clamp(intro), fn = INTRO[style.name];
      for (let i = 0; i < me.P.length; i++) { const q = me.P[i]; fn(q, i, u, me, t); if (u < 0.03) { q.snap = true; q.snapIn = true; } else if (q.snapIn) { q.snap = false; q.snapIn = false; } }
    } else for (const q of me.P) if (q.snapIn) { q.snap = false; q.snapIn = false; }
    const k = 1 - Math.exp(-dt * 7.5 * (0.7 + 0.6 * st.energy));
    const c = 0, R = box.R * (style.scale ?? 1), D = 3.4;
    g.setTransform(1, 0, 0, 1, box.cx, box.cy);  // drawn around the middle of the canvas (c = 0)
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
    // haze behind: the mood's color, brighter with the voice
    let gr = g.createRadialGradient(c, c, 0, c, c, R * 1.5);
    gr.addColorStop(0, hsla(cur.hue, 80, 45, 0.16 + 0.14 * lv + 0.05 * W.thinking)); gr.addColorStop(1, hsla(cur.hue, 80, 30, 0));
    g.fillStyle = gr; g.fillRect(-R * 1.6, -R * 1.6, R * 3.2, R * 3.2);
    g.globalCompositeOperation = "lighter";
    const proj = [];
    for (let i = 0; i < me.P.length; i++) {
      const q = me.P[i]; if (!q.p) q.p = q.tg.slice();
      const kk = q.snap ? 1 : k * (q.pace || 1);
      q.p[0] += (q.tg[0] - q.p[0]) * kk; q.p[1] += (q.tg[1] - q.p[1]) * kk; q.p[2] += (q.tg[2] - q.p[2]) * kk;
      const v = view(moodBend(q.p, i, t)), z = v[2], s = D / (D + z);
      proj.push([c + v[0] * R * s, c + v[1] * R * s, z, s]);
    }
    if (style.under) style.under(g, me, proj, {c, R, S, t, lv, bold, view, D});
    // chains: points that belong to one line (an edge, a string, an orbit) are joined into a continuous filament, so
    // they read as a line of light, never as beads; brightness follows the chain's points
    for (const ch of me.chains || []) {
      let bs = 0; for (const i of ch.idx) bs += clamp(me.P[i].b ?? 0.5, 0, 1.5); const a = clamp(bs / ch.idx.length) * (ch.a ?? 0.8) * (1 - 0.35 * moodW.sleepy);
      if (a < 0.01) continue;
      const h0 = cur.hue + (me.P[ch.idx[0]].h || 0) + (moodW.proud > 0.01 ? 25 * moodW.proud * Math.sin(t * 2) : 0);
      const [hh] = moment(h0, 0, 0, 0, 0);
      g.globalAlpha = 1; g.lineCap = "round"; g.lineJoin = "round";
      for (const [lw, k, dl] of [[3.4, 0.09, -6], [1.7, 0.2, 4], [0.6, 0.55, 18]]) {
        g.strokeStyle = hsla(hh, 90, cur.light + dl, a * k); g.lineWidth = Math.max(0.6, R * 0.012 * (ch.w || 1) * lw * bold);
        g.beginPath(); ch.idx.forEach((i, n) => { const q = proj[i]; n ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); if (ch.closed) g.closePath(); g.stroke();
      }
    }
    const dim = 1 - 0.35 * moodW.sleepy, lightK = cur.light;
    for (let i = 0; i < me.P.length; i++) {
      const q = me.P[i], [x, y, z, s] = proj[i];
      if (q.hide || (q.inChain && (q.b ?? 0) < 0.55)) continue;  // a dim point on a filament is drawn by the filament
      const fog = 0.4 + 0.6 * clamp((1 - z) / 2);
      let [h, mb] = moment(cur.hue + (q.h || 0), q.p[0], q.p[1], q.p[2], i);
      if (moodW.proud > 0.01) h += 25 * moodW.proud * Math.sin(t * 2 + i * 0.3);
      const b = clamp((q.b ?? 0.6) + mb, 0, 1.6);
      glow(g, x, y, R * 0.045 * (q.r || 1) * s * bold * (0.75 + 0.5 * b), h, lightK + 10 * b, b * fog * dim);
    }
    if (style.over) style.over(g, me, proj, {c, R, S, t, lv, bold, view, D});
    g.globalAlpha = 1;
    // Working: a progress arc of light around the form
    if (SIT.working > 0.01) {
      const f = (sitT * 0.25) % 1, a0 = -Math.PI / 2, rr = R * 1.18;
      for (const [lw, a] of [[0.07, 0.18], [0.025, 0.7]]) { g.lineWidth = R * lw * bold; g.lineCap = "round"; g.strokeStyle = hsla(280, 85, 72, a * SIT.working); g.beginPath(); g.arc(c, c, rr, a0, a0 + f * TAU); g.stroke(); }
      const ex = c + Math.cos(a0 + f * TAU) * rr, ey = c + Math.sin(a0 + f * TAU) * rr; glow(g, ex, ey, R * 0.14 * bold, 280, 75, 0.9 * SIT.working);
    }
    g.globalAlpha = 1;
    bloom(g, box.W, box.H, small ? 0.5 : 0.42);
    g.globalCompositeOperation = "source-over";
  }

  // helpers styles use to set points
  const P = (me, n, f) => { for (let i = 0; i < n; i++) me.P.push(Object.assign({tg: [0, 0, 0], b: 0.6, h: 0, r: 1, pace: 0.7 + 0.6 * ((i * 0.618) % 1)}, f ? f(i) : {})); };
  // blend the four state forms by the eased state weights (only the ones that show)
  function blend(forms, i) {
    let x = 0, y = 0, z = 0, b = 0, h = 0, r = 0, wsum = 0;
    for (const s in W) { const w = W[s]; if (w < 0.004 || !forms[s]) continue; const o = forms[s](i); x += o[0] * w; y += o[1] * w; z += o[2] * w; b += (o[3] ?? 0.6) * w; h += (o[4] ?? 0) * w; r += (o[5] ?? 1) * w; wsum += w; }
    return wsum ? [x / wsum, y / wsum, z / wsum, b / wsum, h / wsum, r / wsum] : [0, 0, 0, 0.6, 0, 1];
  }
  const apply = (q, o) => { q.tg[0] = o[0]; q.tg[1] = o[1]; q.tg[2] = o[2]; q.b = o[3]; q.h = o[4]; q.r = o[5]; };

  // ================================================================ 9.1 Lattice
  // a: Grid. A cube of points, very ordered. Idle: a pulse of light runs corner to corner through it. Listening: it
  // turns to you and flattens into a screen while rings of light come in from the edges (sound arriving). Thinking:
  // its layers turn against each other like a combination lock. Speaking: every column becomes a bar of a spectrum.
  const LAT_N = 7;
  const latticeGrid = {
    init(me) { P(me, LAT_N ** 3, i => { const gx = i % LAT_N, gy = Math.floor(i / LAT_N) % LAT_N, gz = Math.floor(i / LAT_N / LAT_N);
      const f = v => v / (LAT_N - 1) * 2 - 1; return {g: [f(gx), f(gy), f(gz)], col: gx + gz * LAT_N}; }); },
    step(me, t, dt, lv) {
      me.d.wave = ((me.d.wave || 0) + dt * 0.9) % 5;
      const tw = me.toward, [u, v] = basis(tw);
      for (let i = 0; i < me.P.length; i++) {
        const q = me.P[i], [gx, gy, gz] = q.g;
        const o = blend({
          idle: () => { const d = (gx + gy + gz) / 3 * 2.2 + 2.5 - me.d.wave * 1.2; const pulse = Math.exp(-d * d * 3);
            const br = 1 + 0.025 * Math.sin(t * 1.3); return [gx * 0.6 * br, gy * 0.6 * br, gz * 0.6 * br, 0.28 + 0.9 * pulse, 18 * pulse]; },
          listening: () => { // a flat screen facing you: (gx, gy) on its face, gz pressed thin; rings come in from the edge
            const r = Math.hypot(gx, gy) / 1.41, ring = Math.pow(Math.max(0, Math.sin(r * 9 + t * 7)), 4) * (0.4 + lv);
            const s = 0.66 + 0.04 * ring, d = gz * 0.08;
            return [u[0] * gx * s + v[0] * gy * s + tw[0] * d, u[1] * gx * s + v[1] * gy * s + tw[1] * d, u[2] * gx * s + v[2] * gy * s + tw[2] * d, 0.25 + 0.4 * (1 - Math.abs(gz)) + 0.9 * ring, -20 * ring]; },
          thinking: () => { // layers turn against each other, in steps (a lock being worked)
            const layer = Math.round((gy + 1) / 2 * (LAT_N - 1)), stepA = Math.floor(t * 0.9 + layer * 0.37);
            const ease = smooth((t * 0.9 + layer * 0.37) % 1 * 1.6), ang = (stepA + ease) * Math.PI / 2 * (layer % 2 ? 1 : -1);
            const p = rotY([gx * 0.58, gy * 0.58, gz * 0.58], ang);
            return [p[0], p[1], p[2], 0.35 + 0.5 * (1 - ease) * (layer === Math.floor(t * 2) % LAT_N ? 1 : 0.3), 30 * (layer % 2)]; },
          speaking: () => { // each column a spectrum bar standing on the floor of the cube
            const col = q.col, band = 0.25 + lv * (0.55 + 0.45 * Math.sin(col * 1.7 + t * 9)) + 0.15 * Math.sin(t * 3 + col);
            const h = clamp(band, 0.12, 1.15), yy = -0.62 + (gy + 1) / 2 * h * 1.24, on = (gy + 1) / 2 <= h ? 1 : 0;
            return [gx * 0.6, -yy, gz * 0.6, 0.18 + 0.85 * on * (0.5 + 0.5 * (gy + 1) / 2), -30 + 60 * (gy + 1) / 2 * on]; },
        }, i);
        apply(q, o);
      }
    },
    over(g, me, pr, o) { // the cube's twelve edges as faint filaments, only at idle (it holds the shape together)
      const a = 0.22 * W.idle; if (a < 0.01) return;
      const n = LAT_N, at = (x, y, z) => pr[x + y * n + z * n * n], e = n - 1;
      const E = [[0,0,0,e,0,0],[0,e,0,e,e,0],[0,0,e,e,0,e],[0,e,e,e,e,e],[0,0,0,0,e,0],[e,0,0,e,e,0],[0,0,e,0,e,e],[e,0,e,e,e,e],[0,0,0,0,0,e],[e,0,0,e,0,e],[0,e,0,0,e,e],[e,e,0,e,e,e]];
      for (const [a1, b1, c1, a2, b2, c2] of E) { const p = at(a1, b1, c1), q = at(a2, b2, c2); filament(g, p[0], p[1], q[0], q[1], cur.hue, a, o.R * 0.012 * o.bold); }
    },
  };
  // b: Rain. The lattice as columns of falling light (data streams) inside an invisible cube. Idle: a slow rain, each
  // drop brightest at its head. Listening: the rain stops and hangs, the front columns light up. Thinking: the drops
  // sort into stacked bars that keep reordering. Speaking: the columns become a spectrum that jumps with the voice.
  const RAIN_C = 6, RAIN_D = 12;
  const latticeRain = {
    init(me) { const R = rng(9); P(me, RAIN_C * RAIN_C * RAIN_D, i => { const col = i % (RAIN_C * RAIN_C), k = Math.floor(i / (RAIN_C * RAIN_C));
      return {cx: (col % RAIN_C) / (RAIN_C - 1) * 2 - 1, cz: Math.floor(col / RAIN_C) / (RAIN_C - 1) * 2 - 1, col, k, off: R(), spd: 0.6 + 0.8 * R()}; }); me.d.fall = 0; },
    step(me, t, dt, lv) {
      me.d.fall += dt * (0.55 * (1 - 0.92 * W.listening) + 0.2 * W.thinking);
      const tw = me.toward, perm = Math.floor(t * 0.7);
      for (let i = 0; i < me.P.length; i++) {
        const q = me.P[i], x = q.cx * 0.58, z = q.cz * 0.58;
        const fy = ((q.k / RAIN_D + q.off * 0.0 + me.d.fall * q.spd + q.off) % 1);
        const front = clamp((x * tw[0] + z * tw[2]) / 0.8 * 0.5 + 0.5);
        q.snap = W.idle > 0.6 && Math.abs(q.tg[1] - (fy * 1.3 - 0.65)) > 0.6;  // a drop that wraps to the top jumps there
        const o = blend({
          idle: () => { const head = Math.pow(1 - ((q.k / RAIN_D) % 1), 2); return [x, fy * 1.3 - 0.65, z, 0.15 + 0.85 * Math.pow((fy * 7 + q.col) % 1, 6) + 0.1 * head, 0]; },
          listening: () => [x, fy * 1.3 - 0.65, z, 0.12 + 0.95 * front * front, -15 * front],
          thinking: () => { // sorted bars: each column's height from a permutation that changes every so often
            const hgt = ((q.col * 7 + perm * 11) % (RAIN_C * RAIN_C)) / (RAIN_C * RAIN_C), yy = 0.62 - q.k / (RAIN_D - 1) * 1.24 * (0.25 + 0.75 * hgt);
            return [x, yy, z, 0.25 + 0.6 * hgt, 40 * hgt]; },
          speaking: () => { const band = clamp(0.2 + lv * (0.6 + 0.4 * Math.sin(q.col * 1.3 + t * 10)), 0.1, 1); const f = q.k / (RAIN_D - 1);
            return [x, 0.62 - f * 1.24 * band, z, 0.2 + 0.9 * band * (1 - f * 0.5), -25 + 50 * f]; },
        }, i);
        apply(q, o); q.r = 0.8;
      }
    },
  };

  // ================================================================ 9.2 Crystal
  // a: Facet. An icosahedron traced in light (dense enough to read as a line of light, not beads), with light running
  // along its edges and a soft heart inside. Listening: the point nearest you flares and the front swells toward you.
  // Thinking: the edges bow out into a sphere and fold back (a crystal unfolding into a geodesic). Speaking: each
  // edge rings outward with the voice and sparks leave the corners.
  const ICO = (() => { const p = (1 + Math.sqrt(5)) / 2; return [[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]].map(norm); })();
  const ICO_E = (() => { const e = []; for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) { const d = Math.hypot(ICO[i][0] - ICO[j][0], ICO[i][1] - ICO[j][1], ICO[i][2] - ICO[j][2]); if (d < 1.1) e.push([i, j]); } return e; })();
  const EDGE_K = 14;
  const crystalFacet = {
    scale: 1.05,
    init(me) {
      ICO.forEach((v, vi) => P(me, 1, () => ({vi, kind: "vert", r: 1.5})));
      me.chains = [];
      ICO_E.forEach(([a, b], ei) => { const idx = [a]; for (let k = 1; k < EDGE_K; k++) { idx.push(me.P.length); P(me, 1, () => ({ia: a, ib: b, f: k / EDGE_K, ei, kind: "edge", inChain: true})); } idx.push(b); me.chains.push({idx, a: 0.75, w: 1}); });
      P(me, 40, i => ({kind: "spark", vi: i % 12, life: (i * 0.137) % 1}));
    },
    step(me, t, dt, lv) {
      const tw = me.toward, R0 = 0.66; let near = 0, best = -9;
      ICO.forEach((v, i) => { const d = v[0] * tw[0] + v[1] * tw[1] + v[2] * tw[2]; if (d > best) { best = d; near = i; } });
      const geo = W.thinking * smooth(0.5 + 0.5 * Math.sin(t * 1.6)), ring = lv * W.speaking;
      for (const q of me.P) {
        if (q.kind === "spark") {
          q.life += dt * (0.6 + 1.6 * ring); if (q.life > 1) { q.life -= 1; q.vi = Math.floor(Math.random() * 12); q.snap = true; } else q.snap = false;
          const v = ICO[q.vi], d = R0 * (1 + q.life * 0.9 * (0.2 + ring)); q.tg = [v[0] * d, v[1] * d, v[2] * d];
          q.b = (1 - q.life) * (0.15 + 1.2 * ring + 0.3 * SIT.success); q.r = 0.55; q.h = 40; continue;
        }
        let p, run = 0, swell = 1;
        if (q.kind === "edge") {
          const A = ICO[q.ia], B = ICO[q.ib]; p = mix3(A, B, q.f);
          p = mix3(p, norm(p), geo);  // bow out to the sphere
          run = Math.pow(Math.max(0, Math.cos((q.f - ((t * 0.5 + q.ei * 0.29) % 1.6 - 0.3)) * 6)), 8);  // light runs along the edge
          const ph = Math.sin(t * 11 + q.ei * 1.9); swell = 1 + ring * 0.22 * (0.6 + 0.4 * ph) * Math.sin(q.f * Math.PI);
        } else { p = ICO[q.vi]; }
        const facing = (p[0] * tw[0] + p[1] * tw[1] + p[2] * tw[2]);
        swell *= 1 + 0.12 * W.listening * Math.max(0, facing) + 0.02 * Math.sin(t * 1.3);
        const d = R0 * swell; q.tg = [p[0] * d, p[1] * d, p[2] * d];
        const flare = q.kind === "vert" && q.vi === near ? W.listening * (0.8 + lv) : 0;
        q.b = (q.kind === "vert" ? 0.75 : 0.42) + 0.9 * run * (1 - 0.6 * W.speaking) + flare + 0.5 * ring + 0.2 * geo; q.h = 25 * run - 30 * geo + (q.kind === "vert" ? 10 : 0);
        q.r = q.kind === "vert" ? 1.5 + flare * 1.5 : 0.85;
      }
    },
    under(g, me, pr, o) { // the heart: a soft light inside, brighter while thinking and speaking
      const a = 0.35 + 0.35 * o.lv + 0.2 * W.thinking, gr = g.createRadialGradient(o.c, o.c, 0, o.c, o.c, o.R * 0.55);
      gr.addColorStop(0, hsla(cur.hue + 20, 70, 80, a * 0.5)); gr.addColorStop(0.4, hsla(cur.hue, 90, 60, a * 0.25)); gr.addColorStop(1, hsla(cur.hue, 90, 50, 0));
      g.globalAlpha = 1; g.fillStyle = gr; g.beginPath(); g.arc(o.c, o.c, o.R * 0.55, 0, TAU); g.fill();
    },
  };
  // b: Shards. Long slivers of light pointing out from a bright core, like a geode or a star. Listening: every shard
  // turns toward you, like a sunflower. Thinking: the shards come loose and circle in two bands turning opposite
  // ways. Speaking: they shoot out with each syllable and ring (their length trembles).
  const SH_N = 30, SH_K = 9, SH_DIR = fib(SH_N);
  const crystalShards = {
    scale: 1.05,
    init(me) { me.chains = []; for (let s = 0; s < SH_N; s++) { const idx = []; for (let k = 0; k < SH_K; k++) { idx.push(me.P.length); P(me, 1, () => ({s, k, f: k / (SH_K - 1), len: 0.35 + 0.35 * ((s * 0.618) % 1), inChain: true})); } me.chains.push({idx, a: 0.85, w: 1.1}); }
      P(me, 30, i => ({core: true, d: fib(30)[i]})); },
    step(me, t, dt, lv) {
      const tw = me.toward;
      for (const q of me.P) {
        if (q.core) { const r = 0.1 + 0.03 * Math.sin(t * 2 + q.d[0] * 5) + 0.08 * lv * W.speaking; q.tg = [q.d[0] * r, q.d[1] * r, q.d[2] * r]; q.b = 0.9; q.r = 1.1; q.h = 20; continue; }
        const d0 = SH_DIR[q.s], band = q.s % 2;
        const o = blend({
          idle: () => { const r0 = 0.16, L = q.len * (1 + 0.05 * Math.sin(t * 1.4 + q.s)); const r = r0 + q.f * L; return [d0[0] * r, d0[1] * r, d0[2] * r, 0.25 + 0.75 * Math.pow(1 - q.f, 1.5) * 0.7 + 0.3 * Math.pow(q.f, 6), 30 * q.f]; },
          listening: () => { const dir = norm(mix3(d0, tw, 0.55)), r = 0.16 + q.f * q.len * 0.9; return [dir[0] * r, dir[1] * r, dir[2] * r, 0.3 + 0.7 * (1 - q.f) + 0.4 * lv, -20 * q.f]; },
          thinking: () => { // loose: each shard rides a circle in its band, lying along the way it travels
            const a = q.s / SH_N * TAU * 2 + t * (band ? 0.9 : -0.7), tilt = band ? 0.5 : -0.5, rr = 0.55 + 0.12 * Math.sin(q.s);
            const along = (q.f - 0.5) * 0.18; const p = rotX([Math.cos(a + along) * rr, 0.08 * Math.sin(q.s * 3), Math.sin(a + along) * rr], tilt);
            return [p[0], p[1], p[2], 0.3 + 0.6 * (1 - Math.abs(q.f - 0.5) * 2), band ? 35 : -25]; },
          speaking: () => { const kick = lv * (0.6 + 0.4 * Math.sin(t * 13 + q.s * 2.1)), r = 0.2 + kick * 0.25 + q.f * q.len * (1 + 0.5 * kick) * (1 + 0.04 * Math.sin(t * 40 + q.s));
            return [d0[0] * r, d0[1] * r, d0[2] * r, 0.3 + 0.6 * (1 - q.f) + 0.6 * kick, 40 * kick]; },
        }, 0);
        apply(q, o); q.r = 0.75;
      }
    },
  };

  // ================================================================ 9.3 Swarm
  // a: Flock. A murmuration: every point follows its own flowing path around the middle. Listening: the flock gathers
  // into a dish that faces you. Thinking: it splits into three flocks that circle each other. Speaking: a dense core
  // that sends waves out through the flock with each syllable.
  const swarmFlock = {
    init(me) { const R = rng(3); P(me, 420, i => ({a: R() * TAU, b: Math.acos(2 * R() - 1), w1: 0.3 + R() * 0.6, w2: 0.2 + R() * 0.5, ph: R() * TAU, rad: 0.45 + 0.38 * Math.cbrt(R()), grp: i % 3, sx: R()})); },
    step(me, t, dt, lv) {
      const tw = me.toward;
      me.d.ph = (me.d.ph || 0) + dt;
      for (let i = 0; i < me.P.length; i++) {
        const q = me.P[i], T = me.d.ph;
        const o = blend({
          idle: () => { // flowing: angles drift by smooth noise, so neighbors move together
            const a = q.a + T * q.w1 * 0.6 + 0.6 * Math.sin(T * 0.4 + q.b * 3), b = q.b + 0.5 * Math.sin(T * q.w2 + q.ph);
            const r = q.rad * (1 + 0.15 * Math.sin(T * 0.9 + q.a * 2)); return [r * Math.sin(b) * Math.cos(a), r * Math.cos(b) * 0.85, r * Math.sin(b) * Math.sin(a), 0.35 + 0.4 * Math.pow(0.5 + 0.5 * Math.sin(T * 2 + q.ph), 3), 25 * Math.sin(q.a)]; },
          listening: () => { // a dish facing you: a disc, cupped toward you, rippling with the sound coming in
            const rr = 0.72 * Math.sqrt(q.sx), a = q.a + T * 0.15, p = circ(tw, rr, a), cup = 0.25 * rr * rr + 0.04 * Math.sin(rr * 12 + T * 6) * (0.3 + lv);
            return [p[0] - tw[0] * cup + tw[0] * 0.05, p[1] - tw[1] * cup, p[2] - tw[2] * cup, 0.3 + 0.6 * (1 - rr) + 0.3 * lv, -15]; },
          thinking: () => { // three flocks circling each other
            const ca = q.grp / 3 * TAU + T * 0.9, cc = [Math.cos(ca) * 0.42, 0.12 * Math.sin(ca * 2 + T), Math.sin(ca) * 0.42];
            const a = q.a + T * 2.2 * (q.grp % 2 ? 1 : -1), r = 0.08 + 0.16 * Math.sqrt(q.sx);
            return [cc[0] + Math.cos(a) * r, cc[1] + Math.sin(a * 1.3) * r * 0.7, cc[2] + Math.sin(a) * r, 0.4 + 0.4 * (1 - q.sx), [0, 120, -60][q.grp] * 0.5]; },
          speaking: () => { // a dense core; each syllable sends a wave out through the flock
            const r0 = 0.12 + 0.55 * Math.pow(q.sx, 1.6), wave = Math.max(0, Math.sin(r0 * 9 - T * 12)) * lv, r = r0 * (1 + 0.35 * wave + 0.25 * lv);
            const a = q.a + T * 0.4, b = q.b; return [r * Math.sin(b) * Math.cos(a), r * Math.cos(b), r * Math.sin(b) * Math.sin(a), 0.3 + 0.5 * (1 - q.sx) + 0.8 * wave, 30 * wave]; },
        }, i);
        apply(q, o); q.r = 0.7;
      }
    },
  };
  // b: Fireflies. Fewer, warmer lights that blink on their own, with soft trails. Listening: they drift close and
  // their blinking slows into one breath. Thinking: they line up into a necklace that travels a knot. Speaking: they
  // blink together with the voice and open out.
  const swarmFireflies = {
    init(me) { const R = rng(17); P(me, 110, i => ({home: [R() * 2 - 1, R() * 2 - 1, R() * 2 - 1].map(v => v * 0.6), ph: R() * TAU, f: 0.4 + R() * 0.8, sx: R(), idx: i})); },
    step(me, t, dt, lv) {
      const tw = me.toward;
      for (const q of me.P) {
        const blinkOwn = Math.pow(Math.max(0, Math.sin(t * q.f * 1.6 + q.ph)), 10), breath = 0.5 + 0.5 * Math.sin(t * 1.2);
        const o = blend({
          idle: () => [q.home[0] + 0.12 * Math.sin(t * 0.5 * q.f + q.ph), q.home[1] + 0.1 * Math.sin(t * 0.4 + q.ph * 2), q.home[2] + 0.12 * Math.cos(t * 0.45 * q.f + q.ph), 0.08 + 1.0 * blinkOwn, 30],
          listening: () => { const p = mix3(q.home, [tw[0] * 0.3, tw[1] * 0.3, tw[2] * 0.3], 0.45); return [p[0] * 0.8, p[1] * 0.8, p[2] * 0.8, 0.1 + 0.8 * breath * (0.6 + 0.4 * q.sx) + 0.3 * lv, 20]; },
          thinking: () => { // a (2,3) torus knot necklace
            const u = q.idx / me.P.length * TAU + t * 0.5, rr = 0.42 + 0.17 * Math.cos(3 * u);
            return [rr * Math.cos(2 * u), 0.17 * Math.sin(3 * u) * 1.4, rr * Math.sin(2 * u), 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(u * 4 - t * 6), 4), 50]; },
          speaking: () => { const k = 1 + 0.4 * lv; return [q.home[0] * k, q.home[1] * k, q.home[2] * k, 0.08 + 1.1 * lv * (0.7 + 0.3 * q.sx), 35 + 20 * lv]; },
        }, 0);
        apply(q, o); q.r = 1.45; q.h += 10 * Math.sin(q.ph);
      }
    },
  };

  // ================================================================ 9.4 Wave
  // a: Field. A round sheet of light seen at an angle. Idle: a slow swell. Listening: rings travel in from the rim to
  // the middle (sound arriving). Thinking: a spiral turns across it. Speaking: ripples leave the middle with every
  // syllable, brightest on their crests.
  const FIELD_R = 13;
  const waveField = {
    pitch: 0.62, scale: 1.08,
    init(me) { for (let k = 0; k <= FIELD_R; k++) { const n = Math.max(1, k * 6); for (let j = 0; j < n; j++) P(me, 1, () => ({rr: k / FIELD_R, a: j / n * TAU})); } },
    step(me, t, dt, lv) {
      for (const q of me.P) {
        const r = q.rr, a = q.a, x = Math.cos(a) * r * 0.85, z = Math.sin(a) * r * 0.85;
        const o = blend({
          idle: () => { const y = 0.07 * Math.sin(r * 5 - t * 1.2) + 0.03 * Math.sin(a * 2 + t * 0.7) * r; return [x, y, z, 0.25 + 3 * Math.max(0, y) + 0.2 * (1 - r), 40 * y]; },
          listening: () => { const y = (0.05 + 0.08 * lv) * Math.sin(r * 11 + t * 6) * r; return [x, y, z, 0.2 + 5 * Math.max(0, y) + 0.15 * r, -30 * r]; },
          thinking: () => { const y = 0.08 * Math.sin(3 * a + r * 9 - t * 3.2); return [x, y, z, 0.2 + 5 * Math.max(0, y), 60 * Math.max(0, y) * 5]; },
          speaking: () => { const y = (0.04 + 0.22 * lv) * Math.sin(r * 12 - t * 10) * Math.exp(-r * 1.3) + 0.05 * lv * (1 - r); return [x, -Math.abs(y) * 0.2 + y, z, 0.2 + 4 * Math.abs(y) + 0.4 * lv * (1 - r), 40 * Math.abs(y) * 4]; },
        }, 0);
        apply(q, o); q.r = 0.7 + 0.3 * (1 - r);
      }
    },
  };
  // b: Strings. Seven strings of light across the form, at different depths, like a harp seen from the side. Idle:
  // each hums its own slow harmonic. Listening: they bow toward you and tremble with the sound. Thinking: they twist
  // into a braid. Speaking: an oscilloscope, each string a different overtone of the voice.
  const STR_N = 7, STR_K = 70;
  const waveStrings = {
    pitch: 0.18,
    init(me) { me.chains = []; for (let s = 0; s < STR_N; s++) { const idx = []; for (let k = 0; k < STR_K; k++) { idx.push(me.P.length); P(me, 1, () => ({s, u: k / (STR_K - 1), inChain: true})); } me.chains.push({idx, a: 0.9, w: 1}); } },
    step(me, t, dt, lv) {
      const tw = me.toward;
      for (const q of me.P) {
        const x = (q.u * 2 - 1) * 0.85, sc = q.s / (STR_N - 1) * 2 - 1, env = Math.sin(q.u * Math.PI), harm = q.s + 1;
        const o = blend({
          idle: () => [x, sc * 0.36 + 0.05 * env * Math.sin(t * (0.6 + 0.2 * harm) + q.s) * Math.sin(q.u * Math.PI * harm), sc * 0.28, 0.3 + 0.35 * env, sc * 30],
          listening: () => { const bow = 0.22 * env, y = sc * 0.3 + 0.03 * env * Math.sin(q.u * 30 + t * 20) * (0.3 + lv);
            return [x + tw[0] * bow, y + tw[1] * bow, sc * 0.18 + tw[2] * bow, 0.3 + 0.5 * env + 0.3 * lv, -20]; },
          thinking: () => { const ang = q.s / STR_N * TAU + q.u * Math.PI * 2.2 - t * 1.8, rr = 0.26 * (0.4 + 0.6 * env);
            return [x, Math.cos(ang) * rr, Math.sin(ang) * rr, 0.3 + 0.5 * env * (0.5 + 0.5 * Math.cos(ang)), 40 * Math.cos(ang)]; },
          speaking: () => { const amp = lv * (0.12 + 0.1 * (1 - Math.abs(sc))), y = sc * 0.32 + amp * env * Math.sin(q.u * Math.PI * (2 + q.s) - t * (8 + q.s * 2));
            return [x, y, sc * 0.26, 0.3 + 0.4 * env + 2.5 * Math.abs(y - sc * 0.32), 30 * sc]; },
        }, 0);
        apply(q, o); q.r = 0.72;
      }
    },
  };

  // ================================================================ 9.5 Orbits
  // a: Atom. Three rings of light around a nucleus, an electron with a comet's tail on each. Listening: the rings turn
  // to face you and settle into concentric circles (a target, an ear). Thinking: the rings precess fast and the
  // electrons race. Speaking: the nucleus swells with the voice and each ring breathes in turn.
  const RING_K = 84, TAIL = 16;
  const ringNormal = (k, t, spin) => { const tilt = k * Math.PI / 3; return norm(rotY([0, Math.cos(tilt + 0.4), Math.sin(tilt + 0.4)], k * 2.1 + spin)); };
  const orbitsAtom = {
    init(me) {
      me.chains = [];
      for (let k = 0; k < 3; k++) { const ri = []; for (let j = 0; j < RING_K; j++) { ri.push(me.P.length); P(me, 1, () => ({ring: k, a: j / RING_K * TAU, inChain: true})); } me.chains.push({idx: ri, closed: true, a: 0.75, w: 0.8});
        const ti = []; for (let j = 0; j < TAIL; j++) { ti.push(me.P.length); P(me, 1, () => ({elec: k, j})); } me.chains.push({idx: ti, a: 0.8, w: 1.6}); }
      P(me, 46, i => ({nuc: fib(46)[i]}));
      me.d.ea = [0, 2.1, 4.2]; me.d.prec = 0;
    },
    step(me, t, dt, lv) {
      const tw = me.toward; me.d.prec += dt * (0.12 + 1.6 * W.thinking);
      for (let k = 0; k < 3; k++) me.d.ea[k] += dt * (1.1 + 0.25 * k) * (1 + 2.2 * W.thinking) * (1 - 0.6 * W.listening);
      const radius = k => { const base = 0.5 + 0.12 * k; return lerp(base, 0.36 + 0.18 * k, W.listening) * (1 + W.speaking * lv * 0.12 * Math.max(0, Math.sin(t * 9 - k * 1.3))); };
      const nrm = k => norm(mix3(ringNormal(k, t, me.d.prec * (k % 2 ? 1 : -1.3)), tw, W.listening * 0.97));
      const N = [0, 1, 2].map(nrm), Rr = [0, 1, 2].map(radius);
      for (const q of me.P) {
        if (q.nuc) { const r = 0.1 * (1 + 0.6 * lv * W.speaking + 0.05 * Math.sin(t * 3)); q.tg = [q.nuc[0] * r, q.nuc[1] * r, q.nuc[2] * r]; q.b = 0.75 + 0.5 * lv; q.r = 1.05; q.h = 25; continue; }
        if (q.ring !== undefined) { q.tg = circ(N[q.ring], Rr[q.ring], q.a); q.b = 0.32 + 0.12 * W.listening + 0.25 * W.speaking * lv; q.h = q.ring * 40 - 40; q.r = 0.7; continue; }
        const k = q.elec, a = me.d.ea[k] - q.j * 0.06 * (1 + 1.5 * W.thinking); q.tg = circ(N[k], Rr[k], a); q.pace = 3;
        q.b = q.j === 0 ? 1.3 : 0.75 * Math.pow(1 - q.j / TAIL, 1.6); q.r = q.j === 0 ? 1.9 : 1.1 * (1 - q.j / TAIL) + 0.3; q.h = k * 40 - 40 + 10;
      }
    },
  };
  // b: Orrery. Five planets on orbits in one tilted plane, inner ones faster. Listening: the plane turns face-on to
  // you and slows. Thinking: the planets swing into a line (an alignment), then let go. Speaking: the orbit paths
  // ripple outward from the sun with the voice.
  const ORB_N = 5, ORB_PATH = 64;
  const orbitsOrrery = {
    pitch: 0.48,
    init(me) {
      me.chains = [];
      for (let k = 0; k < ORB_N; k++) { const pi = []; for (let j = 0; j < ORB_PATH; j++) { pi.push(me.P.length); P(me, 1, () => ({path: k, a: j / ORB_PATH * TAU, inChain: true})); } me.chains.push({idx: pi, closed: true, a: 0.8, w: 0.7}); P(me, 1, () => ({planet: k})); for (let m = 0; m < (k === 3 ? 2 : k === 1 ? 1 : 0); m++) P(me, 1, () => ({moon: k, m})); }
      P(me, 36, i => ({sun: fib(36)[i]}));
      me.d.pa = [0, 1, 2, 3, 4].map(k => k * 1.7);
    },
    step(me, t, dt, lv) {
      const tw = me.toward, n = norm(mix3([0, 1, 0], tw, W.listening * 0.95));
      me.d.n = n;
      for (let k = 0; k < ORB_N; k++) me.d.pa[k] += dt * (1.3 / Math.pow(k + 1, 0.9)) * (1 - 0.7 * W.listening);
      const align = W.thinking * smooth(0.5 + 0.5 * Math.sin(t * 0.9)), common = t * 0.4;
      const rad = k => 0.22 + k * 0.14;
      const angOf = k => { let a = me.d.pa[k] % TAU, d = ((common - a) % TAU + TAU + Math.PI) % TAU - Math.PI; return a + d * align; };
      for (const q of me.P) {
        if (q.sun) { const r = 0.1 * (1 + 0.5 * lv * W.speaking + 0.04 * Math.sin(t * 2)); q.tg = [q.sun[0] * r, q.sun[1] * r, q.sun[2] * r]; q.b = 0.85 + 0.4 * lv; q.r = 1.15; q.h = 30; continue; }
        if (q.path !== undefined) { const r = rad(q.path) * (1 + W.speaking * lv * 0.06 * Math.sin(q.a * 6 - t * 8 + q.path)); q.tg = circ(n, r, q.a); q.b = 0.28 + 0.2 * W.speaking * lv + 0.1 * align; q.r = 0.55; q.h = q.path * 18 - 30; continue; }
        if (q.planet !== undefined) { q.tg = circ(n, rad(q.planet), angOf(q.planet)); q.b = 1.05 + 0.5 * align; q.r = 1.3 + 0.25 * (q.planet % 3); q.h = [0, 40, -40, 80, 20][q.planet]; q.pace = 3; continue; }
        const pc = circ(n, rad(q.moon), angOf(q.moon)), ma = t * (2.5 + q.m) + q.m * 3, mo = circ(n, 0.06 + 0.03 * q.m, ma);
        q.tg = [pc[0] + mo[0], pc[1] + mo[1], pc[2] + mo[2]]; q.b = 0.6; q.r = 0.6; q.h = 10; q.pace = 3;
      }
    },
  };

  // ================================================================ the openings: one for each style
  // Each gets the intro as u from 0 to 1 (FORM_S seconds at speed 1) and moves its points' targets from where they
  // start to where the style wants them; the engine's springs make the flight. On the splash the canvas is the whole
  // screen, so points that start far out fly in from its edges.
  const loc = (u, delay, dur) => smooth((u - delay) / dur);
  const bumpAt = (x, w) => Math.exp(-(x / w) * (x / w));
  function aboutAxis(v, n, a) {  // Rodrigues: v turned by a around the unit axis n
    const c = Math.cos(a), s2 = Math.sin(a), d = v[0] * n[0] + v[1] * n[1] + v[2] * n[2], x = cross(n, v);
    return [v[0] * c + x[0] * s2 + n[0] * d * (1 - c), v[1] * c + x[1] * s2 + n[1] * d * (1 - c), v[2] * c + x[2] * s2 + n[2] * d * (1 - c)];
  }
  const INTRO = {
    // Grid: the cube assembles layer by layer, each point dropping in from above and outside and flashing as it locks
    grid(q, i, u) { const lay = (q.g[1] + 1) / 2, e = loc(u, 0.04 + (1 - lay) * 0.42, 0.38), T = q.tg;
      const st0 = [T[0] * 2.6, T[1] * 2.6 - 2.2, T[2] * 2.6]; q.tg = mix3(st0, T, e);
      q.b = q.b * e + 0.9 * Math.sin(Math.PI * clamp((e - 0.8) / 0.2)); },
    // Rain: the first drops fall in from the top of the screen, column after column, and the rain begins
    rain(q, i, u) { const e = loc(u, ((q.col * 0.37) % 1) * 0.5, 0.42), T = q.tg; q.tg = [T[0], T[1] - 3 * (1 - e), T[2]]; q.b = q.b * e + 0.5 * bumpAt(1 - e, 0.15) * (e > 0 ? 1 : 0); },
    // Facet: the crystal draws itself, a bright tip of light racing along each edge from one corner to the next
    facet(q, i, u, me) {
      if (q.kind === "spark") { q.b *= clamp((u - 0.85) / 0.15); return; }
      if (q.kind === "vert") { q.b *= loc(u, 0, 0.25); q.b += 0.8 * bumpAt(u - 0.05, 0.08); return; }
      const es = (q.ei % 30) / 30 * 0.45, prog = clamp((u - es) / 0.42) * 1.05, A = ICO[q.ia];
      if (q.f > prog) { q.tg = [A[0] * 0.66, A[1] * 0.66, A[2] * 0.66]; q.b = 0; return; }
      q.b += 1.3 * bumpAt(prog - q.f, 0.1) * (prog < 1.04 ? 1 : 0); },
    // Shards: slivers of light shoot in from far away, one after another, and lock into the core, which then flares
    shards(q, i, u) {
      if (q.core) { const k = loc(u, 0.55, 0.3); q.tg = q.tg.map(v => v * (0.2 + 0.8 * k)); q.b = q.b * k + 1.2 * bumpAt(u - 0.82, 0.08); return; }
      const e = loc(u, ((q.s * 0.618) % 1) * 0.5, 0.35), T = q.tg; q.tg = T.map(v => v * (1 + 4 * (1 - e))); q.b = q.b * (0.3 + 0.7 * e) * (e > 0 ? 1 : 0) + 0.7 * bumpAt(1 - e, 0.12); },
    // Flock: the birds stream in from off one side in a long curve, a murmuration arriving, and settle into the flock
    flock(q, i, u) { const e = loc(u, q.sx * 0.35, 0.55), a = q.a, T = q.tg, arc = Math.sin(Math.PI * e);
      const st0 = [-3.6 + 0.5 * Math.cos(a), 0.9 * Math.sin(a * 2) - 0.4, 0.5 * Math.sin(a)];
      const m = mix3(st0, T, e); q.tg = [m[0], m[1] - 0.7 * arc, m[2] + 0.7 * arc]; q.b *= 0.35 + 0.65 * e; },
    // Fireflies: one by one the lights wake in the dark, each rising a little and flaring as it comes on
    fireflies(q, i, u) { const on = loc(u, ((q.idx * 0.618) % 1) * 0.75, 0.14); q.tg = [q.tg[0], q.tg[1] + 0.25 * (1 - on), q.tg[2]];
      q.b = on > 0 ? q.b * on + 1.3 * Math.sin(Math.PI * on) : 0; },
    // Field: a drop lands in the middle and one ripple runs out across the dark, laying the sheet of light behind it
    field(q, i, u) { const front = u * 1.3 - 0.05, d = q.rr - front, vis = smooth(-d * 5 + 0.5);
      q.tg = [q.tg[0], q.tg[1] - 0.2 * bumpAt(d, 0.08) * (1 - 0.6 * u), q.tg[2]]; q.b = q.b * vis + 1.2 * bumpAt(d, 0.07); },
    // Strings: plucked one after another, each drawn across from the left and ringing hard before it settles
    strings(q, i, u) { const dl = q.s * 0.08, e = loc(u, dl, 0.32), ring = u > dl ? Math.exp(-(u - dl) * 5) : 0;
      if (q.u > e * 1.05) { q.tg = [-0.85, q.tg[1], q.tg[2]]; q.b = 0; return; }
      q.tg = [q.tg[0], q.tg[1] + 0.22 * ring * Math.sin(q.u * Math.PI) * Math.sin((u - dl) * 70), q.tg[2]]; q.b += 0.9 * bumpAt(q.u - e, 0.06) + 0.6 * ring; },
    // Atom: the nucleus ignites, then each ring spins out of it in turn with its electron
    atom(q, i, u) {
      if (q.nuc) { const k = loc(u, 0, 0.25); q.tg = q.tg.map(v => v * k); q.b = q.b * k + 1.4 * Math.sin(Math.PI * clamp(u / 0.35)); return; }
      const k = q.ring !== undefined ? q.ring : q.elec, e = loc(u, 0.22 + k * 0.16, 0.38);
      q.tg = rotY(q.tg.map(v => v * e), (1 - e) * 2.5); q.b *= e; },
    // Orrery: the sun ignites, then the planets spiral out from it to their orbits, inner ones first
    orrery(q, i, u, me) {
      if (q.sun) { const k = loc(u, 0, 0.25); q.tg = q.tg.map(v => v * k); q.b = q.b * k + 1.3 * Math.sin(Math.PI * clamp(u / 0.35)); return; }
      const k = q.path !== undefined ? q.path : q.planet !== undefined ? q.planet : q.moon, e = loc(u, 0.18 + k * 0.11, 0.42);
      const n = me.d.n || [0, 1, 0]; q.tg = aboutAxis(q.tg.map(v => v * e), n, (1 - e) * 3.5); q.b *= q.path !== undefined ? e : 0.2 + 0.8 * e; },
  };
  const FORMS = {grid: latticeGrid, rain: latticeRain, facet: crystalFacet, shards: crystalShards, flock: swarmFlock, fireflies: swarmFireflies,
    field: waveField, strings: waveStrings, atom: orbitsAtom, orrery: orbitsOrrery};
  for (const k in FORMS) FORMS[k].name = k;
  const FORM_S = 2.4;  // an opening's length at speed 1 (seconds)

  window.ThetaOrb9 = {
    styles: Object.keys(FORMS), FORM_S,
    // one frame for one orb: its states come from orb.sw (eased), its color from its look; intro (0 to 1) plays the
    // style's opening, null draws it as it is
    draw(orb, g, style, t, lv, intro) {
      const sty = FORMS[style]; if (!sty) return false;
      const L = orb._L(), sw = orb.sw || {};
      cur.hue = L.hue; cur.sat = L.sat; cur.light = L.light;
      const busy = Math.min(1, (sw.thinking || 0) + (sw.speaking || 0) + (sw.waiting || 0));
      W = {idle: 1 - busy, listening: sw.waiting || 0, thinking: sw.thinking || 0, speaking: sw.speaking || 0};
      const dpr = orb.dpr || 1, o = orb.opt, Wc = orb.W, Hc = orb.H;
      const R = o.radiusPx ? o.radiusPx * dpr * 1.45 : Math.min(Wc, Hc) * 0.24 * (o.scale || 1) * 1.3, css = R / dpr;
      orb._g9 = orb._g9 || {}; const me = orb._g9[style] || (orb._g9[style] = {});
      g.save();
      render(g, {S: Math.min(Wc, Hc), W: Wc, H: Hc, cx: Wc / 2, cy: Hc / 2, R, small: css < 45, bold: css < 45 ? 1.7 : css < 110 ? 1.3 : 1}, t, Math.max(lv, 0.35 * (sw.speaking || 0) * (0.6 + 0.4 * Math.abs(Math.sin(t * 9)))), me, sty, intro);
      g.restore(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
      return true;
    },
  };
})();
