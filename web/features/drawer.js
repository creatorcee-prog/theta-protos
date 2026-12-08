/* drawer: the swipe-right drawer (mobile) / collapsible sidebar (desktop >=1024px) that replaces the bottom
 * tab bar (web/features/tabbar.js, removed with the no-tab-bar shell). Built in JS; index.html is untouched.
 * - Mobile: a #000000 drawer, ~80vw (max 340px), slides in from the left over a translucent scrim that dims the
 *   page. Swipe right from the left edge opens it; tapping the scrim, swiping left on it, or Escape closes it.
 *   The edge swipe only fires on top-level screens: dialogs.js owns the same edge for "back" inside sheets, so
 *   any open sheet/dialog/menu/voice/viewer disables it here (and the drawer never opens over one).
 * - Desktop >=1024px: a persistent left sidebar with the same content; the `=` button collapses it and the
 *   content area (#app) shifts right. Class on <html>: drawer-open (mobile overlay) / sb-open (desktop sidebar).
 * - Header: bold white "Theta", circular dark-glass Search that opens Home and focuses the Home
 *   composer (the pill composer is the search entry point now; no new endpoint). Nav: Home,
 *   Workspaces, Artifacts, Today, Workers, Apps, with the active page in a dark-glass row with a
 *   tiny glowing sky-blue dot. An Agents section (the other agents' chats + New agent, moved off
 *   Home so the opening screen stays clean) sits below the nav.
 * - T.go(page) routes home | chat | workspaces | artifacts | today | workers | apps | settings through the
 *   existing openers (T.agents.open for chat, T.open for sheets/pages), closing any open sheet first via
 *   T.close() the same way the old tab bar did (close, then open on popstate or after 350ms).
 * - T.drawerButton() returns a circular dark-glass `=` button (two-line hamburger, drawn inline: there is no
 *   existing = symbol) that toggles the drawer/sidebar. Other features call it to put the button in their
 *   screen header; Home's topbar and the chat header get one here, by grouping it with the existing left
 *   button so the headers' layout (space-between) does not move.
 * - .topbar-unified is the shared header class for the restyle: same clean height everywhere. Sheet headers
 *   adopt it (and T.drawerButton()) when their owners restyle them; Home and the chat keep their existing
 *   header metrics here so their content does not shift.
 * DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const $ = id => document.getElementById(id);
  const {el, svg} = T;
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const DESK = matchMedia("(min-width: 1024px)");
  const style = document.createElement("style");
  style.textContent = `
/* ---- the drawer / sidebar ---- */
/* spring physics: cubic-bezier(0.22, 1, 0.36, 1) snaps the drawer open/shut; the drag code below
   drives the same transform 1:1 with the finger and hands over to this transition on release */
.drawer-scrim { position: fixed; inset: 0; z-index: 29; background: rgba(0, 0, 0, .45); opacity: 0; pointer-events: none;
  transition: opacity .32s cubic-bezier(0.22, 1, 0.36, 1); }
html.drawer-open .drawer-scrim { opacity: 1; pointer-events: auto; }
#drawer { position: fixed; left: 0; top: 0; bottom: 0; z-index: 30; width: min(80vw, 340px); background: #000;
  border-right: 1px solid rgba(255, 255, 255, .08); display: flex; flex-direction: column;
  padding: calc(var(--sat) + 14px) 14px calc(var(--sab) + 14px) calc(var(--sal) + 14px);
  transform: translateX(-102%); visibility: hidden;
  transition: transform .45s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s .45s; }
html.drawer-open #drawer { transform: none; visibility: visible; transition: transform .45s cubic-bezier(0.22, 1, 0.36, 1); }
.drawer-head { display: flex; align-items: center; justify-content: space-between; padding: 2px 2px 14px; }
.drawer-title { margin: 0; font-size: var(--fs-xl); font-weight: 700; color: var(--text); letter-spacing: .01em; }
.drawer-icon-btn { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; flex: none;
  background: rgba(44, 44, 48, .5); border: 1px solid rgba(255, 255, 255, .1); color: var(--text);
  -webkit-backdrop-filter: blur(16px) saturate(1.4); backdrop-filter: blur(16px) saturate(1.4);
  transition: transform .15s var(--ease), background .2s var(--ease); }
