/* crew: Home's dot grid as a map of who you have (Gen 10, owner's design, Dec 2). One 11 x 7 grid:
 * - Theta is the brightest dot, in the middle.
 * - Each agent is a dot in its own color, the next brightest; its workers sit right beside it in the same color,
 *   dimmer. The dots around an agent take a faint tint of its color, so each agent has a small territory.
 * - The dots show real activity: an agent with work running glows and pulses, a working worker twinkles, a finished
 *   one rests dim, and each step a worker takes sends a light worker -> agent -> Theta in the color of what it is
 *   (a search, a message, a file, money, something that needs your OK).
 * - Tapping a dot shows a tooltip with its name and what it's doing.
 * ThetaCrew.mount(canvas, {tip: element}) -> {update(agents, jobs), step(job), destroy()}
 *   agents: [{id, name, color}] (Theta is added), jobs: [{id, agent, title, state, doing: {kind, text}}]
 * Same code in docs/avatar-lab/gen10-lab.html (copied in). DOM nodes only. */
(() => {
  "use strict";
  const TAU = Math.PI * 2, COLS = 11, ROWS = 7;
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const breath = t => .5 + .5 * Math.sin(t * TAU / 5.5 - Math.PI / 2);
  const hsl = (h, s, l, a) => `hsla(${((h % 360) + 360) % 360},${s}%,${l}%,${clamp(a)})`;
  function hexHue(c) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(c || "")); if (!m) return null;
    const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    if (d < .08) return 210; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360;
  }
  const FALLBACK = [145, 44, 275, 330, 20, 95, 240, 0];
  // what kind of thing a step passes along, and its color
  const INFO = {search: 175, send: 205, message: 205, write: 150, file: 150, money: 44, wait: 32, memory: 285, think: 195};
  const infoHue = d => { const k = String((d && d.kind) || "").toLowerCase(), t = String((d && d.text) || "").toLowerCase();
    if (INFO[k] != null) return INFO[k];
    if (/search|look|find|brows|read/.test(t)) return INFO.search; if (/send|text|email|call|messag/.test(t)) return INFO.send;
    if (/writ|fil|sav|draft/.test(t)) return INFO.write; if (/\$|price|pay|spend|budget/.test(t)) return INFO.money;
    if (/wait|ok\b|approv/.test(t)) return INFO.wait; return INFO.think; };

  const SPR = new Map();
  function sprite(h, l) {
    const key = (Math.round(h / 4) * 4) + "|" + (Math.round(l / 4) * 4); let c = SPR.get(key); if (c) return c;
    c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, hsl(h, 95, Math.min(96, l + 18), 1)); grd.addColorStop(.2, hsl(h, 95, l, 1)); grd.addColorStop(.27, hsl(h, 95, l, .5));
    grd.addColorStop(.5, hsl(h, 95, l - 8, .14)); grd.addColorStop(1, hsl(h, 95, l - 10, 0));
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64); SPR.set(key, c); return c;
  }

  // where everyone sits: Theta in the middle, agents in slots around it (nearest first), workers beside their agent
  const CENTER = [5, 3];
  const SLOTS = [[2, 1], [8, 1], [2, 5], [8, 5], [5, 0], [5, 6], [0, 3], [10, 3], [3, 3], [7, 3]];
  const key = (i, j) => i + "," + j;
  function layout(agents, jobs) {
    const cells = new Map(), taken = new Set();
    const put = (i, j, v) => { cells.set(key(i, j), Object.assign({i, j}, v)); taken.add(key(i, j)); };
    put(CENTER[0], CENTER[1], {role: "theta", who: {id: "theta", name: "Theta"}, hue: 195});
    const list = agents.filter(a => a.id !== "theta");
    const anchors = [];
    list.forEach((a, k) => {
      let s = SLOTS[k]; if (!s || taken.has(key(s[0], s[1]))) s = free(CENTER[0], CENTER[1]); if (!s) return;
      const hue = hexHue(a.color) ?? FALLBACK[k % FALLBACK.length];
      put(s[0], s[1], {role: "agent", who: a, hue}); anchors.push({i: s[0], j: s[1], hue, a});
    });
    function free(ci, cj) {
      let best = null, bd = 1e9;
      for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) if (!taken.has(key(i, j))) {
        const d = Math.hypot(i - ci, (j - cj) * 1.05) + (Math.abs(i - ci) + Math.abs(j - cj) === 1 ? -.3 : 0);
        if (d < bd) { bd = d; best = [i, j]; } }
      return best;
    }
    // workers: running ones first, then the latest finished, up to four beside each agent (Theta's own beside Theta)
    const byAgent = new Map();
    for (const j of jobs) { const id = j.agent || "theta"; if (!byAgent.has(id)) byAgent.set(id, []); byAgent.get(id).push(j); }
    const homes = [{id: "theta", i: CENTER[0], j: CENTER[1], hue: 195}].concat(anchors.map(a => ({id: a.a.id, i: a.i, j: a.j, hue: a.hue})));
    for (const h of homes) {
      const js = (byAgent.get(h.id) || []).slice().sort((x, y) => (y.state === "running") - (x.state === "running")).slice(0, 4);
      for (const job of js) { const s = free(h.i, h.j); if (s) put(s[0], s[1], {role: "worker", who: job, hue: h.hue, owner: h.id}); }
    }
    // territory: every other dot takes a faint tint of the nearest agent within reach
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
      if (cells.has(key(i, j))) continue;
      let best = null, bd = 9;
      for (const a of anchors) { const d = Math.hypot(i - a.i, j - a.j); if (d < bd) { bd = d; best = a; } }
      cells.set(key(i, j), {i, j, role: "field", hue: best && bd < 2.6 ? best.hue : null, tint: best ? clamp(1 - bd / 2.6) : 0, owner: best && best.a.id});
    }
    return cells;
  }

  function mount(cv, o = {}) {
    const g = cv.getContext("2d"), tip = o.tip || null;
    let cells = layout([], []), agents = [], jobs = [], raf = 0, dead = false, tipCell = null, tipT = 0;
    const packets = [], flashes = new Map();
    const geom = () => {
      const W = cv.clientWidth, H = cv.clientHeight, padX = Math.max(10, W * .04), padY = Math.max(8, H * .06);
      const sx = (W - padX * 2) / (COLS - 1), sy = (H - padY * 2) / (ROWS - 1);
      return {W, H, padX, padY, sx, sy, s: Math.min(sx, sy)};
    };
    const at = (c, G) => [G.padX + c.i * G.sx, G.padY + c.j * G.sy];
    const busy = id => jobs.some(j => (j.agent || "theta") === id && j.state === "running");

    function update(a, j) {
      agents = (a || []).filter(x => x && x.id); jobs = (j || []).filter(Boolean);
      cells = layout(agents, jobs);
      if (tipCell) { const c = cells.get(key(tipCell.i, tipCell.j)); if (!c || !c.who) hideTip(); else { tipCell = c; showTip(c); } }
    }
    // a worker took a step: a light runs worker -> its agent -> Theta, in the color of what it passed
    function step(job) {
      const w = [...cells.values()].find(c => c.role === "worker" && c.who && c.who.id === job.id); if (!w) return;
      const owner = [...cells.values()].find(c => (c.role === "agent" || c.role === "theta") && c.who.id === w.owner);
      const theta = cells.get(key(CENTER[0], CENTER[1])), hue = infoHue(job.doing);
      const route = [w].concat(owner && owner !== theta ? path(w, owner) : [], path(owner || w, theta));
      packets.push({pts: route, t: 0, hue});
    }
    function path(a, b) {
      const out = []; let i = a.i, j = a.j, guard = 0;
      while ((i !== b.i || j !== b.j) && guard++ < 30) { i += Math.sign(b.i - i); j += Math.sign(b.j - j); out.push(cells.get(key(i, j))); }
      return out.filter(Boolean);
    }

    function label(c) {
      if (c.role === "theta") { const n = jobs.filter(j => (j.agent || "theta") === "theta" && j.state === "running").length;
        return [c.who.name, n ? n + " working with it" : "In charge"]; }
      if (c.role === "agent") { const n = jobs.filter(j => j.agent === c.who.id && j.state === "running").length;
        return [c.who.name, n ? n + " working" : "Resting"]; }
      if (c.role === "worker") { const j = c.who, d = j.doing && j.doing.text;
        return [j.title || "A worker", j.state === "running" ? (d || "Working") : j.state === "done" ? "Done" : (j.state || "")]; }
      return null;
    }
    function showTip(c) {
      if (!tip) return; const l = label(c); if (!l) return hideTip();
      const G = geom(), [x, y] = at(c, G);
      tip.replaceChildren(); const b = document.createElement("b"); b.textContent = l[0]; const s = document.createElement("span"); s.textContent = l[1];
      const dot = document.createElement("i"); dot.style.background = hsl(c.hue, 92, 62, 1); tip.append(dot, b, s);
      tip.hidden = false; tip.style.setProperty("--x", x + "px"); tip.style.setProperty("--y", y + "px");
      tip.dataset.below = y < G.H * .3 ? "1" : ""; tipCell = c; tipT = performance.now();
    }
    function hideTip() { if (tip) tip.hidden = true; tipCell = null; }
    function hit(ev) {
      const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top, G = geom();
      let best = null, bd = G.s * .6;
      for (const c of cells.values()) { if (!c.who) continue; const [cx, cy] = at(c, G), d = Math.hypot(cx - x, cy - y); if (d < bd) { bd = d; best = c; } }
      return best;
    }
    const onDown = ev => { const c = hit(ev); if (!c) { hideTip(); return; } ev.stopPropagation(); ev.preventDefault(); if (tipCell === c) hideTip(); else showTip(c); };
    const onClick = ev => { if (hit(ev)) { ev.stopPropagation(); ev.preventDefault(); } };  // a dot tap isn't a tap on what's behind
    cv.addEventListener("pointerdown", onDown); cv.addEventListener("click", onClick, true);

    function draw(ms) {
      raf = 0; if (dead) return;
      if (!cv.isConnected) { destroy(); return; }
      const dpr = Math.min(2, devicePixelRatio || 1), G = geom(); if (!G.W || !G.H) { raf = requestAnimationFrame(draw); return; }
      if (cv.width !== Math.round(G.W * dpr) || cv.height !== Math.round(G.H * dpr)) { cv.width = Math.round(G.W * dpr); cv.height = Math.round(G.H * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, G.W, G.H);
      const T = RM.matches ? 2 : ms / 1000, R0 = G.s * .16;
      const glow = new Map();
      for (const p of packets) {
        p.t += RM.matches ? 1 : 1 / 60; const head = p.t * 7, n = p.pts.length;
        p.pts.forEach((c, k) => { const back = head - k; if (back < -.6 || back > 2.4) return; const w = back < 0 ? 1 + back / .6 : Math.exp(-back * 1.2);
          const cur = glow.get(c); if (!cur || cur.w < w) glow.set(c, {w, hue: p.hue}); });
        if (head >= n - 1 && !p.done) { p.done = true; flashes.set(p.pts[n - 1], {t: T, hue: p.hue}); }
      }
      for (let k = packets.length - 1; k >= 0; k--) if (packets[k].t * 7 > packets[k].pts.length + 3) packets.splice(k, 1);
      g.save(); g.globalCompositeOperation = "lighter";
      for (const c of cells.values()) {
        const [x, y] = at(c, G), dx = (c.i - 5) / 5, dy = (c.j - 3) / 3, near = 1 - Math.min(1, Math.hypot(dx, dy) / 1.25), ph = c.i * 1.7 + c.j * 2.3;
        const br = breath(T - (1 - near) * 1.4 - .35 * Math.sin(ph)), pulse = Math.pow(.5 + .5 * Math.sin(T * TAU / 2.75 - (1 - near) * 3.2), 3);
        let b, r, h = c.hue ?? 195, l = 66;
        if (c.role === "theta") { const on = busy("theta") || jobs.some(j => j.state === "running"); b = .92 + .08 * br; r = 1.7 + (on ? .15 * pulse : 0); l = 86; }
        else if (c.role === "agent") { const on = busy(c.who.id); b = on ? .78 + .2 * pulse : .6 + .08 * br; r = on ? 1.4 + .2 * pulse : 1.25; l = 70; }
        else if (c.role === "worker") { const run = c.who.state === "running";
          b = run ? .5 + .32 * Math.abs(Math.sin(T * 2.6 + ph)) : .26; r = run ? 1.1 : .9; l = 62; }
        else { const base = .1 + .28 * Math.pow(near, 1.5) + .06 * br * near + .1 * pulse * near;
          if (c.hue != null) { const on = c.owner && busy(c.owner); b = base * .6 + c.tint * (on ? .24 + .06 * pulse : .14); h = c.hue; l = 56; } else { b = base; h = 195; }
          r = .75 + .35 * near; }
        const gl = glow.get(c); if (gl) { b = Math.max(b, .4 + .7 * gl.w); r *= 1 + .6 * gl.w; h = gl.hue; l = 72; }
        const fl = flashes.get(c); if (fl) { const k = (T - fl.t) / .6; if (k < 1) { b += .7 * (1 - k); r *= 1 + .7 * (1 - k); h = fl.hue; } else flashes.delete(c); }
        if (tipCell === c) { b = Math.max(b, .95); r *= 1.25; }
        const size = Math.max(2.4, R0 * r) * (4.4 + 1.4 * Math.min(1, b));
        g.globalAlpha = clamp(b); g.drawImage(sprite(h, Math.min(88, l + 4 * b)), x - size / 2, y - size / 2, size, size);
      }
      g.globalAlpha = 1; g.restore();
      // the chosen dot: a thin ring, so you can see which one the tooltip is about
      if (tipCell) { const [x, y] = at(tipCell, G); g.strokeStyle = hsl(tipCell.hue, 90, 75, .7); g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, R0 * 3, 0, TAU); g.stroke();
        if (performance.now() - tipT > 5000) hideTip(); }
      if (!RM.matches) raf = requestAnimationFrame(draw);
    }
    function destroy() { dead = true; cv.removeEventListener("pointerdown", onDown); cv.removeEventListener("click", onClick, true); hideTip(); }
    raf = requestAnimationFrame(draw);
    const kick = () => { if (!raf && !dead) raf = requestAnimationFrame(draw); };
    return {update: (a, j) => { update(a, j); kick(); }, step: j => { step(j); kick(); }, destroy, layout: () => cells};
  }
  window.ThetaCrew = {mount, layout, infoHue};
})();
