/* dothome: Theta's dots outside the chat (the "Living Dots" design; the engine is web/features/dots.js).
 * - Home, Theta and its agents: the agents you made (server/agents.py) orbit Home's globe as small globes in their
 *   own colors. Under them, "Today": a dot for each thing really done today (workers that finished today, from GET
 *   /api/workers, and approvals done today in the open chat), with the latest one as a receipt line.
 * - Pages trade dots: going between Home and a chat, dots leave one and land on the other (about 0.6 s). Only there,
 *   and never with Reduce Motion or with both side by side.
 * - Waiting, then all clear: an empty state's icon becomes a calm grid of dots breathing out from the middle; a
 *   "Loading…" line gets dots orbiting beside it.
 * - Budget as dots (Settings > Usage > Workers, ThetaDots.budget): today's worker pool, one dot per 0.1¢ of the real
 *   daily budget (at most 100: then it says what one is worth); spent dots go hollow, from the real spend.
 * DOM nodes only, never innerHTML. Styles prefixed dk-. */
(() => {
  "use strict";
  const T = window.Theta, D = window.ThetaDots;
  if (!T || !D) return;
  const el = T.el, $ = id => document.getElementById(id), {TAU, breath, col, dot, hue, orb, ease, clamp} = D;

  const css = document.createElement("style");
  css.textContent = `
.dk-orbit { position: absolute; left: 50%; top: 50%; width: min(190%, calc(100vw - 24px)); height: 120%; transform: translate(-50%, -50%); pointer-events: none; }
.dk-today { width: min(calc(100vw - 32px), 380px); min-width: 0; overflow: hidden; margin: 10px auto 0; padding: 12px 14px 4px; border-radius: 18px; background: rgba(28, 28, 30, .7); }
.dk-today[hidden] { display: none; }
.dk-th { display: flex; justify-content: space-between; font-size: var(--fs-2xs); font-weight: 600; letter-spacing: .06em; color: var(--im-meta, #8e8e93); }
.dk-today canvas { width: 100%; height: 22px; display: block; margin: 6px 0 0; }
.dk-today .dr { padding-left: 2px; }
.dk-grid { width: 132px; height: 76px; display: block; margin: 0 auto 6px; }
.dk-load { display: inline-block; width: 22px; height: 22px; vertical-align: -6px; margin-right: 6px; }
.dk-budget { margin: 4px 0 6px; padding: 12px 14px; border-radius: var(--r-l); background: var(--raised); }
.dk-budget canvas { width: 100%; display: block; }
.dk-budget p { margin: 8px 0 0; font-size: var(--fs-xs); color: var(--muted); }
`;
  document.head.append(css);

  // ---------------------------------------------------------------- Home: the agents orbit Theta
  const wrap = document.querySelector("#home .home-orb-wrap");
  if (wrap) {
    const cv = el("canvas", "dk-orbit"); cv.setAttribute("aria-hidden", "true"); wrap.append(cv);
    D.widget(cv, (g, t, W, H) => {
      const ags = T.agents.list().filter(a => a.id !== "theta").slice(0, 6); if (!ags.length) return;
      const o = wrap.getBoundingClientRect(), cx = W / 2, cy = H / 2, rx = Math.min(W / 2 - 18, o.width * .62), ry = o.height * .2;
      const pos = ags.map((a, i) => { const ang = i * TAU / ags.length + t * .22; return {a, x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry, z: Math.sin(ang)}; });
      g.setLineDash([1.5, 6]); g.strokeStyle = "rgba(255,255,255,.08)"; g.lineWidth = 1; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, TAU); g.stroke(); g.setLineDash([]);
      for (const p of pos.sort((a, b) => a.z - b.z)) {
        const k = .8 + .3 * (p.z + 1) / 2, front = p.z >= 0;
        orb(g, p.x, p.y, 9 * k, t + p.x / 50, {n: 50, size: 1.05 * k, hue: D.hexHue(p.a.color), alpha: front ? 1 : .45});
        g.globalAlpha = .4 + .5 * (p.z + 1) / 2; g.fillStyle = "#9a9aa2"; g.font = "500 10px -apple-system, system-ui, sans-serif"; g.textAlign = "center"; g.fillText(p.a.name, p.x, p.y + 21); g.globalAlpha = 1;
      }
    });
  }

  // ---------------------------------------------------------------- Home: today's done things
  const today = el("div", "dk-today"); today.hidden = true; today.setAttribute("aria-label", "Done today");
  const th = el("div", "dk-th"), tl = el("span", null, "TODAY"), tn = el("span"), tcv = el("canvas"); tcv.setAttribute("aria-hidden", "true");
  th.append(tl, tn); today.append(th, tcv);
  let done = [];
  D.widget(tcv, (g, t, W, H) => {
    const n = Math.min(done.length, 14), sp = Math.min(20, (W - 8) / 14);
    for (let i = 0; i < 14; i++) { const x = 6 + i * sp; if (i < n) { g.fillStyle = col(D.hexHue(done[i].color), 75, 62, .7 + .25 * breath(t - i * .2)); dot(g, x, H / 2, 4, 0); } else { g.strokeStyle = "rgba(255,255,255,.12)"; g.lineWidth = 1; g.beginPath(); g.arc(x, H / 2, 4, 0, TAU); g.stroke(); } }
  });
  // in the feed, under the greeting (placed above it, the feed's own background covered half of it)
  function placeToday() {
    const hello = document.querySelector("#home .hf-hello");
    if (hello) { if (hello.nextSibling !== today) hello.after(today); return; }
    if (today.isConnected) return; const after = document.querySelector("#home .wk") || document.querySelector("#home .ag-row") || $("home-bot"); if (after) after.after(today);
  }
  T.on("home-rendered", () => { if (!today.hidden) placeToday(); });
  async function loadToday() {
    const start = new Date(); start.setHours(0, 0, 0, 0); const t0 = start.getTime() / 1000, list = [];
    try { const w = await T.api("/api/workers"); for (const j of (w && w.jobs) || []) if (j.state === "done" && (j.ended || 0) >= t0) { const a = T.agents.list().find(x => x.id === j.agent) || {}; list.push({t: j.ended, text: `${j.title} · ${j.address}`, color: a.color}); } } catch (e) {}
    for (const m of T.state.msgs.values()) {
      if (m.role !== "assistant" || (m.t || 0) < t0) continue;
      for (const c of ((m.meta || {}).cards || [])) { const st = c && c.type === "approval" ? (c.state && c.state !== "pending" ? c.state : T.store("ap:" + c.id)) : null; if (st === "done" || st === "auto") list.push({t: m.t, text: D.doneText(c, st)}); }
      const k = (m.meta || {}).task; if (k && k.state === "done") list.push({t: m.t, text: k.title || m.text});
    }
    done = list.sort((a, b) => a.t - b.t);
    today.hidden = !done.length; if (!done.length) return;
    placeToday(); tn.textContent = `${done.length} done`;
    const old = today.querySelector(".dr"); const r = D.receipt({text: done[done.length - 1].text}); if (old) old.replaceWith(r); else today.append(r);
  }
  setTimeout(loadToday, 1800);
  T.on("view", d => { if (d && d.to === "home") setTimeout(loadToday, 300); });
  addEventListener("protos:inbox", () => setTimeout(loadToday, 800));

  // ---------------------------------------------------------------- pages trade dots (Home <-> a chat only)
  function circlePoints(r, n) { const R = D.rng(4), cx = r.left + r.width / 2, cy = r.top + r.height / 2, rad = Math.min(r.width, r.height) * .3, out = [];
    for (let i = 0; i < n; i++) { const a = R() * TAU, q = Math.sqrt(R()) * rad; out.push({x: cx + Math.cos(a) * q, y: cy + Math.sin(a) * q}); } return out; }
  function bubblePoints(n) {
    const rs = [...document.querySelectorAll("#chat .msg")].map(b => b.getBoundingClientRect()).filter(r => r.width && r.bottom > 60 && r.top < innerHeight - 60).slice(-8);
    if (!rs.length) return []; const out = []; rs.forEach((r, i) => out.push(...D.rectPoints(r, Math.ceil(n / rs.length), i + 3))); return out.slice(0, n);
  }
  T.on("view", d => {
    if (!d || D.still() || document.documentElement.classList.contains("wide")) return;
    const orbEl = $("home-orb"), N = 150;
    if (d.from === "home" && d.to === "chat") {
      const r = orbEl && orbEl.getBoundingClientRect(); if (!r || !r.width) return;
      const from = circlePoints(r, N);
      requestAnimationFrame(() => requestAnimationFrame(() => { const to = bubblePoints(N); if (to.length) D.fly(from, to, {n: N, dur: .5, spread: .1, arc: 80}); }));
    } else if (d.from === "chat" && d.to === "home") {
      const from = bubblePoints(N); if (!from.length) return;
      requestAnimationFrame(() => { const r = orbEl && orbEl.getBoundingClientRect(); if (r && r.width) D.fly(from, circlePoints(r, N), {n: N, dur: .5, spread: .1, arc: 80}); });
    }
  });

  // ---------------------------------------------------------------- waiting, then all clear
  function grid(box) {
    if (box.querySelector(".dk-grid")) return;
    const cv = el("canvas", "dk-grid"), ic = box.querySelector(".es-icon"); cv.setAttribute("aria-hidden", "true");
    if (ic) { ic.hidden = true; ic.style.display = "none"; ic.before(cv); } else box.prepend(cv);
    const born = performance.now() / 1000, R = D.rng(61), P = [];
    for (let i = 0; i < 45; i++) P.push({ring: i % 3, a: R() * TAU, sp: .6 + R() * .5, gx: (i % 9) * 14 + 10, gy: Math.floor(i / 9) * 14 + 10, s: R()});
    D.widget(cv, (g, t, W, H) => {
      const settle = D.still() ? 1 : ease((t - born) / 1.2), cx = W / 2, cy = H / 2;
      g.globalCompositeOperation = "lighter";
      for (const p of P) {
        const tilt = [.35, -.5, 1.2][p.ring], Rr = [26, 32, 20][p.ring], a = p.a + t * p.sp * (p.ring === 1 ? -1 : 1), ox = Math.cos(a) * Rr, oy = Math.sin(a) * Rr * .38;
        const ex = cx + ox * Math.cos(tilt) - oy * Math.sin(tilt), ey = cy + ox * Math.sin(tilt) + oy * Math.cos(tilt);
        const x = ex + (p.gx - ex) * settle, y = ey + (p.gy - ey) * settle, b = breath(t - Math.hypot(p.gx - cx, p.gy - cy) / 60);
        g.fillStyle = col(hue(), 80, 66, settle < 1 ? .5 + .4 * Math.sin(a) : .25 + .55 * b); dot(g, x, y, settle >= 1 ? 1.3 + .7 * b : 1.4, p.s * 6);
      }
    });
  }
  function loading(node) {
    if (node.querySelector(":scope > .dk-load")) return;
    const cv = el("canvas", "dk-load"); cv.setAttribute("aria-hidden", "true"); node.prepend(cv);
    D.widget(cv, (g, t, W, H) => { g.globalCompositeOperation = "lighter"; for (let i = 0; i < 9; i++) { const ring = i % 3, a = t * (1.2 + ring * .4) * (ring === 1 ? -1 : 1) + i * 2.1, R = 4 + ring * 2.6;
      g.fillStyle = col(hue(), 80, 68, .5 + .4 * Math.sin(a)); dot(g, W / 2 + Math.cos(a) * R, H / 2 + Math.sin(a) * R * .5, 1.1, a); } });
  }
  const LOADING = /^Loading/;
  function scan(n) {
    if (n.nodeType === 3) { const p = n.parentElement; if (p && LOADING.test(p.textContent.trim()) && p.textContent.length < 60 && !p.closest(".msg")) loading(p); return; }
    if (n.nodeType !== 1 || n.tagName === "CANVAS") return;
    if (n.classList.contains("empty-state")) grid(n); else if (n.firstElementChild) n.querySelectorAll(".empty-state").forEach(grid);
    if (!n.firstElementChild && LOADING.test(n.textContent.trim()) && n.textContent.length < 60 && !n.closest(".msg")) loading(n);
  }
  new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) scan(n); }).observe(document.body, {childList: true, subtree: true});
  document.querySelectorAll(".empty-state").forEach(grid);

  // ---------------------------------------------------------------- the workers' daily pool as dots
  const cents = v => v >= 1 ? "$" + v.toFixed(v % 1 ? 2 : 0) : +(v * 100).toFixed(2) + "¢";
  D.budget = w => {
    const cap = Number(w && w.cap_usd) || 0, spent = Math.max(0, Number(w && w.spent_usd) || 0); if (!cap) return null;
    const box = el("div", "dk-budget"), cv = el("canvas"), n = Math.min(100, Math.max(1, Math.round(cap / 0.001))), per = cap / n;
    const used = Math.min(n, Math.round(spent / per)), cols = 10, rows = Math.ceil(n / cols);
    cv.style.height = (rows * 20 + 6) + "px"; cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", `${n} dots, ${used} spent: ${cents(spent)} of ${cents(cap)} used today`);
    const order = Array.from({length: n}, (_, i) => i), R = D.rng(71); for (let i = n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const gone = new Set(order.slice(0, used));
    D.widget(cv, (g, t, W, H) => {
      const sp = Math.min(26, (W - 12) / (cols - 1)), x0 = (W - (cols - 1) * sp) / 2;
      for (let i = 0; i < n; i++) { const x = x0 + (i % cols) * sp, y = 10 + Math.floor(i / cols) * 20, b = breath(t - Math.hypot(x - W / 2, y - H / 2) / 200);
        if (gone.has(i)) { g.strokeStyle = "rgba(255,255,255,.16)"; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 3.4, 0, TAU); g.stroke(); }
        else { g.fillStyle = col(hue(), 85, 58 + 12 * b, .55 + .4 * b); dot(g, x, y, 3.4, i); } }
    });
    box.append(cv, el("p", null, `${cents(cap)} a day · each dot is ${cents(per)} · ${n - used} of ${n} left`));
    return box;
  };
})();
