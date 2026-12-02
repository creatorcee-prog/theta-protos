/* home: the opening screen (the no-tab-bar shell). One ambient dot field, Chat | Work mode pills,
   and a pill composer — no feed. The old Home feed extras (classic/dock/bento/sheet/satellites/today,
   cards, found, stories) were replaced by this screen per the brief; server/home.py is untouched and
   the Home Lab layout setting in Settings > General > Home is now inert (kept, not deleted).
   DOM nodes only. CSS is injected here (codebase convention), web/style.css is untouched.
   - Chat mode: send goes through the chat composer's own submit path (app.js submit() -> T.send), so
     queued photos/files, the suggestion and voice mode all behave exactly as in the chat.
   - Work mode: send creates a brand-new Workspace from the prompt (POST /api/workspaces, then
     POST /api/workspaces/<id>/threads) and seeds its first thread with the prompt.
   - The = buttons are drawer.js's (agent 1): T.drawerButton(), injected into the Home topbar
     (grouped with #home-me) and the chat header (grouped with #chat-back). */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el} = T;
  const $ = id => document.getElementById(id);
  const MODE_KEY = "theta:home-mode";

  const css = document.createElement("style");
  css.textContent = `
/* legacy nodes kept in the DOM (hidden) so app.js load-time wiring never throws: the old
   New-message button and the search bar. .round sets display:grid, which beats the [hidden]
   UA rule, so the hiding is explicit. #home-me / #chat-back / #chat-more stay visible: drawer.js
   groups its = button with them, and the dots header decorates #chat-more. */
#home-new[hidden] { display: none !important; }
#home .home-legacy[hidden] { display: none; }
/* the agents row and workers block moved off Home (agents live in the drawer's Agents section now,
   workers on the top-level Workers screen): hide them so the opening screen stays clean. Both
   keep running (agents.js still renders the row for the drawer fallback; loadWorkers still
   emits "workers" for props.js) — only the Home rendering is gone. */
#home .ag-row, #home .wk { display: none !important; }
/* the dot-matrix grid (design board: Opening Screen) floats centered in the space above the
   composer, with generous negative space — a flat 11 x 7 field, not the globe */
#home .home-mid { top: 0; bottom: calc(var(--home-bottom-h, 190px)); padding: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; overflow: visible; }
#home .home-orb-wrap { width: min(78vw, 300px); height: 196px; margin: 0; }
#home-orb { display: none !important; }  /* the Fibonacci globe is retired from Home only: app.js still
  mounts it, and the head / login / splash / settings orbs keep working untouched. Hiding it also
  trips dothome's fly-back guard (it checks the rect's width), so no dots fly into a hidden globe. */
#home .home-name { display: none; }  /* the board's clean Home has no label under the field */
#home .dk-orbit { display: none !important; }  /* the agents' orbiting globes stay in the drawer; the clean
  Home shows only the grid (dothome.js itself is untouched — this only hides its Home overlay) */
#home .home-prop { display: none !important; }  /* props.js draws Theta's acting globe on this overlay
  canvas inside the same wrap (and the wrap reads "acting" at load in demo); the clean Home shows
  only the grid — activity still lives on the Workers screen. props.js itself is untouched. */
#home-dots { width: 100%; height: 100%; display: block; }
#home .home-sub { display: none; }  /* the last-message preview is gone with the feed; renderHome still writes it */
/* mode pills, centered directly above the composer */
#home .home-bottom { gap: 10px; }
.home-modes { display: flex; justify-content: center; gap: 8px; }
.home-mode { position: relative; border: 1px solid rgba(255,255,255,.1); border-radius: 999px; padding: 9px 20px;
  background: rgba(255,255,255,.05); color: var(--text-2); font: inherit; font-size: var(--fs-body); font-weight: 600;
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.home-mode.on { background: rgba(255,255,255,.13); border-color: rgba(255,255,255,.22); color: var(--text); }
.home-mode-dot { position: absolute; top: 2px; right: 2px; width: 8px; height: 8px; border-radius: 50%;
  background: #6ee7ff; box-shadow: 0 0 8px rgba(110,231,255,.95), 0 0 2px rgba(110,231,255,.9); }
/* the pill composer: dark glass, + on the left, glowing white-blue orb on the right */
.home-composer { display: flex; align-items: flex-end; gap: 8px; border: 1px solid rgba(255,255,255,.12);
  border-radius: 28px; background: rgba(30,30,32,.72); padding: 7px 8px;
  -webkit-backdrop-filter: blur(22px) saturate(1.3); backdrop-filter: blur(22px) saturate(1.3); }
.home-composer textarea { flex: 1; min-width: 0; border: 0; outline: 0; background: none; color: var(--text);
  font: inherit; font-size: var(--fs-body); line-height: 1.4; padding: 9px 4px; resize: none; max-height: 120px; }
.home-composer textarea::placeholder { color: var(--muted); }
.hc-attach { flex: none; width: 38px; height: 38px; border-radius: 50%; border: 1px solid rgba(255,255,255,.1);
  background: rgba(255,255,255,.06); color: var(--text); display: flex; align-items: center; justify-content: center; padding: 0; }
.hc-attach svg { width: 18px; height: 18px; }
.hc-send { flex: none; width: 38px; height: 38px; border-radius: 50%; border: 0; background: none; padding: 0;
  display: flex; align-items: center; justify-content: center; }
.hc-send .hc-disc { width: 38px; height: 38px; border-radius: 50%; background: rgba(255,255,255,.12); color: var(--text);
  display: flex; align-items: center; justify-content: center; }
.hc-send .hc-disc svg { width: 18px; height: 18px; }
.hc-send .hc-up { display: none; }
.home-composer.has-text .hc-disc { background: #fff; color: #000; box-shadow: 0 0 14px rgba(110,231,255,.55), 0 0 4px rgba(255,255,255,.6); }
.home-composer.has-text .hc-wave { display: none; }
.home-composer.has-text .hc-up { display: block; }
`;
  document.head.append(css);

  // ---- the dot-matrix grid (design board: Opening Screen) ----------------------------------
  // A flat 11 x 7 field of glowing cyan dots, drawn by the shared gridField() in dots.js — the
  // same dot language as the calendar's density dots and the 24 h dial. It lives in the old
  // .home-orb-wrap (still inside #home-bot, so tapping the field still opens the chat). dots.js
  // loads after home.js, so the widget attaches once ThetaDots exists.
  (function grid() {
    const wrap = document.querySelector("#home .home-orb-wrap"); if (!wrap) return;
    let cv = document.getElementById("home-dots");
    if (!cv) { cv = document.createElement("canvas"); cv.id = "home-dots"; cv.setAttribute("aria-hidden", "true"); wrap.append(cv); }
    let tries = 0;
    (function attach() {
      // Gen 10 (owner, Dec 2): the grid is your crew (web/crew.js). Theta is the brightest dot, each agent a dot in its
      // color with its workers beside it, and the dots show what they're really doing. A tapped dot says who it is.
      if (window.ThetaCrew) {
        let tip = wrap.querySelector(".crew-tip"); if (!tip) { tip = document.createElement("div"); tip.className = "crew-tip"; tip.hidden = true; wrap.append(tip); }
        const crew = window.ThetaCrew.mount(cv, {tip, names: T.store("theta:crew-names") === "1"});
        T.crew = crew;
        // Settings > General > Home: show the agents' names under their dots
        if (T.settings) {
          const g = T.settings("Home", "general"), row = document.createElement("div"); row.className = "row-set";
          const txt = document.createElement("div"); txt.className = "txt"; const b = document.createElement("b"); b.textContent = "Agent names on Home";
          const sp = document.createElement("span"); sp.textContent = "Show each agent's name under its dot."; txt.append(b, sp);
          const lab = document.createElement("label"); lab.className = "switch"; const inp = document.createElement("input"); inp.type = "checkbox";
          inp.setAttribute("switch", ""); inp.id = "set-crew-names"; inp.setAttribute("aria-label", "Agent names on Home"); inp.checked = T.store("theta:crew-names") === "1";
          lab.append(inp, document.createElement("i")); row.append(txt, lab); g.append(row);
          inp.addEventListener("change", () => { T.store("theta:crew-names", inp.checked ? "1" : "0"); crew.names(inp.checked); });
        }
        // your message reaches Theta: blinks run in to it; its reply goes out: they run out from it
        T.on("user", () => { crew.receive(205); crew.state("thinking"); });
        T.on("done", () => { crew.send(195); crew.state("done"); });
        // the states (Gen 10's animations, in the crew grid's switch-light style), from what's really happening
        crew.state("opening");
        T.on("activity", d => {
          const k = String((d && (d.kind || "")) + " " + (d && d.text || "")).toLowerCase();
          crew.state(/search|look|find|brows|read/.test(k) ? "searching" : /writ|draft|fil|sav/.test(k) ? "writing"
            : /send|email|text|call|messag/.test(k) ? "sending" : /wait|ok\b|approv/.test(k) ? "waiting" : "thinking");
        });
        let lastDelta = 0;
        T.on("delta", () => { const n = performance.now(); crew.state("speaking", Math.min(1, 220 / Math.max(40, n - lastDelta))); lastDelta = n; });
        T.on("error", () => crew.state("error"));
        T.on("turn-end", () => { if (!/^(done|error)$/.test(crew.current)) crew.state("idle"); });
        // a message waiting for you: the corner dot calls; voice: the middle listens; late at night, idle: asleep
        const badge = document.getElementById("home-badge");
        const calm = () => {
          const cur = crew.current, unread = badge && !badge.hidden, hr = new Date().getHours();
          if (unread && (cur === "idle" || cur === "sleep")) crew.state("notify");
          else if (!unread && cur === "notify") crew.state("idle");
          else if (!unread && cur === "idle" && (hr >= 23 || hr < 6)) crew.state("sleep");
          else if (cur === "sleep" && hr >= 6 && hr < 23) crew.state("idle");
        };
        if (badge) new MutationObserver(calm).observe(badge, {attributes: true, attributeFilter: ["hidden"]});
        setInterval(calm, 60000); setTimeout(calm, 2500);
        const voice = document.getElementById("voice");
        if (voice) new MutationObserver(() => crew.state(voice.hidden ? "idle" : "listening")).observe(voice, {attributes: true, attributeFilter: ["hidden"]});
        const last = new Map();  // each job's last step, so a new step sends its light
        const agents = () => (T.agents && T.agents.list ? T.agents.list() : []) || [];
        let jobs = [];
        T.on("workers", d => {
          jobs = (d && d.jobs) || [];
          crew.update(agents(), jobs);
          for (const j of jobs) { const k = j.doing && (j.doing.text || j.doing.kind); if (k && last.get(j.id) !== k) { if (last.has(j.id)) crew.step(j); last.set(j.id, k); } }
        });
        T.on("agents", () => crew.update(agents(), jobs));
        crew.update(agents(), jobs);
        return;
      }
      const D = window.ThetaDots;
      if (D && D.widget && D.gridField) { D.widget(cv, (g, t, W, H) => D.gridField(g, W, H, t)); return; }
      if (++tries < 20) setTimeout(attach, 300);
    })();
  })();

  // ---- drawer -------------------------------------------------------------------------
  // The = buttons are owned by drawer.js (agent 1): it injects T.drawerButton() into the Home
  // topbar (grouped with #home-me) and the chat header (grouped with #chat-back), and exposes
  // T.drawer = {open, close, toggle}. Nothing to wire here — home.js must not create a second
  // = button. If drawer.js ever fails to load, the headers still show Back / Settings.

  // ---- mode pills ----------------------------------------------------------------------
  const composer = $("home-composer"), ta = $("home-text");
  const chatPill = $("home-mode-chat"), workPill = $("home-mode-work"), chatDot = $("home-mode-dot");
  const mode = () => { const m = T.store(MODE_KEY); return m === "work" ? "work" : "chat"; };
  function paintMode() {
    const m = mode();
    chatPill.classList.toggle("on", m === "chat"); chatPill.setAttribute("aria-pressed", String(m === "chat"));
    workPill.classList.toggle("on", m === "work"); workPill.setAttribute("aria-pressed", String(m === "work"));
  }
  function setMode(m) { try { T.store(MODE_KEY, m); } catch (e) {} paintMode(); }
  // Tapping a pill with an empty composer navigates (Chat -> the ongoing Primary Chat, Work -> the
  // Workspaces list); with text in the composer it only switches the mode the send will use.
  function tapPill(m) {
    const empty = !ta.value.trim();
    setMode(m);
    if (!empty) { ta.focus(); return; }
    if (m === "chat") $("home-bot")?.click(); // the existing Primary Chat open path (agents.js openChat)
    else if (T.workspace) T.workspace.open(); // the switcher (the Workspaces list) when none is open
  }
  chatPill.addEventListener("click", () => tapPill("chat"));
  workPill.addEventListener("click", () => tapPill("work"));

  // ---- the Chat pill's unread dot ---------------------------------------------------------
  // Wired to the existing unread signal: app.js renderHome() shows/hides #home-badge (S.unread) and
  // clears it via markRead() when the chat opens. The badge is the source of truth; no new signal.
  function syncChatDot() {
    const badge = $("home-badge");
    const unread = badge ? !badge.hidden : (Number(T.state.unread) || 0) > 0;
    if (chatDot) chatDot.hidden = !unread;
  }
  const badgeEl = $("home-badge");
  if (badgeEl) new MutationObserver(syncChatDot).observe(badgeEl, {attributes: true, attributeFilter: ["hidden"], childList: true});
  addEventListener("protos:inbox", () => setTimeout(syncChatDot, 300));
  T.on("view", d => { if (d && d.to === "home") setTimeout(syncChatDot, 100); });
  setTimeout(syncChatDot, 1200);

  // ---- new workspace ----------------------------------------------------------------------
  const titleFrom = prompt => {
    const t = String(prompt || "").replace(/\s+/g, " ").trim().replace(/[.!?…]+$/, "").slice(0, 60);
    const cut = t.lastIndexOf(" ");
    return (cut > 20 ? t.slice(0, cut) : t) || "Untitled workspace";
  };
  async function createWorkspace(name, prompt) {
    // POST /api/workspaces {name, instructions?, default_effort?} -> 201 {workspace}
    // (server/workspaces.py route()); then POST /api/workspaces/<id>/threads {title} -> 201 {thread}.
    if (T.state.demo) { T.toast("Demo mode: creating is off."); return null; }
    const j = await T.post("/api/workspaces", {name});
    const ws = j && j.workspace;
    if (!ws) throw new Error("no workspace in reply");
    let thread = null;
    if (prompt) {
      const tj = await T.post(`/api/workspaces/${encodeURIComponent(ws.id)}/threads`, {title: String(prompt).slice(0, 80)});
      thread = tj && tj.thread;
    }
    return {ws, thread};
  }
  async function openNewWorkspace() {
    try {
      const made = await createWorkspace("Untitled workspace", null);
      if (!made) return;
      if (T.workspace) T.workspace.open(made.ws.id);
    } catch (e) { T.toast("Couldn't create that workspace."); }
  }
  $("home-newws")?.addEventListener("click", openNewWorkspace);
  $("chat-new")?.addEventListener("click", openNewWorkspace);

  // Seed a workspace thread with the prompt by driving its own composer (the workspace sheet's
  // send() then runs the turn over SSE, exactly as if typed there). Waits for the sheet to open.
  async function seedWorkspace(prompt) {
    for (let i = 0; i < 30; i++) {
      const box = document.querySelector("#workspace:not([hidden]) .ws-composer textarea");
      const send = document.querySelector("#workspace:not([hidden]) .ws-send");
      if (box && send) {
        box.value = prompt;
        box.dispatchEvent(new Event("input", {bubbles: true}));
        send.click();
        return true;
      }
      await new Promise(r => setTimeout(r, 100));
    }
    return false;
  }
  async function sendToWork(prompt) {
    if (T.state.demo) {
      // demo has one sample workspace ("demo"); open it and seed its thread the same way.
      if (T.workspace) T.workspace.open("demo");
      if (!(await seedWorkspace(prompt))) T.toast("Couldn't open that workspace.");
      return;
    }
    try {
      const made = await createWorkspace(titleFrom(prompt), prompt);
      if (!made) return;
      if (T.workspace) T.workspace.open(made.ws.id, made.thread && made.thread.id);
      if (!(await seedWorkspace(prompt))) T.toast("That workspace opened, but the first message didn't send — tap in and try again.");
    } catch (e) { T.toast("Couldn't create that workspace."); }
  }

  // ---- composer -----------------------------------------------------------------------------
  // Chat mode reuses the chat composer's own submit path (app.js submit() -> T.send): the text is put
  // in #c-text and the #composer form is submitted, so queued photos/files, the suggestion and voice
  // mode (empty box) all behave exactly as in the chat. Work mode creates the workspace instead.
  function sendHome() {
    const text = ta.value.trim();
    if (mode() === "work") {
      if (!text) return; // empty in Work mode: nothing to spin up (the Work pill opens the list instead)
      ta.value = ""; sizeTa();
      sendToWork(text);
      return;
    }
    if (!text) { // empty in Chat mode: voice mode, via the chat composer's own empty-submit path
      const form = $("composer");
      if (form && typeof form.requestSubmit === "function") form.requestSubmit();
      return;
    }
    const cta = $("c-text");
    if (!cta) { T.send(text); ta.value = ""; sizeTa(); return; }
    ta.value = ""; sizeTa();
    cta.value = text;
    cta.dispatchEvent(new Event("input", {bubbles: true}));
    const form = $("composer");
    if (form && typeof form.requestSubmit === "function") form.requestSubmit();
    else T.send(text);
  }
  function sizeTa() {
    ta.style.height = "auto";
    ta.style.height = Math.min(120, ta.scrollHeight) + "px";
    composer.classList.toggle("has-text", ta.value.trim().length > 0);
  }
  ta.addEventListener("input", sizeTa);
  // Living Dots: the dot field reacts while typing here (a gentle brightening ripple
  // toward the center, via dots.js fieldPulse) and glows steadily while voice input is
  // held (the #voice overlay is visible while listening). The field itself is painted
  // by the shared gridField() above; this only feeds it the two signals.
  ta.addEventListener("input", () => { const D = window.ThetaDots; if (D && D.fieldPulse) D.fieldPulse(); });
  const voiceEl = $("voice");
  if (voiceEl && window.MutationObserver) {
    const syncVoice = () => { const D = window.ThetaDots; if (D && D.fieldVoice) D.fieldVoice(!voiceEl.hidden); };
    new MutationObserver(syncVoice).observe(voiceEl, {attributes: true, attributeFilter: ["hidden"]});
    syncVoice();
  }
  ta.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendHome(); }
  });
  composer.addEventListener("submit", e => { e.preventDefault(); sendHome(); });
  // "+" reuses the chat composer's attach sheet flow (app.js openAttach via #c-plus): photos/files land
  // in the chat composer's queue and ride along when the home composer sends in Chat mode.
  $("home-attach")?.addEventListener("click", () => $("c-plus")?.click());

  // ---- render / settings --------------------------------------------------------------------
  function syncHome() {
    paintMode();
    syncChatDot();
    T.emit("home-rendered", {layout: "opening"});
  }
  T.homeRender = syncHome;
  new MutationObserver(() => { if (!$("home").hidden) syncHome(); }).observe($("home"), {attributes: true, attributeFilter: ["hidden"]});
  setTimeout(() => { if (!$("home").hidden) syncHome(); }, 800);

  // ---- Settings > General > Home: layout, size and which extras show -------------------------
  // INERT since the feed was replaced by the opening screen (the brief): the setting is kept, not
  // deleted, and still saves to the server — the coordinator decides its future.
  const g = T.settings("Home", "general");
  const pane = el("div"); pane.style.padding = "6px 14px 12px"; g.append(pane);
  const LAYS = [["classic", "Classic"], ["dock", "Dock"], ["bento", "Bento"], ["sheet", "Sheet"], ["satellites", "Satellites"], ["today", "Today line"]];
  const XS = [["calendar", "Calendar"], ["vantage", "Vantage"], ["recommended", "Recommended settings"], ["today", "Today & reminders"], ["approvals", "Approvals"],
    ["chips", "Chips"], ["found", "Found for you"], ["apps", "From your apps"], ["stories", "Top stories"], ["weather", "Weather"]];
  function local() { try { return JSON.parse(T.store("theta:home") || "null"); } catch (e) { return null; } }
  async function save(patch) {
    const cur = Object.assign({layout: "classic", size: "m", off: []}, local() || {}, patch);
    try { T.store("theta:home", JSON.stringify(cur)); } catch (e) {}
    if (!T.state.demo) { try { await T.post("/api/home/layout", cur); } catch (e) { T.toast("Couldn't save that on the server; it's kept on this phone."); } }
    paintSettings(); if (!$("home").hidden) syncHome();
  }
  function seg(label, opts, val, on) {
    const wrap = el("div"); wrap.append(el("div", "lk-sec", label));
    const row = el("div", "onb-segs"); row.style.display = "flex"; row.style.flexWrap = "wrap"; row.style.gap = "6px";
    for (const [v, n] of opts) { const b = el("button", v === val ? "on" : null, n); b.type = "button"; b.setAttribute("aria-pressed", String(v === val)); b.addEventListener("click", () => on(v)); row.append(b); }
    wrap.append(row); return wrap;
  }
  function paintSettings() {
    const cur = Object.assign({layout: "classic", size: "m", off: []}, local() || {});
    const xs = el("div"); xs.append(el("div", "lk-sec", "Extras on Home"));
    const row = el("div", "onb-segs"); row.style.display = "flex"; row.style.flexWrap = "wrap"; row.style.gap = "6px";
    for (const [k, n] of XS) { const on = !cur.off.includes(k), b = el("button", on ? "on" : null, n); b.type = "button"; b.setAttribute("aria-pressed", String(on));
      b.addEventListener("click", () => save({off: on ? cur.off.concat(k) : cur.off.filter(x => x !== k)})); row.append(b); }
    xs.append(row);
    pane.replaceChildren(seg("Layout", LAYS, cur.layout, v => save({layout: v})), seg("Size of the extras", [["s", "Compact"], ["m", "Regular"], ["l", "Large"]], cur.size, v => save({size: v})), xs,
      el("p", "fine", "Home now opens on the Chat | Work screen; the layout and extras below don't change it right now. Theta's dot field stays the main button."));
  }
  paintSettings();
  // the server's choice wins once signed in (set on another device)
  setTimeout(async () => { if (T.state.demo || !T.state.authed) return; try { const l = await T.api("/api/home/layout"); T.store("theta:home", JSON.stringify(l)); paintSettings(); } catch (e) {} }, 1500);
})();
