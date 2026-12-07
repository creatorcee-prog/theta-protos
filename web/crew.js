/* crew: Home's dot grid as a map of who you have (Gen 10, owner's design, Dec 2). One 11 x 7 grid:
 * - Theta is the brightest dot, in the middle.
 * - Each agent is a dot in its own color, the next brightest; its workers sit right beside it in the same color,
 *   dimmer. The dots around an agent take a faint tint of its color, so each agent has a small territory.
 * - The dots show real activity like a network switch's port lights: busy agents and working workers flicker in
 *   quick irregular bursts, a finished worker rests dim, and each step a worker takes sends a light worker -> agent -> Theta in the color of what it is
 *   (a search, a message, a file, money, something that needs your OK).
 * - Tapping a dot shows a tooltip with its name and what it's doing.
 * - Sending and receiving: rings of blinks run out from Theta when it sends something, and in to it when it receives.
 * - Names under the agents' dots are a setting (Settings > General > Home).
 * - States (Gen 10's animations in this style): opening, listening, thinking, speaking, working, searching, writing,
 *   sending, waiting, done, error, sleep, notify light the grid on top of the crew's own activity.
 * ThetaCrew.mount(canvas, {tip, names, highlight}) -> {update(agents, jobs), step(job), send(hue), receive(hue),
 *   names(on), highlight(agentId), destroy()}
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

  const HALO = new Map();
  function halo(h, l) {
    const key = Math.round(h / 4) * 4 + "|" + l; let c = HALO.get(key); if (c) return c;
    c = document.createElement("canvas"); c.width = c.height = 48; const x = c.getContext("2d"), gr = x.createRadialGradient(24, 24, 0, 24, 24, 24);
    gr.addColorStop(0, hsl(h, 95, l, .55)); gr.addColorStop(.35, hsl(h, 95, l, .22)); gr.addColorStop(1, hsl(h, 95, l, 0));
    x.fillStyle = gr; x.fillRect(0, 0, 48, 48); HALO.set(key, c); return c;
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
    const packets = [], flashes = new Map(), waves = [];
    let names = !!o.names, mark = o.highlight || null, state = o.state || "idle", st0 = 0, level = 0;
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

    // a switch's port light: time cut into ~70 ms slots, each one on or off by a hash of the slot and the dot, so busy
    // dots flicker in quick irregular bursts like LEDs passing traffic (the owner: "a switch at work")
    const hash = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
    const led = (T, seed, rate) => rate > 0 && hash(Math.floor(T * 18), seed) < rate;  // ~18 changes a second
    let lastDraw = 0;
    function draw(ms) {
      raf = 0; if (dead) return;
      // 30 frames a second is plenty: the port lights change about 14 times a second
      if (!RM.matches && ms - lastDraw < 30) { raf = requestAnimationFrame(draw); return; } lastDraw = ms;
      if (!cv.isConnected) { destroy(); return; }
      const dpr = Math.min(2, devicePixelRatio || 1), G = geom(); if (!G.W || !G.H) { raf = requestAnimationFrame(draw); return; }
      if (cv.width !== Math.round(G.W * dpr) || cv.height !== Math.round(G.H * dpr)) { cv.width = Math.round(G.W * dpr); cv.height = Math.round(G.H * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, G.W, G.H);
      const T = RM.matches ? 2 : ms / 1000;
      const k = Math.max(.6, Math.min(G.W / 300, G.H / 196));  // Home's grid is about 300 x 196: dots scale with the canvas
      // a step hops along its route as a run of blinks, one dot after the next
      const hop = new Map();
      for (const p of packets) {
        p.t += RM.matches ? 1 : 1 / 60; const head = p.t * 9, n = p.pts.length;
        p.pts.forEach((c, i) => { const d = head - i; if (d >= 0 && d < .9) hop.set(c, p.hue); });
        if (head >= n - 1 && !p.done) { p.done = true; flashes.set(p.pts[n - 1], {t: T, hue: p.hue}); }
      }
      for (let i = packets.length - 1; i >= 0; i--) if (packets[i].t * 9 > packets[i].pts.length + 2) packets.splice(i, 1);
      // Muse's dots (dots.js gridField): small solid dots with a tight glow in their own color
      g.save(); g.globalCompositeOperation = "lighter";
      for (const c of cells.values()) {
        const [x, y] = at(c, G), dx = (c.i - 5) / 5, dy = (c.j - 3) / 3, near = 1 - Math.min(1, Math.hypot(dx, dy)), ph = c.i * 1.7 + c.j * 2.3;
        const br = breath(T - (1 - near) * 1.4 - .35 * Math.sin(ph)), seed = c.i * 31 + c.j * 7 + 1;
        let a = .16 + .74 * Math.pow(near, 1.5) + .1 * br * near, r = 1.5 + 1.7 * near + .5 * br * near, h = 195, light = near > .72 ? 88 : 66, on = false;
        if (c.role === "theta") { a = 1; r = 3.4; light = 92; on = led(T, seed, jobs.some(j => j.state === "running") ? .38 : .03); }
        else if (c.role === "agent") { const busyA = busy(c.who.id); h = c.hue; a = busyA ? .95 : .8; r = 3.1; light = 74; on = led(T, seed, busyA ? .58 : .05); }
        else if (c.role === "worker") { const run = c.who.state === "running"; h = c.hue; a = run ? .55 : .32; r = 2.4; light = 64; on = led(T, seed, run ? .72 : 0); }
        else if (c.hue != null && c.tint > .15) { const busyO = c.owner && busy(c.owner); h = c.hue; light = 60;
          a = a * .55 + .22 * c.tint; on = led(T, seed, busyO ? .2 * c.tint : 0); }
        // the state (Gen 10's animations, in the switch-light style): it lights dots on top of the crew's own activity
        if (state !== "idle") {
          const e = Math.max(0, T - st0), u = (c.i - CENTER[0]) / 5, v = (c.j - CENTER[1]) / 3, ring = Math.max(Math.abs(c.i - CENTER[0]), Math.abs(c.j - CENTER[1]));
          const role = c.role, person = role !== "field";
          switch (state) {
            case "opening": {
              if (RM.matches) { state = "idle"; break; }
              const at = ring * .16 + hash(seed, 5) * .12;  // the dots switch on ring by ring, each with a blink
              if (e < at) { a = 0; on = false; } else if (e < at + .12) { on = true; } if (e > 1.7) state = "idle"; break; }
            case "listening": { const lv = level || (.5 + .5 * Math.sin(T * 6.2) * Math.sin(T * 2.3)), reach = Math.hypot(u, v * 1.4);
              if (reach < .25 + .75 * lv && led(T, seed + 11, .35 + .5 * lv)) { on = true; if (!person) h = 195; } break; }
            case "thinking": { const ang = Math.atan2(v, u), sw = ((ang - T * 2.4) % TAU + TAU) % TAU;
              if (sw < .55 && ring > 0 && led(T, seed + 2, .85)) { on = true; if (!person) h = 210; } break; }
            case "speaking": { const lv = .25 + .6 * Math.abs(Math.sin(T * 7 + Math.abs(u) * 5) * Math.sin(T * 3.1 + Math.abs(u) * 2)) + .3 * level;
              if (Math.abs(v) <= lv) { on = on || led(T, seed + 4, .8); if (!person) { h = 195; a = Math.max(a, .5); } } else if (!person) a *= .45; break; }
            case "working": { if (person && led(T, seed + 6, .5)) on = true; else if (!person && led(T, seed + 6, .06)) on = true; break; }
            case "searching": { const bx = (e * 4.2) % 13 - 1;
              if (Math.abs(c.i - bx) < .6 && led(T, seed + 8, .9)) { on = true; h = INFO.search; } break; }
            case "writing": { const pos = (e * 9) % (COLS * ROWS + 6), idx = c.j * COLS + c.i;
              if (idx < pos - 1 && !person) { a = Math.max(a, .42); h = INFO.write; light = 58; }
              if (Math.abs(idx - pos) < 1 && led(T, seed + 9, .9)) { on = true; h = INFO.write; } break; }
            case "sending": { const now = (e % 1.2) / .07; if (Math.abs(now - ring) < .7 && led(T, seed + 3, .85)) { on = true; h = INFO.send; } break; }
            case "waiting": { const edge = c.i === 0 || c.j === 0 || c.i === COLS - 1 || c.j === ROWS - 1, slow = Math.floor(T / .8) % 2 === 0;
              if (edge && !person) { h = INFO.wait; light = 60; a = Math.max(a, .35); if (slow && led(T, seed + 1, .9)) on = true; } break; }
            case "done": { const now = e / .07; if (e < 1.2 && Math.abs(now - ring) < .8) { on = true; h = INFO.write; } else if (e >= 1.2) state = "idle"; break; }
            case "error": { if (e % 2.4 < .9 && led(T, seed + 12, .45)) { on = true; h = 355; light = 62; } break; }
            case "sleep": { a = role === "theta" ? .45 : a * .3; on = false; break; }
            case "notify": { if (c.i === COLS - 1 && c.j === 0) { h = INFO.send; a = .9; on = Math.floor(T * 3) % 2 === 0; } break; }
          }
        }
        for (const w of waves) {  // sending: rings run out from Theta; receiving: they run in and land on it
          const ring = Math.max(Math.abs(c.i - CENTER[0]), Math.abs(c.j - CENTER[1])), now = (T - w.t0) / .06;
          const at = w.out ? ring : 5 - ring;
          if (Math.abs(now - at) < .7 && led(T, seed + 3, .8)) { on = true; h = w.hue; light = 72; }
          if (!w.out && c.role === "theta" && now > 5 && now < 8) { on = true; h = w.hue; }
        }
        const hp = hop.get(c); if (hp != null) { on = true; h = hp; light = 70; }
        const fl = flashes.get(c); if (fl) { if ((T - fl.t) < .35) { on = led(T, seed + 9, .7) || (T - fl.t) < .1; h = fl.hue; } else flashes.delete(c); }
        if (on) { a = 1; r *= 1.18; light = Math.min(95, light + 18); }
        if (tipCell === c) { a = Math.max(a, .95); }
        // a tight glow (a cached image, cheaper than shadowBlur) under a crisp solid dot
        const gw = (on ? 9 : 3 + 6 * Math.max(near, c.role === "field" ? 0 : .6)) * Math.min(k, 1.6) + r * k, hs = halo(h, on ? 70 : 62);
        g.globalAlpha = clamp(a) * (on ? 1 : .8); g.drawImage(hs, x - gw, y - gw, gw * 2, gw * 2); g.globalAlpha = 1;
        g.fillStyle = hsl(h, 94, light, clamp(a)); g.beginPath(); g.arc(x, y, r * k, 0, TAU); g.fill();
      }
      g.restore();
      for (let i = waves.length - 1; i >= 0; i--) if ((T - waves[i].t0) / .06 > 9) waves.splice(i, 1);
      // names under the agents' dots (a setting), and a ring on the one being made in the new-agent sheet
      if (names || mark) {
        g.font = `600 ${Math.round(9 * Math.min(k, 1.4))}px Inter, system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "top";
        for (const c of cells.values()) {
          if (c.role !== "agent" && c.role !== "theta") continue;
          const [x, y] = at(c, G), isMark = mark && c.who.id === mark;
          if (isMark) { g.strokeStyle = hsl(c.hue, 90, 72, .55 + .3 * Math.sin(T * 4)); g.lineWidth = 1.3; g.beginPath(); g.arc(x, y, 8 * k, 0, TAU); g.stroke(); }
          if (names || isMark) { const n = String(c.who.name || "").slice(0, 12); g.fillStyle = "rgba(0,0,0,.65)";
            const w = g.measureText(n).width + 6, ty = y + 5.5 * Math.min(k, 1.4);
            g.fillRect(x - w / 2, ty - 1, w, 11 * Math.min(k, 1.4)); g.fillStyle = hsl(c.hue, 70, 82, .9); g.fillText(n, x, ty); }
        }
      }
      // the chosen dot: a thin ring, so you can see which one the tooltip is about
      if (tipCell) { const [x, y] = at(tipCell, G); g.strokeStyle = hsl(tipCell.hue, 90, 75, .7); g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, 7.5 * k, 0, TAU); g.stroke();
        if (performance.now() - tipT > 5000) hideTip(); }
      if (!RM.matches) raf = requestAnimationFrame(draw);
    }
    function destroy() { dead = true; cv.removeEventListener("pointerdown", onDown); cv.removeEventListener("click", onClick, true); hideTip(); }
    raf = requestAnimationFrame(draw);
    const kick = () => { if (!raf && !dead) raf = requestAnimationFrame(draw); };
    const now = () => (RM.matches ? 2 : performance.now() / 1000);
    return {update: (a, j) => { update(a, j); kick(); }, step: j => { step(j); kick(); }, destroy, layout: () => cells,
      // Theta sends something out (a reply, an email): rings of blinks run out from the middle; receiving runs them in
      send: (hue = 205) => { waves.push({t0: now(), out: true, hue}); kick(); },
      receive: (hue = 205) => { waves.push({t0: now(), out: false, hue}); kick(); },
      names: v => { names = !!v; kick(); }, highlight: id => { mark = id || null; kick(); },
      // the avatar's state: idle, opening, listening, thinking, speaking, working, searching, writing, sending, waiting,
      // done (one ripple, then idle), error, sleep, notify. level(0..1) drives listening and speaking.
      state: (s, lv) => { if (s === "opening" && RM.matches) s = "idle"; if (s && s !== state) { state = s; st0 = now(); } if (lv != null) level = lv; kick(); }, get current() { return state; }};
  }
  // leds(canvas, hues): a small row of switch lights, one per agent working on something (a workspace card, a
  // running worker's row), each in its agent's color and flickering in quick bursts. One shared loop at 30 fps.
  const strips = new Set(); let lraf = 0, lastL = 0;
  const lhash = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  function lloop(ms) {
    lraf = 0;
    if (ms - lastL >= 30 || RM.matches) { lastL = ms;
      for (const st of strips) {
        const cv = st.cv; if (!cv.isConnected) { strips.delete(st); continue; }
        const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) continue; const dpr = Math.min(2, devicePixelRatio || 1);
        if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
        const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
        const n = st.hues.length || 1, r = Math.min(3, H * .22), gap = Math.min(r * 3.4, (W - r * 4) / Math.max(1, n - 1)), x0 = W / 2 - gap * (n - 1) / 2, slot = Math.floor((RM.matches ? 2 : ms / 1000) * 18);
        g.save(); g.globalCompositeOperation = "lighter";
        st.hues.forEach((h, i) => { const on = lhash(slot, i * 13 + st.seed) < .6;
          g.fillStyle = hsl(h, 92, on ? 80 : 62, on ? 1 : .35); g.shadowColor = hsl(h, 95, 66, 1); g.shadowBlur = on ? 7 : 2;
          g.beginPath(); g.arc(x0 + i * gap, H / 2, on ? r * 1.15 : r, 0, TAU); g.fill(); });
        g.restore();
      }
    }
    if (strips.size && !RM.matches) lraf = requestAnimationFrame(lloop);
  }
  function leds(cv, hues) {
    const st = {cv, hues: (hues || []).slice(0, 6), seed: Math.floor(Math.random() * 999)}; strips.add(st);
    if (!lraf) lraf = requestAnimationFrame(lloop);
    return {set(h) { st.hues = (h || []).slice(0, 6); }, stop() { strips.delete(st); }};
  }
  window.ThetaCrew = {mount, layout, infoHue, leds, hexHue};
})();
