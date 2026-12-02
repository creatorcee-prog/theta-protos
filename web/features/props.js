/* props: the agents and workers act out what they're doing (the approved proposal: docs/FEATURES.md, the Activity
 * Props page). Each look family has its own props: Default dots (a magnifier of dots, a paper plane...), Lattice
 * (scanning planes, packets), Crystal (lens beams, shards), Swarm (scouts, a V of birds), Wave (sonar, wave packets),
 * Orbits (probes, comets) and Marble (light leaving the glass). Ten steps: search, read, write, send, browse, call,
 * helpers, image, file, wait.
 *   - the chat: while Theta (or an agent) works, its typing globe acts out the current step (the "activity" events)
 *   - Home: a running worker's row acts out its current step (GET /api/workers: job.doing)
 * ThetaProps.mount(canvas, {style, color, kind}) -> {set({kind, style, color}), stop()}. Reduce Motion: one still
 * frame. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  const TAU = Math.PI * 2;
  const col = (h, l, a, s = 95) => `hsla(${(h % 360 + 360) % 360},${s}%,${l}%,${a})`;

  // ---------------------------------------------------------------- materials: how one particle is drawn
  function particle(g, f, x, y, r, h, a) {
    if (a <= 0.01) return;
    g.fillStyle = col(h, 66, a); g.strokeStyle = col(h, 70, a);
    if (f === "lattice") { g.fillRect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8); return; }
    if (f === "crystal") { g.beginPath(); g.moveTo(x, y - r * 1.6); g.lineTo(x + r * 0.7, y); g.lineTo(x, y + r * 1.6); g.lineTo(x - r * 0.7, y); g.closePath(); g.fill(); return; }
    if (f === "swarm") { g.shadowColor = col(h, 60, a); g.shadowBlur = r * 4; g.beginPath(); g.arc(x, y, r * 0.8, 0, TAU); g.fill(); g.shadowBlur = 0; return; }
    if (f === "marble") { const gr = g.createRadialGradient(x, y, 0, x, y, r * 2.2); gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(.35, col(h, 75, a * .8)); gr.addColorStop(1, col(h, 70, 0)); g.fillStyle = gr; g.beginPath(); g.arc(x, y, r * 2.2, 0, TAU); g.fill(); return; }
    if (f === "orbits") { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.fillStyle = col(h, 92, a); g.beginPath(); g.arc(x, y, r * 0.4, 0, TAU); g.fill(); return; }
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  }
  // the family's resting body: a small cloud in its own shape
  const AV = 1.3;  // avatars bigger in the step animations
  function marble(g, c, R, t, h, a = 1) {  // a glass sphere with light inside (the Marble family's body)
    const glass = g.createRadialGradient(c.x - R * .2, c.y - R * .25, R * .05, c.x, c.y, R);
    glass.addColorStop(0, `rgba(30,30,40,${.85 * a})`); glass.addColorStop(1, `rgba(8,8,14,${.95 * a})`);
    g.globalCompositeOperation = "source-over"; g.fillStyle = glass; g.beginPath(); g.arc(c.x, c.y, R, 0, TAU); g.fill();
    g.globalCompositeOperation = "lighter"; g.save(); g.beginPath(); g.arc(c.x, c.y, R * .97, 0, TAU); g.clip();
    for (let k = 0; k < 3; k++) {  // ribbons of light turning inside
      const hh = h + [0, 120, -60][k], ang = t * (0.6 + k * .25) + k * 2;
      g.save(); g.translate(c.x, c.y); g.rotate(ang); g.scale(1, .32 + .1 * Math.sin(t + k));
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, R * .9); gr.addColorStop(0, col(hh, 75, .95 * a)); gr.addColorStop(.5, col(hh, 65, .45 * a)); gr.addColorStop(1, col(hh, 60, 0));
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, R * .9, 0, TAU); g.fill(); g.restore();
    }
    const core = g.createRadialGradient(c.x, c.y, 0, c.x, c.y, R * .35); core.addColorStop(0, `rgba(255,255,255,${.85 * a})`); core.addColorStop(1, col(h, 80, 0));
    g.fillStyle = core; g.beginPath(); g.arc(c.x, c.y, R * .35, 0, TAU); g.fill(); g.restore();
    g.strokeStyle = col(h + 40, 85, .55 * a); g.lineWidth = Math.max(1, R * .04); g.beginPath(); g.arc(c.x, c.y, R * .98, 0, TAU); g.stroke();  // the Fresnel rim
    const hl = g.createRadialGradient(c.x - R * .35, c.y - R * .45, 0, c.x - R * .35, c.y - R * .45, R * .3); hl.addColorStop(0, `rgba(255,255,255,${.35 * a})`); hl.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = hl; g.beginPath(); g.arc(c.x - R * .35, c.y - R * .45, R * .3, 0, TAU); g.fill();
  }
  function body(g, f, c, R, t, h, a = 1, n = 60) {
    R *= AV; a = Math.min(1, a * 1.25);
    const hr = Math.min(R * 1.5, c.x, c.y, g.canvas.width - c.x, g.canvas.height - c.y);  // never past the canvas edge (a square showed)
    const halo = g.createRadialGradient(c.x, c.y, 0, c.x, c.y, hr); halo.addColorStop(0, col(h, 65, .28 * a)); halo.addColorStop(1, col(h, 60, 0));
    g.fillStyle = halo; g.beginPath(); g.arc(c.x, c.y, hr, 0, TAU); g.fill();  // brighter: a glow behind every avatar
    if (f === "marble") { marble(g, c, R, t, h, a); return; }
    for (let i = 0; i < n; i++) {
      let x, y;
      if (f === "lattice") { const k = Math.round(Math.cbrt(n)), gx = i % k, gy = Math.floor(i / k) % k, gz = Math.floor(i / k / k); const s = R * 0.6, X = (gx / (k - 1) - .5) * s * 2, Y = (gy / (k - 1) - .5) * s * 2, Z = (gz / (k - 1) - .5) * s * 2, ya = t * .4; x = X * Math.cos(ya) + Z * Math.sin(ya); y = Y * .9 + (Z * Math.cos(ya) - X * Math.sin(ya)) * .25; }
      else if (f === "wave") { const s = i % 6, u = Math.floor(i / 6) / (n / 6); x = (u * 2 - 1) * R; y = (s - 2.5) * R * 0.16 + Math.sin(u * 7 + t * 2 + s) * R * 0.05; }
      else if (f === "orbits") { const ring = i % 3, ang = i * 0.7 + t * (0.6 + ring * 0.3); x = Math.cos(ang) * R * (0.4 + ring * 0.25); y = Math.sin(ang) * R * (0.4 + ring * 0.25) * (0.35 + ring * 0.2); }
      else { const yy = 1 - (i + .5) / n * 2, rr = Math.sqrt(1 - yy * yy), th = i * 2.39996 + t * .4; x = Math.cos(th) * rr * R * (f === "swarm" ? 1 + 0.15 * Math.sin(t * 2 + i) : 1); y = yy * R; }
      particle(g, f, c.x + x, c.y + y, R * 0.06, h + (i % 5) * 6, a * (0.75 + 0.25 * Math.sin(i + t)));
    }
    if (f === "orbits") { g.fillStyle = col(h + 30, 80, .9 * a); g.beginPath(); g.arc(c.x, c.y, R * .12, 0, TAU); g.fill(); }
  }

  // ---------------------------------------------------------------- the props: one choreography per step, in the family's material
  const ease = k => k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
  function act(g, f, a, c, R, t, h) {
    const cyc = (t % 3) / 3, P = (x, y, r = R * .05, hh = h, al = 1) => particle(g, f, x, y, r, hh, al);
    g.lineCap = "round"; g.lineJoin = "round";
    if (f === "marble" && ["search", "write", "send", "call", "helpers", "file", "wait"].includes(a)) { marbleAct(g, a, c, R, t, h, cyc, P); return; }
    if (a === "search") {
      if (f === "swarm") { body(g, f, c, R * .55, t, h, .8, 40); for (let k = 0; k < 6; k++) { const ang = k / 6 * TAU + .3, d = Math.sin(cyc * Math.PI) * R * 1.0; P(c.x + Math.cos(ang) * d, c.y + Math.sin(ang) * d, R * .05, h + 20, 1); if (cyc > .45 && cyc < .55) P(c.x + Math.cos(ang) * d, c.y + Math.sin(ang) * d, R * .12, 50, .5); } return; }
      if (f === "wave") { body(g, f, c, R * .5, t, h, .6, 36); for (let k = 0; k < 3; k++) { const q = (cyc + k / 3) % 1; g.strokeStyle = col(h, 70, (1 - q) * .8); g.lineWidth = 2; g.beginPath(); g.arc(c.x, c.y, q * R * 1.3, 0, TAU); g.stroke(); } const eq = (cyc * 2) % 1; P(c.x + R * .9, c.y - R * .3, R * .07, 50, eq > .6 ? 1 - (eq - .6) * 2.5 : 0); return; }
      if (f === "orbits") { body(g, f, c, R * .6, t, h, .7, 30); const q = Math.sin(cyc * Math.PI), ang = t * 1.4; const px = c.x + Math.cos(ang) * R * (.6 + .5 * q), py = c.y + Math.sin(ang) * R * (.6 + .5 * q) * .6; g.strokeStyle = col(h, 70, .4); g.lineWidth = 1.5; g.beginPath(); g.moveTo(c.x, c.y); g.lineTo(px, py); g.stroke(); P(px, py, R * .08, 40); g.strokeStyle = col(40, 70, .5 * q); g.beginPath(); g.arc(px, py, R * .25 * q, ang - .6, ang + .6); g.stroke(); return; }
      if (f === "lattice") { body(g, f, c, R, t, h, .5, 64); const y = c.y + (ease(cyc) * 2 - 1) * R * .7; g.fillStyle = col(h, 70, .25); g.fillRect(c.x - R * .8, y - 2, R * 1.6, 4); for (let k = 0; k < 4; k++) P(c.x + (k - 1.5) * R * .35, y, R * .07, 50, Math.abs(Math.sin(k * 3 + t * 3)) > .7 ? 1 : 0); return; }
      if (f === "crystal") { body(g, f, c, R * .55, t, h, .7, 30); const ang = -1 + Math.sin(t * 1.5) * .8; const g2 = g.createLinearGradient(c.x, c.y, c.x + Math.cos(ang) * R * 1.6, c.y + Math.sin(ang) * R * 1.6); g2.addColorStop(0, col(h, 80, .6)); g2.addColorStop(1, col(h, 80, 0)); g.strokeStyle = g2; g.lineWidth = R * .18; g.beginPath(); g.moveTo(c.x, c.y); g.lineTo(c.x + Math.cos(ang) * R * 1.6, c.y + Math.sin(ang) * R * 1.6); g.stroke(); if (Math.abs(Math.sin(t * 1.5)) < .15) P(c.x + Math.cos(ang) * R * 1.1, c.y + Math.sin(ang) * R * 1.1, R * .1, 50); return; }
      // dots: a magnifier of dots sweeping across the globe
      body(g, f, c, R, t, h, .45, 60); const mx = c.x + Math.sin(t * 1.3) * R * .45, my = c.y + Math.cos(t * 1.1) * R * .3;
      for (let k = 0; k < 18; k++) P(mx + Math.cos(k / 18 * TAU) * R * .32, my + Math.sin(k / 18 * TAU) * R * .32, R * .045, h + 10);
      for (let k = 0; k < 5; k++) P(mx + R * (.25 + k * .08), my + R * (.25 + k * .08), R * .05, h + 10);
      return;
    }
    if (a === "read") {
      body(g, f, { x: c.x - R * .75, y: c.y }, R * .32, t, h, .8, 24);
      for (let line = 0; line < 5; line++) { const y = c.y - R * .5 + line * R * .25, off = ((t * 40 + line * 30) % (R * 1.2)); const len = R * (.6 + .3 * Math.sin(line * 2)); for (let k = 0; k < 8; k++) { const x = c.x - R * .2 + ((k / 8) * len + off) % (R * 1.2); P(x, y, R * .03, h + line * 5, .4 + .6 * (1 - Math.abs((x - c.x) / R))); } }
      if (f === "orbits") { g.strokeStyle = col(h, 70, .25); g.beginPath(); g.ellipse(c.x + R * .3, c.y, R * .55, R * .6, 0, 0, TAU); g.stroke(); }
      return;
    }
    if (a === "write") {
      body(g, f, { x: c.x - R * .6, y: c.y - R * .4 }, R * .3, t, h, .8, 24);
      const prog = cyc;
      for (let line = 0; line < 3; line++) { const lp = Math.min(1, Math.max(0, prog * 3 - line)); const y = c.y + line * R * .28 - R * .05; const x0 = c.x - R * .7, w = R * 1.4 * lp;
        if (f === "wave") { g.strokeStyle = col(h, 72, .9); g.lineWidth = 2; g.beginPath(); for (let x = 0; x <= w; x += 3) g.lineTo(x0 + x, y + Math.sin(x * .12 + line) * R * .05); g.stroke(); }
        else for (let x = 0; x < w; x += R * .09) P(x0 + x, y, R * .04, h + 8, .9);
        if (lp > 0 && lp < 1) { P(x0 + w, y - R * .06, R * .07, 50); } }
      return;
    }
    if (a === "send") {
      const q = ease(cyc), sx = c.x - R * .4 + q * R * 1.8, sy = c.y + R * .1 - q * R * .9;
      body(g, f, { x: c.x - R * .4, y: c.y + R * .1 }, R * .45, t, h, .8, 36);
      if (f === "swarm") { for (let k = 0; k < 7; k++) { const off = Math.abs(k - 3); P(sx - off * R * .1, sy + (k - 3) * R * .07 + off * R * .02, R * .045, h + 20, 1 - q * .6); } return; }
      if (f === "orbits") { for (let k = 0; k < 12; k++) P(sx - k * R * .06, sy + k * R * .03, R * .06 * (1 - k / 12), 30 + k * 4, (1 - k / 12) * (1 - q * .5)); return; }
      if (f === "wave") { g.strokeStyle = col(h, 72, 1 - q); g.lineWidth = 2.5; g.beginPath(); for (let x = -R * .4; x <= R * .4; x += 3) g.lineTo(sx + x, sy + Math.sin(x * .2) * R * .1 * Math.exp(-(x * x) / (R * R * .05))); g.stroke(); return; }
      if (f === "crystal") { g.save(); g.translate(sx, sy); g.rotate(-.45); g.fillStyle = col(h, 75, 1 - q * .4); g.beginPath(); g.moveTo(R * .25, 0); g.lineTo(-R * .15, -R * .06); g.lineTo(-R * .15, R * .06); g.closePath(); g.fill(); g.restore(); return; }
      if (f === "lattice") { for (let k = 0; k < 4; k++) P(sx - k * R * .06, sy, R * .05, h + 15, 1 - q * .5); return; }
      // dots: a paper plane made of dots
      const pts = [[0, 0], [-.3, -.12], [-.3, .02], [-.22, .1], [-.12, -.05], [-.2, -.08], [-.1, .02]];
      for (const [px, py] of pts) P(sx + px * R, sy + py * R, R * .045, h + 10, 1 - q * .5);
      return;
    }
    if (a === "browse") {
      const w = R * 1.6, hh = R * 1.15, x0 = c.x - w / 2, y0 = c.y - hh / 2;
      g.strokeStyle = col(h, 70, .7); g.lineWidth = 1.5; g.strokeRect(x0, y0, w, hh); g.beginPath(); g.moveTo(x0, y0 + R * .16); g.lineTo(x0 + w, y0 + R * .16); g.stroke();
      for (let k = 0; k < 3; k++) P(x0 + R * (.08 + k * .09), y0 + R * .08, R * .03, [0, 40, 120][k]);
      g.save(); g.beginPath(); g.rect(x0 + 2, y0 + R * .18, w - 4, hh - R * .2); g.clip();
      const sc = (t * R * .25) % (R * .5);
      for (let row = 0; row < 7; row++) { const y = y0 + R * .3 + row * R * .25 - sc; for (let k = 0; k < (row % 3 === 0 ? 4 : 9); k++) P(x0 + R * .12 + k * R * .15, y, row % 3 === 0 ? R * .06 : R * .03, h + row * 6, .8); }
      g.restore();
      body(g, f, { x: x0 + w - R * .05, y: y0 + hh * .7 }, R * .14, t, h, .9, 14);
      return;
    }
    if (a === "call") {
      body(g, f, c, R * .55, t, h, .85, 40);
      const lv = .5 + .5 * Math.sin(t * 9) * Math.sin(t * 2.3);
      if (f === "wave" || f === "lattice") { for (let k = -6; k <= 6; k++) { const hgt = R * .08 + R * .5 * lv * Math.abs(Math.sin(k * .8 + t * 7)); P(c.x + k * R * .12, c.y + R * .85 - hgt, R * .035, h + 20, .9); } }
      for (let k = 0; k < 3; k++) { const q = (t * .8 + k / 3) % 1; g.strokeStyle = col(h + 20, 70, (1 - q) * .7 * (.4 + lv)); g.lineWidth = 2; g.beginPath(); g.arc(c.x, c.y, R * (.6 + q * .7), -1, 1); g.stroke(); g.beginPath(); g.arc(c.x, c.y, R * (.6 + q * .7), Math.PI - 1, Math.PI + 1); g.stroke(); }
      return;
    }
    if (a === "helpers") {
      body(g, f, c, R * .55, t, h, .9, 40);
      for (let k = 0; k < 3; k++) { const ang = k / 3 * TAU + t * .7, d = R * (.85 + .1 * Math.sin(t * 2 + k)), q = Math.min(1, cyc * 3); const x = c.x + Math.cos(ang) * d * q, y = c.y + Math.sin(ang) * d * q;
        body(g, f, { x, y }, R * .2, t + k, h + 30 + k * 25, .9, 16); g.strokeStyle = col(h, 70, .15); g.beginPath(); g.moveTo(c.x, c.y); g.lineTo(x, y); g.stroke(); }
      return;
    }
    if (a === "image") {
      const w = R * 1.3, x0 = c.x - w / 2, y0 = c.y - w / 2, n = 10, done = cyc * n * n;
      g.strokeStyle = col(0, 0, .3, 0); g.lineWidth = 1; g.strokeRect(x0, y0, w, w);
      for (let i = 0; i < n * n; i++) { if (i > done) break; const gx = i % n, gy = Math.floor(i / n); const hue = f === "crystal" ? gx * 30 : h + gy * 14 + gx * 6;
        const x = x0 + (gx + .5) * w / n, y = y0 + (gy + .5) * w / n; g.fillStyle = col(hue, 50 + 15 * Math.sin(gx + gy), .9); if (f === "lattice") g.fillRect(x - w / n / 2 + 1, y - w / n / 2 + 1, w / n - 2, w / n - 2); else P(x, y, w / n * .4, hue, .9); }
      if (f === "crystal") { body(g, f, { x: c.x - R * .9, y: c.y - R * .7 }, R * .18, t, h, .9, 10); }
      return;
    }
    if (a === "file") {
      const fx = c.x + R * .45, fy = c.y + R * .35;
      g.strokeStyle = col(h, 70, .7); g.lineWidth = 1.5; g.beginPath(); g.moveTo(fx - R * .4, fy - R * .15); g.lineTo(fx - R * .15, fy - R * .15); g.lineTo(fx - R * .08, fy - R * .24); g.lineTo(fx + R * .4, fy - R * .24); g.lineTo(fx + R * .4, fy + R * .3); g.lineTo(fx - R * .4, fy + R * .3); g.closePath(); g.stroke();
      body(g, f, { x: c.x - R * .45, y: c.y - R * .35 }, R * .35, t, h, .8, 30);
      for (let k = 0; k < 8; k++) { const q = ((cyc + k / 8) % 1), e = ease(q); const x = c.x - R * .45 + (fx - c.x + R * .45) * e, y = c.y - R * .35 + (fy - c.y + R * .35) * e - Math.sin(e * Math.PI) * R * .35; P(x, y, R * .04, h + 10, 1 - q * .7); }
      g.fillStyle = col(h, 80, .9); g.font = `${R * .14}px system-ui`; g.fillText("#tag", fx - R * .3, fy + R * .12);
      return;
    }
    if (a === "wait") {
      const b = .5 + .5 * Math.sin(t * 1.6);
      body(g, f, c, R * (.7 + .04 * b), t * .3, h + 40 * b, .55 + .45 * b, 50);
      g.strokeStyle = col(h + 40, 72, .25 + .35 * b); g.lineWidth = 2; g.beginPath(); g.arc(c.x, c.y, R * (.95 + .08 * b), 0, TAU); g.stroke();
      g.fillStyle = col(h + 40, 90, .5 + .5 * b); g.font = `600 ${R * .35}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("?", c.x, c.y); g.textAlign = "start"; g.textBaseline = "alphabetic";
    }
  }

  function marbleAct(g, a, c, R, t, h, cyc, P) {
    const M = R * AV * .62;
    if (a === "search") { body(g, "marble", c, R * .62, t, h); const ang = -.9 + Math.sin(t * 1.2) * .9;
      const bm = g.createLinearGradient(c.x, c.y, c.x + Math.cos(ang) * R * 1.8, c.y + Math.sin(ang) * R * 1.8); bm.addColorStop(0, col(h + 40, 85, .75)); bm.addColorStop(1, col(h + 40, 80, 0));
      g.fillStyle = bm; g.beginPath(); g.moveTo(c.x + Math.cos(ang - .5) * M, c.y + Math.sin(ang - .5) * M); g.lineTo(c.x + Math.cos(ang - .22) * R * 1.8, c.y + Math.sin(ang - .22) * R * 1.8);
      g.lineTo(c.x + Math.cos(ang + .22) * R * 1.8, c.y + Math.sin(ang + .22) * R * 1.8); g.lineTo(c.x + Math.cos(ang + .5) * M, c.y + Math.sin(ang + .5) * M); g.closePath(); g.fill();
      if (Math.abs(Math.sin(t * 1.2)) < .2) P(c.x + Math.cos(ang) * R * 1.3, c.y + Math.sin(ang) * R * 1.3, R * .09, 50); return; }
    if (a === "write") { const o = {x: c.x - R * .55, y: c.y - R * .3}; body(g, "marble", o, R * .4, t, h); const w = R * 1.5 * cyc;
      g.lineWidth = R * .05; for (const [lw, al] of [[R * .12, .2], [R * .05, .9]]) { g.lineWidth = lw; g.strokeStyle = col(h + 30, 80, al); g.beginPath(); g.moveTo(o.x + R * .25, o.y + R * .2);
        for (let x = 0; x <= w; x += 4) g.lineTo(o.x + R * .25 + x, c.y + R * .4 + Math.sin(x * .09) * R * .08); g.stroke(); } P(o.x + R * .25 + w, c.y + R * .4 + Math.sin(w * .09) * R * .08, R * .07, 50); return; }
    if (a === "send") { body(g, "marble", {x: c.x - R * .35, y: c.y + R * .15}, R * .55, t, h); const q = ease(cyc);
      P(c.x - R * .35 + q * R * 1.6, c.y + R * .15 - q * R * .9 - Math.sin(q * Math.PI) * R * .2, R * .1 * (1 - q * .4), h + 40, 1 - q * .4); return; }
    if (a === "call") { body(g, "marble", c, R * .7, t, h); const lv = .5 + .5 * Math.sin(t * 9) * Math.sin(t * 2.3);
      g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = 2; g.beginPath(); for (let x = -M * .9; x <= M * .9; x += 3) g.lineTo(c.x + x, c.y + Math.sin(x * .12 + t * 10) * M * .35 * lv * Math.cos(x / M * 1.5)); g.stroke(); return; }
    if (a === "helpers") { body(g, "marble", c, R * .55, t, h); for (let k = 0; k < 3; k++) { const ang = k / 3 * TAU + t * .6, q = Math.min(1, cyc * 2.5);
      body(g, "marble", {x: c.x + Math.cos(ang) * R * .95 * q, y: c.y + Math.sin(ang) * R * .95 * q}, R * .2, t + k, h + 40 + k * 40); } return; }
    if (a === "file") { body(g, "marble", {x: c.x - R * .45, y: c.y - R * .35}, R * .4, t, h); const jx = c.x + R * .5, jy = c.y + R * .45;
      g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(jx - R * .28, jy - R * .3); g.lineTo(jx - R * .28, jy + R * .3); g.quadraticCurveTo(jx, jy + R * .4, jx + R * .28, jy + R * .3); g.lineTo(jx + R * .28, jy - R * .3); g.stroke();
      const e = ease(cyc); P(c.x - R * .45 + (jx - c.x + R * .45) * e, c.y - R * .35 + (jy - c.y + R * .35) * e - Math.sin(e * Math.PI) * R * .4, R * .08, h + 40);
      for (let k = 0; k < 4; k++) P(jx + (k - 1.5) * R * .1, jy + R * .22, R * .05, h + k * 30, .8); return; }
    if (a === "wait") { const b = .5 + .5 * Math.sin(t * 1.6); body(g, "marble", c, R * (.7 + .03 * b), t * .4, h + 40 * b, .6 + .4 * b);
      g.strokeStyle = col(h + 40, 80, .3 + .5 * b); g.lineWidth = 3; g.beginPath(); g.arc(c.x, c.y, R * AV * .7 * (1.12 + .06 * b), 0, TAU); g.stroke(); }
  }


  // ---------------------------------------------------------------- in the app
  const FAMILY = {urchin: "dots", precision: "dots", lumen: "dots", flow: "dots", signal: "dots", rings: "dots",
    ribbons: "marble", horizon: "marble", plasma: "marble", liquid: "marble", nebula: "marble",
    grid: "lattice", rain: "lattice", facet: "crystal", shards: "crystal", flock: "swarm", fireflies: "swarm",
    field: "wave", strings: "wave", atom: "orbits", orrery: "orbits"};
  const KINDS = ["search", "read", "write", "send", "browse", "call", "helpers", "image", "file", "wait"];
  const familyOf = s => FAMILY[s] || "dots";
  function hueOf(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "")); if (!m) return 195;
    const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < .08) return 210;
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360;
  }
  // a step's kind from an activity event: the server's kind, with filing and waiting told apart by their words
  function kindOf(d) {
    const t = String((d && d.text) || "");
    if (/^(filing|filed)\b/i.test(t)) return "file";
    if (/waiting for your|ready for your ok|needs your/i.test(t)) return "wait";
    if (/^thinking/i.test(t)) return "";
    const k = (d && d.kind) || "";
    return KINDS.includes(k) ? k : k ? "read" : "";
  }
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const live = new Set();
  let raf = 0;
  function loop(now) {
    raf = 0;
    const t = reduce.matches ? 1.1 : now / 1000;
    for (const p of live) {
      if (!p.cv.isConnected) { live.delete(p); continue; }
      const r = p.cv.getBoundingClientRect(); if (!r.width) continue;
      const d = Math.min(2, devicePixelRatio || 1), W = Math.round(r.width * d), H = Math.round(r.height * d);
      if (p.cv.width !== W || p.cv.height !== H) { p.cv.width = W; p.cv.height = H; }
      const g = p.cv.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
      if (!p.kind) continue;
      g.globalCompositeOperation = "lighter";
      try { act(g, p.fam, p.kind, {x: W / 2, y: H / 2}, Math.min(W, H) * .36, t, p.hue); } catch (e) { /* a frame lost, the next one draws */ }
      g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.shadowBlur = 0;
    }
    if (live.size && !reduce.matches) raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
  function mount(cv, o) {
    const p = {cv, fam: familyOf(o && o.style), kind: (o && o.kind) || "", hue: hueOf(o && o.color)};
    live.add(p); kick();
    return {set(n) { if (n.kind !== undefined) p.kind = n.kind; if (n.style) p.fam = familyOf(n.style); if (n.color) p.hue = hueOf(n.color); kick(); }, stop() { live.delete(p); }, p};
  }
  // archived (owner, Dec 2): the matrix (matrix.js) is every avatar now, and it shows the work itself, so the props
  // don't act anything out. mount() still answers (nothing draws) and kindOf/familyOf still classify steps.
  const ARCHIVED = !!(window.ThetaMatrix && ThetaMatrix.ON);
  window.ThetaProps = ARCHIVED ? {mount: () => ({set() {}, stop() {}, p: null}), kindOf, familyOf, KINDS, archived: true} : {mount, kindOf, familyOf, KINDS};
  if (!T || ARCHIVED) return;

  // ---------------------------------------------------------------- the chat: the typing globe acts out the step
  const css = document.createElement("style");
  css.textContent = `
.pending-orb { position: relative; }
.prop-cv { position: absolute; left: 50%; top: 50%; width: 112px; height: 112px; transform: translate(-50%, -50%); pointer-events: none; opacity: 0; transition: opacity .25s ease; z-index: 2; }
.pending-orb.acting .prop-cv { opacity: 1; }
.pending-orb.acting > canvas:not(.prop-cv) { opacity: .15; transition: opacity .25s ease; }
.home-orb-wrap .home-prop { position: absolute; left: 50%; top: 50%; width: 82%; height: 82%; transform: translate(-50%, -50%); pointer-events: none; opacity: 0; transition: opacity .3s ease; }
.home-orb-wrap.acting .home-prop { opacity: 1; }
.home-orb-wrap.acting #home-orb { opacity: .18; transition: opacity .3s ease; }
.ag-chip { position: relative; }
.ag-chip .chip-prop { position: absolute; left: -6px; top: 50%; width: 50px; height: 50px; transform: translateY(-50%); pointer-events: none; opacity: 0; transition: opacity .3s ease; }
.ag-chip.acting .chip-prop { opacity: 1; }
.ag-chip.acting .ag-mini { opacity: .15; }
.wk-prop { width: 44px; height: 44px; flex: none; margin: -10px -6px -10px -10px; display: block; }
`;
  document.head.append(css);
  const looks = () => {
    const a = T.agents && T.agents.list().find(x => x.id === T.agents.current());
    if (a && a.id !== "theta") return {style: (a.look && a.look.style) || "urchin", color: a.color};
    return {style: (window.ThetaOrb && ThetaOrb.style) || "urchin", color: T.store("theta:accent") || "#4fd3ff"};
  };
  let chat = null;
  // ---------------------------------------------------------------- Home: Theta's globe and each agent's chip act out
  // what they're doing: a reply in progress (its current step), or else the step of one of their running workers
  const doing = {chat: null, workers: {}};
  const lookOf = id => {
    if (!id || id === "theta") return {style: (window.ThetaOrb && ThetaOrb.style) || "urchin", color: T.store("theta:accent") || "#4fd3ff"};
    const a = T.agents && T.agents.list().find(x => x.id === id) || {};
    return {style: (a.look && a.look.style) || "urchin", color: a.color || "#4fd3ff"};
  };
  const kindFor = id => (doing.chat && doing.chat.bot === id && doing.chat.kind) || doing.workers[id] || "";
  const homeMounts = new Map();
  function overlay(host, cls, id) {
    let cv = host.querySelector("canvas." + cls);
    if (!cv) { cv = document.createElement("canvas"); cv.className = cls; cv.setAttribute("aria-hidden", "true"); host.append(cv); }
    let m = homeMounts.get(cv); if (!m) { m = mount(cv, lookOf(id)); homeMounts.set(cv, m); }
    const k = kindFor(id); m.set(Object.assign({kind: k}, lookOf(id))); host.classList.toggle("acting", !!k);
  }
  function paintHome() {
    const wrap = document.querySelector("#home .home-orb-wrap"); if (wrap) overlay(wrap, "home-prop", "theta");
    for (const chip of document.querySelectorAll("#home .ag-chip[data-agent]")) overlay(chip, "chip-prop", chip.dataset.agent);
    for (const [cv, m] of homeMounts) if (!cv.isConnected) { m.stop(); homeMounts.delete(cv); }
  }
  T.on("workers", w => {
    doing.workers = {};
    for (const j of (w && w.jobs) || []) if (j.state === "running" && !doing.workers[j.agent]) doing.workers[j.agent] = kindOf(j.doing) || "search";
    paintHome();
  });
  T.on("turn-end", () => { doing.chat = null; paintHome(); });
  T.on("agents", () => setTimeout(paintHome, 0));
  T.on("activity", d => { const k = kindOf(d); doing.chat = k ? {bot: (d && d.bot) || "theta", kind: k} : doing.chat && Object.assign(doing.chat, {kind: ""}); paintHome(); });
  setTimeout(paintHome, 1200);

  T.on("activity", d => {
    const pend = [...document.querySelectorAll("#thread .pending-row .pending-orb")].pop(); if (!pend) return;
    let cv = pend.querySelector(".prop-cv");
    if (!cv) { cv = document.createElement("canvas"); cv.className = "prop-cv"; cv.setAttribute("aria-hidden", "true"); pend.append(cv); if (chat) chat.stop(); chat = mount(cv, looks()); }
    const k = kindOf(d);
    chat.set(Object.assign({kind: k}, looks()));
    pend.classList.toggle("acting", !!k);
  });
})();
