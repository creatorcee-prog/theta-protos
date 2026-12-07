/* appconnect: connecting an app in Apps (server/connectors.py). Tapping a connector's row opens its sheet:
 * - key apps: how to make the key (with a link to the right page), the fields, Connect (checked before it's saved);
 * - sign-in apps: Sign in with <app> (or, if the server isn't set up for it, what's missing);
 * - browser apps: Open the sign-in page in Theta's browser, where you sign in yourself (Theta's screen);
 * - apps that work through another (Hue through Home Assistant): what to do there.
 * Connected: the account, and Disconnect. Back from a sign-in, ?app_connected=<id> or ?app_failed=<why> says how it
 * went. DOM nodes only, never innerHTML; secrets go to the server and are never shown again. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const style = document.createElement("style");
  style.textContent = `
.ac-body { display: flex; flex-direction: column; gap: 14px; padding: 8px 20px 32px; max-width: 560px; margin: 0 auto; }
.ac-head { display: flex; align-items: center; gap: 12px; }
.ac-head .ac-name { font-size: var(--fs-xl); font-weight: 700; }
.ac-what { color: var(--text-2); }
.ac-how { color: var(--text-2); font-size: var(--fs-sm); line-height: 1.5; background: var(--sunk); border-radius: var(--r-m); padding: 12px 14px; }
.ac-how a { color: var(--accent); }
.ac-field { display: flex; flex-direction: column; gap: 6px; }
.ac-field label { font-size: var(--fs-sm); color: var(--muted); }
.ac-field input { min-height: 46px; border-radius: var(--r-m); border: 1px solid var(--fill-2); background: var(--fill); color: var(--text); padding: 0 14px; font: inherit; }
.ac-acts { display: flex; gap: 10px; flex-wrap: wrap; }
.ac-acts button { min-height: 46px; padding: 0 20px; border-radius: var(--r-pill); border: 0; font: inherit; font-weight: 600; }
.ac-go { background: var(--accent); color: #062430; }
.ac-off { background: var(--fill); color: var(--text); }
.ac-ok { display: flex; align-items: center; gap: 8px; color: var(--good); font-weight: 600; }
.ac-err { color: var(--bad-text); font-size: var(--fs-sm); min-height: 1.2em; }
`;
  document.head.append(style);
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const safe = u => /^https:\/\//.test(String(u || "")) ? u : null;
  const sh = T.sheet("appconn", "App");
  let cur = null, target = null;  // target: the Apps list's inline panel (Dec 2 review: App detail lives in Apps)

  async function load(id) {
    try { return await T.api("/api/apps/" + encodeURIComponent(id)); } catch (e) { return Object.assign({}, cur, {loadErr: e.message}); }
  }
  async function render() {
    const c = cur, s = await load(c.id), body = target || sh.body;
    if (!target) sh.root.querySelector("h2").textContent = s.name || c.name;
    const box = el("div", "ac-body"), head = el("div", "ac-head");
    head.append(T.logo ? T.logo(c) : el("span"), el("p", "ac-what", s.what || c.what || ""));
    box.append(head);
    const err = el("div", "ac-err"); err.setAttribute("aria-live", "polite");
    if (s.connected) {
      const ok = el("div", "ac-ok", "Connected" + (s.account ? " · " + s.account : "") + (s.kind === "browser" ? " in Theta's browser" : ""));
      box.append(ok);
      if (s.kind !== "via" && s.kind !== "browser") {
        const acts = el("div", "ac-acts"), off = el("button", "ac-off", "Disconnect"); off.type = "button";
        off.addEventListener("click", async () => {
          try { await T.http("/api/apps/" + encodeURIComponent(c.id), {method: "DELETE"}); T.toast(`${s.name} disconnected.`); refresh(); render(); }
          catch (e) { err.textContent = "Couldn't disconnect. Try again."; }
        });
        acts.append(off); box.append(acts);
      }
      box.append(err); body.replaceChildren(box); return;
    }
    if (s.how) {
      const how = el("p", "ac-how", s.how + " ");
      const link = safe(s.link); if (link) { const a = el("a", null, "Open the page"); a.href = link; a.target = "_blank"; a.rel = "noopener"; how.append(a); }
      box.append(how);
    }
    const acts = el("div", "ac-acts");
    if (s.kind === "key") {
      const inputs = [];
      for (const f of s.fields || []) {
        const w = el("div", "ac-field"), id = "ac-" + c.id + "-" + f.key, lab = el("label", null, f.label), inp = el("input");
        lab.htmlFor = id; inp.id = id; inp.type = f.secret ? "password" : "text"; inp.autocomplete = "off"; inp.spellcheck = false;
        inp.autocapitalize = "off"; if (f.placeholder) inp.placeholder = f.placeholder; inp.dataset.key = f.key;
        w.append(lab, inp); box.append(w); inputs.push(inp);
      }
      const go = el("button", "ac-go", "Connect"); go.type = "button";
      go.addEventListener("click", async () => {
        if (T.state.demo) { T.toast("Demo mode: apps connect on the real server."); return; }
        const vals = {}; for (const i of inputs) vals[i.dataset.key] = i.value.trim();
        go.disabled = true; go.textContent = "Checking…"; err.textContent = "";
        try {
          const r = await T.post("/api/apps/" + encodeURIComponent(c.id), vals);
          T.toast(`${r.name} connected${r.account ? " as " + r.account : ""}.`); refresh(); render();
        } catch (e) { err.textContent = e.message || "That didn't work."; go.disabled = false; go.textContent = "Connect"; }
      });
      acts.append(go);
    } else if (s.kind === "oauth") {
      if (s.ready === false) box.append(el("p", "ac-how", s.note || "Whoever runs your Theta needs to turn this on first."));
      else {
        const go = el("button", "ac-go", `Sign in with ${s.name}`); go.type = "button";
        go.addEventListener("click", () => { if (T.state.demo) { T.toast("Demo mode: apps connect on the real server."); return; } location.href = "/api/apps/" + encodeURIComponent(c.id) + "/start"; });
        acts.append(go);
      }
    } else if (s.kind === "browser") {
      const go = el("button", "ac-go", "Open the sign-in page"); go.type = "button";
      go.addEventListener("click", async () => {
        if (T.state.demo) { T.toast("Demo mode: Theta's browser runs on the real server."); return; }
        go.disabled = true; err.textContent = "";
        try { await T.post("/api/live/act", {type: "goto", url: s.site}); T.close(); setTimeout(() => T.open("live"), 250); }
        catch (e) { err.textContent = e.message || "Theta's browser couldn't open it."; go.disabled = false; }
      });
      acts.append(go);
    } else if (s.kind === "via" && s.via) {
      const go = el("button", "ac-off", "Set up Home Assistant"); go.type = "button";
      go.addEventListener("click", () => open({id: s.via, name: "Home Assistant"}, target)); acts.append(go);
    }
    box.append(acts, err);
    body.replaceChildren(box);
  }
  function refresh() { try { T.emit("connections-changed", {}); window.dispatchEvent(new Event("protos:connections")); } catch (e) { /* the list reloads when it opens */ } }
  function open(c, host) {
    cur = c; target = host && host.isConnected ? host : null;
    (target || sh.body).replaceChildren(el("p", "fine", "Loading…"));
    if (!target) T.open("appconn");
    render();
  }
  window.ThetaApps = {open};

  // back from a sign-in
  const q = new URLSearchParams(location.search), okId = q.get("app_connected"), bad = q.get("app_failed");
  if (okId || bad) {
    const u = new URL(location.href); u.searchParams.delete("app_connected"); u.searchParams.delete("app_failed"); history.replaceState(history.state, "", u.href);
    setTimeout(() => { T.toast(okId ? "Connected." : "Couldn't connect: " + bad, 4000); T.open("settings", "connections"); }, 600);
  }
})();

