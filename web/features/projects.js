/* projects: the menu's "Projects & watches" sheet (server/projects.py, server/watches.py).
 * Watches: what Theta keeps an eye on (news, topics, prices), the last price it read, and Stop.
 * Projects: each research project or product comparison with its goal, its workers and their state, what they filed
 * and the notes. Tap a project to ask Theta about it in the chat. DOM nodes only, never innerHTML. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const style = document.createElement("style");
  style.textContent = `
.pj { display: flex; flex-direction: column; gap: 10px; padding: 4px 16px 40px; max-width: 640px; margin: 0 auto; }
.pj h3 { margin: 14px 4px 2px; font-size: var(--fs-xs); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.pj-card { background: var(--card); border-radius: 18px; padding: 14px 16px; display: flex; flex-direction: column; gap: 6px; }
.pj-card b { font-size: var(--fs-body); }
.pj-sub { color: var(--muted); font-size: var(--fs-sm); }
.pj-row { display: flex; align-items: center; gap: 10px; }
.pj-row .pj-grow { flex: 1; min-width: 0; }
.pj-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--muted); }
.pj-dot.running { background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.pj-dot.done { background: var(--good); }
.pj-dot.failed, .pj-dot.stopped { background: var(--bad-text); }
.pj-list { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; font-size: var(--fs-sm); color: var(--text-2); }
.pj-stop { border: 0; border-radius: 999px; padding: 6px 12px; background: var(--fill); color: var(--text); font: inherit; font-size: var(--fs-sm); }
.pj-ask { align-self: flex-start; border: 0; background: none; color: var(--im-blue, #0a84ff); font: inherit; font-size: var(--fs-sm); padding: 4px 0; }
/* collapsible sections: Watching and Projects start collapsed, Workers starts open; the
   Workspaces hub above them (workspace.js projectsSection) always stays expanded */
.pj-sec-head { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: none;
  padding: 14px 4px 2px; text-align: left; }
.pj-sec-head span { flex: 1; min-width: 0; font-size: var(--fs-xs); letter-spacing: .06em;
  text-transform: uppercase; color: var(--muted); font-weight: 600; }
.pj-sec-head i { font-style: normal; color: var(--muted); font-size: var(--fs-body); }
.pj-sec-body[hidden] { display: none; }
`;
  document.head.append(style);
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const KIND = {news: "News", topic: "Topic", price: "Price"};
  const sh = T.sheet("projects", "Projects & watches", () => render());
  T.menu("Projects & watches", "i-book", "projects");

  async function render() {
    const box = el("div", "pj");
    if (T.workspace && T.workspace.projectsSection) T.workspace.projectsSection(box); // Workspaces section at the top
    let ws = [], ps = [], workers = [];
    if (!T.state.demo) {
      try { ws = (await T.api("/api/watches")).watches || []; } catch (e) { /* none */ }
      try { ps = (await T.api("/api/projects")).projects || []; } catch (e) { /* none */ }
      try { workers = (await T.api("/api/workers")).jobs || []; } catch (e) { /* none */ }
    } else {
      ws = [{id: "a1", kind: "price", subject: "Sony WH-1000XM6", last_price: 348, below: 300}, {id: "b2", kind: "topic", subject: "St. George housing"}];
      ps = [{id: "c3", title: "Compare noise-canceling headphones", kind: "compare", state: "open", goal: "Criteria: noise canceling, comfort, battery. Budget: under $400.",
        jobs: [{title: "Sony WH-1000XM6", state: "done", address: "w1.theta@home"}, {title: "Bose QC Ultra", state: "running", address: "w2.theta@home"}],
        files: [{title: "Sony WH-1000XM6: $348 at Best Buy", author: "w1.theta@home"}], notes: []}];
      workers = [{id: "w1", title: "Sony WH-1000XM6", state: "done", address: "w1.theta@home"},
        {id: "w2", title: "Bose QC Ultra", state: "running", address: "w2.theta@home"}];
    }
    // one collapsible section: a header button + a body that starts hidden (collapsed) or shown
    const section = (title, collapsed, build) => {
      const head = el("button", "pj-sec-head"); head.type = "button";
      head.setAttribute("aria-expanded", String(!collapsed));
      head.append(el("span", null, title), el("i", null, collapsed ? "›" : "⌄"));
      const body = el("div", "pj-sec-body"); body.hidden = collapsed;
      head.addEventListener("click", () => {
        body.hidden = !body.hidden;
        head.setAttribute("aria-expanded", String(!body.hidden));
        head.querySelector("i").textContent = body.hidden ? "›" : "⌄";
      });
      build(body);
      box.append(head, body);
    };
    section("Watching", true, body => {
      if (!ws.length) body.append(el("p", "pj-sub", "Nothing yet. Ask Theta to watch a price, a topic or the news about something."));
      for (const w of ws) {
        const c = el("div", "pj-card"), r = el("div", "pj-row"), t = el("div", "pj-grow");
        t.append(el("b", null, w.subject), el("div", "pj-sub", [KIND[w.kind] || w.kind,
          w.last_price != null ? `$${Number(w.last_price).toFixed(2)} now` : "", w.below ? `tell me under $${w.below}` : "", w.error || ""].filter(Boolean).join(" · ")));
        const stop = el("button", "pj-stop", "Stop"); stop.type = "button";
        stop.addEventListener("click", async () => {
          if (T.state.demo) { T.toast("Demo mode: nothing to stop."); return; }
          try { await T.http("/api/watches?id=" + encodeURIComponent(w.id), {method: "DELETE"}); render(); } catch (e) { T.toast("Couldn't stop it."); }
        });
        r.append(t, stop); c.append(r); body.append(c);
      }
    });
    section("Projects", true, body => {
      if (!ps.length) body.append(el("p", "pj-sub", "Nothing yet. Ask Theta to compare a few products or to start a research project."));
      for (const p of ps) {
        const c = el("div", "pj-card");
        c.append(el("b", null, p.title), el("div", "pj-sub", (p.kind === "compare" ? "Comparison" : "Research") + " · " + (p.state === "done" ? "done" : "open")));
        if (p.goal) c.append(el("div", "pj-sub", p.goal));
        if ((p.jobs || []).length) {
          const l = el("div", "pj-list");
          for (const j of p.jobs) { const r = el("div", "pj-row"), d = el("i", "pj-dot " + j.state); r.append(d, el("span", "pj-grow", `${j.title} · ${j.address}`)); l.append(r); }
          c.append(l);
        }
        if ((p.files || []).length) { const l = el("div", "pj-list"); for (const f of p.files) l.append(el("div", null, `📎 ${f.title} — ${f.author}`)); c.append(l); }
        if ((p.notes || []).length) { const l = el("div", "pj-list"); for (const n of p.notes) l.append(el("div", null, "• " + n.text)); c.append(l); }
        const ask = el("button", "pj-ask", "Ask Theta about it"); ask.type = "button";
        ask.addEventListener("click", () => { T.close(); setTimeout(() => T.send(`Where are we on the project "${p.title}"?`), 300); });
        c.append(ask); body.append(c);
      }
    });
    section("Workers", false, body => {
      if (!workers.length) body.append(el("p", "pj-sub", "No workers yet. Agents start them for long jobs."));
      for (const j of workers.slice(0, 20)) {
        const c = el("div", "pj-card"), r = el("div", "pj-row"), d = el("i", "pj-dot " + j.state);
        r.append(d, el("span", "pj-grow", `${j.title} · ${j.address} · ${j.state}`));
        c.append(r); body.append(c);
      }
    });
    sh.body.replaceChildren(box);
  }
})();
