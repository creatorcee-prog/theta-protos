/* tabbar: the tab bar at the bottom (like the Claude app): Home, Chat, Projects (projects and watches), Today (the
 * calendar) and Apps (connections).
 * - One bar under Home's search, one under the chat's message box (so their measured heights leave room for it), and
 *   one floating above the Projects, Today and Apps screens, so the bar stays put on every tab.
 * - Switching: the highlight slides to the tab you tapped (stretching a little as it goes), then the screen cross-
 *   fades to the new one in place (the View Transitions API where there is one; a fade-in otherwise). Nothing moves
 *   with Reduce Motion.
 * - Swipe left or right to change tabs; on Home, swipe right for Settings (and left to come back).
 * - It hides while the keyboard is up. Home's old grid button (Apps) goes, since Apps is a tab.
 * DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const $ = id => document.getElementById(id);
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const style = document.createElement("style");
  style.textContent = `
.tabbar { position: relative; display: flex; gap: 2px; padding: 5px; margin-top: 10px; border-radius: 999px; background: rgba(28, 28, 30, .82);
  border: 1px solid rgba(255, 255, 255, .08); -webkit-backdrop-filter: blur(18px) saturate(1.4); backdrop-filter: blur(18px) saturate(1.4); }
.tabbar button { position: relative; z-index: 1; flex: 1; min-width: 0; min-height: 52px; border: 0; border-radius: 999px; background: none; color: var(--text-2);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; font: inherit; font-size: var(--fs-2xs); font-weight: 600;
  transition: color .25s var(--ease), transform .15s var(--ease); }
.tabbar button svg { width: 22px; height: 22px; }
.tabbar button.on { color: var(--text); }
.tabbar button:active { transform: scale(.94); }
.tb-pill { position: absolute; z-index: 0; top: 5px; bottom: 5px; left: 5px; width: 0; border-radius: 999px; background: rgba(255, 255, 255, .13);
  transition: left .42s cubic-bezier(.3, 1.25, .5, 1), width .42s cubic-bezier(.3, 1.25, .5, 1), transform .42s var(--ease); }
.tb-pill.moving { transform: scaleY(.9); }
.tb-float { position: fixed; left: calc(var(--sal) + 14px); right: calc(var(--sar) + 14px); bottom: calc(var(--sab) + 8px); z-index: 40; margin: 0; display: none; }
html.tab-sheet .tb-float { display: flex; }
html.tab-sheet .sheet .sheet-body { padding-bottom: calc(var(--sab) + 120px); }
html.kb .tabbar { display: none !important; }
.has-tabbar #home-apps { display: none; }
.has-tabbar .home-bar { grid-template-columns: minmax(0, 1fr) !important; }
::view-transition-old(root), ::view-transition-new(root) { animation-duration: .28s; animation-timing-function: cubic-bezier(.2, .8, .2, 1); }
.tb-fade { animation: tbFade .28s cubic-bezier(.2, .8, .2, 1); }
@keyframes tbFade { from { opacity: 0; filter: blur(4px); } }
@media (prefers-reduced-motion: reduce) { .tb-pill, .tabbar button { transition: none; } .tb-fade { animation: none; } }
`;
  document.head.append(style);
  const NS = "http://www.w3.org/2000/svg";
  const icon = d => { const s = document.createElementNS(NS, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    for (const p of [].concat(d)) { const e = document.createElementNS(NS, "path"); e.setAttribute("d", p); e.setAttribute("fill", "none"); e.setAttribute("stroke", "currentColor");
      e.setAttribute("stroke-width", "1.8"); e.setAttribute("stroke-linecap", "round"); e.setAttribute("stroke-linejoin", "round"); s.append(e); } return s; };
  const TABS = [
    ["home", "Home", ["M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"]],
    ["chat", "Chat", ["M12 4c4.4 0 8 2.9 8 6.6s-3.6 6.6-8 6.6c-.9 0-1.8-.1-2.6-.3L5 19l1.1-3.4C4.8 14.4 4 12.6 4 10.6 4 6.9 7.6 4 12 4z"]],
    ["projects", "Projects", ["M4 8.5h16v10a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z", "M6 5.5h12", "M8 3h8"]],
    ["today", "Today", ["M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1z", "M4 10.5h16", "M8.5 4v4", "M15.5 4v4", "M9 14.5l2 2 4-4"]],
    ["apps", "Apps", ["M7 4.5l2.5 2.5L7 9.5 4.5 7z", "M17 4l3 5h-6z", "M7 14a2.8 2.8 0 1 1 0 5.6A2.8 2.8 0 0 1 7 14z", "M14.2 14.2h5.6v5.6h-5.6z"]],
  ];
  const SHEET_OF = {projects: "projects", today: "calendar", apps: "settings"};
  const bars = [];
  // which tab's screen is showing: a tab's sheet when one is open, else the chat or Home
  function sheetTab() {
    const w = $("workspace"); if (w && !w.hidden) return "projects"; // the Workspace screen keeps the Projects tab active
    for (const [tab, id] of Object.entries(SHEET_OF)) {
      const s = $(id); if (!s || s.hidden) continue;
      if (tab === "apps" && $("tab-connections") && $("tab-connections").hidden) continue;  // Settings, but not its Apps page
      return tab;
    }
    return null;
  }
  const currentTab = () => sheetTab() || ($("chat") && !$("chat").hidden ? "chat" : "home");
  function visibleBar() {
    if (sheetTab()) return bars[2];
    return $("chat") && !$("chat").hidden ? bars[1] : bars[0];
  }
  function place(nav, tab, animate) {
    const b = nav.querySelector(`[data-tab="${tab}"]`), pill = nav._pill;
    if (!b || !pill || !b.offsetWidth) return;
    if (!animate) { pill.style.transition = "none"; requestAnimationFrame(() => { pill.style.transition = ""; }); }
    pill.style.left = b.offsetLeft + "px"; pill.style.width = b.offsetWidth + "px";
  }
  function mark(animate) {
    const cur = currentTab();
    document.documentElement.classList.toggle("tab-sheet", !!sheetTab());
    for (const nav of bars) {
      for (const b of nav.querySelectorAll("button")) { const on = b.dataset.tab === cur; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
      place(nav, cur, animate && nav === visibleBar());
    }
  }
  // closing a tab's sheet goes back in the app's history, which lands a moment later: the next screen opens after it
  // (opened at once, the "back" undid it). Returns a promise for the view transition.
  function navigate(id) {
    if (sheetTab() && (id === "home" || id === "chat" || SHEET_OF[id] !== SHEET_OF[sheetTab()])) {
      T.close();
      return new Promise(res => {
        let done = false; const next = () => { if (done) return; done = true; removeEventListener("popstate", next); setTimeout(() => { open(id); res(); }, 30); };
        addEventListener("popstate", next); setTimeout(next, 350);
      });
    }
    open(id);
    return Promise.resolve();
  }
  function open(id) {
    if (id === "home") { if ($("chat") && !$("chat").hidden && $("chat-back")) $("chat-back").click(); }
    else if (id === "chat") { if (!$("chat") || $("chat").hidden) T.agents.open(T.agents.current() || "theta"); }
    else if (id === "projects") T.open("projects");
    else if (id === "today") T.open("calendar");
    else if (id === "apps") T.open("settings", "connections");
  }
  function go(id) {
    if (id === currentTab()) return;
    const bar = visibleBar(), pill = bar && bar._pill;
    // the highlight slides to the tab first (a little squash while it moves), then the screen cross-fades
    if (bar && !RM.matches) { pill.classList.add("moving"); place(bar, id, true); for (const b of bar.querySelectorAll("button")) b.classList.toggle("on", b.dataset.tab === id); }
    const swap = () => {
      if (pill) pill.classList.remove("moving");
      if (RM.matches) { navigate(id).then(() => mark(false)); return; }
      if (document.startViewTransition) {
        document.startViewTransition(() => navigate(id).then(() => new Promise(r => setTimeout(r, 60))).then(() => mark(false)));
      } else {
        navigate(id).then(() => {
          mark(false);
          const v = sheetTab() ? $(SHEET_OF[sheetTab()]) : ($("chat") && !$("chat").hidden ? $("chat") : $("home"));
          if (v) { v.classList.remove("tb-fade"); void v.offsetWidth; v.classList.add("tb-fade"); }
        });
      }
    };
    if (RM.matches) swap(); else setTimeout(swap, 170);
  }
  function make(cls) {
    const nav = document.createElement("nav"); nav.className = "tabbar" + (cls ? " " + cls : ""); nav.setAttribute("aria-label", "Tabs");
    const pill = document.createElement("i"); pill.className = "tb-pill"; pill.setAttribute("aria-hidden", "true"); nav.append(pill); nav._pill = pill;
    for (const [id, label, d] of TABS) {
      const b = document.createElement("button"); b.type = "button"; b.dataset.tab = id; b.append(icon(d), document.createTextNode(label));
      b.setAttribute("aria-label", label); b.addEventListener("click", () => go(id)); nav.append(b);
    }
    bars.push(nav); return nav;
  }
  // ---- swipe between tabs: left for the next tab, right for the previous; right on Home opens Settings, and left in
  // Settings comes back. Left alone: the chat's own swipe-left on the messages (it shows the times), a swipe in from
  // the left edge (it goes back: web/features/dialogs.js), sideways-scrolling rows, text fields, and other open sheets.
  const ORDER = TABS.map(t => t[0]);
  const scrollsSideways = el => { for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 4) { const ox = getComputedStyle(n).overflowX; if (ox === "auto" || ox === "scroll") return true; } } return false; };
  const settingsRoot = () => $("settings") && !$("settings").hidden && !sheetTab();
  function otherSheetOpen() {
    return [...document.querySelectorAll(".sheet:not([hidden]), [role=dialog]:not([hidden])")].some(s =>
      !Object.values(SHEET_OF).includes(s.id) && s.offsetParent !== null && getComputedStyle(s).display !== "none");
  }
  let sw = null;
  document.addEventListener("touchstart", e => {
    sw = null;
    if (e.touches.length !== 1 || document.documentElement.classList.contains("kb")) return;
    const t = e.touches[0], tg = e.target;
    if (t.clientX < 24 && (sheetTab() || settingsRoot())) return;  // the edge swipe is "back" (dialogs.js)
    if (tg.closest && tg.closest("input, textarea, select, [contenteditable], .media-view, canvas.no-swipe")) return;
    if (scrollsSideways(tg)) return;
    if (!settingsRoot() && otherSheetOpen()) return;
    sw = {x: t.clientX, y: t.clientY, t: performance.now(), thread: !!(tg.closest && tg.closest("#thread"))};
  }, {passive: true});
  document.addEventListener("touchend", e => {
    if (!sw) return;
    const t = e.changedTouches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y, quick = performance.now() - sw.t < 650, from = sw;
    sw = null;
    if (!quick || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    if (settingsRoot()) { if (dx < 0) T.close(); return; }
    const cur = currentTab(), i = ORDER.indexOf(cur);
    if (dx < 0) {
      if (cur === "chat" && from.thread) return;  // the chat's swipe-left shows the times
      if (i < ORDER.length - 1) go(ORDER[i + 1]);
    } else if (cur === "home") {
      const openSettings = () => T.open("settings");
      if (document.startViewTransition && !RM.matches) document.startViewTransition(openSettings); else openSettings();
    } else if (i > 0) go(ORDER[i - 1]);
  }, {passive: true});

  const homeBottom = document.querySelector("#home .home-bottom"), composer = document.querySelector("#chat .composer-wrap");
  const a = make(), b = make(), f = make("tb-float");
  if (homeBottom) homeBottom.append(a);
  if (composer) composer.append(b);
  document.body.append(f);
  document.documentElement.classList.add("has-tabbar");
  requestAnimationFrame(() => mark(false));
  T.on("view", () => setTimeout(() => mark(false), 30));
  addEventListener("popstate", () => setTimeout(() => mark(false), 30));
  addEventListener("resize", () => mark(false));
  const watch = new MutationObserver(() => mark(false));
  for (const id of ["home", "chat", "projects", "calendar", "settings", "tab-connections"]) { const v = $(id); if (v) watch.observe(v, {attributes: true, attributeFilter: ["hidden"]}); }
  // sheets made later (projects, calendar) are watched once they exist
  setTimeout(() => { for (const id of ["projects", "calendar", "workspace"]) { const v = $(id); if (v) watch.observe(v, {attributes: true, attributeFilter: ["hidden"]}); } }, 1500);
})();
