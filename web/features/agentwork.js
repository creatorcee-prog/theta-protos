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

  T.on("settings-page", d => { if (d && d.page === "agentwork") { view = {name: "list"}; render(); } });
})();
