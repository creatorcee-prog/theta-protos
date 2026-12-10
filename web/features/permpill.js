/* permpill: Permissions pill in the chat composer, next to the mic (Desktop + iPhone).
 * Four harness-level levels, stored server-side as settings.pc_perm:
 *   request -> Request Review   every command needs approval   (bwrap strict, guardrail ON)
 *   default -> Default          ask before sensitive operations (bwrap auto,   guardrail ON)
 *   auto    -> Auto             run read-only, stop at danger   (no bwrap,      guardrail ON)
 *   turbo   -> Turbo            run everything, no restrictions (no bwrap,      guardrail OFF)
 * The server (server/desktop_tools.py + server/sandbox.py) reads pc_perm on every command.
 * DOM nodes only, never innerHTML. Uses window.Theta (app.js). */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const { el } = T;
  const $ = id => document.getElementById(id);

  const LEVELS = [
    ["request", "Request Review", "Every command needs your approval"],
    ["default", "Default", "Asks before sensitive operations"],
    ["auto", "Auto", "Runs safe commands, stops at danger"],
    ["turbo", "Turbo", "Runs everything, no restrictions"],
  ];
  const LABEL = Object.fromEntries(LEVELS.map(([k, n]) => [k, n]));
  const SHORT = { request: "Review", default: "Default", auto: "Auto", turbo: "Turbo" };
  const DOT = {
    request: "var(--accent)",
    default: "rgba(255,255,255,.55)",
    auto: "var(--good)",
    turbo: "#ffb347",
  };

  const style = document.createElement("style");
  style.textContent = `
.c-perm-btn {
  display: inline-flex; align-items: center; gap: 6px; flex: none;
  border: 0; background: transparent; padding: 4px 8px; border-radius: 8px; cursor: pointer;
  font: 500 12px/1.2 inherit; color: rgba(255,255,255,.62);
  transition: background .14s ease, color .14s ease;
}
.c-perm-btn:hover { background: rgba(255,255,255,.06); color: #fff; }
.c-perm-btn.on-turbo { color: #ffb347; }
.c-perm-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; background: rgba(255,255,255,.55); }
.c-perm-lbl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 74px; }
@media (max-width: 999px), (pointer: coarse) {
  .c-perm-btn { padding: 8px 9px; }
  .c-perm-lbl { max-width: 58px; }
}
.pp-pop {
  position: fixed; z-index: 96; width: min(302px, 90vw); max-height: 66vh; overflow-y: auto;
  background: #0d0d10; border: 1px solid rgba(255,255,255,.14); border-radius: 16px;
  box-shadow: 0 18px 48px rgba(0,0,0,.78); padding: 6px;
}
.pp-pop[hidden] { display: none; }
.pp-sec { font-size: 10.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
  color: var(--muted); padding: 8px 10px 5px; }
.pp-item {
  display: flex; align-items: flex-start; gap: 9px; width: 100%; text-align: left;
  padding: 9px 10px; border-radius: 11px; background: transparent; border: 0;
  color: var(--text); font-size: 13px; cursor: pointer;
}
.pp-item:hover { background: rgba(255,255,255,.07); }
.pp-item.on { background: rgba(79,211,255,.14); }
.pp-item.on .pp-name { color: var(--accent); font-weight: 600; }
@media (max-width: 999px), (pointer: coarse) { .pp-item { min-height: 44px; } }
.pp-dot { width: 7px; height: 7px; border-radius: 50%; margin-top: 5px; flex: none; }
.pp-txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pp-name { font-weight: 500; }
.pp-desc { color: var(--muted); font-size: 11.5px; line-height: 1.35; }
.pp-foot { color: var(--muted); font-size: 11px; line-height: 1.4; padding: 8px 10px 6px;
  border-top: 1px solid rgba(255,255,255,.08); margin-top: 4px; }
`;
  document.head.append(style);

  const btn = $("c-perm");
  const lbl = $("c-perm-lbl");
  const dot = $("c-perm-dot");
  if (!btn || !lbl) return;

  const pop = el("div", "pp-pop");
  pop.setAttribute("role", "menu");
  pop.setAttribute("aria-label", "Command permissions");
  pop.hidden = true;
  document.body.append(pop);

  let cur = "auto";

  function paint() {
    lbl.textContent = SHORT[cur] || "Auto";
    if (dot) dot.style.background = DOT[cur] || DOT.auto;
    btn.classList.toggle("on-turbo", cur === "turbo");
    btn.title = "Permissions: " + (LABEL[cur] || cur);
  }

  function buildPop() {
    pop.replaceChildren();
    pop.append(el("div", "pp-sec", "Command permissions"));
    for (const [key, name, desc] of LEVELS) {
      const b = el("button", "pp-item" + (key === cur ? " on" : ""));
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", key === cur ? "true" : "false");
      const d = el("span", "pp-dot");
      d.style.background = DOT[key];
      const wrap = el("span", "pp-txt");
      wrap.append(el("span", "pp-name", name), el("span", "pp-desc", desc));
      b.append(d, wrap);
      b.addEventListener("click", ev => {
        ev.stopPropagation();
        pick(key);
      });
      pop.append(b);
    }
    pop.append(el("div", "pp-foot",
      "Applies to every command Theta runs on this computer. Stored on the server, not in the browser."));
  }

  async function pick(key) {
    const prev = cur;
    cur = key;
    paint();
    closePop();
    try {
      await T.post("/api/settings", { pc_perm: key });
      if (T.state) T.state.settings = Object.assign(T.state.settings || {}, { pc_perm: key });
      if (T.toast) T.toast("Permissions: " + LABEL[key], 1800);
    } catch (e) {
      cur = prev;
      paint();
      if (T.toast) T.toast("Couldn't change permissions", 2400);
    }
  }

  function closePop(restoreFocus = false) {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (restoreFocus) btn.focus();
  }

  function openPop() {
    buildPop();
    const r = btn.getBoundingClientRect();
    pop.hidden = false;
    const w = pop.offsetWidth || 302;
    const h = pop.offsetHeight || 260;
    let left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    let top = r.top - h - 8;
    if (top < 8) top = Math.min(r.bottom + 8, window.innerHeight - h - 8);
    pop.style.left = left + "px";
    pop.style.top = top + "px";
    btn.setAttribute("aria-expanded", "true");
  }

  async function load() {
    try {
      const s = await T.api("/api/settings");
      if (s && s.pc_perm && LABEL[s.pc_perm]) cur = s.pc_perm;
    } catch (e) { /* keep default */ }
    paint();
  }

  btn.addEventListener("click", e => {
    e.stopPropagation();
    if (!pop.hidden) { closePop(false); return; }
    openPop();
  });
  document.addEventListener("click", e => {
    if (!pop.hidden && !pop.contains(e.target) && e.target !== btn && !btn.contains(e.target)) closePop(false);
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !pop.hidden) closePop(true); });
  window.addEventListener("resize", () => closePop(false));
  T.on && T.on("sync", () => load());
  T.on && T.on("authed", () => load());
  paint();
  setTimeout(load, 500);
})();
