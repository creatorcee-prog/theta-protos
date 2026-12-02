/* vantage: the Vantage page (server/vantage_page.py), in the Settings list's look, from the Dec 2 artifact.
 * The drawer's Vantage row opens it; the row's dot is the world level (green, blue, yellow, orange, red), grey when
 * Vantage isn't running or hasn't looked in a while. Tabs: Briefing (signals and what changed), Globe (the dot globe
 * with its layers), Assess (theaters, fear gauge, prediction markets, movers), Sources (your bubble, coverage, feeds,
 * outlets) and Prepare (the five levels, a go-bag list kept on this phone, what Vantage can't see).
 * DOM nodes only. Uses window.Theta and window.ThetaGlobe. */
(() => {
  "use strict";
  const T = window.Theta, TG = window.ThetaGlobe;
  if (!T) return;
  const el = T.el;
  const LV = {green: "#4cd07d", blue: "#5b7cff", yellow: "#ffd54a", orange: "#ff9f43", red: "#ff6a5c"};
  window.ThetaVantageColors = LV;
  const CONF = {confirmed: "#4cd07d", reported: "#ffd54a", rumored: "#9a9a9a"};
  const STATE = {ok: "#4cd07d", warn: "#ffd54a", amber: "#ffd54a", alert: "#ff6a5c", bad: "#ff6a5c", red: "#ff6a5c"};
  const css = document.createElement("style");
  css.textContent = `
#vantage .sheet-body { padding-bottom: 40px; }
#vantage .vt-level { display: flex; align-items: center; gap: 10px; padding: 12px 14px; margin-bottom: 12px; }
#vantage .vt-level b { font-size: var(--fs-m); } #vantage .vt-level span { color: var(--muted); font-size: var(--fs-sm); }
#vantage .vt-seg { display: flex; gap: 4px; padding: 3px; border-radius: 999px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); overflow-x: auto; scrollbar-width: none; }
#vantage .vt-seg::-webkit-scrollbar { display: none; }
#vantage .vt-seg button { flex: 1 0 auto; padding: 7px 8px; border-radius: 999px; font-size: var(--fs-sm); color: var(--muted); white-space: nowrap; }
#vantage .vt-seg button[aria-selected="true"] { background: var(--fill-2); color: var(--text); font-weight: 600; }
#vantage .vt-led { width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--c, var(--muted)); box-shadow: 0 0 0 3px color-mix(in srgb, var(--c, #9a9a9a) 18%, transparent), 0 0 10px var(--c, transparent); }
#vantage .vt-led.off { box-shadow: none; opacity: .45; }
#vantage .vt-led.blink { animation: vtBlink 1.6s steps(2, jump-none) infinite; }
@keyframes vtBlink { 50% { opacity: .35; } }
#vantage .vt-row { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 10px 0; width: 100%; text-align: left; }
#vantage .vt-row + .vt-row, #vantage .vt-more + .vt-row { border-top: 1px solid rgba(255,255,255,.06); }
#vantage .vt-row .txt { flex: 1; min-width: 0; }
#vantage .vt-row .txt b { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: var(--fs-m); font-weight: 500; }
#vantage .vt-row .txt span { display: block; font-size: var(--fs-s); color: var(--muted); margin-top: 1px; }
#vantage .vt-row .val { color: var(--muted); font-size: var(--fs-sm); flex: none; text-align: right; font-variant-numeric: tabular-nums; }
#vantage .vt-row .val.up { color: var(--good); } #vantage .vt-row .val.down { color: var(--danger); }
#vantage .vt-more { font-size: var(--fs-sm); color: var(--text-2); padding: 0 0 12px 21px; line-height: 1.45; }
#vantage .vt-more a { color: var(--accent); text-decoration: none; }
#vantage .vt-tiles { display: grid; grid-auto-flow: column; grid-auto-columns: 132px; gap: 8px; overflow-x: auto; scrollbar-width: none; margin: 0 -16px; padding: 0 16px; }
#vantage .vt-tiles::-webkit-scrollbar { display: none; }
#vantage .vt-tile { text-align: left; padding: 12px; border-radius: 16px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); display: grid; gap: 6px; min-height: 86px; }
#vantage .vt-tile .top { display: flex; align-items: center; gap: 7px; font-size: var(--fs-xs); color: var(--muted); }
#vantage .vt-tile b { font-size: var(--fs-m); font-weight: 600; }
#vantage .vt-tile[aria-expanded="true"] { border-color: rgba(79,211,255,.45); }
#vantage .vt-note { margin-top: 8px; padding: 12px 14px; font-size: var(--fs-sm); color: var(--text-2); line-height: 1.45; }
#vantage .vt-globe { position: relative; aspect-ratio: 1; width: 100%; margin-top: 12px; }
#vantage .vt-globe canvas { width: 100%; height: 100%; display: block; }
#vantage .vt-tip { position: absolute; transform: translate(-50%, calc(-100% - 14px)); z-index: 3; display: grid; grid-template-columns: auto 1fr; column-gap: 8px; align-items: center;
  padding: 8px 12px; border-radius: 14px; background: rgba(28,28,32,.92); border: 1px solid rgba(255,255,255,.12); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); pointer-events: none; max-width: 250px; }
#vantage .vt-tip[data-below="1"] { transform: translate(-50%, 14px); }
#vantage .vt-tip i { grid-row: span 2; width: 9px; height: 9px; border-radius: 50%; }
#vantage .vt-tip b { font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } #vantage .vt-tip span { font-size: var(--fs-xs); color: var(--muted); }
#vantage .vt-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
#vantage .vt-chip { display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px; border-radius: 999px; background: var(--fill); font-size: var(--fs-s); color: var(--muted); }
#vantage .vt-chip[aria-pressed="true"] { background: var(--fill-2); color: var(--text); }
#vantage .vt-chip .vt-led { width: 7px; height: 7px; }
#vantage .vt-chip[aria-pressed="false"] .vt-led { opacity: .3; box-shadow: none; }
#vantage .vt-bar { height: 4px; border-radius: 2px; background: var(--fill); margin-top: 6px; overflow: hidden; }
#vantage .vt-bar i { display: block; height: 100%; border-radius: 2px; background: var(--accent); opacity: .8; }
#vantage .vt-check { width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid var(--fill-2); display: grid; place-items: center; flex: none; }
#vantage .vt-row[aria-checked="true"] .vt-check { background: var(--good); border-color: var(--good); }
#vantage .vt-row[aria-checked="true"] .vt-check::after { content: ""; width: 9px; height: 5px; border: 2px solid #000; border-top: 0; border-right: 0; transform: rotate(-45deg) translate(1px, -1px); }
#vantage .vt-now { font-size: var(--fs-xs); font-weight: 600; color: #000; background: var(--c); border-radius: 999px; padding: 2px 8px; }
#vantage .vt-lenses { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: 10px -16px 0; padding: 0 16px; }
#vantage .vt-lenses::-webkit-scrollbar { display: none; }
#vantage .vt-lenses button { flex: none; padding: 7px 12px; border-radius: 999px; background: var(--fill); color: var(--muted); font-size: var(--fs-s); white-space: nowrap; }
#vantage .vt-lenses button[aria-pressed="true"] { background: var(--fill-2); color: var(--text); font-weight: 600; }
#vantage .vl-legend { margin-top: 10px; padding: 12px 14px; border-radius: 18px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); }
#vantage .vl-legend > b { display: flex; justify-content: space-between; font-size: var(--fs-m); margin-bottom: 8px; }
#vantage .vl-legend > b button { font-size: var(--fs-s); color: var(--accent); font-weight: 500; }
#vantage .vl-hist { display: flex; align-items: flex-end; gap: 2px; height: 48px; touch-action: none; cursor: ew-resize; }
#vantage .vl-hist i { flex: 1; border-radius: 2px 2px 0 0; min-height: 2px; } #vantage .vl-hist i.out { opacity: .2; }
#vantage .vl-ramp { height: 6px; border-radius: 3px; margin-top: 4px; }
#vantage .vl-ticks { display: flex; justify-content: space-between; font-size: var(--fs-xs); color: var(--muted); margin-top: 6px; }
#vantage .vl-legend p { margin: 8px 0 0; font-size: var(--fs-xs); color: var(--muted); line-height: 1.4; }
/* the drawer's Vantage row: a level dot, grey when Vantage isn't running or is out of date */
.drawer-row[data-page="vantage"] .vt-dot { width: 8px; height: 8px; border-radius: 50%; margin-left: auto; background: var(--c, #6b6b6b);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--c, #6b6b6b) 18%, transparent), 0 0 8px var(--c, transparent); }
.drawer-row[data-page="vantage"].vt-off { opacity: .45; }
.drawer-row[data-page="vantage"].vt-off .vt-dot { box-shadow: none; }
`;
  document.head.append(css);

  // ---- the drawer's dot
  async function paintDot() {
    const row = document.querySelector('.drawer-row[data-page="vantage"]'); if (!row) return;
    let j = {configured: false};
    if (T.state.demo) j = {configured: true, level: "green", fresh: true};
    else { try { j = await T.api("/api/vantage/level"); } catch (e) {} }
    let dot = row.querySelector(".vt-dot"); if (!dot) { dot = el("i", "vt-dot"); row.append(dot); }
    const on = j.configured && j.level && j.fresh;
    row.classList.toggle("vt-off", !on);
    if (on) dot.style.setProperty("--c", LV[j.level] || "#6b6b6b"); else dot.style.removeProperty("--c");
    row.title = !j.configured ? "Vantage isn't running on this server" : !j.level ? "Vantage hasn't looked yet" : !j.fresh ? "Vantage hasn't looked in a while" : "World level: " + j.level;
  }
  window.ThetaVantageDot = paintDot;
  const drawer = document.getElementById("drawer");
  if (drawer) new MutationObserver(() => { if (!drawer.inert) paintDot(); }).observe(drawer, {attributes: true, attributeFilter: ["inert"]});
  setTimeout(paintDot, 1500);

  // ---- the page
  const sh = T.sheet("vantage", "Vantage", () => open());
  let D = null, tab = "brief", globe = null;
  const led = (c, cls) => { const i = el("i", "vt-led" + (cls ? " " + cls : "")); if (c) i.style.setProperty("--c", c); return i; };
  const row = (c, title, sub, val, valCls) => {
    const r = el("button", "vt-row"); r.type = "button"; if (c !== null) r.append(led(c));
    const t = el("div", "txt"); t.append(el("b", null, title)); if (sub) t.append(el("span", null, sub)); r.append(t);
    if (val != null) r.append(el("span", "val" + (valCls ? " " + valCls : ""), val));
    return r;
  };
  const sec = (txt, aside) => { const h = el("h3", "sec", txt); if (aside) { const i = el("span", null, aside); i.style.cssText = "float:right;text-transform:none;letter-spacing:0;font-weight:400"; h.append(i); } return h; };
  const link = (url, txt) => { if (!/^https:\/\//.test(url || "")) return null; const a = el("a", null, txt); a.href = url; a.target = "_blank"; a.rel = "noopener"; return a; };
  const expandable = (r, body) => { const m = el("div", "vt-more"); m.hidden = true; m.append(...body.filter(Boolean));
    r.addEventListener("click", () => { m.hidden = !m.hidden; }); return [r, m]; };
  const ago = t => { if (!t || !D) return ""; const s = Math.max(0, D.t - t); return s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; };
  const when = t => !t || !D ? "" : t > D.t ? "in " + (t - D.t < 86400 ? Math.round((t - D.t) / 3600) + " h" : Math.round((t - D.t) / 86400) + " d") : ago(t);

  async function open() {
    if (T.state.demo) { sh.body.replaceChildren(el("p", "fine", "Vantage reads live public feeds, so it's off in demo mode.")); return; }
    if (!D) sh.body.replaceChildren(el("p", "fine", "Reading Vantage's feeds… the first look takes about half a minute."));
    let j; try { j = await T.api("/api/vantage/page"); } catch (e) { sh.body.replaceChildren(el("p", "fine", (e && e.message) || "Couldn't reach Vantage.")); return; }
    if (!j.configured) { sh.body.replaceChildren(T.empty ? T.empty("i-pin", "Vantage isn't running", "This server has no Vantage yet. Whoever runs your Theta can turn it on.") : el("p", "fine", j.reason)); paintDot(); return; }
    if (j.error) { sh.body.replaceChildren(el("p", "fine", j.error)); return; }
    D = j; paintDot(); paint();
  }

  function paint() {
    const lvl = (D.levels || []).find(l => l.id === (D.world || {}).level) || (D.levels || [])[0] || {id: "green", name: "Green", meaning: "", action: ""};
    const head = el("div", "group vt-level"), t = el("div");
    t.append(el("b", null, `${lvl.name} · ${lvl.meaning}`), el("br"), el("span", null, lvl.action));
    head.append(led(LV[lvl.id]), t);
    const seg = el("div", "vt-seg"); seg.setAttribute("role", "tablist");
    for (const [id, name] of [["brief", "Briefing"], ["globe", "Globe"], ["assess", "Assess"], ["sources", "Sources"], ["prepare", "Prepare"]]) {
      const b = el("button", null, name); b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(id === tab));
      b.addEventListener("click", () => { tab = id; paint(); }); seg.append(b);
    }
    const body = el("div");
    body.append(PAGES[tab](lvl));
    const when_ = new Date(D.t * 1000).toLocaleString("en-US", {timeZone: "America/Denver", month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
    const foot = el("p", "fine", `Read ${when_} MT. ${D.feeds.ok} of ${D.feeds.total} feeds answered` + (D.feeds.down && D.feeds.down.length ? ` (not answering: ${D.feeds.down.join(", ")})` : "") + "." + (D.stale ? " Vantage didn't answer just now; this is its last picture." : ""));
    sh.body.replaceChildren(head, seg, body, foot);
  }

  const PAGES = {};
  PAGES.brief = () => {
    const f = document.createDocumentFragment();
    f.append(sec("Signals", "tap one"));
    const tiles = el("div", "vt-tiles"), note = el("div", "group vt-note"); note.hidden = true; let openT = null;
    for (const t of D.tiles) {
      const b = el("button", "vt-tile"), top = el("div", "top"); b.type = "button";
      top.append(led(STATE[t.state], t.state === "none" ? "off" : (t.state !== "ok" ? "blink" : "")), document.createTextNode(t.label));
      b.append(top, el("b", null, t.value || "No feed"));
      b.addEventListener("click", () => { const same = openT === b; if (openT) openT.setAttribute("aria-expanded", "false"); openT = same ? null : b; note.hidden = same; if (!same) { b.setAttribute("aria-expanded", "true"); note.textContent = t.note || ""; } });
      tiles.append(b);
    }
    f.append(tiles, note, sec("What changed", D.brief.length + " items"));
    const g = el("div", "group");
    for (const it of D.brief) {
      const [r, m] = expandable(row(CONF[it.conf] || "#9a9a9a", it.title, [it.so_what, it.src, ago(it.t)].filter(Boolean).join(" · ")),
        [document.createTextNode((it.detail || "").replace(/\s+/g, " ").trim() + " "), link(it.url, "Read it")]);
      g.append(r, m);
    }
    if (!D.brief.length) g.append(el("p", "fine", "Nothing has changed that needs you."));
    f.append(g, el("p", "fine", "Green: confirmed by independent outlets. Yellow: reported by one. Grey: rumored."));
    return f;
  };

  const LAYERS = () => [
    ["quakes", "Quakes", "#ffd54a", D.quakes.map(q => ({...q, name: q.title, sub: `M${q.mag.toFixed(1)} · ${ago(q.t)}`, r: 1.8 + Math.max(0, q.mag - 2.5) * 0.9}))],
    ["naval", "Warships", "#ff6a5c", D.naval.map(n => ({...n, name: `${n.name} (${n.hull})`, sub: "Reported near " + n.where + " · " + ago(n.t), r: 3.2}))],
    ["milair", "Military air", "#ff9f43", D.milair.map(a => ({...a, name: a.flight || a.type || "Military aircraft", sub: [a.country, a.role, a.alt_ft ? Math.round(a.alt_ft) + " ft" : ""].filter(Boolean).join(" · "), r: 2.4}))],
    ["gpsjam", "GPS jamming", "#bf5af2", D.gpsjam.map(c => ({...c, name: `GPS interference: ${Math.round(c.share * 100)}% of ${c.aircraft} aircraft`, sub: "gpsjam.org · " + D.gpsjam_day, r: 1.4 + Math.min(2.2, c.bad / 40)}))],
    ["disasters", "Natural events", "#ff9f43", D.disasters.map(n => ({...n, name: n.title, sub: (n.cat || "") + " · " + ago(n.t), r: 3}))],
    ["straits", "Canals & straits", "#64d2ff", D.chokepoints.map(c => ({...c, name: c.title, sub: `${c.ships} ships on ${c.date}` + (c.normal != null ? ` · normal ${Math.round(c.normal)}` : "") + (c.state === "low" || c.state === "high" ? " · " + c.state : ""), r: c.state === "low" || c.state === "high" ? 3.4 : 2.4}))],
    ["launches", "Launches", "#f2f2f2", D.launches.map(l => ({...l, name: l.title, sub: [l.status, l.provider, when(l.t)].filter(Boolean).join(" · "), r: 2.6}))],
    ["advisories", "Do not travel", "#ff375f", D.advisories.filter(a => a.level === 4 || a.raised).map(a => ({...a, name: a.country, sub: `US advisory Level ${a.level}` + (a.raised ? " · just raised" : ""), r: 2.6}))],
    ["bases", "Bases", "#cfcfcf", D.bases.map(b => ({...b, name: b.name, sub: b.who + " · " + b.type, r: 2.2}))],
    ["buoys", "Tsunami buoys", "#4fd3ff", D.buoys.map(b => ({...b, name: b.name, sub: "DART buoy", r: 1.8}))],
    ["ships", "Ships", "#4cd07d", D.ships.map(s => ({...s, name: s.name, sub: "AIS, Baltic", r: 1.5}))],
  ];
  const onLayers = new Set(["quakes", "naval", "milair", "gpsjam", "disasters"]);
  let tip = null, cv = null;
  PAGES.globe = () => {
    const f = document.createDocumentFragment();
    if (!TG) { f.append(el("p", "fine", "The globe didn't load.")); return f; }
    if (!globe) {
      const box = el("div", "vt-globe"); cv = el("canvas"); tip = el("div", "vt-tip"); tip.hidden = true; box.append(cv, tip);
      globe = TG.mount(cv, {tip}); globe.fly(30, -40, 1.1);
      fetch("/static/atlas/world.json").then(r => r.json()).then(w => globe.land(w)).catch(() => {});
      globe.onPick = m => { if (!m) { tip.dataset.has = "0"; return; } const i = el("i"); i.style.background = m.c; tip.replaceChildren(i, el("b", null, m.name || ""), el("span", null, m.sub || "")); tip.dataset.has = "1"; };
      PAGES._box = box;
    }
    const L = LAYERS();
    const marks = () => L.filter(l => onLayers.has(l[0])).flatMap(l => l[3].map(m => ({...m, c: l[2], label: null})));
    globe.marks(marks());
    f.append(PAGES._box);
    // lenses (vantagelens.js): color the land by one number; tap a dot for its value
    const VL = window.ThetaVantageLens, lensRow = el("div", "vt-lenses"), legendBox = el("div");
    if (VL) {
      const none = el("button", null, "No lens"); none.type = "button"; none.setAttribute("aria-pressed", String(!lensOn)); none.addEventListener("click", () => setLens(null));
      lensRow.append(none, ...VL.LENSES.map(l => { const b = el("button", null, l.label); b.type = "button"; b.setAttribute("aria-pressed", String(!!lensOn && lensOn.id === l.id));
        b.addEventListener("click", () => setLens(l.id)); return b; }));
      f.append(lensRow, legendBox);
      PAGES._lensUI = {lensRow, legendBox};
      if (lensOn) paintLens();
    }
    const chips = el("div", "vt-chips");
    for (const [id, name, c, list] of L) {
      const b = el("button", "vt-chip"); b.type = "button"; b.append(led(c), document.createTextNode(`${name} ${list.length}`));
      b.setAttribute("aria-pressed", String(onLayers.has(id)));
      b.addEventListener("click", () => { onLayers.has(id) ? onLayers.delete(id) : onLayers.add(id); b.setAttribute("aria-pressed", String(onLayers.has(id))); globe.marks(marks()); });
      chips.append(b);
    }
    f.append(chips, sec("Largest quakes"));
    const g = el("div", "group");
    for (const q of D.quakes.slice(0, 6)) { const r = row("#ffd54a", q.title, `${Math.round(q.depth_km || 0)} km deep · ${ago(q.t)}`, "M" + q.mag.toFixed(1)); r.addEventListener("click", () => globe.fly(q.lat, q.lon, 5)); g.append(r); }
    f.append(g, el("p", "fine", (D.ship_note || "") + (D.naval_title ? " Warships are reported positions from " + D.naval_title + ", not tracked." : "")));
    return f;
  };

  let lensOn = null, lensVals = null, band = null, world = null;
  async function setLens(id) {
    const VL = window.ThetaVantageLens; band = null;
    lensOn = id ? VL.LENSES.find(l => l.id === id) : null;
    if (!lensOn) { globe.layer([]); lensVals = null; paint(); return; }
    if (!world) { try { const [w, c] = await Promise.all(["/static/atlas/world.json", "/static/atlas/world_countries.json"].map(u => fetch(u).then(r => r.json()))); world = {dots: w, countries: c}; }
      catch (e) { T.toast("Couldn't load the map's countries."); lensOn = null; return; } }
    lensVals = VL.values(lensOn.id, D.lens, world.dots, world.countries);
    paint();
  }
  function paintLens() {
    const VL = window.ThetaVantageLens, ui = PAGES._lensUI; if (!lensOn || !lensVals || !ui) return;
    const cs = VL.colors(lensOn, lensVals, band);
    globe.layer(world.dots.map(([lat, lon], i) => ({lat, lon, c: cs[i].c, dim: cs[i].dim, lensValue: lensVals[i],
      name: ((world.countries.countries[world.countries.dot[i]] || {}).names || [lensOn.label])[0], sub: lensOn.label + ": " + VL.fmt(lensOn, lensVals[i])})));
    ui.legendBox.replaceChildren(VL.legend(lensOn, lensVals, band, b => { band = b; paint(); }));
  }

  PAGES.assess = () => {
    const f = document.createDocumentFragment(), th = D.theaters || [];
    const learning = th.filter(t => t.state === "learning");
    f.append(sec("Theaters", th.length + " watched"));
    const g = el("div", "group");
    for (const t of th.filter(t => t.state !== "learning")) {
      const c = t.state === "high" ? "#ff6a5c" : t.state === "elevated" ? "#ffd54a" : "#4cd07d";
      const r = row(c, t.name, t.state + (t.z != null ? ` · z ${t.z}` : ""), (t.forecast || []).length ? Math.round(100 * t.forecast[0].p) + "% / " + t.forecast[0].h + " h" : null);
      r.addEventListener("click", () => { tab = "globe"; paint(); globe && globe.fly(t.lat, t.lon, 4); }); g.append(r);
    }
    if (learning.length) {
      const most = Math.max(...learning.map(t => t.hours)), need = learning[0].need;
      const r = row(null, `${learning.length} still learning their normal`, `${most} of ${need} hours sampled · tap to see them`); r.prepend(led("#9a9a9a", "off"));
      const bar = el("div", "vt-bar"), i = el("i"); i.style.width = Math.round(100 * most / need) + "%"; bar.append(i); r.querySelector(".txt").append(bar);
      const [a, b] = expandable(r, [document.createTextNode(learning.map(t => t.name).join(", "))]); g.append(a, b);
    }
    f.append(g, el("p", "fine", "A forecast exists only after enough sampled hours of military air traffic in a theater. Until then there's nothing to compare against, so nothing is guessed."));
    if (D.fear.length) {
      f.append(sec("Fear gauge")); const fg = el("div", "group");
      for (const q of D.fear) { const up = q.d1 >= 0; fg.append(row(null, q.label, `${q.d5 >= 0 ? "+" : ""}${(q.d5 || 0).toFixed(1)}% this week`, `${q.px.toLocaleString()}  ${up ? "▲" : "▼"} ${Math.abs(q.d1).toFixed(1)}%`, up ? "up" : "down")); }
      f.append(fg);
    }
    if (D.markets.length) {
      f.append(sec("Prediction markets", "Polymarket")); const mg = el("div", "group");
      for (const m of D.markets) {
        const r = row(null, m.q, `${m.d1 >= 0 ? "+" : ""}${Math.round(m.d1 * 100)} pts today`, Math.round(m.p * 100) + "%");
        const bar = el("div", "vt-bar"), i = el("i"); i.style.width = Math.round(m.p * 100) + "%"; bar.append(i); r.querySelector(".txt").append(bar);
        const [a, b] = expandable(r, [document.createTextNode(`$${Math.round(m.vol24 || 0).toLocaleString()} traded in 24 h. `), link(m.url, "Open on Polymarket")]); mg.append(a, b);
      }
      f.append(mg);
    }
    if (D.movers.length) {
      f.append(sec("Market movers", "defense, shipping, energy")); const vg = el("div", "group");
      for (const m of D.movers) { const up = m.d1 >= 0; vg.append(row(null, m.name, `${m.sym} · ${m.city}`, `${up ? "+" : ""}${m.d1.toFixed(1)}%`, up ? "up" : "down")); }
      f.append(vg);
    }
    return f;
  };

  PAGES.sources = () => {
    const f = document.createDocumentFragment(), B = D.bubble || {};
    if (B.total) {
      f.append(sec("Your bubble")); const bg = el("div", "group");
      const br = row(null, `Your sources covered ${B.covered} of ${B.total} big stories`, "The rest only reached outlets you don't follow", B.pct + "%");
      const bar = el("div", "vt-bar"), bi = el("i"); bi.style.width = B.pct + "%"; bar.append(bi); br.querySelector(".txt").append(bar); bg.append(br);
      for (const m of B.missing || []) bg.append(row("#ffd54a", m.title, "Missed · covered by " + (m.outlets || []).join(", ")));
      f.append(bg);
    }
    const top = ((D.attention || {}).top || []).slice(0, 6);
    if (top.length) {
      f.append(sec("Most covered", "stories per country")); const ag = el("div", "group"), max = Math.max(...top.map(a => a.now));
      for (const a of top) { const r = row(null, a.name, `${a.outlets} outlets · ${Math.round(a.state_share * 100)}% state media`, String(a.now));
        const bar = el("div", "vt-bar"), i = el("i"); i.style.width = Math.round(100 * a.now / max) + "%"; bar.append(i); r.querySelector(".txt").append(bar); ag.append(r); }
      f.append(ag);
    }
    f.append(sec("Feeds", `${D.feeds.ok} of ${D.feeds.total} answering`));
    const hg = el("div", "group"); hg.append(row("#4cd07d", `${D.feeds.ok} answering`, "Read in the last refresh"));
    if ((D.feeds.down || []).length) hg.append(row("#ff6a5c", D.feeds.down.length + " not answering", D.feeds.down.join(", ")));
    f.append(hg);
    if (D.sources.length) {
      const FUND = {public: "Public", nonprofit: "Nonprofit", state: "State-funded", private: "Private", commercial: "Commercial"};
      f.append(sec("Outlets you read")); const sg = el("div", "group");
      for (const s of D.sources) sg.append(row(s.followed ? "#4fd3ff" : null, s.name, s.owner, FUND[s.funding] || s.funding));
      f.append(sg);
    }
    return f;
  };

  const BAG = ["Water, 1 gallon a person a day, 3 days", "Food that keeps, 3 days", "Medications, 7 days", "Phone charger and a battery pack",
    "Cash in small bills", "Copies of ID and insurance", "Flashlight and spare batteries", "First-aid kit"];
  let bag = {}; try { bag = JSON.parse(localStorage.getItem("vt-bag") || "{}"); } catch (e) {}
  PAGES.prepare = lvl => {
    const f = document.createDocumentFragment();
    f.append(sec("The five levels")); const g = el("div", "group");
    for (const l of D.levels) {
      const r = row(LV[l.id], `${l.name} · ${l.meaning}`, l.action);
      if (l.id === lvl.id) { const t = el("span", "vt-now", "Now"); t.style.setProperty("--c", LV[l.id]); r.append(t); } else r.querySelector(".vt-led").classList.add("off");
      g.append(r);
    }
    f.append(g, sec("Go-bag", "kept on this phone"));
    const bg = el("div", "group");
    BAG.forEach((item, i) => { const r = row(null, item, null); r.prepend(el("span", "vt-check")); r.setAttribute("role", "checkbox"); r.setAttribute("aria-checked", String(!!bag[i]));
      r.addEventListener("click", () => { bag[i] = !bag[i]; r.setAttribute("aria-checked", String(!!bag[i])); try { localStorage.setItem("vt-bag", JSON.stringify(bag)); } catch (e) {} }); bg.append(r); });
    f.append(bg);
    if (D.limits.length) { f.append(sec("What Vantage can't see")); const lg = el("div", "group"); for (const l of D.limits) lg.append(row(null, "", l)); f.append(lg); }
    return f;
  };
})();