/* Apps + Settings: the top-level screens (no-tab-bar shell). Both are new sheets; the
 * Settings sheet's Apps tab and every settings panel keep working exactly as before —
 * these screens only read the same endpoints and deep-link into the existing sheet.
 * - Apps: GET /api/connections (the list the old Settings > Apps rendered), grouped under
 *   INTEGRATIONS (third-party apps) and SYSTEM CONNECTIVITY (the Google account family,
 *   Vantage and web search — Theta's own pipes). A row opens the same connect sheet
 *   (window.ThetaApps.open) or follows the same connect_url / note / demo-toggle path
 *   as app.js's appRow. No new endpoint.
 * - Settings: grouped rows that deep-link into the existing Settings sheet tabs via
 *   T.open("settings", tab). No panel is moved and no setting is deleted: controls with
 *   no home in the three brief groups live under MORE SETTINGS, and Log out / About stay
 *   in the existing sheet's root (they are app.js handlers, not movable panels).
 * A dedicated web/features/settings.js + one features.js line would be the cleaner home
 * for the Settings screen; it lives here only because features.js is not this task's file. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el;
  const style = document.createElement("style");
  style.textContent = `
.ax, .st { display: flex; flex-direction: column; gap: 12px; padding: 4px 16px calc(24px + env(safe-area-inset-bottom)); max-width: 640px; margin: 0 auto; background: #000; }
.ax-head, .st-head { display: flex; align-items: center; gap: 12px; width: 100%; min-width: 0; }
.ax-menu, .st-menu { flex: none; width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(255,255,255,.12);
  background: rgba(255,255,255,.06); color: var(--text); display: flex; align-items: center; justify-content: center; padding: 0;
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); font-size: 20px; font-weight: 700; line-height: 1; padding-bottom: 2px; }
.ax-title, .st-title { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-xl); font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ax-pill { flex: none; font-size: var(--fs-sm); font-weight: 600; color: var(--text); background: rgba(255,255,255,.08);
  border: 1px solid rgba(255,255,255,.08); border-radius: 999px; padding: 6px 12px; }
.ax-sec, .st-sec { margin: 6px 4px 0; font-size: var(--fs-xs); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.ax-note { color: var(--muted); font-size: var(--fs-sm); margin: 2px 4px; }
/* one dark-glass group, iOS-native rows */
.ax-group, .st-group { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 18px;
  overflow: hidden; -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.ax-row, .st-row { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 14px; width: 100%;
  text-align: left; background: none; border: 0; color: var(--text); font: inherit; cursor: pointer; }
.ax-row + .ax-row, .st-row + .st-row { border-top: 1px solid rgba(255,255,255,.06); }
.ax-detail { padding: 6px 14px 14px; border-top: 1px solid rgba(255,255,255,.06); }
.st-row.static { cursor: default; }
.st-row.st-danger b, .st-row.st-danger .ios-ico { color: var(--bad-text); }
.ax-txt, .st-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.ax-txt b, .st-txt b { font-size: var(--fs-body); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ax-txt span, .st-txt span { color: var(--muted); font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* monochrome app icons: a dark-glass disc with the initial, no brand colour */
.ax-ic { flex: none; width: 40px; height: 40px; border-radius: 12px; background: rgba(255,255,255,.08);
  border: 1px solid rgba(255,255,255,.08); color: var(--text); display: grid; place-items: center;
  font-size: var(--fs-lg); font-weight: 700; }
.ax-ic.brand-logo { background: #fff; border-color: rgba(255,255,255,.14); }
.ax-ic.brand-logo svg { width: 22px; height: 22px; display: block; }
.ax-ic.tint-sms { background: rgba(52,199,89,.18); border-color: rgba(52,199,89,.35); color: #4cd964; }
.ax-ic.tint-bank { background: rgba(255,213,74,.16); border-color: rgba(255,213,74,.32); color: #ffd54a; }
.ax-ic.tint-browser { background: rgba(79,211,255,.16); border-color: rgba(79,211,255,.32); color: #4fd3ff; }
.ax-ic.tint-vantage { background: rgba(167,139,250,.18); border-color: rgba(167,139,250,.35); color: #b79cff; }
.ax-ic.tint-search { background: rgba(91,124,255,.18); border-color: rgba(91,124,255,.35); color: #7c9bff; }
.ax-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.ax-dot.on { background: var(--good); box-shadow: 0 0 8px rgba(76,208,125,.9); }
.ax-stat { flex: none; font-size: var(--fs-sm); font-weight: 600; color: var(--text-2); }
.ax-stat.on { color: var(--good); }
.ax-connect { flex: none; border: 0; border-radius: 999px; padding: 7px 14px; background: var(--fill); color: var(--text);
  font: inherit; font-size: var(--fs-sm); font-weight: 600; }
.ax-kind { flex: none; font-size: 11px; font-weight: 600; padding: 3px 8px; border-radius: 999px;
  background: rgba(255,255,255,.07); color: var(--text-2); border: 1px solid rgba(255,255,255,.08); }
.ax-kind.browser { background: rgba(79,211,255,.12); color: #7cdfff; border-color: rgba(79,211,255,.24); }
.ax-kind.oauth { background: rgba(167,139,250,.12); color: #c4b5fd; border-color: rgba(167,139,250,.24); }
.ax-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 4px; }
.ax-fbtn { border: 1px solid rgba(255,255,255,.1); border-radius: 999px; padding: 6px 12px; background: rgba(255,255,255,.04);
  color: var(--text-2); font: 600 12.5px/1.2 inherit; cursor: pointer; }
.ax-fbtn.on { background: var(--text); color: var(--bg); border-color: var(--text); }
.ax-chev, .st-chev { flex: none; color: var(--muted); font-size: 20px; }
`;
  document.head.append(style);

  function drawerBtn(cls) {
    if (T.drawerButton) { try { const b = T.drawerButton(); if (b) return b; } catch (e) {} }
    const b = el("button", cls, "="); b.type = "button"; b.setAttribute("aria-label", "Open menu");
    b.addEventListener("click", () => {
      if (T.drawer && typeof T.drawer.open === "function") T.drawer.open();
      else T.close();
    });
    return b;
  }

  // ---- monochrome icons ------------------------------------------------------
  // The #i-* sprite (web/index.html) covers most rows; the few shapes it lacks
  // (mail, chat bubble, code brackets, play, a text "A") are drawn here as small
  // inline stroke SVGs in the same 24×24, stroke-2, round-cap style — monochrome,
  // no brand colour, no emoji.
  function svgEl(children) {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", "2"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round");
    for (const [tag, attrs] of children) {
      const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      s.append(n);
    }
    return s;
  }
  const INLINE_ICON = {
    mail: [["rect", {x: "3.5", y: "5.5", width: "17", height: "13", rx: "2.5"}], ["path", {d: "M4.5 7.5l7.5 5.5 7.5-5.5"}]],
    chat: [["rect", {x: "3.5", y: "4.5", width: "17", height: "12", rx: "3"}], ["path", {d: "M9 16.5V20l4-3.5"}]],
    code: [["path", {d: "M8 6.5L3.5 12 8 17.5M16 6.5l4.5 5.5L16 17.5"}]],
    play: [["rect", {x: "3.5", y: "5.5", width: "17", height: "13", rx: "3"}], ["path", {d: "M10.5 9.5l4.5 2.5-4.5 2.5z", fill: "currentColor", stroke: "none"}]],
    "text-a": [["path", {d: "M5 19.5L12 5l7 14.5M7.3 14h9.4"}]],
  };
  function iconSvg(key) {
    if (INLINE_ICON[key]) return svgEl(INLINE_ICON[key]);
    return T.svg(key); // an #i-* sprite id; T.svg builds the <svg><use> node
  }

  // ---- Apps ------------------------------------------------------------------
  // Per-app monochrome icon: a sprite id, or an inline key from INLINE_ICON.
  // Anything unlisted falls back to i-link (a generic connection).
  const APP_ICON = {
    gmail: "mail", calendar: "i-cal", drive: "i-file", vantage: "i-pin", search: "i-search",
    googlesheets: "i-grid", youtube: "play", googlemaps: "i-pin",
    discord: "chat", telegram: "chat", slack: "chat", whatsapp: "i-phone",
    github: "code", vercel: "i-up", linear: "i-file", figma: "i-image",
    homeassistant: "i-gear", philipshue: "i-sparkle", plex: "i-image", icloud: "i-cal",
    strava: "i-gauge", fitbit: "i-wave", zoom: "i-camera", dropbox: "i-file",
    uber: "i-pin", doordash: "i-bag", instacart: "i-grid", airbnb: "i-image",
    venmo: "i-bag", paypal: "i-link", garmin: "i-repeat", evernote: "i-book",
    spotify: "i-wave", reddit: "chat", netflix: "i-image", notion: "i-book",
    todoist: "i-stop", obsidian: "i-book", bank: "i-db", phone: "i-phone",
    sms: "chat", "1password": "i-shield", bitwarden: "i-shield", browser: "i-link", giphy: "i-gif",
  };
  const LOGO_ALIAS = { google: "gmail", email: "gmail", twilio: "phone", telnyx: "phone", calls: "phone" };
  const TINT_CLASS = { sms: "tint-sms", bank: "tint-bank", browser: "tint-browser", vantage: "tint-vantage", search: "tint-search" };
  function appIcon(c) {
    const id = (c && c.id) || "";
    const logos = window.ThetaLogos || {};
    const logo = logos[id] || logos[LOGO_ALIAS[id]];
    if (logo) {
      const ic = el("div", "ax-ic app-ico brand-logo");
      const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
      p.setAttribute("d", logo[1]); p.setAttribute("fill", "#" + logo[0]);
      s.append(p); ic.append(s);
      return ic;
    }
    const tint = TINT_CLASS[id] ? " " + TINT_CLASS[id] : "";
    const ic = el("div", "ax-ic app-ico" + tint);
    ic.append(iconSvg(APP_ICON[id] || "i-link"));
    return ic;
  }
  // Short subtitles, condensed from each app's own server `what` (server/app*.py,
  // server/bank.py, server/calls.py, server/texts.py, server/vault.py,
  // server/browser.py, server/gifs.py) to 3–4 words, so nothing cuts off mid-word
  // at 390 px. A connected app shows its account instead — that is the row's
  // meaningful value. Unknown ids fall back to the server's own `what`,
  // ellipsized by the existing CSS.
  const SHORT_SUB = {
    gmail: "Search and send", calendar: "Events and invites", drive: "Files, Docs and Slides",
    vantage: "Events near you", search: "Live facts and prices", googlesheets: "Read and update sheets",
    youtube: "New videos and search", googlemaps: "Places and directions",
    discord: "Catch up on servers", telegram: "Read and send messages", slack: "Team channels",
    whatsapp: "Read and send messages", github: "Issues and pulls", vercel: "Deploys and their state",
    linear: "Issues, and new ones", figma: "Files and their comments",
    homeassistant: "Lights and locks", philipshue: "Lights on, off, dim",
    plex: "Watching and what's next", icloud: "Your Apple Calendar",
    strava: "Runs, rides, weekly totals", fitbit: "Sleep, steps, heart rate", zoom: "Your upcoming meetings",
    dropbox: "Find and read files", uber: "Price and book rides", doordash: "Reorder your favorites",
    instacart: "Build your grocery list", airbnb: "Search stays, track trips",
    venmo: "Request and pay friends", paypal: "Payments and send money",
    garmin: "Workouts, sleep, training", evernote: "Search and add notes",
    spotify: "Play and queue", reddit: "Subreddits you follow", netflix: "Track what you're watching",
    notion: "Notes and docs", todoist: "Add, sort, finish tasks", obsidian: "Read, add to vault",
    bank: "Balances and transactions", phone: "Calls you and others", sms: "Text your saved contacts",
    "1password": "Saved logins, unseen passwords", bitwarden: "Saved logins, unseen passwords",
    browser: "Reads sites, fills forms", giphy: "GIFs in the chat",
  };
  function shortSub(c) {
    if (c.connected && c.account) return c.account;
    return SHORT_SUB[c.id] || c.what || "";
  }
  // System connectivity: Theta's own pipes — the Google account family, Vantage and
  // web search (the built-ins from server/app.py connections(), plus any Google-cat
  // row). Everything else is a third-party integration.
  const SYS_IDS = new Set(["gmail", "calendar", "drive", "vantage", "search"]);
  const isSystem = c => SYS_IDS.has(c.id) || c.cat === "Google" || c.cat === "Theta";
  let appsSeq = 0, appsPill = null, appsHeadDone = false;
  const appsSh = T.sheet("apps", "Apps", () => renderApps());
  // Built lazily on first render, not at load, so the header always uses the shell's
  // button even if load order changes.
  function buildAppsHeadOnce() {
    if (appsHeadDone) return; appsHeadDone = true;
    const appsHead = appsSh.root.querySelector(".sheet-head");
    appsPill = el("span", "ax-pill", "0 connected");
    const appsHeadWrap = el("div", "ax-head");
    appsHeadWrap.append(drawerBtn("ax-menu"), el("h2", "ax-title", "Apps"), appsPill);
    appsHead.replaceChildren(appsHeadWrap);
  }

  // the same tap behaviour as the old Settings > Apps rows: setup apps open the
  // connect sheet, Google rows follow their connect_url, demo toggles in place.
  function openApp(c) {
    if (c.soon) { T.toast(`${c.name} isn't built yet. It's on the list.`, 3200); return; }
    if (c.setup && window.ThetaApps) { inline(c); return; }
    if (T.state.demo) {
      T.post("/api/connections/" + encodeURIComponent(c.id), {}).then(() => renderApps()).catch(() => {});
      return;
    }
    if (c.connect_url && !c.connected && /^\/api\//.test(c.connect_url)) { location.href = c.connect_url; return; }
    if (c.note && !c.connected) { T.toast(c.note, 5000); return; }
    T.toast(c.connected ? `${c.name} is connected.` : `${c.name} needs setting up on the server first.`, 3600);
  }
  // an app's connect panel opens under its row instead of on a page of its own; tapping the row again closes it
  function inline(c) {
    const row = document.querySelector(`#apps .ax-row[data-app="${CSS.escape(c.id)}"]`);
    const open = document.querySelector("#apps .ax-detail");
    if (open) { const was = open.dataset.app; open.remove(); if (was === c.id) return; }
    if (!row) { window.ThetaApps.open(c); return; }
    const panel = el("div", "ax-detail"); panel.dataset.app = c.id; row.after(panel);
    window.ThetaApps.open(c, panel);
  }
  const BROWSER_APPS = new Set(["uber", "doordash", "instacart", "airbnb", "venmo", "paypal", "netflix", "amazon", "reddit", "evernote"]);
  const appKindTag = c => {
    if (c.kind === "browser" || BROWSER_APPS.has(c.id)) return ["Browser", "browser"];
    if (c.kind === "oauth" || c.cat === "Google" || c.connect_url) return ["OAuth", "oauth"];
    if (c.id === "obsidian") return ["Local Vault", "browser"];
    if (c.setup || c.kind === "key") return ["API Key", ""];
    return null;
  };
  let appsFilter = "all";
  function appRow(c) {
    const r = el("button", "ax-row"); r.type = "button"; r.dataset.app = c.id;
    r.setAttribute("aria-label", `${c.name}: ${c.connected ? "Connected" : c.soon ? "Coming soon" : "Connect"}`);
    const ic = appIcon(c);
    const t = el("div", "ax-txt");
    t.append(el("b", null, c.name), el("span", null, shortSub(c)));
    r.append(ic, t);
    if (c.connected) {
      const dot = el("span", "ax-dot on");
      r.append(dot, el("span", "ax-stat on", "Connected"));
    } else if (c.soon) {
      r.append(el("span", "ax-dot"), el("span", "ax-stat", "Soon"));
    } else {
      const tag = appKindTag(c);
      if (tag) r.append(el("span", "ax-kind" + (tag[1] ? " " + tag[1] : ""), tag[0]));
      r.append(el("span", "ax-connect", "Connect"));
    }
    r.addEventListener("click", () => openApp(c));
    return r;
  }
  async function renderApps() {
    buildAppsHeadOnce();
    const my = ++appsSeq;
    const box = el("div", "ax");
    appsSh.body.replaceChildren(box);
    box.append(el("p", "ax-note", "Loading…"));
    let all = [];
    try {
      const j = await T.api("/api/connections");
      all = Array.isArray(j) ? j : (j.connections || []);
    } catch (e) { all = []; }
    if (my !== appsSeq || !box.isConnected) return;
    if (appsPill) appsPill.textContent = all.filter(c => c.connected).length + " connected";
    const drawList = () => {
      box.replaceChildren();
      const fbar = el("div", "ax-filters");
      const filters = [
        ["all", `All (${all.length})`],
        ["connected", `Connected (${all.filter(c => c.connected).length})`],
        ["browser", "Browser Sign-In"],
        ["setup", "Needs Setup"],
      ];
      for (const [fid, flbl] of filters) {
        const b = el("button", "ax-fbtn" + (appsFilter === fid ? " on" : ""), flbl); b.type = "button";
        b.addEventListener("click", () => { appsFilter = fid; drawList(); });
        fbar.append(b);
      }
      box.append(fbar);
      const match = c => {
        if (appsFilter === "connected") return !!c.connected;
        if (appsFilter === "browser") return c.kind === "browser" || BROWSER_APPS.has(c.id);
        if (appsFilter === "setup") return !c.connected && !c.soon;
        return true;
      };
      const items = all.filter(match);
      const group = (title, rows) => {
        if (!rows.length) return;
        box.append(el("div", "ax-sec", title));
        const g = el("div", "ax-group");
        for (const c of rows) g.append(appRow(c));
        box.append(g);
      };
      group("Connected", items.filter(c => c.connected));
      group("Integrations", items.filter(c => !isSystem(c) && !c.connected));
      group("System connectivity", items.filter(c => isSystem(c) && !c.connected));
      if (!items.length) box.append(el("p", "ax-note", "No apps in this filter."));
    };
    drawList();
  }
  window.addEventListener("protos:connections", () => { if (!appsSh.root.hidden) renderApps(); });

  // ---------------------------------------------------------------- Settings
  // Grouped rows that deep-link into the existing Settings sheet tabs, iOS-style:
  // a monochrome icon on the left, the active value in muted text next to the >
  // on the right. Values come from the same endpoints the Settings panels
  // themselves read (/api/settings, /api/look, /api/models/status,
  // /api/approvals/policy, /api/account, /api/connections) — a row with no single
  // live value shows none rather than an invented one. Background Runner is the
  // exception to the deep-link shape: it is a real switch on the row (see
  // runnerRow). Text Size follows the device (Dynamic Type; web/style.css), so
  // its value is "System".
  const stSh = T.sheet("settings-top", "Settings", () => renderSettings());
  let stHeadDone = false;
  function buildSettingsHeadOnce() {
    if (stHeadDone) return; stHeadDone = true;
    const stHead = stSh.root.querySelector(".sheet-head");
    const stHeadWrap = el("div", "st-head");
    stHeadWrap.append(drawerBtn("st-menu"), el("h2", "st-title", "Settings"));
    stHead.replaceChildren(stHeadWrap);
  }

  // Row icons: the #i-* sprite, plus the inline text-A for Text Size.
  const ST_ICON = {
    look: "i-sparkle", textsize: "text-a", model: "i-chip", cap: "i-gauge", runner: "i-repeat",
    gates: "i-shield", data: "i-db", profile: "i-person", personalize: "i-sliders", places: "i-pin",
    memory: "i-book", chips: "i-grid", notifications: "i-bell", usage: "i-file", apps: "i-link", logout: "i-logout",
  };
  function rowIcon(key) {
    const w = el("span", "ios-ico"); w.setAttribute("aria-hidden", "true");
    w.append(iconSvg(ST_ICON[key] || "i-gear"));
    return w;
  }
  function navRow(title, sub, tab, icon, value) {
    const r = el("button", "st-row ios-row"); r.type = "button";
    const t = el("div", "st-txt"); t.append(el("b", null, title), el("span", null, sub));
    r.append(rowIcon(icon), t);
    if (value) r.append(el("span", "ios-val", value));
    r.append(el("span", "st-chev", "›"));
    r.addEventListener("click", () => T.open("settings", tab));
    return r;
  }
  function infoRow(title, sub, icon, value) {
    const r = el("div", "st-row ios-row static");
    const t = el("div", "st-txt"); t.append(el("b", null, title), el("span", null, sub));
    r.append(rowIcon(icon), t);
    if (value) r.append(el("span", "ios-val", value));
    return r;
  }
  const fmtCap = v => {
    const n = Number(v);
    if (!n) return "Off";
    return "$" + (n % 1 ? n.toFixed(2) : String(n)) + "/day";
  };
  const fmtHour = h => { const n = Number(h) || 0; return (n % 12 || 12) + " " + (n < 12 ? "AM" : "PM"); };
  // Globe style names (web/features/look.js OPTS.style). T.lookOptions is the
  // live list when look.js has loaded; this copy is only the fallback.
  const STYLE_LABELS = {urchin: "Urchin", precision: "Precision", lumen: "Lumen", flow: "Flow", signal: "Signal",
    rings: "Rings", ribbons: "Ribbons", horizon: "Horizon", plasma: "Plasma", liquid: "Liquid", nebula: "Nebula",
    grid: "Grid", rain: "Rain", facet: "Facet", shards: "Shards", flock: "Flock", fireflies: "Fireflies",
    field: "Field", strings: "Strings", atom: "Atom", orrery: "Orrery"};
  function styleLabel(v) {
    const opts = (T.lookOptions && T.lookOptions.style) || [];
    const hit = opts.find(([, val]) => val === v);
    if (hit) return hit[0];
    return STYLE_LABELS[v] || String(v || "");
  }
  // Background Runner: a real iOS switch on the row. There is no dedicated
  // background_runner setting — the one existing setting that turns background
  // workers off is the shared daily budget (server/app.py: subagent_daily_usd,
  // "0 turns workers off"), so the switch drives that same key through the same
  // POST /api/settings every other setting uses. Off stores 0; on restores the
  // last non-zero budget (0.25 when there never was one). No new key, no new
  // endpoint. The switch's look is the app's own .switch (web/style.css).
  // The row's value reads On/Off (the switch state) rather than the cap —
  // "$0.25/day" next to the switch crowded the row so its own title ellipsized
  // to "Background…"; the Worker Cap row still shows the cap value.
  let lastCap = null; // last non-zero worker budget, restored when switched back on
  function runnerRow(cap, setCap) {
    const r = el("div", "st-row ios-row has-toggle");
    const t = el("div", "st-txt");
    t.append(el("b", null, "Background Runner"), el("span", null, "Routines and workers"));
    const val = el("span", "ios-val", cap > 0 ? "On" : "Off");
    const lab = el("label", "switch"), inp = el("input");
    inp.type = "checkbox"; inp.setAttribute("switch", ""); inp.setAttribute("aria-label", "Background Runner");
    inp.checked = cap > 0;
    lab.append(inp, el("i"));
    r.append(rowIcon("runner"), t, val, lab);
    r.addEventListener("click", e => { if (e.target !== inp) inp.click(); });
    inp.addEventListener("change", async () => {
      const on = inp.checked;
      if (T.state.demo) { inp.checked = !on; T.toast("Demo mode: settings change on the real server."); return; }
      if (!on && cap > 0) lastCap = cap;
      const target = on ? (lastCap != null ? lastCap : 0.25) : 0;
      inp.disabled = true;
      try {
        await T.post("/api/settings", {subagent_daily_usd: target});
        T.state.settings = Object.assign(T.state.settings || {}, {subagent_daily_usd: target});
        setCap(target);
        T.toast(on ? "Background Runner on." : "Background Runner off.");
      } catch (e) { inp.checked = !on; T.toast("Couldn't save that."); }
      inp.disabled = false;
    });
    return {row: r, sync(v) { cap = v; inp.checked = v > 0; val.textContent = v > 0 ? "On" : "Off"; }};
  }
  async function renderSettings() {
    buildSettingsHeadOnce();
    const box = el("div", "st");
    box.append(el("p", "ax-note", "Loading…"));
    stSh.body.replaceChildren(box);
    // Values come from the same endpoints the Settings panels themselves read;
    // each fetch is independent, so one failing leaves that row valueless rather
    // than blanking the screen. In demo mode nothing is fetched: the panels
    // themselves (models.js, account.js, approvals.js) skip their loads there too,
    // so demo values fall back to local defaults (look style, 25¢ cap).
    const demo = !!T.state.demo;
    const settled = await Promise.allSettled([
      demo ? Promise.reject(new Error("demo")) : T.api("/api/settings"),
      demo ? Promise.reject(new Error("demo")) : T.api("/api/look"),
      demo ? Promise.reject(new Error("demo")) : T.api("/api/models/status"),
      demo ? Promise.reject(new Error("demo")) : T.api("/api/approvals/policy"),
      demo ? Promise.reject(new Error("demo")) : T.api("/api/account"),
      demo ? Promise.reject(new Error("demo")) : T.api("/api/connections"),
      demo ? Promise.reject(new Error("demo")) : T.api("/api/desktop/ollama"),
    ]);
    if (!box.isConnected) return;
    const val = r => r.status === "fulfilled" ? r.value : null;
    const fetchedSettings = val(settled[0]);
    if (fetchedSettings) T.state.settings = Object.assign(T.state.settings || {}, fetchedSettings);
    const settings = T.state.settings || {};
    const look = val(settled[1]), models = val(settled[2]), policy = val(settled[3]);
    const account = val(settled[4]), conns = val(settled[5]), ollama = val(settled[6]);
    let cap = Number(settings.subagent_daily_usd ?? 0.25);
    if (!Number.isFinite(cap)) cap = 0.25;
    // the live values, each from its real source ("" = no single live value: the
    // row keeps its subtitle and no value, rather than an invented one)
    const lookStyle = (look && look.style) || (window.ThetaOrb && ThetaOrb.style) || "urchin";
    const lookVal = styleLabel(lookStyle);
    const everyday = models && Array.isArray(models.tiers) ? models.tiers.find(t => t.tier === "quick") : null;
    const modelVal = everyday && everyday.models && everyday.models[0] ? everyday.models[0].model : "";
    const autoN = Array.isArray(policy) ? policy.filter(r => r.auto).length : null;
    const gatesVal = autoN == null ? "" : (autoN === 0 ? "Ask first" : autoN + " automatic");
    const profileVal = (account && account.profile && (account.profile.name || account.profile.nickname)) || "";
    const pushOn = T.store && T.store("protos:push") === "1"; // app.js pushOn(), same check
    const quiet = Array.isArray(settings.quiet) ? settings.quiet : [22, 7];
    const notifVal = pushOn ? "On · " + fmtHour(quiet[0]) + "–" + fmtHour(quiet[1]) : "Off";
    const appsVal = Array.isArray(conns) ? conns.filter(c => c.connected).length + " connected" : "";
    // the Worker Cap row and the Runner switch show the same budget; one setter
    // keeps both in sync when the switch moves it.
    let capValEl = null, runnerSync = null;
    const setCap = v => {
      cap = v;
      if (capValEl) capValEl.textContent = fmtCap(v);
      if (runnerSync) runnerSync(v);
    };
    const sections = [];
    const group = (title, rows) => {
      const sec = el("div", "st-sec", title);
      const g = el("div", "st-group");
      for (const r of rows) g.append(r);
      box.append(sec, g);
      sections.push({sec, g, rows});
    };
    box.replaceChildren();

    // Live Settings search bar (filters top-level rows + deep-links into individual setting tabs)
    const DEEP_SETTINGS = [
      {title: "Primary Model & Routing", sub: "Models · Active model tiers and provider check", tab: "models", icon: "model", kw: "primary model routing deepseek anthropic gemini groq minimax check"},
      {title: "Local Models (Ollama)", sub: "Ollama · Download & manage local GPU models", tab: "__ollama__", icon: "model", kw: "ollama local model gpu qwen gemma llama download pull"},
      {title: "API Keys & Local Config", sub: "Desktop · DeepSeek, Anthropic, Gemini, MiniMax, Tavily, Garage Gym", tab: "__api__", icon: "model", kw: "api key minimax deepseek anthropic gemini groq tavily ollama local llm garage gym secret"},
      {title: "Worker Cap & Daily Budget", sub: "Workers · Daily spending limit for background workers", tab: "__workers__", icon: "cap", kw: "worker cap budget daily limit spending"},
      {title: "HDR & Glow", sub: "General & Look · Richer color and HDR on this device", tab: "general", icon: "look", kw: "hdr color glow display look"},
      {title: "Developer details", sub: "General & Look · Model names, server variables, token use", tab: "general", icon: "model", kw: "dev developer debug env variables"},
      {title: "Show token use", sub: "General & Look · Token counts and cost line under replies", tab: "general", icon: "usage", kw: "tokens cost usage price"},
      {title: "Agent names on Home", sub: "General & Look · Show each agent's name under its Matrix dot", tab: "general", icon: "look", kw: "home matrix dots names crew"},
      {title: "Quiet hours", sub: "Notifications · Hold orange alerts overnight", tab: "notifications", icon: "notifications", kw: "quiet sleep night do not disturb"},
      {title: "Proactive messages & Look ahead", sub: "Notifications · Briefs, initiative check-ins, push", tab: "notifications", icon: "notifications", kw: "proactive lookahead initiative push briefs"},
      {title: "Backup & Restore (.db)", sub: "Data, Usage & Backups · Download or restore Theta's database", tab: "data", icon: "data", kw: "backup restore database db export import drive"},
      {title: "Passkeys & Security", sub: "Approval Gates & Security · Sign-in passkeys and approval rules", tab: "security", icon: "gates", kw: "passkey webauthn auth login lock approval"},
      {title: "Time zone & Phone number", sub: "Profile · Name, nickname, timezone, phone", tab: "profile", icon: "profile", kw: "timezone tz time zone phone email name"},
      {title: "Tone, Warmth & Emoji", sub: "Personalization · How Theta talks to you", tab: "personalize", icon: "personalize", kw: "tone warmth enthusiasm emoji style instructions"},
    ];
    const searchWrap = el("div", "st-search-wrap");
    searchWrap.style.cssText = "position:sticky;top:0;z-index:4;padding:2px 0 12px;background:var(--bg,#000);";
    const searchPill = el("div", "st-search");
    searchPill.style.cssText = "display:flex;align-items:center;gap:8px;height:40px;padding:0 14px;border-radius:999px;background:var(--card,#1c1c1e);border:1px solid rgba(255,255,255,.1);";
    const sIco = iconSvg("i-search"); sIco.style.cssText = "width:16px;height:16px;color:var(--muted);flex:none;";
    const sInp = el("input"); sInp.type = "search"; sInp.placeholder = "Search settings...";
    sInp.setAttribute("aria-label", "Search settings");
    sInp.style.cssText = "flex:1;min-width:0;background:transparent;border:0;outline:0;color:var(--text);font-size:14px;";
    searchPill.append(sIco, sInp);
    searchWrap.append(searchPill);
    const deepSec = el("div", "st-sec", "Matching Settings"); deepSec.hidden = true;
    const deepGroup = el("div", "st-group"); deepGroup.hidden = true;
    const emptyMsg = el("p", "ax-note", "No matching settings."); emptyMsg.hidden = true;
    box.append(searchWrap, deepSec, deepGroup, emptyMsg);

    const capRow = el("button", "st-row ios-row"); capRow.type = "button";
    const capTxt = el("div", "st-txt");
    capTxt.append(el("b", null, "Worker Cap"), el("span", null, "Daily budget for background workers"));
    capValEl = el("span", "ios-val", fmtCap(cap));
    capRow.append(rowIcon("cap"), capTxt, capValEl, el("span", "st-chev", "›"));
    capRow.addEventListener("click", () => T.open("workers"));

    const runner = runnerRow(cap, setCap);
    runnerSync = v => runner.sync(v);

    // 1. Intelligence & Models
    const intelRows = [
      navRow("Models", "Primary model routing, tiers and provider check", "models", "model", modelVal),
    ];
    if (ollama && ollama.installed) {
      const olVal = ollama.running
        ? (ollama.models && ollama.models.length ? `${ollama.models.length} ready` : "Running")
        : "Stopped";
      const olRow = el("button", "st-row ios-row"); olRow.type = "button";
      const ot = el("div", "st-txt");
      ot.append(el("b", null, "Local Models (Ollama)"), el("span", null, "Managed by Theta · Download & run private AI on your GPU"));
      olRow.append(rowIcon("model"), ot, el("span", "ios-val", olVal), el("span", "st-chev", "›"));
      olRow.addEventListener("click", () => T.open("ollama-mgr"));
      intelRows.push(olRow);
    }
    if (window.thetaDesktop && window.thetaDesktop.openApiConfig) {
      const apiRow = el("button", "st-row ios-row"); apiRow.type = "button";
      const at = el("div", "st-txt");
      at.append(el("b", null, "AI Providers & Keys"), el("span", null, "DeepSeek, Anthropic, Gemini, MiniMax, Tavily & Garage Gym"));
      apiRow.append(rowIcon("model"), at, el("span", "st-chev", "›"));
      apiRow.addEventListener("click", () => window.thetaDesktop.openApiConfig());
      intelRows.push(apiRow);
    }
    group("Intelligence & Models", intelRows);

    // 2. Autonomy & Safety
    group("Autonomy & Safety", [
      runner.row,
      capRow,
      navRow("Approval Gates & Security", "Ask first rules, passkeys and sign-in", "security", "gates", gatesVal),
    ]);

    // 3. You & Theta
    group("You & Theta", [
      navRow("Profile", "Name, photo, phone and time zone", "profile", "profile", profileVal),
      navRow("Personalization", "Tone, instructions and preferences", "personalize", "personalize", ""),
      navRow("Memory", "What Theta remembers about you", "memory", "memory", ""),
      navRow("Places", "Home, work and places you go", "places", "places", ""),
      navRow("Chips & Skills", "Shortcuts and reusable skills", "chips", "chips", ""),
    ]);

    // 4. App & Display
    const appsRow = el("button", "st-row ios-row"); appsRow.type = "button";
    const apTxt = el("div", "st-txt");
    apTxt.append(el("b", null, "Connected Apps"), el("span", null, "Google, Calendar, Gmail and integrations"));
    appsRow.append(rowIcon("apps"), apTxt);
    if (appsVal) appsRow.append(el("span", "ios-val", appsVal));
    appsRow.append(el("span", "st-chev", "›"));
    appsRow.addEventListener("click", () => T.open("apps"));

    group("App & Display", [
      navRow("General & Look", "Theme color, HDR, developer details and feedback", "general", "look", lookVal),
      navRow("Notifications", "Push alerts, proactive check-ins and quiet hours", "notifications", "notifications", notifVal),
      appsRow,
      navRow("Data, Usage & Backups", "Token cost, local storage and .db backups", "data", "data", ""),
    ]);
    // Account: Log out (it lived on the old Settings list, retired Dec 2)
    const out = el("button", "st-row ios-row st-danger"); out.type = "button";
    const ot = el("div", "st-txt"); ot.append(el("b", null, "Log out"), el("span", null, "Your chats and memory stay on Theta"));
    out.append(rowIcon("logout"), ot);
    out.addEventListener("click", () => T.logout && T.logout());
    group("Account", [out]);

    function filterSettings() {
      const q = sInp.value.trim().toLowerCase();
      let visibleCount = 0;
      for (const s of sections) {
        let secHits = 0;
        for (const r of s.rows) {
          const hit = !q || (r.textContent || "").toLowerCase().includes(q);
          r.hidden = !hit;
          if (hit) { secHits++; visibleCount++; }
        }
        s.sec.hidden = secHits === 0;
        s.g.hidden = secHits === 0;
      }
      deepGroup.replaceChildren();
      if (q) {
        const hits = DEEP_SETTINGS.filter(d => (d.title + " " + d.sub + " " + d.kw).toLowerCase().includes(q));
        for (const d of hits) {
          if (d.tab === "__api__") {
            const btn = el("button", "st-row ios-row"); btn.type = "button";
            const t = el("div", "st-txt"); t.append(el("b", null, d.title), el("span", null, d.sub));
            btn.append(rowIcon(d.icon), t, el("span", "st-chev", "›"));
            btn.addEventListener("click", () => {
              if (window.thetaDesktop && window.thetaDesktop.openApiConfig) window.thetaDesktop.openApiConfig();
              else T.open("settings", "models");
            });
            deepGroup.append(btn);
          } else if (d.tab === "__ollama__") {
            const btn = el("button", "st-row ios-row"); btn.type = "button";
            const t = el("div", "st-txt"); t.append(el("b", null, d.title), el("span", null, d.sub));
            btn.append(rowIcon(d.icon), t, el("span", "st-chev", "›"));
            btn.addEventListener("click", () => T.open("ollama-mgr"));
            deepGroup.append(btn);
          } else if (d.tab === "__workers__") {
            const btn = el("button", "st-row ios-row"); btn.type = "button";
            const t = el("div", "st-txt"); t.append(el("b", null, d.title), el("span", null, d.sub));
            btn.append(rowIcon(d.icon), t, el("span", "st-chev", "›"));
            btn.addEventListener("click", () => T.open("workers"));
            deepGroup.append(btn);
          } else {
            deepGroup.append(navRow(d.title, d.sub, d.tab, d.icon, ""));
          }
          visibleCount++;
        }
        deepSec.hidden = hits.length === 0;
        deepGroup.hidden = hits.length === 0;
      } else {
        deepSec.hidden = true;
        deepGroup.hidden = true;
      }
      emptyMsg.hidden = visibleCount > 0;
    }
    sInp.addEventListener("input", filterSettings);
  }

  // ---- Built-in Local Models (Ollama) Manager Sheet -------------------------
  const RECOMMENDED_OLLAMA = [
    ["qwen3:14b", "Best all-round local agent (~9.5 GB)"],
    ["qwen3:8b", "Fast lightweight subagent (~5.5 GB)"],
    ["gemma3:12b", "Natural writing & vision (~8 GB)"],
    ["qwen2.5-coder:14b", "Local coding & shell specialist (~9.5 GB)"],
  ];
  let olPoll = null;
  const olSh = T.sheet("ollama-mgr", "Local Models (Ollama)", () => renderOllama());
  async function renderOllama() {
    if (olPoll) { clearInterval(olPoll); olPoll = null; }
    const box = el("div", "st");
    box.append(el("p", "ax-note", "Checking local Ollama..."));
    olSh.body.replaceChildren(box);
    let st;
    try { st = await T.api("/api/desktop/ollama"); }
    catch { box.replaceChildren(el("p", "ax-note", "Could not reach local Ollama API.")); return; }
    if (!box.isConnected) return;
    box.replaceChildren();

    // Status card
    box.append(el("div", "st-sec", "Local Engine"));
    const sg = el("div", "st-group");
    const sr = el("div", "st-row ios-row static");
    const stxt = el("div", "st-txt");
    stxt.append(
      el("b", null, st.running ? "Ollama is running" : (st.installed ? "Ollama is stopped" : "Ollama not installed")),
      el("span", null, st.running ? `Managed automatically by Theta at ${st.url}` : "Theta can start Ollama automatically on your GPU.")
    );
    sr.append(rowIcon("model"), stxt);
    if (st.installed && !st.running) {
      const startB = el("button", "btn-white", "Start"); startB.type = "button";
      startB.addEventListener("click", async () => {
        startB.disabled = true; startB.textContent = "Starting...";
        try { await T.post("/api/desktop/ollama/start", {}); renderOllama(); }
        catch { T.toast("Could not start Ollama."); startB.disabled = false; startB.textContent = "Start"; }
      });
      sr.append(startB);
    } else if (st.running) {
      sr.append(el("span", "ios-val", "Online"));
    }
    sg.append(sr);
    box.append(sg);

    // Active download banner
    if (st.pulling && (st.pulling.active || st.pulling.error)) {
      box.append(el("div", "st-sec", "Download"));
      const pg = el("div", "st-group");
      const pr = el("div", "st-row ios-row static");
      const pt = el("div", "st-txt");
      pt.append(
        el("b", null, st.pulling.active ? `Downloading ${st.pulling.model} (${st.pulling.pct}%)` : `Download error: ${st.pulling.model}`),
        el("span", null, st.pulling.error || st.pulling.status || "Working...")
      );
      pr.append(rowIcon("data"), pt);
      pg.append(pr);
      box.append(pg);
      if (st.pulling.active) olPoll = setInterval(() => { if (olSh.root.hidden) { clearInterval(olPoll); olPoll = null; } else renderOllama(); }, 2000);
    }

    // Installed models
    box.append(el("div", "st-sec", `Installed Models (${(st.models || []).length})`));
    const mg = el("div", "st-group");
    if (st.models && st.models.length) {
      for (const m of st.models) {
        const mr = el("div", "st-row ios-row static");
        const mt = el("div", "st-txt");
        mt.append(el("b", null, m.name), el("span", null, "Ready for any local-only agent"));
        mr.append(rowIcon("model"), mt, el("span", "ios-val", m.size_gb ? `${m.size_gb} GB` : ""));
        mg.append(mr);
      }
    } else {
      const mr = el("div", "st-row ios-row static");
      const mt = el("div", "st-txt");
      mt.append(el("b", null, "No local models downloaded yet"), el("span", null, "Pick a recommended model below to download it straight to your PC."));
      mr.append(rowIcon("model"), mt);
      mg.append(mr);
    }
    box.append(mg);

    // Recommended 1-click downloads
    const haveSet = new Set((st.models || []).map(m => m.name));
    box.append(el("div", "st-sec", "Recommended for Your GPU"));
    const rg = el("div", "st-group");
    for (const [name, desc] of RECOMMENDED_OLLAMA) {
      const rr = el("div", "st-row ios-row static");
      const rt = el("div", "st-txt");
      rt.append(el("b", null, name), el("span", null, desc));
      rr.append(rowIcon("model"), rt);
      if (haveSet.has(name) || haveSet.has(name + ":latest")) {
        rr.append(el("span", "ios-val", "Installed"));
      } else {
        const dl = el("button", "btn-dark", "Download"); dl.type = "button";
        dl.disabled = Boolean(st.pulling && st.pulling.active);
        dl.addEventListener("click", async () => {
          try { await T.post("/api/desktop/ollama/pull", {model: name}); T.toast(`Downloading ${name}...`); renderOllama(); }
          catch (e) { T.toast(e.message || "Download failed."); }
        });
        rr.append(dl);
      }
      rg.append(rr);
    }
    box.append(rg);

    // Custom pull input
    box.append(el("div", "st-sec", "Download Any Ollama Model"));
    const cg = el("div", "st-group");
    const cf = el("form", "st-row ios-row static");
    cf.style.gap = "8px";
    const cinp = el("input"); cinp.type = "text"; cinp.placeholder = "e.g. llama3.2, qwen3:30b-a3b";
    cinp.style.cssText = "flex:1;min-width:0;background:transparent;border:0;outline:0;color:var(--text);font-size:14px;";
    const cbtn = el("button", "btn-white", "Pull"); cbtn.type = "submit";
    cbtn.disabled = Boolean(st.pulling && st.pulling.active);
    cf.append(cinp, cbtn);
    cf.addEventListener("submit", async e => {
      e.preventDefault();
      const nm = cinp.value.trim(); if (!nm) return;
      try { await T.post("/api/desktop/ollama/pull", {model: nm}); T.toast(`Downloading ${nm}...`); renderOllama(); }
      catch (err) { T.toast(err.message || "Download failed."); }
    });
    cg.append(cf);
    box.append(cg);

    // Search Hugging Face (GGUF) and pull directly via Ollama hf.co/<owner>/<repo>:Q4_K_M
    box.append(el("div", "st-sec", "Search Hugging Face (GGUF)"));
    const hfg = el("div", "st-group");
    const hff = el("form", "st-row ios-row static");
    hff.style.gap = "8px";
    const hfinp = el("input"); hfinp.type = "text"; hfinp.placeholder = "Search Hugging Face GGUF (e.g. ui-tars, qwen3, llama)";
    hfinp.style.cssText = "flex:1;min-width:0;background:transparent;border:0;outline:0;color:var(--text);font-size:14px;";
    const hfbtn = el("button", "btn-dark", "Search HF"); hfbtn.type = "submit";
    hff.append(hfinp, hfbtn);
    const hfRes = el("div");
    hff.addEventListener("submit", async e => {
      e.preventDefault();
      const q = hfinp.value.trim(); if (!q) return;
      hfbtn.disabled = true; hfbtn.textContent = "Searching…";
      hfRes.replaceChildren();
      try {
        const j = await T.api("/api/desktop/huggingface?q=" + encodeURIComponent(q));
        const list = (j && Array.isArray(j.models)) ? j.models : [];
        if (!list.length) {
          hfRes.append(el("p", "ax-note", "No GGUF models found on Hugging Face for that query."));
        } else {
          for (const m of list) {
            const r = el("div", "st-row ios-row static");
            const t = el("div", "st-txt");
            const dlTxt = m.downloads >= 1000 ? `${Math.round(m.downloads / 1000)}k downloads` : `${m.downloads} downloads`;
            t.append(el("b", null, m.id), el("span", null, `${dlTxt} · ★ ${m.likes} · ${m.pull_id}`));
            const pbtn = el("button", "btn-dark", "Pull"); pbtn.type = "button";
            pbtn.disabled = Boolean(st.pulling && st.pulling.active);
            pbtn.addEventListener("click", async () => {
              try { await T.post("/api/desktop/ollama/pull", {model: m.pull_id}); T.toast(`Downloading ${m.pull_id}...`); renderOllama(); }
              catch (err) { T.toast(err.message || "Download failed."); }
            });
            r.append(rowIcon("model"), t, pbtn);
            hfRes.append(r);
          }
        }
      } catch (err) {
        hfRes.append(el("p", "ax-note", "Couldn't reach Hugging Face right now."));
      } finally {
        hfbtn.disabled = false; hfbtn.textContent = "Search HF";
      }
    });
    hfg.append(hff, hfRes);
    box.append(hfg);
  }
})();
