/* atlas: US cities and towns side by side, and the map colored by one number at a time (server/atlas.py).
 * The drawer's Atlas row opens it. On top, the dot globe (dotglobe.js) with the places you're comparing and where
 * you live; under it the lenses (one number per county, with a histogram you can drag across to light up only that
 * range), the places with what kind of place each is and why, and the numbers side by side with their margins.
 * DOM nodes only. Uses window.Theta and window.ThetaGlobe. */
(() => {
  "use strict";
  const T = window.Theta, TG = window.ThetaGlobe;
  if (!T || !TG) return;
  const el = T.el;
  const COLORS = ["#4fd3ff", "#ffd54a", "#ff6a5c", "#4cd07d", "#bf5af2", "#ff9f43"];
  const css = document.createElement("style");
  css.textContent = `
#atlas .sheet-body { padding-bottom: 40px; }
#atlas .at-globe { position: relative; aspect-ratio: 1 / .9; width: 100%; }
#atlas .at-globe canvas { width: 100%; height: 100%; display: block; }
#atlas .at-tip { position: absolute; transform: translate(-50%, calc(-100% - 14px)); z-index: 3; display: grid; grid-template-columns: auto 1fr;
  column-gap: 8px; align-items: center; padding: 8px 12px; border-radius: 14px; background: rgba(28,28,32,.92); border: 1px solid rgba(255,255,255,.12);
  -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); pointer-events: none; white-space: nowrap; max-width: 260px; }
#atlas .at-tip[data-below="1"] { transform: translate(-50%, 14px); }
#atlas .at-tip i { grid-row: span 2; width: 9px; height: 9px; border-radius: 50%; }
#atlas .at-tip b { font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; } #atlas .at-tip span { font-size: var(--fs-xs); color: var(--muted); }
#atlas .at-lenses { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: 10px -16px 0; padding: 0 16px; }
#atlas .at-lenses::-webkit-scrollbar { display: none; }
#atlas .at-lenses button { flex: none; padding: 7px 12px; border-radius: 999px; background: var(--fill); color: var(--muted); font-size: var(--fs-s); white-space: nowrap; }
#atlas .at-lenses button[aria-pressed="true"] { background: var(--fill-2); color: var(--text); font-weight: 600; }
#atlas .at-legend { margin-top: 10px; padding: 12px 14px; }
#atlas .at-legend h4 { margin: 0 0 8px; font-size: var(--fs-m); display: flex; justify-content: space-between; gap: 8px; }
#atlas .at-legend h4 button { font-size: var(--fs-s); color: var(--accent); font-weight: 500; }
#atlas .at-hist { display: flex; align-items: flex-end; gap: 2px; height: 56px; touch-action: none; cursor: ew-resize; }
#atlas .at-hist i { flex: 1; border-radius: 2px 2px 0 0; min-height: 2px; }
#atlas .at-hist i.out { opacity: .2; }
#atlas .at-ramp { height: 6px; border-radius: 3px; margin-top: 4px; }
#atlas .at-ticks { display: flex; justify-content: space-between; font-size: var(--fs-xs); color: var(--muted); margin-top: 6px; font-variant-numeric: tabular-nums; }
#atlas .at-legend p { margin: 8px 0 0; font-size: var(--fs-xs); color: var(--muted); line-height: 1.4; }
#atlas .at-add { position: relative; margin-top: 4px; }
#atlas .at-add input { width: 100%; background: var(--fill); border: 0; border-radius: 12px; padding: 10px 12px; font-size: var(--fs-m); color: var(--text); outline: none; }
#atlas .at-sugg { position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 5; background: #1c1c1e; border: 1px solid rgba(255,255,255,.12); border-radius: 12px; overflow: hidden; }
#atlas .at-sugg button { display: block; width: 100%; text-align: left; padding: 10px 12px; font-size: var(--fs-sm); }
#atlas .at-sugg button + button { border-top: 1px solid rgba(255,255,255,.06); }
#atlas .at-sugg span, #atlas .at-why { color: var(--muted); }
#atlas .at-place { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 10px 0; }
#atlas .at-place + .at-place, #atlas .at-why + .at-place { border-top: 1px solid rgba(255,255,255,.06); }
#atlas .at-place .txt { flex: 1; min-width: 0; text-align: left; }
#atlas .at-place .txt b { display: block; font-size: var(--fs-m); font-weight: 500; }
#atlas .at-place .txt span { display: block; font-size: var(--fs-s); color: var(--muted); }
#atlas .at-place .x { color: var(--muted); font-size: 20px; line-height: 1; padding: 4px 2px 4px 8px; }
#atlas .at-led { width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--c); box-shadow: 0 0 0 3px color-mix(in srgb, var(--c) 18%, transparent), 0 0 10px var(--c); }
#atlas .at-why { font-size: var(--fs-s); line-height: 1.45; padding: 0 0 12px 21px; }
#atlas .at-why b { color: var(--text-2); font-weight: 600; }
#atlas .at-cmp { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); column-gap: 8px; }
#atlas .at-head { position: sticky; top: 0; z-index: 4; background: rgba(0,0,0,.88); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); padding: 10px 14px; margin: 16px -16px 0; }
#atlas .at-head div { display: flex; align-items: center; gap: 6px; font-size: var(--fs-s); font-weight: 600; min-width: 0; }
#atlas .at-head div span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#atlas .at-head .at-led { width: 7px; height: 7px; }
#atlas .at-m { padding: 10px 0; }
#atlas .at-m + .at-m { border-top: 1px solid rgba(255,255,255,.06); }
#atlas .at-m > b { display: block; font-size: var(--fs-s); font-weight: 500; color: var(--text-2); margin-bottom: 4px; }
#atlas .at-m .at-cmp > div { font-size: var(--fs-m); font-variant-numeric: tabular-nums; min-width: 0; overflow-wrap: anywhere; }
#atlas .at-m .at-cmp > div small { display: block; font-size: 11px; color: var(--muted); }
#atlas .at-m .at-cmp > div.ref { color: var(--muted); }
#atlas .at-bar { height: 3px; border-radius: 2px; background: var(--fill); margin-top: 5px; overflow: hidden; }
#atlas .at-bar i { display: block; height: 100%; background: var(--c); opacity: .85; }
#atlas .at-rate { display: inline-block; font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 999px; background: color-mix(in srgb, var(--c) 22%, transparent); color: var(--c); white-space: nowrap; }
`;
  document.head.append(css);

  const sh = T.sheet("atlas", "Atlas", () => open());
  const box = el("div");
  const globeBox = el("div", "at-globe"), cv = el("canvas"), tip = el("div", "at-tip"); tip.hidden = true;
  globeBox.append(cv, tip);
  const lensRow = el("div", "at-lenses"), legend = el("div", "group at-legend"); legend.hidden = true;
  const add = el("div", "at-add"), input = el("input"), sugg = el("div", "at-sugg"); sugg.hidden = true;
  input.placeholder = "Add a city or town"; input.setAttribute("aria-label", "Add a city or town"); input.autocomplete = "off"; input.spellcheck = false;
  add.append(input, sugg);
  const list = el("div", "group"), cmp = el("div"), foot = el("p", "fine");
  box.append(globeBox, lensRow, legend, el("h3", "sec", "Places"), add, list, cmp, foot);
  let globe = null, data = null, lenses = [], lensOn = null, band = null, dots = null, names = null, ids = [];

  async function loadStatic() {
    if (dots) return;
    const get = u => fetch(u).then(r => r.json());
    const [world, us, states, cn] = await Promise.all(["/static/atlas/world.json", "/static/atlas/dots.json", "/static/atlas/states.json", "/static/atlas/counties.json"].map(get));
    dots = us; names = cn;
    globe.land(world); globe.lines(states);
  }

  async function open() {
    sh.body.replaceChildren(box);
    if (T.state.demo) { list.replaceChildren(el("p", "fine", "The Atlas reads live Census data, so it's off in demo mode.")); return; }
    if (!globe) {
      globe = TG.mount(cv, {tip});
      globe.onPick = picked;
      try { await loadStatic(); } catch (e) { /* the globe still works without the US dots */ }
      try { const j = await T.api("/api/atlas/lenses"); lenses = j.lenses || []; paintLenses(); } catch (e) {}
    }
    try { ids = (await T.api("/api/atlas/list")).ids || []; } catch (e) { ids = []; }
    await load();
  }

  async function load() {
    if (!ids.length) { data = {places: [], you: null}; paintAll(); return; }
    list.replaceChildren(el("p", "fine", "Reading the Census, NOAA and FEMA…"));
    try { data = await T.api("/api/atlas/compare?ids=" + ids.join(",")); }
    catch (e) { list.replaceChildren(el("p", "fine", (e && e.message) || "Couldn't load the places.")); return; }
    data.places.forEach((p, i) => p.c = COLORS[i % COLORS.length]);
    paintAll();
  }

  function paintAll() {
    const marks = data.places.map(p => ({lat: p.lat, lon: p.lon, c: p.c, label: p.name, sub: p.state, place: p}));
    if (data.you) marks.push({lat: data.you.lat, lon: data.you.lon, c: "#ffffff", label: "You", you: true});
    globe.marks(marks);
    if (marks.length) globe.fit(marks, 1.4);
    paintList(); paintCompare();
  }

  // ---- tapping the globe
  function picked(m) {
    if (!m) { tip.dataset.has = "0"; return; }
    const i = el("i"); let b, s;
    if (m.place) { i.style.background = m.c; b = m.place.name + ", " + m.place.state; s = [(m.place.types[0] || {}).type, m.place.miles_from_you != null ? m.place.miles_from_you + " mi from you" : ""].filter(Boolean).join(" · "); }
    else if (m.you) { i.style.background = "#fff"; b = "You"; s = data.you && data.you.name || "Home"; }
    else { i.style.background = m.c || "#888"; b = names && names[m.fips] || "County"; s = lensOn ? fmtLens(lensOn, m.value) : ""; }
    tip.replaceChildren(i, el("b", null, b), el("span", null, s)); tip.dataset.has = "1";
  }

  // ---- lenses
  function paintLenses() {
    const none = el("button", null, "Places"); none.setAttribute("aria-pressed", String(!lensOn)); none.addEventListener("click", () => setLens(null));
    lensRow.replaceChildren(none, ...lenses.map(l => { const b = el("button", null, l.label); b.setAttribute("aria-pressed", String(!!lensOn && lensOn.id === l.id)); b.addEventListener("click", () => setLens(l.id)); return b; }));
  }
  async function setLens(id) {
    band = null;
    if (!id) { lensOn = null; globe.layer([]); legend.hidden = true; paintLenses(); return; }
    legend.hidden = false; legend.replaceChildren(el("p", null, "Coloring every county…"));
    try { lensOn = await T.api("/api/atlas/lens?id=" + encodeURIComponent(id)); } catch (e) { legend.replaceChildren(el("p", null, (e && e.message) || "Couldn't load that.")); return; }
    paintLenses(); colorDots(); paintLegend();
    if (!data.places.length) globe.fly(39, -97, 1.7);
  }
  // values spread over the ramp by rank between the 2nd and 98th percentile (like usaciv), log for density
  function scale(L) {
    const vals = Object.values(L.values).filter(v => v != null).sort((a, b) => a - b);
    const q = p => vals[Math.min(vals.length - 1, Math.max(0, Math.round(p * (vals.length - 1))))];
    const lo = q(0.02), hi = q(0.98), log = L.scale === "log";
    const f = v => log ? Math.log(Math.max(v, 0.01)) : v, a = f(lo), b = f(hi);
    return {lo, hi, t: v => b === a ? 0.5 : Math.max(0, Math.min(1, (f(v) - a) / (b - a))), at: t => log ? Math.exp(a + t * (b - a)) : a + t * (b - a), vals};
  }
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  function rampColor(ramp, t) {
    const n = ramp.length - 1, i = Math.min(n - 1, Math.floor(t * n)), k = t * n - i, a = hex(ramp[i]), b = hex(ramp[i + 1]);
    return "#" + a.map((x, j) => Math.round(x + (b[j] - x) * k).toString(16).padStart(2, "0")).join("");
  }
  const BINS = 32;
  function colorDots() {
    if (!lensOn || !dots) return;
    const S = scale(lensOn); lensOn._s = S;
    const pal = Array.from({length: BINS}, (_, i) => rampColor(lensOn.ramp, (i + 0.5) / BINS));
    globe.layer(dots.map(([lat, lon, f]) => {
      const v = lensOn.values[f]; if (v == null) return {lat, lon, c: null, fips: f};
      const t = S.t(v), bin = Math.min(BINS - 1, Math.floor(t * BINS));
      return {lat, lon, c: pal[bin], dim: band ? (t < band[0] || t > band[1]) : false, fips: f, value: v};
    }));
  }
  function fmtLens(L, v) {
    if (v == null) return "no data";
    if (L.format === "usd") return "$" + (v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e4 ? Math.round(v / 1000) + "k" : Math.round(v).toLocaleString());
    if (L.format === "pct") return (v * 100).toFixed(v < 0.1 ? 1 : 0) + "%";
    if (L.format === "density") return (v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString()) + " /km²";
    if (L.format === "min") return Math.round(v) + " min";
    if (L.format === "years") return v.toFixed(1) + " yrs";
    return String(Math.round(v * 10) / 10);
  }
  function paintLegend() {
    const L = lensOn, S = L._s;
    const h4 = el("h4", null, L.label);
    if (band) { const c = el("button", null, "Show all"); c.addEventListener("click", () => { band = null; colorDots(); paintLegend(); }); h4.append(c); }
    const hist = el("div", "at-hist"), counts = new Array(40).fill(0);
    for (const v of S.vals) counts[Math.min(39, Math.floor(S.t(v) * 40))]++;
    const mx = Math.max(...counts);
    counts.forEach((n, i) => { const b = el("i"); b.style.height = Math.max(4, 100 * n / mx) + "%"; b.style.background = rampColor(L.ramp, (i + 0.5) / 40);
      if (band && ((i + 0.5) / 40 < band[0] || (i + 0.5) / 40 > band[1])) b.classList.add("out"); hist.append(b); });
    // drag across the histogram to light up only that range of counties
    let d0 = null;
    const tAt = e => { const r = hist.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    hist.addEventListener("pointerdown", e => { hist.setPointerCapture(e.pointerId); d0 = tAt(e); });
    hist.addEventListener("pointermove", e => { if (d0 == null) return; const t = tAt(e); band = [Math.min(d0, t), Math.max(d0, t)]; if (band[1] - band[0] < 0.02) band = [Math.max(0, d0 - 0.05), Math.min(1, d0 + 0.05)];
      [...hist.children].forEach((b, i) => b.classList.toggle("out", (i + 0.5) / 40 < band[0] || (i + 0.5) / 40 > band[1])); });
    hist.addEventListener("pointerup", () => { if (d0 == null) return; d0 = null; if (!band) band = null; colorDots(); paintLegend(); });
    const ramp = el("div", "at-ramp"); ramp.style.background = `linear-gradient(90deg, ${L.ramp.join(",")})`;
    const ticks = el("div", "at-ticks");
    [0, 0.25, 0.5, 0.75, 1].forEach((t, k) => ticks.append(el("span", null, (k === 0 ? "≤ " : k === 4 ? "≥ " : "") + fmtLens(L, S.at(t)))));
    const higher = L.higher === "better" ? "Higher is better. " : L.higher === "worse" ? "Higher is worse. " : "";
    const shown = band ? `Lit: ${fmtLens(L, S.at(band[0]))} to ${fmtLens(L, S.at(band[1]))}. ` : "Drag across the bars to light up only that range. ";
    legend.replaceChildren(h4, hist, ramp, ticks, el("p", null, `${higher}${L.unit}, by county · ${L.source} · ${L.counties.toLocaleString()} counties. ${shown}`));
  }

  // ---- places: add, remove, why
  let st = 0;
  input.addEventListener("input", () => {
    clearTimeout(st); const q = input.value.trim(); if (q.length < 2) { sugg.hidden = true; return; }
    st = setTimeout(async () => {
      let j; try { j = await T.api("/api/atlas/search?q=" + encodeURIComponent(q)); } catch (e) { return; }
      sugg.replaceChildren(...(j.places || []).map(p => { const b = el("button"); b.type = "button"; b.append(document.createTextNode(p.name + " "), el("span", null, p.state));
        b.addEventListener("click", () => { input.value = ""; sugg.hidden = true; save([...ids.filter(x => x !== p.id), p.id].slice(-6)); }); return b; }));
      sugg.hidden = !(j.places || []).length;
    }, 180);
  });
  input.addEventListener("keydown", e => { if (e.key === "Enter" && !sugg.hidden && sugg.firstChild) sugg.firstChild.click(); if (e.key === "Escape") sugg.hidden = true; });
  async function save(next) { ids = next; try { await T.post("/api/atlas/list", {ids}); } catch (e) {} await load(); }

  function paintList() {
    if (!data.places.length) { list.replaceChildren(el("p", "fine", "Add a city or town to see it on the globe and compare it with others.")); return; }
    list.replaceChildren(...data.places.flatMap(p => {
      const r = el("div", "at-place"), led = el("i", "at-led"); led.style.setProperty("--c", p.c);
      const t = el("button", "txt"); t.type = "button";
      const kind = (p.types[0] || {}).type;
      t.append(el("b", null, `${p.name}, ${p.state}`), el("span", null, [kind, p.size, p.miles_from_you != null ? p.miles_from_you + " mi from you" : ""].filter(Boolean).join(" · ")));
      const x = el("button", "x", "×"); x.type = "button"; x.setAttribute("aria-label", "Remove " + p.name);
      x.addEventListener("click", () => save(ids.filter(i => i !== p.id)));
      r.append(led, t, x);
      const why = el("div", "at-why"); why.hidden = true;
      for (const ty of p.types) { const line = el("div"); line.append(el("b", null, ty.type + ": "), document.createTextNode(ty.why)); why.append(line); }
      if (p.county) why.append(el("div", null, p.county.name + (p.climate ? ` · weather from ${p.climate.name}, ${p.climate.miles} mi away` : "")));
      t.addEventListener("click", () => { why.hidden = !why.hidden; globe.fly(p.lat, p.lon, 26); });
      return [r, why];
    }));
  }

  // ---- the numbers side by side
  const fmt = (f, v) => v == null ? "—" : f === "usd" ? "$" + (v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e4 ? Math.round(v / 1000) + "k" : Math.round(v).toLocaleString())
    : f === "pct" ? (v * 100).toFixed(v < 0.1 ? 1 : 0) + "%" : f === "min" ? v + " min" : f === "years" ? v.toFixed(1) : v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : Math.round(v).toLocaleString();
  const moe = (f, m) => m == null ? null : "±" + (f === "pct" ? (m * 100).toFixed(1) + " pts" : f === "usd" ? "$" + Math.round(m).toLocaleString() : f === "years" ? m.toFixed(1) : Math.round(m).toLocaleString());
  function row(label, cells) { const m = el("div", "at-m"), c = el("div", "at-cmp"); m.append(el("b", null, label), c); c.append(...cells); return m; }
  function paintCompare() {
    const P = data.places;
    if (!P.length) { cmp.replaceChildren(); foot.textContent = ""; return; }
    sh.root.style.setProperty("--n", P.length + 1);
    const head = el("div", "at-head"), hc = el("div", "at-cmp");
    hc.append(...P.map(p => { const d = el("div"), l = el("i", "at-led"); l.style.setProperty("--c", p.c); d.append(l, el("span", null, p.name)); return d; }), el("div", "ref", "US"));
    head.append(hc);
    const out = [head];
    for (const [title, keys] of data.groups) {
      const g = el("div", "group");
      for (const k of keys) {
        const M = data.metrics[k], vals = P.map(p => p.acs[k]), max = Math.max(...vals.map(v => v[0] || 0));
        const cells = P.map((p, i) => { const [v, m] = p.acs[k], d = el("div", null, fmt(M.format, v)); const mm = moe(M.format, m); if (mm) d.append(el("small", null, mm));
          if (M.format === "pct" || M.format === "usd") { const b = el("div", "at-bar"), f = el("i"); f.style.width = (100 * (v || 0) / (max || 1)).toFixed(1) + "%"; f.style.setProperty("--c", p.c); b.append(f); d.append(b); } return d; });
        cells.push(el("div", "ref", data.us ? fmt(M.format, data.us[k][0]) : ""));
        g.append(row(M.label, cells));
        if (k === "pop") {
          const gc = P.map(p => { const gr = p.growth, d = el("div", null, gr ? (gr.to >= gr.from ? "+" : "") + (100 * (gr.to / gr.from - 1)).toFixed(1) + "%" : "—");
            if (gr) d.append(el("small", null, `${gr.from.toLocaleString()} → ${gr.to.toLocaleString()}`)); return d; });
          g.append(row("Growth since 2020", [...gc, el("div", "ref")]));
        }
      }
      out.push(el("h3", "sec", title), g);
    }
    const C = [["July high", c => c.jul_hi != null ? Math.round(c.jul_hi) + "°F" : "—"], ["January low", c => c.jan_lo != null ? Math.round(c.jan_lo) + "°F" : "—"],
      ["Days at 100°F+", c => c.days100 != null ? Math.round(c.days100) : "—"], ["Nights below freezing", c => c.days32 != null ? Math.round(c.days32) : "—"],
      ["Rain and melted snow", c => c.prcp != null ? c.prcp.toFixed(1) + " in" : "—"], ["Snowfall", c => c.snow != null ? c.snow.toFixed(1) + " in" : "not recorded"],
      ["Elevation", c => c.elev_ft.toLocaleString() + " ft"]];
    const cg = el("div", "group");
    for (const [label, f] of C) cg.append(row(label, [...P.map(p => el("div", null, p.climate ? String(f(p.climate)) : "—")), el("div", "ref")]));
    out.push(el("h3", "sec", "Climate"), cg);
    const RC = {"Very High": "#ff6a5c", "Relatively High": "#ff9f43", "Relatively Moderate": "#ffd54a", "Relatively Low": "#4cd07d", "Very Low": "#4cd07d"};
    const SH = {"Very High": "Very high", "Relatively High": "High", "Relatively Moderate": "Moderate", "Relatively Low": "Low", "Very Low": "Very low"};
    const rate = r => { const d = el("div"); if (!RC[r]) { d.textContent = r && r !== "No Rating" && r !== "Not Applicable" && r !== "Insufficient Data" ? r : "none"; return d; }
      const s = el("span", "at-rate", SH[r]); s.style.setProperty("--c", RC[r]); d.append(s); return d; };
    const hg = el("div", "group");
    hg.append(row("Overall risk (county)", [...P.map(p => rate(p.risk && p.risk.rating)), el("div", "ref")]));
    hg.append(row("Ability to recover", [...P.map(p => rate(p.risk && p.risk.resilience)), el("div", "ref")]));
    const hz = (P.find(p => p.risk) || {risk: {hazards: []}}).risk.hazards.map(h => h[0]);
    for (const name of hz) {
      const rs = P.map(p => p.risk && (p.risk.hazards.find(h => h[0] === name) || [])[1]);
      if (rs.every(r => !RC[r] || r === "Very Low")) continue;   // a hazard none of them has: left out
      hg.append(row(name, [...rs.map(rate), el("div", "ref")]));
    }
    out.push(el("h3", "sec", "Natural hazards"), hg);
    cmp.replaceChildren(...out);
    foot.textContent = `Census ACS ${data.acs_year} 5-year: an average of five years of surveys; ± is the 90% margin of error, wide for small towns. ` +
      `Growth: Census population estimates. Climate: NOAA 1991–2020 normals at the nearest station. Hazards: FEMA National Risk Index, for the whole county. ` +
      `A type is read off what people do and who lives there, against the US. These describe a place; they can't say whether you'd like living there.` +
      (data.errors && data.errors.length ? ` Couldn't load: ${data.errors.map(e => e.id).join(", ")}.` : "");
  }
})();
