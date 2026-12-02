/* Settings > Workers and routines: pick which routines run (a switch each, Run now), every recent worker with its
   whole chat (each step, tool call and result) and what it filed, and what the agents have filed (server/trails.py):
   tags with who put them there, how it was found, the trail's strength and who used it for what.
   Uses window.Theta (app.js). DOM only: everything shown is set as text. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el, toast} = T, $ = id => document.getElementById(id);
  const page = $("tab-agentwork"); if (!page) return;
  const css = document.createElement("style");
  css.textContent = `
.aw-row { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 14px; width: 100%; text-align: left; }
.aw-row + .aw-row { border-top: 1px solid var(--fill); }
.aw-t { flex: 1; min-width: 0; display: grid; gap: 2px; }
.aw-t b { font-size: var(--fs-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.aw-t small { font-size: var(--fs-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.aw-run { flex: none; min-height: 36px; padding: 0 12px; border-radius: var(--r-pill); background: var(--fill-2); font-size: var(--fs-s); }
.aw-back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--accent); font-size: var(--fs-sm); margin: 0 2px 6px; }
.aw-head { margin: 0 2px 12px; display: grid; gap: 4px; }
.aw-head b { font-size: var(--fs-lg); font-weight: 600; }
.aw-head small { color: var(--muted); font-size: var(--fs-xs); }
.aw-chat { display: grid; gap: 8px; margin-bottom: 18px; }
.aw-msg { border-radius: var(--r-m); padding: 10px 12px; background: var(--fill); font-size: var(--fs-sm); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 260px; overflow-y: auto; }
.aw-msg i { display: block; font-style: normal; font-size: var(--fs-2xs); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin-bottom: 4px; }
.aw-msg.tool { background: var(--sunk); color: var(--text-2); font-size: var(--fs-xs); }
.aw-msg.call { background: color-mix(in srgb, var(--accent) 12%, var(--fill)); }
.aw-det { margin-top: 8px; font-size: var(--fs-xs); color: var(--muted); }
.aw-det summary { cursor: pointer; min-height: 28px; }
.aw-det pre { white-space: pre-wrap; overflow-wrap: anywhere; font-family: ui-monospace, Menlo, monospace; font-size: var(--fs-xs); color: var(--text-2); margin: 2px 0 0; }
.aw-file { border-radius: var(--r-m); background: var(--fill); padding: 10px 12px; display: grid; gap: 6px; }
.aw-file + .aw-file { margin-top: 8px; }
.aw-file button.h { display: grid; gap: 2px; text-align: left; width: 100%; min-height: 44px; }
.aw-file .h b { font-size: var(--fs-sm); }
.aw-file .h small { color: var(--muted); font-size: var(--fs-xs); }
.aw-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.aw-tags span { font-size: var(--fs-2xs); padding: 3px 8px; border-radius: var(--r-pill); background: var(--fill-2); color: var(--text-2); }
.aw-body { font-size: var(--fs-sm); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text-2); }
.aw-used { font-size: var(--fs-xs); color: var(--muted); }
`;
  document.head.append(css);

  let view = {name: "list"};
  const when = t => t ? new Date(t * 1000).toLocaleString([], {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"}) : "";
  const STATE = {running: "working", done: "done", stopped: "stopped", failed: "didn't finish"};

  async function render() {
    page.replaceChildren(el("p", "acc-note", "Loading…"));
    if (view.name === "job") return renderJob(view.id);
    let rs = {routines: []}, ws = {jobs: []}, tr = {entries: []};
    try { [rs, ws, tr] = await Promise.all([T.api("/api/routines").catch(() => ({routines: []})), T.api("/api/workers").catch(() => ({jobs: []})),
                                             T.api("/api/trails").catch(() => ({entries: []}))]); } catch (e) {}
    const out = [];
    // routines: pick and choose
    out.push(el("h3", "sec", "Routines"));
    const rg = el("div", "group");
    for (const r of rs.routines || []) {
      const row = el("div", "aw-row"), t = el("div", "aw-t"); t.append(el("b", null, r.name), el("small", null, (r.when_words || r.when || "") + (r.last_run ? " · last ran " + when(r.last_run) : "")));
      const run = el("button", "aw-run", "Run now"); run.type = "button";
      run.addEventListener("click", async () => { try { await T.post("/api/routines", {action: "run", id: r.id}); toast("Running. The result comes as a message."); } catch (e) { toast(e.message || "Couldn't run it."); } });
      const sw = el("label", "switch"), cb = el("input"); cb.type = "checkbox"; cb.setAttribute("switch", ""); cb.checked = !!r.enabled; cb.setAttribute("aria-label", `${r.name} on`);
      sw.append(cb, el("i"));
      cb.addEventListener("change", async () => {
        try { await T.api("/api/routines", {method: "PATCH", headers: {"content-type": "application/json"}, body: JSON.stringify({id: r.id, enabled: cb.checked})}); toast(cb.checked ? `${r.name} is on.` : `${r.name} is off.`); }
        catch (e) { cb.checked = !cb.checked; toast("Couldn't change that."); }
      });
      row.append(t, run, sw); rg.append(row);
    }
    if (!(rs.routines || []).length) rg.append(T.empty ? T.empty("i-repeat", "No routines yet", "Ask Theta for one, like \"every weekday at 7, check the traffic to work\".") : el("p", "acc-note", "No routines yet."));
    out.push(rg);
    // workers
    out.push(el("h3", "sec", "Workers"));
    const wg = el("div", "group");
    for (const j of (ws.jobs || []).slice(0, 20)) {
      const b = el("button", "aw-row"); b.type = "button";
      const t = el("div", "aw-t"); t.append(el("b", null, j.title), el("small", null, `${j.address} · ${STATE[j.state] || j.state} · ${when(j.ended || j.started)}`));
      b.append(t, el("span", "chev-t", "›")); b.addEventListener("click", () => { view = {name: "job", id: j.id}; render(); });
      wg.append(b);
    }
    if (!(ws.jobs || []).length) wg.append(el("p", "acc-note", "No workers yet. Agents start them for long jobs."));
    out.push(wg);
    // what the agents have filed
    out.push(el("h3", "sec", "Filed by your agents"));
    const fg = el("div");
    for (const e of (tr.entries || []).slice(0, 20)) fg.append(fileCard(e));
    if (!(tr.entries || []).length) fg.append(el("p", "acc-note", "Nothing filed yet. Agents and workers file what they find here, signed and tagged."));
    out.push(fg, el("p", "acc-note", "A trail gets stronger each time an agent uses what's filed, and fades when nobody does."));
    if (T.workersGroup) out.unshift(el("h3", "sec", "How workers run"), T.workersGroup());  // budget, helpers, two drafts (were under Usage)
    page.replaceChildren(...out);
  }

  function fileCard(e) {
    const box = el("div", "aw-file"), h = el("button", "h"); h.type = "button";
    h.append(el("b", null, e.title), el("small", null, `${e.author} · trail ${Number(e.trail || 0).toFixed(1)} · used ${e.uses || 0}x · ${when(e.t)}`));
    const tags = el("div", "aw-tags"); for (const t of e.tags || []) { const s = el("span", null, "#" + t.tag); s.title = "tagged by " + t.by; tags.append(s); }
    const more = el("div"); more.hidden = true;
    h.addEventListener("click", async () => {
      more.hidden = !more.hidden; if (more.hidden || more.dataset.loaded) return;
      more.dataset.loaded = "1";
      let d = e; try { d = await T.api("/api/trails/" + e.id); } catch (err) {}
      more.append(el("div", "aw-body", d.body || ""));
      if (d.how) more.append(el("div", "aw-used", "How it was found: " + d.how));
      if (d.source) more.append(el("div", "aw-used", "From: " + d.source));
      more.append(el("div", "aw-used", "Tags: " + ((d.tags || []).map(t => `#${t.tag} by ${t.by}`).join(", ") || "none")));
      for (const u of d.used || []) more.append(el("div", "aw-used", `Used by ${u.by} · ${when(u.t)}${u.why ? ": " + u.why : ""}`));
    });
    box.append(h, tags, more);
    return box;
  }

  // a tool call as a plain step, not a debug row ("Searched the web for standing desks"): each tool's verb
  // plus its main argument. Unknown tools fall back to a tidy "Used <tool>". The raw arguments stay behind a
  // Details disclosure, and only with Developer details on (Settings > General; T.state.dev).
  const STEP = {
    web_search: ["Searched the web", "for", "query"], trail_search: ["Checked what your agents filed", "for", "query"],
    trail_read: ["Read a filed note", "", "title"], history_search: ["Searched your chat history", "for", "query"],
    gmail_search: ["Searched your email", "for", "query"], gmail_read: ["Read an email", "", "subject"],
    drive_search: ["Searched your Drive", "for", "query"], drive_read: ["Read a file", "", "name"],
    calendar_list: ["Checked your calendar", "", ""], vantage_now: ["Checked what's happening nearby", "", "query"],
    research: ["Researched", "", "question"], file_away: ["Filed", "", "title"],
    browse_open: ["Opened", "", "url"], remind_me: ["Set a reminder", "", "text"],
  };
  function stepArgs(c) {
    try { return typeof c.args === "string" ? JSON.parse(c.args || "{}") : (c.args || {}); } catch (e) { return {}; }
  }
  function stepText(c) {
    const s = STEP[c.name || ""], args = stepArgs(c);
    if (s) {
      const arg = s[2] ? String(args[s[2]] || "") : "";
      return arg ? (s[1] ? `${s[0]} ${s[1]} ${arg}` : `${s[0]}: ${arg}`) : s[0];
    }
    return "Used " + String(c.name || "a tool").replace(/_/g, " ");
  }
  function rawArgs(c) {
    try { return JSON.stringify(stepArgs(c), null, 2); } catch (e) { return String(c.args || ""); }
  }

  async function renderJob(id) {
    let j;
    try { j = await T.api("/api/workers/" + encodeURIComponent(id)); } catch (e) { page.replaceChildren(el("p", "acc-note", "That worker's record is gone.")); return; }
    const back = el("button", "aw-back", "‹ All workers and routines"); back.type = "button"; back.addEventListener("click", () => { view = {name: "list"}; render(); });
    const head = el("div", "aw-head"); head.append(el("b", null, j.title), el("small", null, `${j.address} · ${STATE[j.state] || j.state} · started ${when(j.started)}`
      + (T.state.dev && j.cost != null ? ` · ${(j.cost * 100).toFixed(2)}¢ on DeepSeek` : "")));
    const chat = el("div", "aw-chat");
    for (const m of j.chat || []) {
      if (m.role === "tool") { const d = el("div", "aw-msg tool"); d.append(el("i", null, "Result"), (m.text || "").slice(0, 900)); chat.append(d); continue; }
      if (m.text) { const d = el("div", "aw-msg"); d.append(el("i", null, m.role === "user" ? "The job" : "Worker"), m.text); chat.append(d); }
      for (const c of m.calls || []) {
        const d = el("div", "aw-msg call"); d.append(el("i", null, "Step"), stepText(c));
        if (T.state.dev) { const det = el("details", "aw-det"); det.append(el("summary", null, "Details"), el("pre", null, rawArgs(c))); d.append(det); }
        chat.append(d);
      }
    }
    if (!(j.chat || []).length) chat.append(el("p", "acc-note", "No steps recorded for this one."));
    const files = el("div"); for (const e of j.files || []) files.append(fileCard(e));
    if (!(j.files || []).length) files.append(el("p", "acc-note", "It didn't file anything."));
    page.replaceChildren(back, head, el("h3", "sec", "Chat"), chat, el("h3", "sec", "What it filed"), files);
  }

  // A top-level Workers screen (below) opens a worker's chat here, in Settings >
  // Workers and routines. keepJob stops the settings-page listener from resetting
  // the view back to the list on the way in.
  let keepJob = false;
  T.workersOpenJob = id => { keepJob = true; view = {name: "job", id}; T.open("settings", "agentwork"); };

  T.on("settings-page", d => { if (d && d.page === "agentwork") { if (!keepJob) view = {name: "list"}; keepJob = false; render(); } });
})();

/* Workers: the top-level Workers screen (no-tab-bar shell). Three sections, all from
 * existing endpoints — nothing invented:
 * - WAITING FOR YOUR OK: pending approval cards, read out of recent Primary Chat
 *   messages (GET /api/messages, meta.cards type "approval") and rendered through the
 *   existing approval card renderer (T.renderCard), so Approve / Deny still POST
 *   /api/approve exactly as they do in chat. There is no list-pending endpoint.
 * - ACTIVE: GET /api/workers, state "running", with the live `doing` line and Stop
 *   (POST /api/workers/:id/stop).
 * - DONE: the rest of /api/workers as slim history rows.
 * Tap a worker to open its full chat in Settings > Workers and routines
 * (T.workersOpenJob, above). The Settings page itself is untouched. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el, toast} = T;
  const style = document.createElement("style");
  style.textContent = `
.wk { display: flex; flex-direction: column; gap: 12px; padding: 4px 16px calc(24px + env(safe-area-inset-bottom)); max-width: 640px; margin: 0 auto; background: #000; }
.wk-head { display: flex; align-items: center; gap: 12px; width: 100%; min-width: 0; }
.wk-menu { flex: none; width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(255,255,255,.12);
  background: rgba(255,255,255,.06); color: var(--text); display: flex; align-items: center; justify-content: center; padding: 0;
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); font-size: 20px; font-weight: 700; line-height: 1; padding-bottom: 2px; }
.wk-title { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-xl); font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wk-pill { flex: none; font-size: var(--fs-sm); font-weight: 600; color: var(--text); background: rgba(255,255,255,.08);
  border: 1px solid rgba(255,255,255,.08); border-radius: 999px; padding: 6px 12px; }
.wk-sec { margin: 6px 4px 0; font-size: var(--fs-xs); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.wk-note { color: var(--muted); font-size: var(--fs-sm); margin: 2px 4px; }
.wk-sub { color: var(--muted); font-size: var(--fs-sm); margin: 0 4px; }
.wk-card { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 18px; padding: 14px 16px;
  display: flex; align-items: center; gap: 12px; width: 100%; text-align: left;
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
button.wk-card { cursor: pointer; }
.wk-grow { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.wk-grow b { font-size: var(--fs-body); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wk-grow small { color: var(--muted); font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* waiting: the approval card, highlighted, with a glowing amber dot */
.wk-wait { border-color: rgba(251,191,36,.35); background: rgba(251,191,36,.06); align-items: flex-start; }
.wk-amber { flex: none; width: 9px; height: 9px; margin-top: 6px; border-radius: 50%; background: #fbbf24; box-shadow: 0 0 10px rgba(251,191,36,.9); }
.wk-wait .card { flex: 1; min-width: 0; background: none; }
/* active: a tiny glowing Celestial micro-orbit dot, same technique as the Workspaces strip */
.wk-orbit { position: relative; flex: none; width: 28px; height: 28px; border: 1px solid rgba(255,255,255,.14); border-radius: 50%; }
.wk-orbit > i { position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%; background: var(--accent); }
.wk-orbit > b { display: block; position: absolute; inset: -4px; animation: wkOrbit 2.4s linear infinite; }
.wk-orbit > b i { position: absolute; left: 50%; top: 0; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%;
  background: #6ee7ff; box-shadow: 0 0 6px rgba(110,231,255,.8); }
@keyframes wkOrbit { to { transform: rotate(360deg); } }
.wk-stop { flex: none; border: 0; border-radius: 999px; padding: 7px 14px; background: var(--fill); color: var(--text);
  font: inherit; font-size: var(--fs-sm); font-weight: 600; }
/* done: slim single-line muted history rows */
.wk-hist { display: flex; flex-direction: column; }
.wk-histrow { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 8px 14px; width: 100%; text-align: left;
  border-bottom: 1px solid rgba(255,255,255,.06); font-size: var(--fs-sm); color: var(--text-2); background: none; border-left: 0; border-right: 0; border-top: 0; cursor: pointer; }
.wk-histrow .wk-check { flex: none; color: var(--good); font-weight: 700; }
.wk-histrow span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;
  document.head.append(style);

  function drawerBtn() {
    if (T.drawerButton) { try { const b = T.drawerButton(); if (b) return b; } catch (e) {} }
    const b = el("button", "wk-menu", "="); b.type = "button"; b.setAttribute("aria-label", "Open menu");
    b.addEventListener("click", () => {
      if (T.drawer && typeof T.drawer.open === "function") T.drawer.open();
      else T.close();
    });
    return b;
  }
  const fmtRel = ts => {
    const t = Number(ts) || 0, ms = t > 1e12 ? t : t * 1000, s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 86400 * 7) return Math.floor(s / 86400) + "d ago";
    return new Date(ms).toLocaleDateString([], {month: "short", day: "numeric"});
  };
  const STATE = {running: "working", done: "done", stopped: "stopped", failed: "didn't finish"};

  let seq = 0, pillEl = null, headDone = false, prevRunning = new Set();
  const sh = T.sheet("workers", "Workers", () => { buildHeadOnce(); render(); });
  // Built lazily on first open, not at load: this file loads before drawer.js, so
  // T.drawerButton() only exists by the time a user can open the sheet.
  function buildHeadOnce() {
    if (headDone) return; headDone = true;
    const head = sh.root.querySelector(".sheet-head");
    pillEl = el("span", "wk-pill", "0 running");
    const headWrap = el("div", "wk-head");
    headWrap.append(drawerBtn(), el("h2", "wk-title", "Workers"), pillEl);
    head.replaceChildren(headWrap);
  }

  // Pending approvals live only in chat messages (there is no list-pending endpoint):
  // the newest messages' meta.cards, type "approval", still pending (the card renderer
  // itself reads T.store("ap:"+id) for a decision made on another surface).
  async function loadPending() {
    let msgs = [];
    try { msgs = (await T.api("/api/messages?bot=theta&limit=200")).messages || []; }
    catch (e) { return []; }
    const seen = new Set(), out = [];
    for (const m of msgs.slice().reverse()) {
      for (const c of ((m.meta || {}).cards || [])) {
        if (!c || c.type !== "approval" || c.id == null || seen.has(c.id)) continue;
        seen.add(c.id);
        const local = T.store ? T.store("ap:" + c.id) : "";
        const state = c.state && c.state !== "pending" ? c.state : (local || "pending");
        if (state === "pending") out.push({card: c, msg: m});
      }
      if (out.length >= 5) break;
    }
    return out;
  }
  // The existing approval card renderer (approvals.js) already posts /api/approve with
  // Approve / Deny; use it verbatim. Fallback (renderer missing): plain-English line
  // with the same POST, so the section never invents its own approval path.
  function approvalNode(c, m) {
    if (T.renderCard) {
      try { const n = T.renderCard(c, m); if (n) return n; } catch (e) {}
    }
    const box = el("div", "wk-grow");
    box.append(el("b", null, String((c.preview || "Action").split("\n")[0] || "Action").replace(/\*\*/g, "")));
    const row = el("div");
    const ok = el("button", "wk-stop", "Approve"); ok.type = "button";
    const no = el("button", "wk-stop", "Deny"); no.type = "button";
    const decide = async decision => {
      ok.disabled = no.disabled = true;
      try { await T.post("/api/approve", {id: c.id, decision, quiet: true}); render(); }
      catch (e) { ok.disabled = no.disabled = false; toast("That didn't go through. Try again."); }
    };
    ok.addEventListener("click", () => decide("approve"));
    no.addEventListener("click", () => decide("deny"));
    row.append(ok, " ", no);
    box.append(row);
    return box;
  }
  function activeCard(j) {
    const c = el("button", "wk-card"); c.type = "button";
    const orb = el("div", "wk-orbit"); orb.setAttribute("aria-hidden", "true");
    // Celestial micro-orbit: the base spin is the inline wkOrbit (2.4 s); a live tool call
    // (the doing line is showing) speeds it up via .is-busy (A-living.css retimes it to
    // 1.1 s). A worker that finishes settles via its DONE row instead (.wk-just-done).
    if (j.doing) orb.classList.add("is-busy");
    const sat = el("b"); sat.append(el("i"));
    orb.append(el("i"), sat);
    const t = el("div", "wk-grow");
    t.append(el("b", null, j.title || "Worker"),
      el("small", null, [j.address, j.doing || "working"].filter(Boolean).join(" · ")));
    const stop = el("button", "wk-stop", "Stop"); stop.type = "button";
    stop.addEventListener("click", async ev => {
      ev.stopPropagation();
      if (T.state.demo) { toast("Demo mode: nothing to stop."); return; }
      stop.disabled = true;
      try { await T.post("/api/workers/" + encodeURIComponent(j.id) + "/stop", {}); render(); }
      catch (e) { stop.disabled = false; toast("Couldn't stop it."); }
    });
    c.append(orb, t, stop);
    c.addEventListener("click", () => { if (T.workersOpenJob) T.workersOpenJob(j.id); });
    return c;
  }
  function doneRow(j) {
    const r = el("button", "wk-histrow"); r.type = "button";
    // slim history row: title + a clean relative time from when it finished (started as
    // fallback). No address — "w1.theta@home · d..." truncated the row — and no "done"
    // label: the ✓ already says it. Stopped / failed rows keep their state word.
    const bits = [j.title, j.state && j.state !== "done" ? (STATE[j.state] || j.state) : null, fmtRel(j.ended || j.started)].filter(Boolean);
    r.append(el("span", "wk-check", "✓"), el("span", null, bits.join(" · ")));
    r.addEventListener("click", () => { if (T.workersOpenJob) T.workersOpenJob(j.id); });
    return r;
  }

  // An approval decided anywhere (chat card, here) refreshes this screen when open.
  window.addEventListener("protos:inbox", () => { if (!sh.root.hidden) render(); });

  async function render() {
    const my = ++seq;
    const box = el("div", "wk");
    sh.body.replaceChildren(box);
    box.append(el("p", "wk-note", "Loading…"));
    let jobs = [], spent = null, cap = null, pending = [];
    if (T.state.demo) {
      const now = Date.now() / 1000;
      jobs = [{id: "w1", title: "Sony WH-1000XM6", state: "done", address: "w1.theta@home", started: now - 3600, ended: now - 3000},
        {id: "w2", title: "Bose QC Ultra", state: "running", address: "w2.theta@home", started: now - 600, doing: "Reading reviews"}];
      spent = 0.04; cap = 0.25;
    } else {
      try {
        const w = await T.api("/api/workers");
        jobs = w.jobs || []; spent = w.spent_usd; cap = w.cap_usd;
      } catch (e) { jobs = []; }
      pending = await loadPending();
    }
    if (my !== seq || !box.isConnected) return;
    const running = jobs.filter(j => j.state === "running");
    const done = jobs.filter(j => j.state !== "running");
    if (pillEl) pillEl.textContent = running.length + (running.length === 1 ? " running" : " running");
    box.replaceChildren();
    // (1) WAITING FOR YOUR OK
    box.append(el("div", "wk-sec", "Waiting for your OK"));
    if (pending.length) {
      for (const {card, msg} of pending) {
        const c = el("div", "wk-card wk-wait");
        c.append(el("span", "wk-amber"), approvalNode(card, msg));
        box.append(c);
      }
    } else {
      box.append(el("p", "wk-note", "Nothing waiting. When Theta needs your OK — an email, a text, a call — it shows up here."));
    }
    // (2) ACTIVE
    box.append(el("div", "wk-sec", "Active"));
    if (spent != null && cap != null) {
      box.append(el("p", "wk-sub", cap ? `Today: ${(spent * 100).toFixed(1)}¢ used of $${cap}.` : "Workers are off."));
    }
    if (running.length) for (const j of running) box.append(activeCard(j));
    else box.append(el("p", "wk-note", "No workers running right now."));
    // (3) DONE
    box.append(el("div", "wk-sec", "Done"));
    if (done.length) {
      const hist = el("div", "wk-hist");
      for (const j of done.slice(0, 20)) {
        const r = doneRow(j);
        // a worker that was running on the last render and is done now settles gently
        // into the history (fade + drop, check breathes once — A-living.css .wk-just-done)
        if (prevRunning.has(j.id)) r.classList.add("wk-just-done");
        hist.append(r);
      }
      box.append(hist);
    } else box.append(el("p", "wk-note", "No finished workers yet."));
    prevRunning = new Set(running.map(j => j.id));
  }
})();
