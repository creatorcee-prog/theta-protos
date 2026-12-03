/* library: what you watch, play and read (server/library.py), in the Settings list's look. On top, what's coming out
 * (the release calendar, with what's on your list marked "Following"); then your library by status (Now, Up next,
 * Waiting, Finished) as covers; tap one for +1, Finished with a rating, Start or Remove. Add a title, paste your media
 * log, or re-read your doc and MyAnimeList. The drawer's Library row opens it. DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el;
  const css = document.createElement("style");
  css.textContent = `
#library .sheet-body { padding-bottom: 40px; }
#library .lb-strip { display: grid; grid-auto-flow: column; grid-auto-columns: 112px; gap: 10px; overflow-x: auto; scrollbar-width: none; margin: 0 -16px; padding: 0 16px; }
#library .lb-strip::-webkit-scrollbar { display: none; }
#library .lb-rel { display: grid; gap: 4px; text-decoration: none; color: inherit; }
#library .lb-cover { position: relative; aspect-ratio: 2 / 3; border-radius: 12px; overflow: hidden; display: grid; place-items: center;
  background: radial-gradient(120% 90% at 30% 20%, var(--a, #2b4c7e), var(--b, #0f1d33)); font-size: 28px; font-weight: 700; color: rgba(255,255,255,.75); }
#library .lb-cover img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
#library .lb-tag { position: absolute; left: 6px; top: 6px; z-index: 1; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 999px; background: var(--accent); color: #000; }
#library .lb-date { font-size: var(--fs-xs); color: var(--accent); font-weight: 600; }
#library .lb-name { font-size: var(--fs-s); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#library .lb-chips, #library .lb-seg { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
#library .lb-chips { margin: 0 0 10px; } #library .lb-seg { margin: 4px 0 12px; padding: 3px; border-radius: 999px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); }
#library .lb-chips::-webkit-scrollbar, #library .lb-seg::-webkit-scrollbar { display: none; }
#library .lb-chips button { flex: none; padding: 6px 11px; border-radius: 999px; background: var(--fill); color: var(--muted); font-size: var(--fs-s); }
#library .lb-chips button[aria-pressed="true"] { background: var(--text); color: #000; font-weight: 600; }
#library .lb-seg button { flex: 1 0 auto; padding: 7px 10px; border-radius: 999px; font-size: var(--fs-sm); color: var(--muted); white-space: nowrap; }
#library .lb-seg button[aria-selected="true"] { background: var(--fill-2); color: var(--text); font-weight: 600; }
#library .lb-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 10px; }
#library .lb-item { text-align: left; display: grid; gap: 4px; }
#library .lb-item .lb-sub { font-size: var(--fs-xs); color: var(--muted); }
#library .lb-item .lb-rate { position: absolute; right: 6px; bottom: 6px; z-index: 1; font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 8px; background: rgba(0,0,0,.65); }
#library .lb-act { grid-column: 1 / -1; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 16px; padding: 12px; display: grid; gap: 10px; }
#library .lb-act b { font-size: var(--fs-m); }
#library .lb-act .row { display: flex; flex-wrap: wrap; gap: 6px; }
#library .lb-act button { padding: 8px 12px; border-radius: 999px; background: var(--fill); font-size: var(--fs-s); }
#library .lb-act button.go { background: var(--text); color: #000; font-weight: 600; }
#library .lb-act .stars button { width: 34px; padding: 8px 0; }
#library .lb-add { display: flex; gap: 8px; margin-top: 14px; }
#library .lb-add input { flex: 1; min-width: 0; background: var(--fill); border: 0; border-radius: 12px; padding: 10px 12px; color: var(--text); font-size: var(--fs-m); outline: none; }
#library .lb-add button, #library .lb-import button { padding: 10px 14px; border-radius: 12px; background: var(--fill-2); font-size: var(--fs-sm); }
#library .lb-import textarea { width: 100%; min-height: 120px; background: var(--fill); border: 0; border-radius: 12px; padding: 10px 12px; color: var(--text); font: inherit; font-size: var(--fs-sm); margin-top: 8px; }
`;
  document.head.append(css);
  const GR = {anime: ["#6b3a7a", "#1d1226"], show: ["#2b4c7e", "#0f1d33"], movie: ["#7a3a2a", "#2d140e"], game: ["#2f6b45", "#0f2416"],
    manhwa: ["#7a6a3a", "#2c2410"], manga: ["#7a6a3a", "#2c2410"], "web novel": ["#3a5a6b", "#122029"], book: ["#3a5a6b", "#122029"], comic: ["#8a4a1a", "#2e1708"]};
  const KREL = {movie: "Movies", tv: "TV", anime: "Anime", game: "Games"};
  const cover = (title, kind, img) => { const c = el("div", "lb-cover"), [a, b] = GR[kind] || GR.show; c.style.setProperty("--a", a); c.style.setProperty("--b", b);
    c.append(document.createTextNode((title || "?").trim()[0].toUpperCase()));
    if (img) { const i = el("img"); i.src = img; i.alt = ""; i.loading = "lazy"; i.addEventListener("error", () => i.remove()); c.append(i); } return c; };

  const sh = T.sheet("library", "Library", () => load());
  let D = null, tab = "current", rk = "all", openId = null;
  async function load() {
    if (T.state.demo) { sh.body.replaceChildren(el("p", "fine", "Your library lives on your server, so it's off in demo mode.")); return; }
    try { D = await T.api("/api/library"); } catch (e) { sh.body.replaceChildren(el("p", "fine", "Couldn't load your library.")); return; }
    paint();
  }
  async function post(path, body) { try { D = await T.post(path, body); } catch (e) { T.toast((e && e.message) || "Couldn't save that."); } paint(); }

  let searchEl = null, searching = false;
  function paint() {
    const f = el("div");
    // ---- search, like IMDb (web/features/lookup.js): stays put while the rest redraws
    if (window.ThetaMedia) {
      if (!searchEl) searchEl = window.ThetaMedia.searchBox(empty => { searching = !empty; const rest = sh.body.querySelector(".lb-rest"); if (rest) rest.hidden = searching; });
      sh.body.replaceChildren(searchEl, f); f.className = "lb-rest"; f.hidden = searching;
    }
    // ---- coming out
    const rel = D.releases || [];
    if (rel.length) {
      f.append(el("h3", "sec", "Coming out"));
      const kinds = Object.keys(KREL).filter(k => rel.some(x => x.kind === k)), chips = el("div", "lb-chips");
      for (const k of ["all", ...kinds]) { const b = el("button", null, k === "all" ? "All" : KREL[k]); b.type = "button"; b.setAttribute("aria-pressed", String(rk === k));
        b.addEventListener("click", () => { rk = k; paint(); }); chips.append(b); }
      const strip = el("div", "lb-strip");
      for (const x of rel.filter(x => rk === "all" || x.kind === rk).slice(0, 40)) {
        const a = el(/^https:\/\//.test(x.url || "") ? "a" : "div", "lb-rel"); if (a.tagName === "A") { a.href = x.url; a.target = "_blank"; a.rel = "noopener"; }
        const c = cover(x.title, x.kind === "tv" ? "show" : x.kind, x.img); if (x.followed) c.append(el("span", "lb-tag", "Following"));
        const d = new Date(x.date + "T12:00:00");
        a.append(c, el("span", "lb-date", d.toLocaleDateString(undefined, {month: "short", day: "numeric"})), el("span", "lb-name", x.title)); strip.append(a);
      }
      f.append(chips, strip);
    } else if (D.setup && !D.setup.tmdb) {
      f.append(el("p", "fine", T.state.dev ? "The release calendar needs TMDB_API_KEY on the server for movies and TV; anime comes from MyAnimeList with no key."
        : "The release calendar isn't set up on this Theta yet. Whoever runs your Theta can turn it on."));
    }
    // ---- the library
    const items = D.items || [], count = s => items.filter(x => x.status === s).length;
    const seg = el("div", "lb-seg");
    for (const [s, name] of [["current", "Now"], ["queue", "Up next"], ["waiting", "Waiting"], ["done", "Finished"], ["paused", "Paused"]]) {
      if (s === "paused" && !count("paused")) continue;
      const b = el("button", null, `${name} ${count(s) || ""}`.trim()); b.type = "button"; b.setAttribute("aria-selected", String(tab === s));
      b.addEventListener("click", () => { tab = s; openId = null; paint(); }); seg.append(b);
    }
    f.append(el("h3", "sec", "Your library"), seg);
    let xs = items.filter(x => x.status === tab);
    xs = tab === "done" ? xs.sort((a, b) => (a.rank || 999) - (b.rank || 999) || (b.rating || 0) - (a.rating || 0) || (b.done_at || 0) - (a.done_at || 0))
      : xs.sort((a, b) => (b.updated || 0) - (a.updated || 0));
    const grid = el("div", "lb-grid");
    for (const x of xs.slice(0, 120)) {
      const b = el("button", "lb-item"); b.type = "button";
      const c = cover(x.title, x.kind, x.img); if (x.rating) c.append(el("span", "lb-rate", x.rating + "/10")); if (x.rank) c.append(el("span", "lb-tag", "#" + x.rank));
      b.append(c, el("span", "lb-name", x.title), el("span", "lb-sub", [D.kinds[x.kind], x.progress].filter(Boolean).join(" · ")));
      b.addEventListener("click", () => { openId = openId === x.id ? null : x.id; paint(); });
      grid.append(b);
      if (openId === x.id) grid.append(actions(x));
    }
    if (!xs.length) grid.append(el("p", "fine", items.length ? "Nothing here." : "Your library is empty. Add a title below, paste your media log, or ask Theta: \"I'm watching Frieren\"."));
    f.append(grid);
    // ---- add, import
    const add = el("form", "lb-add"), inp = el("input"), go = el("button", null, "Add"); inp.placeholder = "Add a title to Up next"; go.type = "submit";
    add.append(inp, go); add.addEventListener("submit", e => { e.preventDefault(); const t = inp.value.trim(); if (t) post("/api/library", {title: t, status: tab === "done" ? "queue" : tab}); });
    f.append(add);
    const imp = el("details", "lb-import"); imp.append(el("summary", "fine", "Import your media log"));
    const ta = el("textarea"); ta.placeholder = "Paste your log here (Current, In Queue, Rankings...)";
    const row = el("div"); row.style.cssText = "display:flex;gap:8px;margin-top:8px;flex-wrap:wrap";
    const b1 = el("button", null, "Import pasted log"); b1.type = "button"; b1.addEventListener("click", () => ta.value.trim() && post("/api/library/import", {text: ta.value}));
    row.append(b1);
    if (D.setup && (D.setup.doc || D.setup.mal)) { const b2 = el("button", null, "Re-read " + [D.setup.doc ? "my doc" : "", D.setup.mal ? "MyAnimeList" : ""].filter(Boolean).join(" and ")); b2.type = "button";
      b2.addEventListener("click", () => post("/api/library/import", {})); row.append(b2); }
    imp.append(ta, row); f.append(imp);
    if (!window.ThetaMedia) sh.body.replaceChildren(f);
  }

  function actions(x) {
    const a = el("div", "lb-act"); a.append(el("b", null, x.title));
    if (x.note) a.append(el("span", "fine", x.note));
    const row = el("div", "row"), btn = (label, body, go) => { const b = el("button", go ? "go" : null, label); b.type = "button"; b.addEventListener("click", () => post("/api/library", {id: x.id, ...body})); row.append(b); };
    if (x.status !== "current") btn("Start", {action: "start"}, x.status === "queue");
    if (x.status === "current") btn(["manga", "manhwa", "web novel", "comic", "book"].includes(x.kind) ? "+1 chapter" : "+1 episode", {action: "next"}, true);
    if (x.status !== "done") btn("Finished", {action: "watched"});
    if (x.status !== "waiting" && x.status !== "done") btn("Waiting for more", {action: "status", value: "waiting"});
    btn("Remove", {action: "delete"});
    if (window.ThetaMedia) { const d = el("button", "go", "Details"); d.type = "button";
      d.addEventListener("click", async () => { if (x.ref) return window.ThetaMedia.open(x.ref);
        try { const j = await T.api(`/api/lookup/search?q=${encodeURIComponent(x.title)}`); const k = {show: "tv", movie: "movie", anime: "anime", manga: "manga", manhwa: "manga", book: "book", game: "game"}[x.kind];
          const hit = (j.results || []).find(h => !k || h.kind === k) || (j.results || [])[0]; if (hit) window.ThetaMedia.open(hit.id); else T.toast("Couldn't find it."); } catch (e) { T.toast("Search didn't answer."); } });
      row.prepend(d); }
    a.append(row);
    const stars = el("div", "row stars"); stars.append(el("span", "fine", x.status === "done" ? "Your rating:" : "Rate it:"));
    for (let n = 1; n <= 10; n++) { const b = el("button", x.rating === n ? "go" : null, String(n)); b.type = "button";
      b.addEventListener("click", () => post("/api/library", {id: x.id, action: x.status === "done" ? "rate" : "watched", value: n})); stars.append(b); }
    a.append(stars);
    return a;
  }
})();
