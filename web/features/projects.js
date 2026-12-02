/* projects: the Workspaces screen (server/projects.py, server/watches.py, server/workspaces.py).
 * iOS-native layout: a "Workspaces" header with a = drawer button and a circular dark-glass + (new Workspace), a
 * Workspaces | Watching | Artifacts segmented control, glass cards on a #000 canvas, clean bottom safe-area
 * spacing (no pill composer: the sheet is a list, and the chat composer is one drawer tap away).
 * - Workspaces: one card per workspace — title, a clean 1–2 line summary derived from its
 *   own instructions (first non-blank line, verbatim, truncated; no summary line at all
 *   when there is none — nothing is invented), and compact metadata
 *   ("2 files · 1 artifact · 1 thread · 5m ago"). Running workers pin to the top of the
 *   tab with live micro-orbit avatars; finished workers collapse to slim history rows.
 *   Legacy research projects (server/projects.py) merge in below as slim "Research" rows
 *   — tap one to ask Theta about it, as before — their goal is clamped to two lines,
 *   never dumped raw onto a card.
 * - Watching: what Theta keeps an eye on (news, topics, prices), the last price it read, and Stop.
 * - Artifacts: every artifact across workspaces (title, kind, version, workspace,
 *   last-active), from the single GET /api/artifacts list (global artifacts included,
 *   workspace_name null for those). Tap a row to open its workspace — or, for a global
 *   artifact, the artifact sheet directly (T.workspace.openArtifact).
 * Tap a workspace card to open it; tap an artifact row to open its workspace.
 * DOM nodes only, never innerHTML. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const style = document.createElement("style");
  style.textContent = `
.pj { display: flex; flex-direction: column; gap: 12px; padding: 4px 16px calc(24px + env(safe-area-inset-bottom)); max-width: 640px; margin: 0 auto; background: #000; }
.pj h3 { margin: 14px 4px 2px; font-size: var(--fs-xs); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
/* header (in .sheet-head, replacing the sheet's default head as workspace.js does):
   = drawer button, "Workspaces" title, circular dark-glass + */