.drawer-icon-btn:active { transform: scale(.92); background: rgba(70, 70, 76, .6); }
.drawer-icon-btn svg { width: 20px; height: 20px; }
.drawer-icon-btn.on { color: var(--accent); border-color: rgba(79, 211, 255, .4); }
.drawer-nav { display: grid; gap: 2px; }
.drawer-scroll { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; padding-right: 2px; }
.drawer-row { display: flex; align-items: center; gap: 13px; min-height: 42px; padding: 5px 12px; width: 100%;
  text-align: left; border-radius: var(--r-m); color: var(--text-2); font-size: var(--fs-body); font-weight: 500;
  transition: background .2s var(--ease), color .2s var(--ease); }
.drawer-row svg { width: 22px; height: 22px; }
.drawer-row:active { transform: scale(.98); }
.drawer-row.on { background: rgba(255, 255, 255, .08); color: var(--text); }
.drawer-row .dot { width: 6px; height: 6px; margin-left: auto; border-radius: 50%; background: var(--accent);
  box-shadow: 0 0 8px 1px var(--accent); opacity: 0; transition: opacity .2s var(--ease); }
.drawer-row.on .dot { opacity: 1; animation: dot-breathe 2.4s ease-in-out infinite; /* shared motion keyframe */ }
.drawer-agents { display: grid; gap: 2px; padding: 0 2px; }
.drawer-agents .ag-chip { width: 100%; min-height: 40px; justify-content: flex-start; }
.drawer-agents .ag-chip .ag-dot { width: 20px; height: 20px; background: radial-gradient(circle at 35% 35%, var(--ag, var(--accent)), transparent 130%), var(--ag, var(--accent)); box-shadow: 0 0 10px color-mix(in srgb, var(--ag, var(--accent)) 55%, transparent); }
.drawer-agents .ag-chip span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drawer-div { height: 1px; background: rgba(255, 255, 255, .08); margin: 14px 2px; flex: none; }
.drawer-sec { padding: 0 2px; }
.drawer-sec-t { margin: 0 12px 6px; font-size: var(--fs-xs); font-weight: 700; letter-spacing: .06em;
  text-transform: uppercase; color: var(--muted); }
.drawer-ws { display: grid; gap: 1px; min-height: 44px; padding: 7px 12px; width: 100%; text-align: left;
  border-radius: var(--r-m); transition: background .2s var(--ease); }
