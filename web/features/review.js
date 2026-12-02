/* review: the owner's Dec 2 page review, applied (docs/PAGES.md lists every pick). Loaded last, after the
 * features that build the pages. app.js's reroute() sends old links to each page's new home; this file moves the
 * merged pages' content there with Theta.condense, and handles the two Settings pages that join another page:
 * - Routines & workflows and Call history: sections at the end of the Workers page
 * - Artifacts: a section at the end of Workspaces (the drawer's Artifacts row is gone)
 * - Shop: a section at the end of Spending & travel, which gets the drawer row the Home launcher used to be
 * - Network: a section at the end of Settings > Memory
 * - Settings > Workers and routines: a section on the Settings list; Settings > Usage: inside Data and storage
 * - Workspaces: the list page is the one hub (a workspace's title opens it); Watching is a section on Workers
 * - App detail: opens under its row in Apps (appconnect.js)
 * - Privacy and security: Location joins Places, Sign-in joins Profile, approvals stay as "Approval gates"
 * DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T || !T.condense) return;
  const $ = id => document.getElementById(id);
  T.condense("routines", "workers", "Routines");
  T.condense("callhist", "workers", "Calls");
  T.condense("artifacts", "projects", "Artifacts");
  // Shop is its own page again (Dec 2: the storefront and cart, web/features/store.js); Spending & travel links to it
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

  // a section a feature fills on its own (fill(el)), at the end of a sheet, put back after the host redraws
  function section(hostSheet, title, fill) {
    const target = $(hostSheet) && $(hostSheet).querySelector(".sheet-body"); if (!target) return;
    const wrap = T.el("div", "condensed"), box = T.el("div", "condensed-body");
    wrap.append(T.el("h3", "sec", title), box);
    const keep = () => { let n = wrap.nextElementSibling; while (n && n.classList.contains("condensed")) n = n.nextElementSibling;
      if (!target.contains(wrap) || n) target.append(wrap); };
    keep(); new MutationObserver(keep).observe(target, {childList: true});
    const sh = $(hostSheet);
    new MutationObserver(() => { if (!sh.hidden) { keep(); fill(box); } }).observe(sh, {attributes: true, attributeFilter: ["hidden"]});
  }
  // Watching (what Theta keeps an eye on) left the Workspaces page for Workers: it's background work
  if (window.ThetaWatching) section("workers", "Watching", box => window.ThetaWatching(box));

  // Privacy and security is split up: location joins Places, sign-in and Face ID join Profile, and what's left
  // (approvals) is the Approval gates page the Settings list opens
  function moveSec(fromTab, heading, toTab) {
    const from = $("tab-" + fromTab), to = $("tab-" + toTab); if (!from || !to) return;
    const h = [...from.querySelectorAll(":scope > h3.sec")].find(x => x.textContent.trim() === heading); if (!h) return;
    const g = h.nextElementSibling, wrap = T.el("div", "condensed moved"); wrap.append(h); if (g && !g.matches("h3")) wrap.append(g);
    // these pages redraw themselves (replaceChildren), so the moved section is put back each time
    const keep = () => { if (!to.contains(wrap) || wrap.nextElementSibling) to.append(wrap); };
    keep(); new MutationObserver(keep).observe(to, {childList: true});
  }
  // The old Settings > Apps page is gone, but it also held each app's own settings (Contacts, Bank accounts, Web browsing,
  // Calendar, Phone calls, Theta's browser): those sections move to the end of the Apps page
  {
    const from = $("tab-connections"), host = $("apps") && $("apps").querySelector(".sheet-body");
    if (from && host) {
      const wrap = T.el("div", "condensed app-settings");
      for (const h of [...from.querySelectorAll(":scope > h3.sec")]) { const g = h.nextElementSibling; wrap.append(h); if (g && !g.matches("h3")) wrap.append(g); }
      if (wrap.childElementCount) {
        const keep = () => { if (!host.contains(wrap) || wrap.nextElementSibling) host.append(wrap); };
        keep(); new MutationObserver(keep).observe(host, {childList: true});
        // their features filled them when the old Settings > Apps opened: now when the Apps page does
        const ap = $("apps");
        new MutationObserver(() => { if (!ap.hidden) T.emit("settings-page", {page: "connections"}); }).observe(ap, {attributes: true, attributeFilter: ["hidden"]});
      }
    }
  }
  // a page the menu opens gets the menu button in its header, like Settings, Workers and Apps (not an X)
  for (const id of ["habits"]) {
    const x = $(id) && $(id).querySelector(".sheet-head > .round");
    if (x && T.drawerButton) { const b = T.drawerButton(); if (b) x.replaceWith(b); }
  }
  moveSec("security", "Location", "places");
  moveSec("security", "Sign-in", "profile");
  const fillWork = joinTab("agentwork", null, "settings-top", "Workers");
  // the Settings list has no open event of its own here: fill the Workers section when the list shows
  const st = $("settings-top");
  if (st && fillWork) new MutationObserver(() => { if (!st.hidden) fillWork(); }).observe(st, {attributes: true, attributeFilter: ["hidden"]});
})();
