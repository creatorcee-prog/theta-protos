/* network: Home > Network (server/network.py). Your projects, people, places and topics as a living map in Theta's
 * dots (a small force layout: linked things pull together, everything else drifts apart), with "You might have
 * missed" on top: things that share links but never came up together, what keeps coming back, projects gone quiet.
 * Tap a dot for what it's linked to and its dated timeline. Under the map, everything filed, by month.
 * DOM nodes and a canvas, never innerHTML. Styles prefixed nw-. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el} = T;
  const COL = {person: [330, 90, 70], project: [265, 90, 72], place: [150, 70, 60], topic: [200, 95, 62]};
  const NAME = {person: "People", project: "Projects", place: "Places", topic: "Topics"};
  const css = document.createElement("style");
  css.textContent = `
.nw { display: flex; flex-direction: column; gap: 10px; padding: 4px 0 24px; max-width: 680px; margin: 0 auto; }
.nw h3 { margin: 12px 4px 0; font-size: var(--fs-xs); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.nw-miss { background: var(--card); border-radius: 18px; padding: 12px 14px; display: grid; gap: 8px; }
.nw-miss p { margin: 0; font-size: var(--fs-sm); line-height: 1.4; }
.nw-miss p::before { content: "✦ "; color: var(--accent); }
.nw-map { position: relative; background: #000; border-radius: 18px; overflow: hidden; border: 1px solid var(--line); }
.nw-map canvas { width: 100%; height: 340px; display: block; touch-action: manipulation; }
.nw-key { display: flex; gap: 12px; flex-wrap: wrap; font-size: var(--fs-xs); color: var(--muted); padding: 0 4px; }
.nw-key i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: 1px; }
.nw-card { background: var(--card); border-radius: 18px; padding: 12px 14px; display: grid; gap: 6px; }
.nw-card > b { font-size: var(--fs-body); }
.nw-links { display: flex; flex-wrap: wrap; gap: 6px; }
.nw-links button { min-height: 32px; padding: 0 12px; border-radius: 999px; background: var(--fill); font-size: var(--fs-xs); }
.nw-ev { display: grid; grid-template-columns: 5.2em 1fr; gap: 8px; font-size: var(--fs-sm); }
.nw-ev span:first-child { color: var(--muted); font-variant-numeric: tabular-nums; }
.nw-ev em { font-style: normal; color: var(--muted); font-size: var(--fs-xs); }
.nw-sub { color: var(--muted); font-size: var(--fs-sm); margin: 0 4px; }
`;
  document.head.append(css);
  const hsl = (k, a) => { const c = COL[k] || COL.topic; return `hsla(${c[0]},${c[1]}%,${c[2]}%,${a})`; };
  const short = d => { try { return new Date(d + "T12:00:00").toLocaleDateString(undefined, {month: "short", day: "numeric"}); } catch (e) { return d; } };

  const sh = T.sheet("network", "Network", () => render());
  T.menu && T.menu("Network", "i-grid", "network");
  let data = null, sel = null, sim = null;

  async function render() {
    const box = el("div", "nw");
    sh.body.replaceChildren(el("p", "nw-sub", "Loading…"));
    try { data = await T.api("/api/network"); } catch (e) { sh.body.replaceChildren(el("p", "nw-sub", "Couldn't load your network.")); return; }
    if (!(data.nodes || []).length) {
      box.append(el("p", "nw-sub", "Nothing mapped yet. As you talk, Theta files your decisions, experiences, people, projects and places here, each dated, and points out connections you might miss."));
      sh.body.replaceChildren(box); return;
    }
    if ((data.suggestions || []).length) {
      box.append(el("h3", null, "You might have missed"));
      const m = el("div", "nw-miss"); for (const s of data.suggestions) m.append(el("p", null, s.text)); box.append(m);
    }
    const map = el("div", "nw-map"), cv = el("canvas"); cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", `A map of ${data.nodes.length} things in your life and how they connect`);
    map.append(cv);
    const key = el("div", "nw-key"); for (const k of Object.keys(NAME)) { const s = el("span"), i = el("i"); i.style.background = hsl(k, 1); s.append(i, NAME[k]); key.append(s); }
    const detail = el("div");
    box.append(el("h3", null, "Your map"), map, key, detail);
    box.append(el("h3", null, "Timeline"));
    const months = {};
    for (const e of data.timeline || []) (months[e.date.slice(0, 7)] = months[e.date.slice(0, 7)] || []).push(e);
    for (const [m, es] of Object.entries(months)) {
      const c = el("div", "nw-card"); const [y, mo] = m.split("-").map(Number);
      c.append(el("b", null, new Date(y, mo - 1, 1).toLocaleDateString(undefined, {month: "long", year: "numeric"})));
      for (const e of es) { const r = el("div", "nw-ev"), t = el("span"); t.append(document.createTextNode(e.title + " "), el("em", null, e.kind)); r.append(el("span", null, short(e.date)), t); c.append(r); }
      box.append(c);
    }
    sh.body.replaceChildren(box);
    layout(cv, detail);
  }

  // ---------------------------------------------------------------- the map: a small force layout, drawn as glowing dots
  function layout(cv, detail) {
    const N = data.nodes.map((n, i) => ({...n, x: Math.cos(i * 2.39996) * (40 + i * 6), y: Math.sin(i * 2.39996) * (40 + i * 6), vx: 0, vy: 0, r: 4 + Math.min(10, Math.sqrt(n.count) * 3)}));
    const at = Object.fromEntries(N.map(n => [n.id, n]));
    const E = (data.edges || []).filter(e => at[e.a] && at[e.b]).map(e => ({...e, A: at[e.a], B: at[e.b]}));
    for (let it = 0; it < 260; it++) {  // settle once, then only breathe
      for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
        const a = N[i], b = N[j], dx = a.x - b.x, dy = a.y - b.y, d2 = Math.max(30, dx * dx + dy * dy), f = 1800 / d2;
        a.vx += dx * f / 10; a.vy += dy * f / 10; b.vx -= dx * f / 10; b.vy -= dy * f / 10;
      }
      for (const e of E) { const dx = e.B.x - e.A.x, dy = e.B.y - e.A.y, d = Math.hypot(dx, dy) || 1, f = (d - 95) * 0.02 * Math.min(3, 1 + e.w);
        e.A.vx += dx / d * f; e.A.vy += dy / d * f; e.B.vx -= dx / d * f; e.B.vy -= dy / d * f; }
      for (const n of N) { n.vx -= n.x * 0.004; n.vy -= n.y * 0.004; n.x += n.vx *= 0.6; n.y += n.vy *= 0.6; }
    }
    const xs = N.map(n => n.x), ys = N.map(n => n.y), minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
    const g = cv.getContext("2d"), reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let W = 0, H = 0, sc = 1, ox = 0, oy = 0, raf = 0;
    const fit = () => { const dpr = Math.min(2, devicePixelRatio || 1), r = cv.getBoundingClientRect(); W = Math.round(r.width * dpr); H = Math.round(r.height * dpr);
      if (cv.width !== W) { cv.width = W; cv.height = H; } sc = Math.min((W - 60 * dpr) / Math.max(1, maxx - minx), (H - 50 * dpr) / Math.max(1, maxy - miny), 2.2 * dpr);
      ox = W / 2 - (minx + maxx) / 2 * sc; oy = H / 2 - (miny + maxy) / 2 * sc; };
    const P = (n, t) => [ox + n.x * sc + (reduce ? 0 : Math.sin(t * 0.6 + n.r) * 2), oy + n.y * sc + (reduce ? 0 : Math.cos(t * 0.5 + n.r * 1.3) * 2)];
    const draw = now => {
      if (!cv.isConnected) { cancelAnimationFrame(raf); return; }
      const t = now / 1000, dpr = Math.min(2, devicePixelRatio || 1);
      if (!W) fit();
      g.clearRect(0, 0, W, H); g.globalCompositeOperation = "lighter";
      const near = sel ? new Set([sel, ...E.filter(e => e.a === sel || e.b === sel).flatMap(e => [e.a, e.b])]) : null;
      for (const e of E) { const [x1, y1] = P(e.A, t), [x2, y2] = P(e.B, t), on = !near || (near.has(e.a) && near.has(e.b) && (e.a === sel || e.b === sel));
        g.strokeStyle = `rgba(255,255,255,${on ? 0.12 + Math.min(0.35, e.w * 0.12) : 0.03})`; g.lineWidth = dpr * (on ? 1 + Math.min(2, e.w) : 0.6);
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
      for (const n of N) { const [x, y] = P(n, t), dim = near && !near.has(n.id) ? 0.25 : 1, rr = n.r * dpr * (n.id === sel ? 1.4 : 1);
        const gr = g.createRadialGradient(x, y, 0, x, y, rr * 3); gr.addColorStop(0, hsl(n.kind, 0.9 * dim)); gr.addColorStop(0.3, hsl(n.kind, 0.35 * dim)); gr.addColorStop(1, hsl(n.kind, 0));
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, rr * 3, 0, Math.PI * 2); g.fill();
        g.fillStyle = `rgba(255,255,255,${0.85 * dim})`; g.beginPath(); g.arc(x, y, rr * 0.35, 0, Math.PI * 2); g.fill(); }
      g.globalCompositeOperation = "source-over"; g.font = `${11 * dpr}px -apple-system, system-ui, sans-serif`; g.textAlign = "center";
      for (const n of N) { if (near && !near.has(n.id)) continue; if (!near && n.count < 2 && N.length > 14) continue;
        const [x, y] = P(n, t); g.fillStyle = "rgba(235,235,245,.78)"; g.fillText(n.label.slice(0, 18), x, y + n.r * dpr * 1.4 + 12 * dpr); }
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    addEventListener("resize", () => { W = 0; }, {once: true});
    raf = requestAnimationFrame(draw);
    cv.addEventListener("click", ev => {
      const r = cv.getBoundingClientRect(), dpr = W / r.width, x = (ev.clientX - r.left) * dpr, y = (ev.clientY - r.top) * dpr, t = performance.now() / 1000;
      let best = null, bd = 30 * dpr;
      for (const n of N) { const [nx, ny] = P(n, t), d = Math.hypot(nx - x, ny - y); if (d < bd) { bd = d; best = n; } }
      sel = best ? best.id : null; if (reduce) requestAnimationFrame(draw);
      if (best) open(best.id, detail); else detail.replaceChildren();
    });
  }

  async function open(id, detail) {
    let j; try { j = await T.api("/api/network?node=" + encodeURIComponent(id)); } catch (e) { return; }
    const c = el("div", "nw-card"), n = j.node;
    c.append(el("b", null, n.label), el("span", "nw-sub", `${NAME[n.kind] ? NAME[n.kind].replace(/s$/, "") : n.kind} · ${n.count} entr${n.count === 1 ? "y" : "ies"} · ${short(n.first)} to ${short(n.last)}`));
    if ((j.links || []).length) { const l = el("div", "nw-links");
      for (const x of j.links.slice(0, 12)) { const b = el("button", null, x.label); b.type = "button"; b.style.boxShadow = `inset 3px 0 0 ${hsl(x.kind, 1)}`;
        b.addEventListener("click", () => { sel = x.id; open(x.id, detail); }); l.append(b); } c.append(l); }
    for (const s of j.suggestions || []) c.append(el("p", "nw-sub", "✦ " + s.text));
    for (const e of (j.entries || []).slice(0, 12)) { const r = el("div", "nw-ev"), t = el("span"); t.append(document.createTextNode(e.title + " "), el("em", null, e.kind)); r.append(el("span", null, short(e.date)), t); c.append(r); }
    const ask = el("button", "nw-links"); ask.type = "button";
    const b = el("button", null, "Ask Theta about " + n.label); b.type = "button"; b.addEventListener("click", () => { T.close(); setTimeout(() => T.send(`What do you know about ${n.label}, and how does it connect to the rest of my life?`), 300); });
    const w = el("div", "nw-links"); w.append(b); c.append(w);
    detail.replaceChildren(c);
  }
})();