.drawer-ws:active { background: rgba(255, 255, 255, .06); }
.drawer-ws b { font-size: var(--fs-sm); font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drawer-ws small { font-size: var(--fs-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drawer-foot { display: flex; align-items: center; gap: 10px; padding: 12px 2px 0; margin-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, .08); flex: none; background: #000; }
/* the bottom Chat pill, slimmed to the same glass proportions as the rest of the #000000 UI:
   a quiet accent-tinted glass pill, not a solid glowing button */
.drawer-chat { flex: 1; min-height: 44px; border-radius: var(--r-pill); display: flex; align-items: center; justify-content: center;
  gap: 8px; background: rgba(79, 211, 255, .12); color: var(--accent); border: 1px solid rgba(79, 211, 255, .32);
  font-size: var(--fs-body); font-weight: 700;
  transition: transform .15s var(--ease), background .2s var(--ease); }
.drawer-chat:active { transform: scale(.97); background: rgba(79, 211, 255, .2); }
.drawer-chat svg { width: 20px; height: 20px; }
/* ---- the = button (two-line hamburger; there is no existing = symbol) ---- */
.drawer-btn-group { display: flex; gap: 10px; align-items: center; }
.drawer-btn svg { width: 22px; height: 22px; }
/* ---- the unified top bar (shared header for the restyle; sheet headers adopt it) ---- */
.topbar-unified { display: flex; align-items: flex-start; gap: 10px; min-height: calc(var(--sat) + 60px);
  padding: calc(var(--sat) + 8px) calc(var(--sar) + 12px) 12px calc(var(--sal) + 12px); }
.topbar-unified > :last-child { margin-left: auto; }
/* ---- desktop >=1024px: persistent collapsible sidebar, content shifts right ---- */
@media (min-width: 1024px) {
  .drawer-scrim { display: none !important; }
  #app { transition: left .45s cubic-bezier(0.22, 1, 0.36, 1), width .45s cubic-bezier(0.22, 1, 0.36, 1); }
  #drawer { width: 300px; transform: translateX(-102%); visibility: hidden; transition: transform .45s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s .45s; }
  html.sb-open #drawer { transform: none; visibility: visible; transition: transform .45s cubic-bezier(0.22, 1, 0.36, 1); }
  /* the phone column is centred with left:50% + translateX(-50%) (style.css @600px), so a plain
     left:300px would land at 300px minus half the app width (x=-226 at 1100px, orb under the
     drawer): shift the centre point instead, so the column stays centred in the space right of
     the sidebar. Wide two-pane re-lays-out instead: the app starts at the sidebar's edge and
     narrows to fit, with Home squeezed so the chat keeps a usable width. */
  html.sb-open #app { left: calc(50% + 150px); }
  html.wide.sb-open #app { left: 300px; width: min(1120px, calc(100vw - 300px - 48px)); transform: none; }
  html.wide.sb-open #home { width: 400px; }
  html.wide.sb-open #chat { left: 401px; }
}
@media (prefers-reduced-motion: reduce) {
  #drawer, .drawer-scrim, #app, .drawer-row, .drawer-icon-btn, .drawer-chat { transition: none; }
}
`;
  document.head.append(style);

  const NS = "http://www.w3.org/2000/svg";
  const icon = d => { const s = document.createElementNS(NS, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    for (const p of [].concat(d)) { const e = document.createElementNS(NS, "path"); e.setAttribute("d", p); e.setAttribute("fill", "none"); e.setAttribute("stroke", "currentColor");
      e.setAttribute("stroke-width", "1.8"); e.setAttribute("stroke-linecap", "round"); e.setAttribute("stroke-linejoin", "round"); s.append(e); } return s; };
  const NAV = [
    ["home", "Home", ["M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"]],
    ["workspaces", "Workspaces", ["M4 8.5h16v10a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z", "M6 5.5h12", "M8 3h8"]],
    ["shop", "Shop", ["M5 8h14l-1 12H6z", "M9 8V6a3 3 0 0 1 6 0v2"]],
    ["money", "Spending & travel", ["M4 7.5h16v11H4z", "M4 11h16", "M8 15h3"]],
    ["atlas", "Atlas", ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M3.5 12h17", "M12 3c2.6 2.8 2.6 15.2 0 18", "M12 3c-2.6 2.8-2.6 15.2 0 18"]],
    ["library", "Library", ["M5 4h3v16H5z", "M10 4h3v16h-3z", "M15.5 5.2l2.9-.8 3.6 15-2.9.8z"]],
    ["health", "Health", ["M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z", "M8 12h2l1-2 2 4 1-2h2"]],
    ["vantage", "Vantage", ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z", "M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"]],
    ["today", "Today", ["M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1z", "M4 10.5h16", "M8.5 4v4", "M15.5 4v4", "M9 14.5l2 2 4-4"]],
    ["workers", "Workers", ["M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M5 20c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5"]],
    ["live", "Watch PC", ["M3.5 5.5h17v11h-17z", "M9 20h6", "M12 16.5V20"]],
    ["apps", "Apps", ["M7 4.5l2.5 2.5L7 9.5 4.5 7z", "M17 4l3 5h-6z", "M7 14a2.8 2.8 0 1 1 0 5.6A2.8 2.8 0 0 1 7 14z", "M14.2 14.2h5.6v5.6h-5.6z"]],
  ];
  const CHAT_ICON = ["M12 4c4.4 0 8 2.9 8 6.6s-3.6 6.6-8 6.6c-.9 0-1.8-.1-2.6-.3L5 19l1.1-3.4C4.8 14.4 4 12.6 4 10.6 4 6.9 7.6 4 12 4z"];
  const SHEET_OF = {workspaces: "projects", artifacts: "artifacts", today: "calendar", workers: "workers", live: "live", apps: "apps", money: "habits", shop: "shop", atlas: "atlas", vantage: "vantage", library: "library", health: "health", settings: "settings-top"};

  // ---- build ---------------------------------------------------------------
  const scrim = el("div", "drawer-scrim"); scrim.setAttribute("aria-hidden", "true");
  const drawer = el("nav", null); drawer.id = "drawer"; drawer.setAttribute("aria-label", "Menu"); drawer.inert = true;
  const head = el("div", "drawer-head");
  head.append(el("h2", "drawer-title", "Theta"));
  const searchBtn = el("button", "drawer-icon-btn"); searchBtn.type = "button"; searchBtn.setAttribute("aria-label", "Search");
  searchBtn.append(svg("i-search"));
  head.append(searchBtn);
  drawer.append(head);
  const nav = el("div", "drawer-nav");
  const rows = {};
  for (const [id, label, d] of NAV) {
    const b = el("button", "drawer-row"); b.type = "button"; b.dataset.page = id;
    b.append(icon(d), document.createTextNode(label));
    const dot = el("span", "dot"); dot.setAttribute("aria-hidden", "true"); b.append(dot);
    b.setAttribute("aria-label", label);
    b.addEventListener("click", () => navigate(id));
    nav.append(b); rows[id] = b;
  }
  const scroll = el("div", "drawer-scroll");
  scroll.append(nav);
  // ---- Agents: the other agents' chats + New agent, moved off Home so the opening screen stays
  // clean (agents.js still renders its Home row, but home.js hides it — this is the live list now).
  const agSec = el("div", "drawer-sec"); agSec.style.marginTop = "12px";
  agSec.append(el("p", "drawer-sec-t", "Agents"));
  const agList = el("div", "drawer-agents"); agSec.append(agList);
  scroll.append(agSec);
  function renderAgents() {
    agList.replaceChildren();
    const list = (T.agents.list() || []).filter(a => a.id !== "theta"), cur = T.agents.current();
    for (const a of list) {
      const b = el("button", "ag-chip" + (a.id === cur ? " on" : "")); b.type = "button";
      b.style.setProperty("--ag", a.color || "var(--accent)");
      const n = (T.state.unreadBy || {})[a.id] || 0;
      b.append(el("span", "ag-dot"), el("span", null, a.name));
      if (n) b.append(el("span", "ag-badge", String(Math.min(n, 99))));
      b.setAttribute("aria-label", `Open chat with ${a.name}` + (n ? `, ${n} new` : ""));
      b.addEventListener("click", () => navigate("chat").then(() => T.agents.open(a.id)));
      agList.append(b);
    }
    const nb = el("button", "ag-chip ag-new"); nb.type = "button";
    nb.append(el("span", "ag-dot"), el("span", null, list.length ? "New" : "New agent"));
    nb.setAttribute("aria-label", "Make a new agent");
    nb.addEventListener("click", () => {
      closeDrawer();
      if (T.agents.new) T.agents.new();
      else document.querySelector(".ag-row .ag-new")?.click(); // the hidden Home row's button
    });
    agList.append(nb);
  }
  renderAgents();
  T.on("agents", () => renderAgents());
  addEventListener("protos:inbox", () => renderAgents());
  scroll.append(el("div", "drawer-div"));
  const sec = el("div", "drawer-sec");
  sec.append(el("p", "drawer-sec-t", "Recent Workspaces"));
  const wsList = el("div", null); sec.append(wsList);
  scroll.append(sec);
  drawer.append(scroll);
  const foot = el("div", "drawer-foot");
  const chatBtn = el("button", "drawer-chat"); chatBtn.type = "button";
  chatBtn.append(icon(CHAT_ICON), document.createTextNode("Chat"));
  chatBtn.addEventListener("click", () => navigate("chat"));
  const gearBtn = el("button", "drawer-icon-btn"); gearBtn.type = "button"; gearBtn.setAttribute("aria-label", "Settings");
  gearBtn.append(svg("i-gear"));
  gearBtn.addEventListener("click", () => navigate("settings"));
  foot.append(chatBtn, gearBtn);
  drawer.append(foot);
  document.body.append(scrim, drawer);

  // ---- open / close ----------------------------------------------------------
  const menuBtns = new Set();
  let lastFocus = null;
  const isOpen = () => document.documentElement.classList.contains("drawer-open") ||
    (DESK.matches && document.documentElement.classList.contains("sb-open"));
  function setOpen(open) {
    const html = document.documentElement;
    if (DESK.matches) {
      html.classList.toggle("sb-open", open);
      html.classList.remove("drawer-open");
    } else {
      html.classList.toggle("drawer-open", open);
      html.classList.remove("sb-open");
    }
    drawer.inert = !open;
    const app = $("app"); if (app) app.inert = open && !DESK.matches; // the page behind the overlay is not tappable
    for (const b of menuBtns) b.setAttribute("aria-expanded", String(open));
    if (open) {
      lastFocus = document.activeElement;
      loadRecent();
      const first = nav.querySelector(".drawer-row.on") || nav.querySelector(".drawer-row");
      if (first && !DESK.matches) first.focus({preventScroll: true});
    } else if (lastFocus && lastFocus.isConnected) {
      try { lastFocus.focus({preventScroll: true}); } catch (err) {}
      lastFocus = null;
    }
    mark();
  }
  function openDrawer() { if (!isOpen()) setOpen(true); }
  function closeDrawer() { if (isOpen()) setOpen(false); }
  function toggleDrawer() { setOpen(!isOpen()); }
  scrim.addEventListener("click", closeDrawer);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && isOpen() && !overlayOpen()) { e.preventDefault(); closeDrawer(); }
  });

  // desktop: the sidebar starts open (and usable: not inert); crossing the breakpoint closes the mobile overlay
  if (DESK.matches) { document.documentElement.classList.add("sb-open"); drawer.inert = false; }
  DESK.addEventListener("change", () => {
    if (DESK.matches) { document.documentElement.classList.add("sb-open"); document.documentElement.classList.remove("drawer-open"); }
    else { document.documentElement.classList.remove("sb-open"); }
    drawer.inert = !isOpen();
    const app = $("app"); if (app) app.inert = isOpen() && !DESK.matches;
  });

  // ---- the = button ------------------------------------------------------------
  function drawerButton() {
    const b = el("button", "round drawer-btn"); b.type = "button";
    b.setAttribute("aria-label", "Menu"); b.setAttribute("aria-expanded", String(isOpen()));
    b.append(icon(["M5 9h14", "M5 15h14"]));
    b.addEventListener("click", toggleDrawer);
    menuBtns.add(b);
    return b;
  }
  T.drawerButton = drawerButton;
  T.drawer = {open: openDrawer, close: closeDrawer, toggle: toggleDrawer, refresh: loadRecent};
  // Home's topbar and the chat header: the = button goes first in each, on its own in a group
  // (the old left buttons it grouped with — #home-me, #chat-back — are gone; the top bars are
  // symmetrical now, = left and + right on Home, = / Theta / ... in chat). Sheet headers get
  // theirs from their owners via T.drawerButton().
  (function injectButtons() {
    const homeBar = document.querySelector("#home .topbar");
    if (homeBar && !homeBar.querySelector(".drawer-btn-group")) {
      const g = el("div", "drawer-btn-group"); g.append(drawerButton()); homeBar.prepend(g);
    }
    const chatHead = document.querySelector("#chat .chat-head");
    if (chatHead && !chatHead.querySelector(".drawer-btn-group")) {
      const g = el("div", "drawer-btn-group"); g.append(drawerButton()); chatHead.prepend(g);
    }
  })();

  // ---- search: Home's composer (the old #home-search input is hidden since the shell refactor;
  // the pill composer is the search entry point now: focus it so the user can type right away)
  searchBtn.addEventListener("click", () => {
    if (T.openSearch) { closeDrawer(); T.openSearch(); return; }
    navigate("home").then(() => {
      const s = $("home-text");
      if (s) { s.focus({preventScroll: true}); try { s.setSelectionRange(s.value.length, s.value.length); } catch (err) {} }
    });
  });

  // ---- recent Workspaces -------------------------------------------------------
  // the same GET /api/workspaces list projects.js reads (server/workspaces.py). Demo mode has no demo
  // fetch for it, so it uses the same one demo workspace projects.js hardcodes there.
  let wsCache = null, wsSeq = 0;
  const fmtRel = ts => {
    const t = Number(ts) || 0, ms = t > 1e12 ? t : t * 1000, s = Math.max(0, (Date.now() - ms) / 1000);
    if (!t) return "";
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 86400 * 7) return Math.floor(s / 86400) + "d ago";
    return new Date(ms).toLocaleDateString([], {month: "short", day: "numeric"});
  };
  function renderRecent(list) {
    wsList.replaceChildren();
    if (!list.length) { wsList.append(el("p", "fine", "No workspaces yet.")); return; }
    for (const w of list) {
      const b = el("button", "drawer-ws"); b.type = "button";
      const counts = w.counts || {};
      const n = k => typeof counts[k] === "number" ? counts[k] : (Array.isArray(w[k]) ? w[k].length : 0);
      const plural = (c, one, many) => c + " " + (c === 1 ? one : many);
      const meta = [plural(n("files"), "file", "files"), plural(n("artifacts"), "artifact", "artifacts")].join(" · ") + (w.updated_at ? " · " + fmtRel(w.updated_at) : "");
      b.append(el("b", null, w.name || "Untitled"), el("small", null, meta));
      b.addEventListener("click", () => openWorkspace(w.id));
      wsList.append(b);
    }
  }
  async function loadRecent() {
    const my = ++wsSeq;
    if (wsCache) renderRecent(wsCache);
    let list;
    if (T.state.demo) {
      list = [{id: "demo", name: "Job hunt", counts: {files: 2, artifacts: 1, threads: 1}, updated_at: Date.now() / 1000 - 300}];
    } else {
      try { list = (await T.api("/api/workspaces")).workspaces || []; }
      catch (e) { if (!wsCache) list = []; else return; }
    }
    if (my !== wsSeq) return;
    wsCache = list.slice(0, 6);
    renderRecent(wsCache);
  }
  function openWorkspace(id) {
    if (!T.workspace) { T.toast("Couldn't open that workspace."); return; }
    closeDrawer();
    // same shape as projects.js openWorkspace: close the sheet first, then open on the next beat
    if (document.querySelector(".sheet:not([hidden])")) { T.close(); setTimeout(() => T.workspace.open(id), 300); }
    else T.workspace.open(id);
  }

  // ---- routing -----------------------------------------------------------------
  const sheetVisible = id => { const e = $(id); return !!e && !e.hidden && e.offsetParent !== null; };
  function currentPage() {
    if (sheetVisible("workspace")) return "workspaces"; // the Workspace screen keeps Workspaces active
    if (sheetVisible("projects")) {
      const sel = document.querySelector('#projects [role="tab"][aria-selected="true"]');
      return sel && sel.textContent.trim() === "Artifacts" ? "artifacts" : "workspaces";
    }
    if (sheetVisible("habits")) return "money";
    if (sheetVisible("shop")) return "shop";
    if (sheetVisible("atlas")) return "atlas";
    if (sheetVisible("vantage")) return "vantage";
    if (sheetVisible("library")) return "library";
    if (sheetVisible("health")) return "health";
    if (sheetVisible("workers")) return "workers";
    if (sheetVisible("apps")) return "apps";
    if (sheetVisible("settings-top")) return "settings";
    if (sheetVisible("calendar")) return "today";
    if (sheetVisible("settings")) return "settings"; // the old Settings sheet (tabs are internal navigation)
    return ($("chat") && !$("chat").hidden) ? "chat" : "home";
  }
  function mark() {
    const cur = currentPage();
    for (const [id, b] of Object.entries(rows)) {
      const on = b.dataset.page === cur;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    }
    gearBtn.classList.toggle("on", cur === "settings");
  }
  // the Projects sheet keeps its tab in module-private state (projects.js); its segmented control is the
  // only way to switch it, so click the tab button. A no-op when it is already selected.
  function selectProjectsTab(label) {
    const b = [...document.querySelectorAll('#projects [role="tab"]')].find(x => x.textContent.trim() === label);
    if (b && b.getAttribute("aria-selected") !== "true") b.click();
  }
  function openTarget(page) {
    if (page === "home") { // always cleanly reveal Home (close open sheets or pop chat on mobile)
      const openSheets = document.querySelectorAll(".sheet.full:not([hidden])");
      if (openSheets.length) {
        if (history.state && history.state.sheet) history.replaceState({v: "home"}, "", location.href);
        openSheets.forEach(s => { s.hidden = true; });
      }
      if (!DESK.matches && $("chat") && !$("chat").hidden && history.state && history.state.v === "chat") history.back();
    }
    else if (page === "chat") T.agents.open("theta"); // always the Primary Chat (a no-op when already there)
    else if (page === "workspaces") { T.open("projects"); selectProjectsTab("Workspaces"); }
    else if (page === "money") T.open("habits");
    else if (page === "shop") T.open("shop");
    else if (page === "atlas") T.open("atlas");
    else if (page === "vantage") T.open("vantage");
    else if (page === "library") T.open("library");
    else if (page === "health") T.open("health");
    else if (page === "today") T.open("calendar");
    else if (page === "workers") T.open("workers");
    else if (page === "apps") T.open("apps");
    else if (page === "settings") T.open("settings-top");
  }
  function navigate(page) {
    closeDrawer();
    // "chat" means the Primary Chat (Theta): tapping it while another agent's chat is showing must still switch
    if (page === currentPage() && !(page === "chat" && T.agents.current() !== "theta")) return Promise.resolve();
    // closing a sheet goes back in the app's history, which lands a moment later: the next screen opens
    // after it (opened at once, the "back" undid it). Same shape as the old tab bar's navigate().
    const openSheet = [...document.querySelectorAll(".sheet:not([hidden])")].find(s => s.offsetParent !== null);
    if (openSheet && openSheet.id !== SHEET_OF[page]) {
      T.close();
      return new Promise(res => {
        let done = false;
        const next = () => { if (done) return; done = true; removeEventListener("popstate", next); setTimeout(() => { openTarget(page); res(); }, 30); };
        addEventListener("popstate", next); setTimeout(next, 350);
      });
    }
    openTarget(page);
    return Promise.resolve();
  }
  T.go = navigate;

  // ---- spring-physics drag ---------------------------------------------------------
  // The drawer tracks the finger 1:1: an edge swipe-in on top-level screens, a swipe-left to
  // close. cubic-bezier(0.22, 1, 0.36, 1) snaps it open/shut on release (velocity-based: a fast
  // fling opens/closes it even short of halfway, a slow drag needs past halfway); dragging past
  // the end meets resistance, and the scrim's dim follows the drag progress. Mid-screen swipes
  // never open it (the edge strip only), and reduced motion skips the tracking for a plain flick.
  // dialogs.js already uses a left-edge swipe for "back" inside full-screen sheets; this one only
  // fires on top-level screens, never when any overlay is open. (dialogs.js also owns the edge
  // swipe while a sheet is open, so the two never compete for the same gesture.)
  const dragW = () => drawer.getBoundingClientRect().width || Math.min(innerWidth * 0.8, 340);
  // x: px of drawer visible (0..W, with resistance past the ends); the scrim dims with progress
  function paintDrag(x, W) {
    const p = Math.max(0, Math.min(1, x / W));
    drawer.style.transition = "none"; drawer.style.visibility = "visible";
    drawer.style.transform = `translateX(${(-W + x).toFixed(1)}px)`;
    scrim.style.transition = "none"; scrim.style.opacity = (p * 0.45).toFixed(3); scrim.style.pointerEvents = "auto";
  }
  // hand the dragged position over to the class transition: restore the CSS transition first,
  // then clear the inline transform on the next frame so it springs from where the finger left it
  function settleDrag(open) {
    drawer.style.transition = ""; scrim.style.transition = "";
    setOpen(open);
    requestAnimationFrame(() => {
      drawer.style.transform = ""; drawer.style.visibility = "";
      scrim.style.opacity = ""; scrim.style.pointerEvents = "";
    });
  }
  const resist = (x, W) => x <= W ? x : W + (x - W) * 0.25;
  const overlayOpen = () => [...document.querySelectorAll("#settings, .sheet, #fxpick, #viewer, #voice, #menu, #attach, #gifs, .scrim")]
    .some(s => !s.hidden && s.offsetParent !== null && getComputedStyle(s).display !== "none");
  const scrollsSideways = el => { for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 4) { const ox = getComputedStyle(n).overflowX; if (ox === "auto" || ox === "scroll") return true; } } return false; };
  let sw = null;
  document.addEventListener("touchstart", e => {
    sw = null;
    if (e.touches.length !== 1 || DESK.matches || document.documentElement.classList.contains("kb")) return;
    const t = e.touches[0], tg = e.target;
    if (t.clientX >= 24) return; // the edge strip only
    if (overlayOpen() || isOpen()) return; // dialogs.js owns the edge while a sheet is open
    if (tg.closest && tg.closest("input, textarea, select, [contenteditable], .media-view, canvas.no-swipe")) return;
    if (scrollsSideways(tg)) return;
    sw = {x: t.clientX, y: t.clientY, t: performance.now(), on: false, W: dragW(), lx: 0, lt: 0};
  }, {passive: true});
  document.addEventListener("touchmove", e => {
    if (!sw) return;
    const t = e.touches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
    if (!sw.on) {
      if (dx > 10 && dx > Math.abs(dy) * 1.3) sw.on = true;
      else if (Math.abs(dy) > 12 || dx < -8) { sw = null; return; } // a scroll (or a left swipe): not ours
      else return;
    }
    if (!RM.matches) paintDrag(resist(Math.max(0, dx), sw.W), sw.W);
    sw.lx = dx; sw.lt = performance.now();
  }, {passive: true});
  document.addEventListener("touchend", e => {
    if (!sw) return;
    const t = e.changedTouches[0], dx = t.clientX - sw.x, dy = Math.abs(t.clientY - sw.y), dt = performance.now() - sw.t;
    const vel = sw.lt ? (dx - sw.lx) / Math.max(1, performance.now() - sw.lt) : 0; // px per ms, last segment
    const was = sw.on, W = sw.W; sw = null;
    if (!was) { // reduced motion (no tracking), or the flick never moved enough to engage
      if (dt < 700 && dx > 70 && dx > dy * 1.6) openDrawer();
      return;
    }
    if (vel > 0.35 || dx > W * 0.5) settleDrag(true); // a fast fling opens it short of halfway
    else settleDrag(false); // otherwise it springs shut from where the finger left it
  }, {passive: true});
  // a cancelled touch (call, alert, system gesture) settles where the finger left it, never stuck mid-drag
  document.addEventListener("touchcancel", () => { if (sw && sw.on) { sw = null; settleDrag(false); } else sw = null; }, {passive: true});
  // swipe left on the drawer or its scrim closes it (a tap on the scrim already does)
  let cw = null;
  const closeSwipeStart = e => {
    cw = null;
    if (e.touches.length !== 1 || DESK.matches || !isOpen()) return;
    const t = e.touches[0];
    cw = {x: t.clientX, y: t.clientY, t: performance.now(), on: false, W: dragW(), lx: 0, lt: 0};
  };
  const closeSwipeMove = e => {
    if (!cw) return;
    const t = e.touches[0], dx = t.clientX - cw.x, dy = t.clientY - cw.y;
    if (!cw.on) {
      if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.3) cw.on = true;
      else if (Math.abs(dy) > 12 || dx > 8) { cw = null; return; } // a scroll (or a right swipe): not ours
      else return;
    }
    // visible width shrinks with the leftward drag; past fully shut it resists instead of following
    const x = dx <= -cw.W ? (dx + cw.W) * 0.25 : cw.W + dx;
    if (!RM.matches) paintDrag(Math.max(-cw.W * 0.2, x), cw.W);
    cw.lx = dx; cw.lt = performance.now();
  };
  const closeSwipeEnd = e => {
    if (!cw) return;
    const t = e.changedTouches[0], dx = t.clientX - cw.x, dy = Math.abs(t.clientY - cw.y), dt = performance.now() - cw.t;
    const vel = cw.lt ? (dx - cw.lx) / Math.max(1, performance.now() - cw.lt) : 0;
    const was = cw.on, W = cw.W; cw = null;
    if (!was) {
      if (dt < 700 && dx < -70 && Math.abs(dx) > dy * 1.6) closeDrawer();
      return;
    }
    if (vel < -0.35 || dx < -W * 0.5) settleDrag(false);
    else settleDrag(true); // a short drag springs back open
  };
  drawer.addEventListener("touchstart", closeSwipeStart, {passive: true});
  drawer.addEventListener("touchmove", closeSwipeMove, {passive: true});
  drawer.addEventListener("touchend", closeSwipeEnd, {passive: true});
  drawer.addEventListener("touchcancel", () => { if (cw && cw.on) { cw = null; settleDrag(true); } else cw = null; }, {passive: true});
  scrim.addEventListener("touchstart", closeSwipeStart, {passive: true});
  scrim.addEventListener("touchmove", closeSwipeMove, {passive: true});
  scrim.addEventListener("touchend", closeSwipeEnd, {passive: true});
  scrim.addEventListener("touchcancel", () => { if (cw && cw.on) { cw = null; settleDrag(true); } else cw = null; }, {passive: true});

  // ---- keep the highlight current ------------------------------------------------
  T.on("view", () => setTimeout(mark, 30));
  addEventListener("popstate", () => setTimeout(mark, 30));
  addEventListener("resize", () => mark());
  const watch = new MutationObserver(() => mark());
  const observeIds = () => {
    for (const id of ["home", "chat", "projects", "artifacts", "workers", "apps", "settings-top", "calendar", "settings", "workspace", "tab-connections", "tab-agentwork"]) {
      const v = $(id);
      if (v && !v._drawerWatched) { v._drawerWatched = true; watch.observe(v, {attributes: true, attributeFilter: ["hidden"]}); }
    }
    const p = $("projects"); // the Projects segmented control changes aria-selected on tab taps
    if (p && !p._drawerTabWatched) { p._drawerTabWatched = true; watch.observe(p, {attributes: true, subtree: true, attributeFilter: ["aria-selected"]}); }
  };
  observeIds();
  setTimeout(observeIds, 1500); // sheets made later (projects, calendar, workspace) are watched once they exist
  requestAnimationFrame(() => mark());
})();
