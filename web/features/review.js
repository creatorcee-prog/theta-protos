/* review: the owner's Dec 2 page review, applied (docs/PAGES.md lists every pick). Loaded last, after the
 * features that build the pages. app.js's reroute() sends old links to each page's new home; this file moves the
 * merged pages' content there with Theta.condense, and handles the two Settings pages that join another page:
 * - Routines & workflows and Call history: sections at the end of the Workers page
 * - Artifacts: a section at the end of Workspaces (the drawer's Artifacts row is gone)
 * - Shop: a section at the end of Spending & travel, which gets the drawer row the Home launcher used to be
 * - Network: a section at the end of Settings > Memory
 * - Settings > Workers and routines: a section on the Settings list; Settings > Usage: inside Data and storage
 * DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T || !T.condense) return;
  const $ = id => document.getElementById(id);
  T.condense("routines", "workers", "Routines");
  T.condense("callhist", "workers", "Calls");
  T.condense("artifacts", "projects", "Artifacts");
  T.condense("shop", "habits", "Shop");
  T.condense("network", "settings:memory", "Your network");

  // a Settings page shown inside another page: the panel element moves; its feature fills it on "settings-page"
  function joinTab(tab, hostTab, hostSheet, title) {
    const panel = $("tab-" + tab); if (!panel) return;
    const target = hostTab ? $("tab-" + hostTab) : $(hostSheet) && $(hostSheet).querySelector(".sheet-body");
    if (!target) return;
    const wrap = T.el("section", "condensed"); wrap.dataset.from = tab;
    if (title) wrap.append(T.el("h3", "sec", title));
    panel.dataset.joined = "1"; panel.hidden = false; panel.classList.add("condensed-body");  // setTab() leaves it shown
    wrap.append(panel);
    const keep = () => { let n = wrap.nextElementSibling; while (n && n.classList.contains("condensed")) n = n.nextElementSibling;
      if (!target.contains(wrap) || n) target.append(wrap); };
    keep(); new MutationObserver(keep).observe(target, {childList: true});
    // the host may have just redrawn itself and dropped the section: put it back before its feature fills it
    // (after a beat: the host page draws itself asynchronously, and a redraw replaces its children)
    const fill = () => setTimeout(() => { keep(); T.emit("settings-page", {page: tab}); }, 60);
    if (hostTab) T.on("settings-page", d => { if (d && d.page === hostTab) fill(); });
    else T.on("open", d => { if (d && (d.sheet === hostSheet || d === hostSheet)) fill(); });
    return fill;
  }
  joinTab("usage", "data", null, "Usage");
  const fillWork = joinTab("agentwork", null, "settings-top", "Workers");
  // the Settings list has no open event of its own here: fill the Workers section when the list shows
  const st = $("settings-top");
  if (st && fillWork) new MutationObserver(() => { if (!st.hidden) fillWork(); }).observe(st, {attributes: true, attributeFilter: ["hidden"]});
})();
