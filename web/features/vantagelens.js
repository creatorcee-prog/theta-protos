/* vantagelens: color Vantage's globe by one number at a time (window.ThetaVantageLens), like the Atlas's lenses.
 * Each world land dot (web/atlas/world.json) gets a value from what Vantage already reads: the weather grid (wind,
 * rain), the quakes and the GPS-interference cells near it, and its country's US travel advisory level and how much
 * the news is covering it (web/atlas/world_countries.json says which country a dot is in). Worked out here, on the
 * phone, from the page's small "lens" block (server/vantage_page.py); nothing extra is fetched from Vantage.
 *
 *   ThetaVantageLens.LENSES                       [{id, label, unit, ramp, higher, scale}]
 *   ThetaVantageLens.values(id, lensData, dots, countries) -> [value or null per dot]
 *   ThetaVantageLens.legend(lens, values, onBand) -> an element: histogram (drag to light up a range), ramp, ticks
 *   ThetaVantageLens.colors(lens, values, band)   -> ["#rrggbb" or null per dot], dim flags
 * DOM nodes only. */
(() => {
  "use strict";
  const T = window.Theta;
  const el = T ? T.el : (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const RAD = Math.PI / 180;
  const km = (a, b, c, d) => { const p1 = a * RAD, p2 = c * RAD, h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((d - b) * RAD / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(h))); };
  const LENSES = [
    {id: "wind", label: "Wind", unit: "knots, now (Open-Meteo)", ramp: ["#0f2a3d", "#1f6f8b", "#59c3c3", "#ffd54a", "#ff6a5c"], higher: "worse"},
    {id: "rain", label: "Rain", unit: "mm in the last hour (Open-Meteo)", ramp: ["#0a1630", "#1f4e9c", "#4fd3ff", "#e6f9ff"], higher: "neutral", scale: "log"},
    {id: "quakes", label: "Quakes nearby", unit: "earthquakes within 500 km in Vantage's window (USGS)", ramp: ["#1a1405", "#7a5a12", "#ffd54a", "#fff4c2"], higher: "worse"},
    {id: "gps", label: "GPS jamming", unit: "share of aircraft with poor navigation, nearest cell within 250 km (gpsjam.org)", ramp: ["#160d2b", "#4b2a8a", "#bf5af2", "#f3e0ff"], higher: "worse", pct: true},
    {id: "advisory", label: "Travel advisories", unit: "US State Department level, 1 (normal) to 4 (do not travel)", ramp: ["#4cd07d", "#ffd54a", "#ff9f43", "#ff375f"], higher: "worse", steps: 4},
    {id: "news", label: "In the news", unit: "stories about the country in Vantage's outlets now", ramp: ["#14213d", "#2f5d8c", "#4fd3ff", "#e6f9ff"], higher: "neutral", scale: "log"},
  ];
  const ALIAS = {"burma": "myanmar", "gaza": "palestine", "west bank": "palestine", "the bahamas": "bahamas", "the gambia": "gambia", "cabo verde": "cape verde",
    "republic of the congo": "congo", "democratic republic of the congo": "dem. rep. congo", "cote d'ivoire": "côte d'ivoire", "czechia": "czech republic",
    "north macedonia": "macedonia", "eswatini": "swaziland", "timor-leste": "east timor", "south korea": "republic of korea", "north korea": "dem. rep. korea",
    "united states": "united states of america"};

  function countryIndex(countries) {
    if (countries._ix) return countries._ix;
    const ix = new Map();
    countries.countries.forEach((c, i) => c.names.forEach(n => ix.set(n.toLowerCase(), i)));
    return countries._ix = ix;
  }
  const byCountry = (map, countries) => {
    const ix = countryIndex(countries), out = new Map();
    for (const [name, v] of Object.entries(map || {})) {
      const k = name.toLowerCase(), i = ix.has(k) ? ix.get(k) : ix.get(ALIAS[k] || "");
      if (i != null && v != null) out.set(i, Math.max(out.get(i) || 0, v));
    }
    return out;
  };

  function values(id, L, dots, countries) {
    L = L || {};
    if (id === "wind" || id === "rain") {
      const col = id === "wind" ? 2 : 3, pts = (L.wx || []).filter(p => p[col] != null);
      return dots.map(([la, lo]) => {   // the 4 nearest grid points, weighted by distance
        const near = pts.map(p => [km(la, lo, p[0], p[1]), p[col]]).sort((a, b) => a[0] - b[0]).slice(0, 4);
        if (!near.length) return null;
        let w = 0, s = 0; for (const [d, v] of near) { const k = 1 / Math.max(1, d) ** 2; w += k; s += k * v; } return s / w;
      });
    }
    if (id === "quakes") { const q = L.quakes || []; return dots.map(([la, lo]) => q.reduce((n, p) => n + (km(la, lo, p[0], p[1]) <= 500 ? 1 : 0), 0)); }
    if (id === "gps") { const g = L.gps || [];
      return dots.map(([la, lo]) => { let best = null; for (const p of g) if (km(la, lo, p[0], p[1]) <= 250 && (best == null || p[2] > best)) best = p[2]; return best; }); }
    if (id === "advisory" || id === "news") {
      if (!countries) return dots.map(() => null);
      const m = byCountry(id === "advisory" ? L.advisory : L.news, countries);
      return dots.map((_, i) => { const c = countries.dot[i]; return c >= 0 && m.has(c) ? m.get(c) : (id === "news" && c >= 0 ? 0 : null); });
    }
    return dots.map(() => null);
  }

  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const ramp = (r, t) => { const n = r.length - 1, i = Math.min(n - 1, Math.floor(t * n)), k = t * n - i, a = hex(r[i]), b = hex(r[i + 1]);
    return "#" + a.map((x, j) => Math.round(x + (b[j] - x) * k).toString(16).padStart(2, "0")).join(""); };
  function scale(lens, vals) {
    const v = vals.filter(x => x != null).sort((a, b) => a - b);
    if (lens.steps) return {lo: 1, hi: lens.steps, t: x => (x - 1) / (lens.steps - 1), at: t => 1 + t * (lens.steps - 1), v};
    const q = p => v.length ? v[Math.min(v.length - 1, Math.round(p * (v.length - 1)))] : 0;
    const log = lens.scale === "log", f = x => log ? Math.log1p(Math.max(0, x)) : x;
    const lo = lens.id === "quakes" || lens.id === "news" || log ? 0 : q(0.02), hi = Math.max(q(0.98), lo + 1e-9);
    const a = f(lo), b = f(hi);
    return {lo, hi, t: x => Math.max(0, Math.min(1, (f(x) - a) / (b - a || 1))), at: t => log ? Math.expm1(a + t * (b - a)) : a + t * (b - a), v};
  }
  function colors(lens, vals, band) {
    const S = scale(lens, vals), pal = Array.from({length: 24}, (_, i) => ramp(lens.ramp, (i + 0.5) / 24));
    return vals.map(x => { if (x == null) return {c: null}; const t = S.t(x);
      return {c: lens.steps ? lens.ramp[Math.round(x) - 1] || null : pal[Math.min(23, Math.floor(t * 24))], dim: band ? t < band[0] || t > band[1] : false}; });
  }
  const fmt = (lens, x) => x == null ? "no data" : lens.pct ? Math.round(x * 100) + "%" : lens.steps ? "Level " + Math.round(x) :
    lens.id === "wind" ? Math.round(x) + " kt" : lens.id === "rain" ? x.toFixed(1) + " mm" : String(Math.round(x));

  function legend(lens, vals, band, onBand) {
    const S = scale(lens, vals), box = el("div", "vl-legend"), h = el("b", null, lens.label);
    if (band) { const c = el("button", null, "Show all"); c.type = "button"; c.addEventListener("click", () => onBand(null)); h.append(c); }
    const N = lens.steps || 32, counts = new Array(N).fill(0);
    for (const x of S.v) counts[lens.steps ? Math.min(N - 1, Math.max(0, Math.round(x) - 1)) : Math.min(N - 1, Math.floor(S.t(x) * N))]++;
    const mx = Math.max(1, ...counts), hist = el("div", "vl-hist");
    counts.forEach((n, i) => { const b = el("i"); b.style.height = Math.max(4, 100 * n / mx) + "%"; b.style.background = lens.steps ? lens.ramp[i] : ramp(lens.ramp, (i + 0.5) / N);
      if (band && ((i + 0.5) / N < band[0] || (i + 0.5) / N > band[1])) b.classList.add("out"); hist.append(b); });
    let d0 = null; const at = e => { const r = hist.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    hist.addEventListener("pointerdown", e => { hist.setPointerCapture(e.pointerId); d0 = at(e); });
    hist.addEventListener("pointerup", e => { if (d0 == null) return; const t = at(e), b = [Math.min(d0, t), Math.max(d0, t)]; d0 = null;
      onBand(b[1] - b[0] < 0.03 ? [Math.max(0, t - 0.06), Math.min(1, t + 0.06)] : b); });
    const r = el("div", "vl-ramp"); r.style.background = lens.steps ? `linear-gradient(90deg, ${lens.ramp.map((c, i) => `${c} ${i * 25}% ${(i + 1) * 25}%`).join(",")})` : `linear-gradient(90deg, ${lens.ramp.join(",")})`;
    const ticks = el("div", "vl-ticks");
    (lens.steps ? [0, 1 / 3, 2 / 3, 1] : [0, 0.5, 1]).forEach(t => ticks.append(el("span", null, fmt(lens, S.at(t)))));
    const higher = lens.higher === "worse" ? "Higher is worse. " : "";
    const unit = lens.unit[0].toUpperCase() + lens.unit.slice(1);
    box.append(h, hist, r, ticks, el("p", null, `${higher}${unit}. ${band ? `Lit: ${fmt(lens, S.at(band[0]))} to ${fmt(lens, S.at(band[1]))}.` : "Drag across the bars to light up one range."}`));
    return box;
  }
  window.ThetaVantageLens = {LENSES, values, colors, legend, fmt};
})();
