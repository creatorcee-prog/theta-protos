/* appuse: how you use the app (server/appuse.py). Counts which page opens (a sheet's id, a Settings page as
 * "settings:<page>", Home and the chat) and Theta's suggestions shown and taken, and sends the counts in small
 * batches. Never what you type or what a page shows. Settings > Data and storage shows the last 7 days, with a
 * switch to turn it off (which also forgets what was counted). Nothing is sent in demo mode.
 * DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const $ = id => document.getElementById(id), el = T.el;
  let queue = [], timer = 0, lastOpen = "", lastAt = 0;
  const add = (k, w) => {
    w = String(w || "").toLowerCase(); if (!/^[a-z0-9][a-z0-9:-]{0,39}$/.test(w)) return;
    if (k === "open") { const now = Date.now(); if (w === lastOpen && now - lastAt < 1500) return; lastOpen = w; lastAt = now; }
    queue.push({k, w}); if (!timer) timer = setTimeout(flush, 20000);
  };
  function flush() {
    clearTimeout(timer); timer = 0;
    if (!queue.length || T.state.demo) { queue = []; return; }
    const events = queue; queue = [];
    T.post("/api/appuse", {events}).catch(() => {});
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });

  // pages: a sheet that comes into view, a Settings page, Home and the chat
  const app = $("app");
  if (app) new MutationObserver(ms => {
    for (const m of ms) {
      const e = m.target;
      if (m.attributeName === "hidden" && e.classList && e.classList.contains("sheet") && !e.hidden && e.id && e.id !== "settings") add("open", e.id);
    }
  }).observe(app, {attributes: true, attributeFilter: ["hidden"], subtree: true});
  T.on("settings-page", d => { if (d && d.page && d.page !== "root") add("open", "settings:" + d.page); });
  T.on("view", d => { if (d && d.to) add("open", d.to); });

  // Theta's suggested next message: shown when it fills the box, taken when it's sent as is
  const form = $("composer");
  if (form) {
    let was = false;
    new MutationObserver(() => { const now = form.classList.contains("has-suggest"); if (now && !was) add("shown", "suggestion"); was = now; })
      .observe(form, {attributes: true, attributeFilter: ["class"]});
  }
  T.on("suggest-sent", () => add("tap", "suggestion"));

  // Settings > Data and storage: the last 7 days
  const box = el("div", "condensed au");
  const css = document.createElement("style");
  css.textContent = `
.au-list { display: grid; gap: 2px; margin: 6px 0 2px; }
.au-row { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; border-top: 1px solid rgba(255,255,255,.06); font-size: var(--fs-sm); }
.au-row:first-child { border-top: 0; }
.au-row span { color: var(--muted); flex: none; }
.au-row > div { flex: 1; min-width: 0; }
.au-bar { height: 4px; border-radius: 2px; background: var(--accent); opacity: .7; margin-top: 3px; }
`;
  document.head.append(css);
  const NAMES = {home: "Home", chat: "Chat", projects: "Workspaces", workspace: "A workspace", calendar: "Today", workers: "Workers", apps: "Apps",
    habits: "Spending & travel", "settings-top": "Settings", live: "Theta's screen", "agent-edit": "Agent sheet", "ws-artifact": "An artifact",
    appconn: "App detail"};
  const nameOf = id => NAMES[id] || (id.startsWith("settings:") ? "Settings › " + id.slice(9).replace(/^\w/, c => c.toUpperCase()) : id);
  async function paint() {
    let w;
    if (T.state.demo) w = {on: true, days: 7, opens: [["home", 41], ["chat", 37], ["workers", 9], ["calendar", 6], ["settings-top", 3], ["habits", 1]],
      suggestions: {shown: 52, tapped: 14}, dislikes: {n: 3, reasons: [["too long", 2], ["no reason given", 1]]}};
    else { try { w = await T.api("/api/appuse"); } catch (e) { return; } }
    const g = el("div", "group"), max = Math.max(1, ...w.opens.map(x => x[1]));
    const sw = el("div", "row-set"), txt = el("div", "txt");
    txt.append(el("b", null, "Count how I use Theta"), el("span", null, "Which pages you open and how often you take a suggestion, kept on your server for 60 days. Never what you type. Off forgets it."));
    const lab = el("label", "switch"), inp = el("input"); inp.type = "checkbox"; inp.setAttribute("switch", ""); inp.checked = !!w.on; inp.setAttribute("aria-label", "Count how I use Theta");
    lab.append(inp, el("i")); sw.append(txt, lab); g.append(sw);
    inp.addEventListener("change", async () => { if (T.state.demo) { T.toast("Demo mode: nothing is counted."); return; }
      try { await T.post("/api/appuse/settings", {on: inp.checked}); paint(); } catch (e) { inp.checked = !inp.checked; } });
    if (w.on) {
      const list = el("div", "au-list");
      if (!w.opens.length) list.append(el("p", "fine", "Nothing counted yet this week."));
      for (const [id, n] of w.opens.slice(0, 8)) {
        const r = el("div", "au-row"), l = el("div"); l.append(el("b", null, nameOf(id)));
        const bar = el("div", "au-bar"); bar.style.width = Math.round(100 * n / max) + "%"; l.append(bar);
        r.append(l, el("span", null, n + (n === 1 ? " time" : " times"))); list.append(r);
      }
      const s = w.suggestions || {}, pct = s.shown ? Math.round(100 * s.tapped / s.shown) : null;
      const extra = el("div", "au-list");
      const row = (a, b) => { const r = el("div", "au-row"); r.append(el("b", null, a), el("span", null, b)); extra.append(r); };
      row("Suggestions taken", s.shown ? `${s.tapped} of ${s.shown} (${pct}%)` : "none shown yet");
      const d = w.dislikes || {n: 0, reasons: []};
      row("Replies you disliked", d.n ? `${d.n}: ${d.reasons.slice(0, 3).map(([r, n]) => `${r}${n > 1 ? " ×" + n : ""}`).join(", ")}` : "none");
      g.append(list, extra);
    }
    box.replaceChildren(el("h3", "sec", "How you use Theta, last 7 days"), g);
  }
  // the Data and storage page redraws itself: keep this section at its end, and fill it when the page opens
  const keep = () => { const host = $("tab-data"); if (host && (!host.contains(box) || box.nextElementSibling && !box.nextElementSibling.classList.contains("condensed"))) host.append(box); };
  const host = $("tab-data"); if (host) new MutationObserver(keep).observe(host, {childList: true});
  T.on("settings-page", d => { if (d && d.page === "data") setTimeout(() => { keep(); paint(); }, 120); });
})();