.pj-head { display: flex; align-items: center; gap: 12px; width: 100%; min-width: 0; }
.pj-menu, .pj-plus { flex: none; width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(255,255,255,.12);
  background: rgba(255,255,255,.06); color: var(--text); display: flex; align-items: center; justify-content: center; padding: 0;
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.pj-menu { font-size: 20px; font-weight: 700; line-height: 1; padding-bottom: 2px; }
.pj-plus { font-size: 22px; line-height: 1; }
.pj-title { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-xl); font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* segmented control: Workspaces | Watching | Artifacts */
.pj-seg { display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); }
.pj-seg button { flex: 1; min-width: 0; border: 0; border-radius: 999px; padding: 8px 4px; background: none; color: var(--text-2);
  font: inherit; font-size: var(--fs-sm); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pj-seg button[aria-selected="true"] { background: rgba(255,255,255,.14); color: var(--text); }
.pj-panel { display: flex; flex-direction: column; gap: 10px; }
/* glass cards on the #000 canvas (replaces the old muddy-gray var(--card)) */
.pj-card { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 18px; padding: 14px 16px;
  display: flex; flex-direction: column; gap: 6px; -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.pj-card b { font-size: var(--fs-body); }
.pj-sub { color: var(--muted); font-size: var(--fs-sm); }
.pj-sum { color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.pj-meta { color: var(--muted); font-size: var(--fs-sm); }
.pj-row { display: flex; align-items: center; gap: 10px; }
.pj-row .pj-grow { flex: 1; min-width: 0; }
.pj-chev { flex: none; color: var(--muted); font-size: 20px; }
.pj-ws { cursor: pointer; text-align: left; width: 100%; }
.pj-sec { margin: 6px 4px 0; font-size: var(--fs-xs); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.pj-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--muted); }
.pj-dot.running { background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.pj-dot.done { background: var(--good); }
.pj-dot.failed, .pj-dot.stopped { background: var(--bad-text); }
.pj-stop { border: 0; border-radius: 999px; padding: 6px 12px; background: var(--fill); color: var(--text); font: inherit; font-size: var(--fs-sm); }
.pj-ask { align-self: flex-start; border: 0; background: none; color: var(--im-blue, #0a84ff); font: inherit; font-size: var(--fs-sm); padding: 4px 0; }
/* running workers, pinned to the top: a micro-orbit avatar — one accent dot at the
   centre, one satellite circling it on a hairline ring. Pure CSS, no canvas, no JS
   timer; the global reduced-motion rule stills the orbit. */
.pj-run { display: flex; flex-direction: column; gap: 8px; }
.pj-runrow { display: flex; align-items: center; gap: 12px; background: rgba(255,255,255,.05);
  border: 1px solid rgba(255,255,255,.08); border-radius: 16px; padding: 10px 14px;
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.pj-orbit { position: relative; flex: none; width: 28px; height: 28px; border: 1px solid rgba(255,255,255,.14); border-radius: 50%; }
.pj-orbit > i { position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%; background: var(--accent); }
.pj-orbit > b { display: block; position: absolute; inset: -4px; animation: pjOrbit 2.4s linear infinite; }
.pj-orbit > b i { position: absolute; left: 50%; top: 0; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%;
  background: #6ee7ff; box-shadow: 0 0 6px rgba(110,231,255,.8); }
@keyframes pjOrbit { to { transform: rotate(360deg); } }
/* finished workers: slim single-line history rows, not bulky cards */
.pj-hist { display: flex; flex-direction: column; }
.pj-histrow { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 8px 14px;
  border-bottom: 1px solid rgba(255,255,255,.06); font-size: var(--fs-sm); color: var(--text-2); }
.pj-histrow span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* artifact rows: title + version badge + workspace + last-active */
.pj-ver { flex: none; font-size: var(--fs-2xs); font-weight: 700; color: var(--text-2); background: rgba(255,255,255,.08);
  border-radius: 999px; padding: 3px 8px; }
`;
  document.head.append(style);
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const KIND = {news: "News", topic: "Topic", price: "Price"};
  const sh = T.sheet("projects", "Projects & watches", () => render());
  T.menu("Projects & watches", "i-book", "projects");

  // Custom header (same pattern as workspace.js): = drawer button on the left — the
  // shell's T.drawerButton() when it exists, else a local = that opens T.drawer or
  // goes back — "Workspaces" title, circular dark-glass + on the right. No X close:
  // the drawer is the way out of a top-level view. Built lazily on first render, not
  // at load, so the header always uses the shell's button even if load order changes.
  let headDone = false;
  function drawerBtn() {
    if (T.drawerButton) { try { const b = T.drawerButton(); if (b) return b; } catch (e) {} }
    const b = el("button", "pj-menu", "="); b.type = "button"; b.setAttribute("aria-label", "Open menu");
    b.addEventListener("click", () => {
      if (T.drawer && typeof T.drawer.open === "function") T.drawer.open();
      else T.close();
    });
    return b;
  }
  function buildHeadOnce() {
    if (headDone) return; headDone = true;
    const head = sh.root.querySelector(".sheet-head");
    const plus = el("button", "pj-plus", "+"); plus.type = "button"; plus.setAttribute("aria-label", "New workspace");
    plus.addEventListener("click", () => {
      if (T.state.demo) { T.toast("Demo mode: creating is off."); return; }
      // Same destination as the old "+ New Workspace" link (workspace.js projectsSection):
      // the workspace switcher, whose inline Create is the create flow. openSwitcher()
      // itself is private to workspace.js, so this opens the workspace sheet — its
      // refresh() opens the switcher when no workspace is loaded yet, and the title
      // switcher reaches it otherwise.
      T.close();
      setTimeout(() => T.open("workspace"), 300);
    });
    const headWrap = el("div", "pj-head");
    headWrap.append(drawerBtn(), el("h2", "pj-title", "Workspaces"), plus);
    head.replaceChildren(headWrap);
  }

  // ---- state ---------------------------------------------------------------
  let tab = "workspaces"; // Workspaces | Watching | Artifacts; kept across opens
  let data = {list: [], watches: [], legacy: [], workers: []};
  let artCache = [], artState = "idle"; // idle | loading | done | error
  let seq = 0, panelEl = null;

  const num = v => (typeof v === "number" ? v : (Array.isArray(v) ? v.length : 0));
  function fmtRel(ts) {
    const t = Number(ts) || 0, ms = t > 1e12 ? t : t * 1000, s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 86400 * 7) return Math.floor(s / 86400) + "d ago";
    return new Date(ms).toLocaleDateString([], {month: "short", day: "numeric"});
  }
  // The 1–2 line summary: the workspace's own first instructions line (or summary,
  // if the API ever carries one), verbatim, truncated at a word boundary. No summary
  // line at all when there is nothing to derive it from — never invented.
  function cleanSummary(text) {
    const first = String(text || "").split("\n").map(s => s.trim()).find(Boolean) || "";
    if (!first) return "";
    if (first.length <= 160) return first;
    return first.slice(0, 157).replace(/\s+\S*$/, "") + "…";
  }
  function wsMeta(w) {
    // the list API carries flat numeric counts (w.files is a number); the
    // single-workspace GET carries arrays — accept either, so the card never shows
    // "undefined" (same shape tolerance as workspace.js projectsSection)
    const counts = w.counts || {};
    const nFiles = counts.files != null ? num(counts.files) : num(w.files);
    const nArts = counts.artifacts != null ? num(counts.artifacts) : num(w.artifacts);
    const nThreads = counts.threads != null ? num(counts.threads) : num(w.threads);
    return [nFiles + " file" + (nFiles === 1 ? "" : "s"), nArts + " artifact" + (nArts === 1 ? "" : "s"),
      nThreads + " thread" + (nThreads === 1 ? "" : "s")].join(" · ")
      + (w.updated_at ? " · " + fmtRel(w.updated_at) : "");
  }
  const openWorkspace = id => {
    if (!T.workspace) { T.toast("Couldn't open that workspace."); return; }
    T.close(); setTimeout(() => T.workspace.open(id), 300);
  };

  // ---- data ------------------------------------------------------------------
  async function loadAll() {
    artCache = []; artState = "idle";
    if (T.state.demo) {
      const now = Date.now() / 1000;
      data = {
        list: [{id: "demo", name: "Job hunt",
          instructions: "Keep cover letters under 250 words. Prefer plain, direct language.",
          counts: {files: 2, artifacts: 1, threads: 1}, updated_at: now - 300}],
        watches: [{id: "a1", kind: "price", subject: "Sony WH-1000XM6", last_price: 348, below: 300},
          {id: "b2", kind: "topic", subject: "St. George housing"}],
        legacy: [{id: "c3", title: "Compare noise-canceling headphones", kind: "compare", state: "open",
          goal: "Criteria: noise canceling, comfort, battery. Budget: under $400.",
          jobs: [{title: "Sony WH-1000XM6", state: "done", address: "w1.theta@home"},
            {title: "Bose QC Ultra", state: "running", address: "w2.theta@home"}],
          files: [{title: "Sony WH-1000XM6: $348 at Best Buy", author: "w1.theta@home"}], notes: []}],
        workers: [{id: "w1", title: "Sony WH-1000XM6", state: "done", address: "w1.theta@home", started: now - 3600, ended: now - 3000},
          {id: "w2", title: "Bose QC Ultra", state: "running", address: "w2.theta@home", started: now - 600}],
      };
      // the demo workspace's one artifact (mirrors workspace.js DEMO.artifacts)
      artCache = [{id: 1, workspace_id: "demo", title: "Cover Letter", version: 1, kind: "markdown", created_at: now - 300, _wsName: "Job hunt"}];
      artState = "done";
      return;
    }
    const [list, watches, legacy, workers] = await Promise.all([
      T.api("/api/workspaces").then(j => j.workspaces || []).catch(() => []),
      T.api("/api/watches").then(j => j.watches || []).catch(() => []),
      T.api("/api/projects").then(j => j.projects || []).catch(() => []),
      T.api("/api/workers").then(j => j.jobs || []).catch(() => []),
    ]);
    data = {list, watches, legacy, workers};
  }
  // One call: GET /api/artifacts lists every artifact (all workspaces + global),
  // newest first, each row carrying workspace_name (null for a global artifact).
  async function loadArtifacts() {
    const j = await T.api("/api/artifacts?limit=50");
    return (j.artifacts || []).slice(0, 50);
  }

  // ---- render ------------------------------------------------------------------
  async function render() {
    buildHeadOnce();
    const my = ++seq;
    const box = el("div", "pj");
    const seg = el("div", "pj-seg"); seg.setAttribute("role", "tablist"); seg.setAttribute("aria-label", "Projects sections");
    const TABS = [["workspaces", "Workspaces"], ["watching", "Watching"], ["artifacts", "Artifacts"]];
    for (const [id, label] of TABS) {
      const b = el("button", null, label); b.type = "button"; b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(tab === id));
      b.addEventListener("click", () => {
        if (tab === id) return;
        tab = id;
        seg.querySelectorAll("button").forEach(x => x.setAttribute("aria-selected", String(x === b)));
        renderPanel();
      });
      seg.append(b);
    }
    const panel = el("div", "pj-panel");
    box.append(seg, panel);
    sh.body.replaceChildren(box);
    panelEl = panel;
    panel.append(el("p", "pj-sub", "Loading…"));
    await loadAll();
    if (my !== seq || !panel.isConnected) return;
    renderPanel();
  }
  function renderPanel() {
    if (!panelEl || !panelEl.isConnected) return;
    const p = panelEl; p.replaceChildren();
    if (tab === "workspaces") workspacesPanel(p);
    else if (tab === "watching") watchingPanel(p);
    else artifactsPanel(p);
  }

  function workspacesPanel(p) {
    const running = data.workers.filter(j => j.state === "running");
    const done = data.workers.filter(j => j.state !== "running");
    if (running.length) {
      p.append(el("div", "pj-sec", "Running now"));
      const strip = el("div", "pj-run");
      for (const j of running) strip.append(runningRow(j));
      p.append(strip);
    }
    if (!data.list.length) p.append(el("p", "pj-sub", "No workspaces yet. A workspace keeps one project's files, instructions and memory together."));
    for (const w of data.list) p.append(wsCard(w));
    if (data.legacy.length) {
      p.append(el("div", "pj-sec", "Research"));
      for (const pr of data.legacy) p.append(legacyRow(pr));
    }
    if (done.length) {
      p.append(el("div", "pj-sec", "History"));
      const hist = el("div", "pj-hist");
      for (const j of done.slice(0, 8)) hist.append(historyRow(j));
      p.append(hist);
      if (done.length > 8) p.append(el("p", "pj-sub", (done.length - 8) + " more finished workers — see Settings › Workers and routines."));
    }
  }
  function wsCard(w) {
    const c = el("div", "pj-card pj-ws"); c.setAttribute("role", "button"); c.tabIndex = 0;
    const row = el("div", "pj-row"), t = el("div", "pj-grow");
    t.append(el("b", null, w.name));
    const sum = cleanSummary(w.summary || w.instructions);
    if (sum) t.append(el("div", "pj-sum", sum));
    t.append(el("div", "pj-meta", wsMeta(w)));
    row.append(t, el("span", "pj-chev", "›"));
    c.append(row);
    c.addEventListener("click", () => openWorkspace(w.id));
    c.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openWorkspace(w.id); } });
    return c;
  }
  function runningRow(j) {
    const row = el("div", "pj-runrow");
    const orb = el("div", "pj-orbit"); orb.setAttribute("aria-hidden", "true");
    const sat = el("b"); sat.append(el("i"));
    orb.append(el("i"), sat);
    const t = el("div", "pj-grow");
    t.append(el("b", null, j.title), el("div", "pj-sub", [j.address, "running"].filter(Boolean).join(" · ")));
    row.append(orb, t);
    return row;
  }
  function historyRow(j) {
    const r = el("div", "pj-histrow");
    r.append(el("i", "pj-dot " + j.state),
      el("span", null, [j.title, j.address, j.state, fmtRel(j.ended || j.started)].filter(Boolean).join(" · ")));
    return r;
  }
  function legacyRow(pr) {
    const c = el("div", "pj-card pj-ws"); c.setAttribute("role", "button"); c.tabIndex = 0;
    const row = el("div", "pj-row"), t = el("div", "pj-grow");
    t.append(el("b", null, pr.title));
    const sum = cleanSummary(pr.goal);
    if (sum) t.append(el("div", "pj-sum", sum));
    t.append(el("div", "pj-meta", (pr.kind === "compare" ? "Comparison" : "Research") + " · " + (pr.state === "done" ? "done" : "open")));
    row.append(t, el("span", "pj-chev", "›"));
    c.append(row);
    const ask = () => { T.close(); setTimeout(() => T.send(`Where are we on the project "${pr.title}"?`), 300); };
    c.addEventListener("click", ask);
    c.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ask(); } });
    return c;
  }

  function watchingPanel(p) {
    if (!data.watches.length) p.append(el("p", "pj-sub", "Nothing yet. Ask Theta to watch a price, a topic or the news about something."));
    for (const w of data.watches) {
      const c = el("div", "pj-card"), r = el("div", "pj-row"), t = el("div", "pj-grow");
      t.append(el("b", null, w.subject), el("div", "pj-sub", [KIND[w.kind] || w.kind,
        w.last_price != null ? `$${Number(w.last_price).toFixed(2)} now` : "", w.below ? `tell me under $${w.below}` : "", w.error || ""].filter(Boolean).join(" · ")));
      const stop = el("button", "pj-stop", "Stop"); stop.type = "button";
      stop.addEventListener("click", async () => {
        if (T.state.demo) { T.toast("Demo mode: nothing to stop."); return; }
        try { await T.http("/api/watches?id=" + encodeURIComponent(w.id), {method: "DELETE"}); render(); } catch (e) { T.toast("Couldn't stop it."); }
      });
      r.append(t, stop); c.append(r); p.append(c);
    }
  }

  function artifactsPanel(p) {
    if (artState === "done") {
      if (!artCache.length) p.append(el("p", "pj-sub", "No artifacts yet. Artifacts saved in a workspace show up here."));
      for (const a of artCache) p.append(artRow(a));
      return;
    }
    if (artState === "error") { p.append(el("p", "pj-sub", "Couldn't load artifacts.")); return; }
    p.append(el("p", "pj-sub", "Loading artifacts…"));
    if (artState === "loading") return;
    artState = "loading";
    const my = seq;
    loadArtifacts().then(rows => {
      artCache = rows; artState = "done";
      if (my === seq && tab === "artifacts") renderPanel();
    }).catch(() => {
      artState = "error";
      if (my === seq && tab === "artifacts") renderPanel();
    });
  }
  function artRow(a) {
    const c = el("div", "pj-card pj-ws"); c.setAttribute("role", "button"); c.tabIndex = 0;
    const row = el("div", "pj-row"), t = el("div", "pj-grow");
    t.append(el("b", null, a.title));
    t.append(el("div", "pj-meta", [a.kind, a.workspace_name || a._wsName || "Global", a.created_at ? fmtRel(a.created_at) : ""].filter(Boolean).join(" · ")));
    row.append(t, el("span", "pj-ver", "v" + a.version), el("span", "pj-chev", "›"));
    c.append(row);
    // A workspace artifact opens its workspace; a global artifact (workspace_id "")
    // has no workspace to open, so the artifact sheet opens directly.
    const open = () => {
      if (a.workspace_id) { openWorkspace(a.workspace_id); return; }
      if (T.workspace && T.workspace.openArtifact) T.workspace.openArtifact(a);
      else T.toast("Couldn't open that artifact.");
    };
    c.addEventListener("click", open);
    c.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    return c;
  }
})();
