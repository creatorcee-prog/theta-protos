/* lookup: the Library as an IMDb of its own (server/lookup.py). window.ThetaMedia gives the Library page a search box
 * (movies, TV, people, anime, manga, books, games) and opens title and person pages in one sheet, "lookup", with its
 * own back button: poster and backdrop, year, rating, runtime or episodes, genres, the plot, scores, where to watch in
 * the US, the trailer, the cast with photos (tap one for their page), more like it, links (IMDb, TMDB, AniList...), and
 * Library buttons: Up next, Watching, Finished with a rating. TMDB's credit shows wherever its data does.
 * DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el;
  const css = document.createElement("style");
  css.textContent = `
.md-search { position: relative; margin-bottom: 6px; }
.md-search input { width: 100%; background: var(--fill); border: 0; border-radius: 12px; padding: 11px 12px; color: var(--text); font-size: var(--fs-m); outline: none; }
.md-kinds { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: 8px -16px 0; padding: 0 16px; }
.md-kinds::-webkit-scrollbar { display: none; }
.md-kinds button { flex: none; padding: 6px 11px; border-radius: 999px; background: var(--fill); color: var(--muted); font-size: var(--fs-s); }
.md-kinds button[aria-pressed="true"] { background: var(--text); color: #000; font-weight: 600; }
.md-results { margin-top: 10px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 18px; padding: 0 12px; }
.md-hit { display: flex; align-items: center; gap: 12px; padding: 8px 0; width: 100%; text-align: left; }
.md-hit + .md-hit { border-top: 1px solid rgba(255,255,255,.06); }
.md-thumb { width: 44px; height: 64px; border-radius: 8px; flex: none; object-fit: cover; background: var(--fill); display: grid; place-items: center; color: var(--muted); font-weight: 700; overflow: hidden; }
.md-thumb.round { width: 52px; height: 52px; border-radius: 50%; }
.md-hit .t { flex: 1; min-width: 0; } .md-hit .t b { display: block; font-size: var(--fs-m); font-weight: 500; } .md-hit .t span { font-size: var(--fs-xs); color: var(--muted); }
.md-hit .r { font-size: var(--fs-s); color: var(--warn); font-weight: 600; flex: none; }
#lookup .sheet-body { padding: 0 0 40px; }
#lookup .md-hero { position: relative; min-height: 220px; background-size: cover; background-position: center top; }
#lookup .md-hero::after { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(0,0,0,.15), rgba(0,0,0,.6) 55%, #000); }
#lookup .md-top { position: relative; z-index: 1; display: flex; gap: 14px; align-items: flex-end; padding: 120px 16px 0; }
#lookup .md-poster { width: 112px; aspect-ratio: 2 / 3; border-radius: 12px; object-fit: cover; flex: none; box-shadow: 0 10px 30px rgba(0,0,0,.6); background: var(--fill); }
#lookup .md-poster.round { border-radius: 50%; aspect-ratio: 1; width: 120px; }
#lookup .md-name { min-width: 0; padding-bottom: 4px; }
#lookup .md-name h3 { margin: 0; font-size: 1.35rem; line-height: 1.2; letter-spacing: -.01em; }
#lookup .md-name p { margin: 4px 0 0; color: var(--text-2); font-size: var(--fs-s); }
#lookup .md-pad { padding: 0 16px; }
#lookup .md-genres { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
#lookup .md-genres span { font-size: var(--fs-xs); padding: 4px 9px; border-radius: 999px; background: var(--fill); color: var(--text-2); }
#lookup .md-scores { display: flex; gap: 14px; margin-top: 12px; }
#lookup .md-scores div { display: grid; } #lookup .md-scores b { font-size: 1.2rem; color: var(--warn); } #lookup .md-scores span { font-size: var(--fs-xs); color: var(--muted); }
#lookup .md-lib { margin-top: 14px; padding: 12px 14px; border-radius: 18px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); display: grid; gap: 10px; }
#lookup .md-lib .row { display: flex; flex-wrap: wrap; gap: 6px; }
#lookup .md-lib button { padding: 8px 12px; border-radius: 999px; background: var(--fill); font-size: var(--fs-s); }
#lookup .md-lib button.go { background: var(--text); color: #000; font-weight: 600; }
#lookup .md-lib .stars button { width: 34px; padding: 8px 0; }
#lookup .md-over { margin-top: 14px; color: var(--text-2); line-height: 1.5; font-size: var(--fs-m); }
#lookup .md-over i { display: block; color: var(--text); margin-bottom: 6px; }
#lookup .md-watch { display: grid; gap: 8px; }
#lookup .md-prov { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
#lookup .md-prov small { width: 64px; color: var(--muted); font-size: var(--fs-xs); }
#lookup .md-prov a, #lookup .md-prov span { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px 4px 4px; border-radius: 10px; background: var(--fill); font-size: var(--fs-xs); color: var(--text); text-decoration: none; }
#lookup .md-prov img { width: 24px; height: 24px; border-radius: 6px; }
#lookup .md-strip { display: grid; grid-auto-flow: column; grid-auto-columns: 96px; gap: 10px; overflow-x: auto; scrollbar-width: none; margin: 0 -16px; padding: 0 16px; }
#lookup .md-strip::-webkit-scrollbar { display: none; }
#lookup .md-strip button { text-align: left; display: grid; gap: 4px; }
#lookup .md-strip img, #lookup .md-strip .ph { width: 96px; aspect-ratio: 2 / 3; border-radius: 10px; object-fit: cover; background: var(--fill); }
#lookup .md-strip.people img, #lookup .md-strip.people .ph { aspect-ratio: 1; border-radius: 50%; }
#lookup .md-strip b { font-size: var(--fs-xs); font-weight: 600; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#lookup .md-strip span { font-size: 11px; color: var(--muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#lookup .md-links { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
#lookup .md-links a { font-size: var(--fs-s); color: var(--accent); text-decoration: none; padding: 6px 10px; border-radius: 999px; background: rgba(79,211,255,.1); }
#lookup .md-credit { margin-top: 18px; font-size: 11px; color: var(--muted); line-height: 1.4; }
`;
  document.head.append(css);
  const KINDS = [["all", "All"], ["movie", "Movies"], ["tv", "TV"], ["anime", "Anime"], ["manga", "Manga"], ["book", "Books"], ["game", "Games"], ["person", "People"]];
  const thumb = (src, title, round) => { if (src) { const i = el("img", "md-thumb" + (round ? " round" : "")); i.src = src; i.alt = ""; i.loading = "lazy"; return i; }
    return el("div", "md-thumb" + (round ? " round" : ""), (title || "?")[0]); };
  const ext = (href, text) => { if (!/^https:\/\//.test(href || "")) return null; const a = el("a", null, text); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };

  // ---- the search box (for the Library page)
  function searchBox(onEmpty) {
    const box = el("div", "md-search"), inp = el("input"), kinds = el("div", "md-kinds"), res = el("div", "md-results");
    inp.type = "search"; inp.placeholder = "Search movies, shows, anime, books, games, people"; inp.setAttribute("aria-label", "Search titles and people");
    res.hidden = true;
    let kind = "all", tm = 0, seq = 0;
    for (const [k, label] of KINDS) { const b = el("button", null, label); b.type = "button"; b.setAttribute("aria-pressed", String(k === kind));
      b.addEventListener("click", () => { kind = k; [...kinds.children].forEach(x => x.setAttribute("aria-pressed", String(x === b))); run(); }); kinds.append(b); }
    kinds.hidden = true;
    async function run() {
      const q = inp.value.trim(); kinds.hidden = !q;
      if (q.length < 2) { res.hidden = true; if (onEmpty) onEmpty(true); return; }
      if (onEmpty) onEmpty(false);
      const my = ++seq; res.hidden = false; res.replaceChildren(el("p", "fine", "Looking…"));
      let j; try { j = await T.api(`/api/lookup/search?q=${encodeURIComponent(q)}&kind=${kind}`); } catch (e) { if (my === seq) res.replaceChildren(el("p", "fine", "Search didn't answer.")); return; }
      if (my !== seq) return;
      const hits = j.results || [];
      res.replaceChildren(...(hits.length ? hits.map(h => {
        const b = el("button", "md-hit"); b.type = "button"; const t = el("div", "t");
        t.append(el("b", null, h.title), el("span", null, [h.year, h.sub].filter(Boolean).join(" · ")));
        b.append(thumb(h.img, h.title, h.kind === "person"), t); if (h.rating) b.append(el("span", "r", "★ " + h.rating));
        b.addEventListener("click", () => open(h.id)); return b;
      }) : [el("p", "fine", "Nothing found.")]));
      if (j.sources && !j.sources.tmdb && ["all", "movie", "tv", "person"].includes(kind))
        res.append(el("p", "fine", T.state.dev ? "Movies, TV and people need TMDB_API_KEY on the server." : "Movies, TV and people aren't set up on this Theta yet."));
    }
    inp.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(run, 300); });
    box.append(inp, kinds, res);
    return box;
  }

  // ---- the title and person sheet, with its own back stack
  const sh = T.sheet("lookup", "", () => {});
  const head = sh.root.querySelector(".sheet-head"), closeBtn = head.querySelector(".round");
  let stack = [];
  closeBtn.addEventListener("click", e => { if (stack.length > 1) { e.stopImmediatePropagation(); stack.pop(); show(stack[stack.length - 1], true); } }, true);
  function open(id) { stack = [id]; T.open("lookup"); show(id); }
  function push(id) { stack.push(id); show(id); }
  async function show(id) {
    sh.body.scrollTop = 0;
    head.querySelector("h2").textContent = "";
    sh.body.replaceChildren(el("p", "fine md-pad", "Loading…"));
    const person = id.startsWith("tmdb:person:");
    let d; try { d = await T.api(`/api/lookup/${person ? "person" : "title"}?id=${encodeURIComponent(id)}`); }
    catch (e) { sh.body.replaceChildren(el("p", "fine md-pad", (e && e.message) || "Couldn't load that.")); return; }
    if (stack[stack.length - 1] !== id) return;
    sh.body.replaceChildren(...(person ? personPage(d) : titlePage(d)));
  }
  function hero(bg, poster, round, name, line) {
    const h = el("div", "md-hero"); if (bg) h.style.backgroundImage = `url("${bg}")`; else h.style.background = "radial-gradient(120% 90% at 30% 20%, #2b4c7e, #000)";
    const top = el("div", "md-top"), n = el("div", "md-name");
    const p = poster ? el("img", "md-poster" + (round ? " round" : "")) : el("div", "md-poster" + (round ? " round" : "")); if (poster) { p.src = poster; p.alt = ""; }
    n.append(el("h3", null, name), el("p", null, line)); top.append(p, n); h.append(top); return h;
  }
  function strip(items, people) {
    const s = el("div", "md-strip" + (people ? " people" : ""));
    for (const x of items) {
      const b = el("button"); b.type = "button";
      if (x.img) { const i = el("img"); i.src = x.img; i.alt = ""; i.loading = "lazy"; b.append(i); } else b.append(el("div", "ph"));
      b.append(el("b", null, x.name || x.title), el("span", null, x.role || [x.year, x.sub].filter(Boolean).join(" · ")));
      if (x.id) b.addEventListener("click", () => push(x.id)); else b.disabled = true;
      s.append(b);
    }
    return s;
  }
  function titlePage(t) {
    const line = [t.year, t.certification, t.runtime ? t.runtime + " min" : null, t.seasons ? `${t.seasons} season${t.seasons > 1 ? "s" : ""}` : null,
      t.episodes ? t.episodes + " episodes" : null, t.chapters ? t.chapters + " chapters" : null].filter(Boolean).join(" · ");
    const out = [hero(t.backdrop, t.img, false, t.title, line)], pad = el("div", "md-pad");
    if ((t.makers || []).length) pad.append(el("p", "fine", (t.kind === "book" ? "By " : t.kind === "game" ? "From " : "From ") + t.makers.join(", ")));
    if ((t.genres || []).length) { const g = el("div", "md-genres"); t.genres.forEach(x => g.append(el("span", null, x))); pad.append(g); }
    const sc = Object.entries(t.scores || {});
    if (sc.length) { const s = el("div", "md-scores"); sc.forEach(([k, v]) => { const d = el("div"); d.append(el("b", null, "★ " + v), el("span", null, k)); s.append(d); }); pad.append(s); }
    pad.append(libraryBox(t));
    if (t.overview) { const o = el("div", "md-over"); if (t.tagline) o.append(el("i", null, t.tagline)); o.append(document.createTextNode(t.overview)); pad.append(o); }
    if (t.trailer) { const a = ext(t.trailer, "▶ Watch the trailer"); a.className = "btn-dark"; a.style.cssText = "display:inline-block;margin-top:14px;text-decoration:none"; pad.append(a); }
    if (t.watch) {
      pad.append(el("h3", "sec", t.kind === "game" ? "Play it on" : "Where to watch (US)"));
      const w = el("div", "md-watch");
      for (const [label, opts] of Object.entries(t.watch.options)) {
        const r = el("div", "md-prov"); r.append(el("small", null, label));
        for (const o of opts) { const c = o.url ? ext(o.url, "") : (t.watch.link ? ext(t.watch.link, "") : el("span"));
          if (o.logo) { const i = el("img"); i.src = o.logo; i.alt = ""; c.append(i); } c.append(document.createTextNode(o.name)); r.append(c); }
        w.append(r);
      }
      pad.append(w);
    }
    if ((t.cast || []).length) { pad.append(el("h3", "sec", t.kind === "anime" ? "Characters and voices" : "Cast")); pad.append(strip(t.cast, true)); }
    if ((t.similar || []).length) { pad.append(el("h3", "sec", "More like this")); pad.append(strip(t.similar)); }
    const links = el("div", "md-links"); for (const [k, v] of Object.entries(t.links || {})) { const a = ext(v, k + " ↗"); if (a) links.append(a); } pad.append(links);
    if (t.credit) pad.append(el("p", "md-credit", t.credit));
    out.push(pad); return out;
  }
  function personPage(p) {
    const line = [p.known_for, p.born ? "Born " + p.born + (p.died ? ", died " + p.died : "") : null, p.place].filter(Boolean).join(" · ");
    const out = [hero(null, p.img, true, p.name, line)], pad = el("div", "md-pad");
    if (p.bio) { const o = el("div", "md-over"), more = p.bio.length > 420; o.textContent = more ? p.bio.slice(0, 420) + "…" : p.bio;
      if (more) { const b = el("button", "st-x", "More"); b.type = "button"; b.style.color = "var(--accent)"; b.addEventListener("click", () => { o.textContent = p.bio; }); pad.append(o, b); } else pad.append(o); }
    if ((p.works || []).length) { pad.append(el("h3", "sec", "Known for")); pad.append(strip(p.works.slice(0, 20))); }
    if ((p.works || []).length > 20) { pad.append(el("h3", "sec", "More of their work")); pad.append(strip(p.works.slice(20))); }
    const links = el("div", "md-links"); for (const [k, v] of Object.entries(p.links || {})) { const a = ext(v, k + " ↗"); if (a) links.append(a); } pad.append(links);
    if (p.credit) pad.append(el("p", "md-credit", p.credit));
    out.push(pad); return out;
  }
  function libraryBox(t) {
    const box = el("div", "md-lib"), have = t.in_library;
    const STAT = {current: "Watching now", queue: "Up next", waiting: "Waiting for more", done: "Finished", paused: "Paused", dropped: "Dropped"};
    if (have) box.append(el("b", null, `In your library: ${STAT[have.status] || have.status}` + (have.progress ? ` · ${have.progress}` : "") + (have.rating ? ` · ${have.rating}/10` : "")));
    const row = el("div", "row");
    const add = async (status, rating) => {
      try { await T.post("/api/library", have ? {id: have.id, action: status === "done" ? "watched" : status === "current" ? "start" : "status", value: status === "done" ? rating : status === "current" ? undefined : status}
                                             : {title: t.title, kind: t.library_kind, status, ref: t.id, image: t.img && t.img.startsWith("/api/img") ? decodeURIComponent(t.img.split("u=")[1] || "") : t.img, rating}); }
      catch (e) { T.toast("Couldn't save that."); return; }
      show(t.id);
    };
    const btn = (label, status, go) => { const b = el("button", go ? "go" : null, label); b.type = "button"; b.addEventListener("click", () => add(status)); row.append(b); };
    if (!have || have.status !== "queue") btn("Up next", "queue", !have);
    if (!have || have.status !== "current") btn(t.kind === "book" || t.kind === "manga" ? "Reading" : t.kind === "game" ? "Playing" : "Watching", "current");
    box.append(row);
    const stars = el("div", "row stars"); stars.append(el("span", "fine", have && have.status === "done" ? "Your rating:" : "Finished? Rate it:"));
    for (let n = 1; n <= 10; n++) { const b = el("button", have && have.rating === n ? "go" : null, String(n)); b.type = "button"; b.addEventListener("click", () => add("done", n)); stars.append(b); }
    box.append(stars);
    return box;
  }
  window.ThetaMedia = {searchBox, open};
})();
