/* tabbar: the tab bar at the bottom, under the message box and under Home's search (like the Claude and Grok apps):
 * Home, Chat, Projects (projects and watches), Today (the calendar, reminders and follow-ups) and Apps (connections).
 * One bar in each place, so the chat's measured bottom (--composer-h) already leaves room for it. It hides while
 * the keyboard is up. Home's old grid button (Apps) goes, since Apps is a tab now. DOM nodes only. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const $ = id => document.getElementById(id);
  const style = document.createElement("style");
  style.textContent = `
.tabbar { display: flex; gap: 2px; padding: 5px; margin-top: 10px; border-radius: 999px; background: rgba(28, 28, 30, .82);
  border: 1px solid rgba(255, 255, 255, .08); -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); }
.tabbar button { flex: 1; min-width: 0; min-height: 52px; border: 0; border-radius: 999px; background: none; color: var(--text-2);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; font: inherit; font-size: var(--fs-2xs); font-weight: 600; }
.tabbar button svg { width: 22px; height: 22px; }
.tabbar button.on { background: rgba(255, 255, 255, .12); color: var(--text); }
.tabbar button:active { transform: scale(.96); }
html.kb .tabbar { display: none; }
.has-tabbar #home-apps { display: none; }
.has-tabbar .home-bar { grid-template-columns: minmax(0, 1fr) !important; }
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
  const bars = [];
  function go(id) {
    if (id === "home") { if (!$("home").hidden) return; $("chat-back") && $("chat-back").click(); }
    else if (id === "chat") { if (!$("chat") || $("chat").hidden) T.agents.open(T.agents.current() || "theta"); }
    else if (id === "projects") T.open("projects");
    else if (id === "today") T.open("calendar");
    else if (id === "apps") T.open("settings", "connections");
    setTimeout(mark, 60);
  }
  function make() {
    const nav = document.createElement("nav"); nav.className = "tabbar"; nav.setAttribute("aria-label", "Tabs");
    for (const [id, label, d] of TABS) {
      const b = document.createElement("button"); b.type = "button"; b.dataset.tab = id; b.append(icon(d), document.createTextNode(label));
      b.setAttribute("aria-label", label); b.addEventListener("click", () => go(id)); nav.append(b);
    }
    bars.push(nav); return nav;
  }
  function mark() {
    const cur = $("chat") && !$("chat").hidden ? "chat" : "home";
    for (const nav of bars) for (const b of nav.children) { const on = b.dataset.tab === cur; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
  }
  const homeBottom = document.querySelector("#home .home-bottom"), composer = document.querySelector("#chat .composer-wrap");
  if (homeBottom) homeBottom.append(make());
  if (composer) composer.append(make());
  document.documentElement.classList.add("has-tabbar");
  mark();
  T.on("view", () => setTimeout(mark, 30));
  addEventListener("popstate", () => setTimeout(mark, 30));
  for (const id of ["home", "chat"]) { const v = $(id); if (v) new MutationObserver(mark).observe(v, {attributes: true, attributeFilter: ["hidden"]}); }
})();
