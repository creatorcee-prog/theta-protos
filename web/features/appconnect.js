/* appconnect: connecting an app in Settings > Apps (server/connectors.py). Tapping a connector's row opens its sheet:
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
  let cur = null;

  async function load(id) {
    try { return await T.api("/api/apps/" + encodeURIComponent(id)); } catch (e) { return Object.assign({}, cur, {loadErr: e.message}); }
  }
  async function render() {
    const c = cur, s = await load(c.id), body = sh.body;
    sh.root.querySelector("h2").textContent = s.name || c.name;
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
      go.addEventListener("click", () => open({id: s.via, name: "Home Assistant"})); acts.append(go);
    }
    box.append(acts, err);
    body.replaceChildren(box);
  }
  function refresh() { try { T.emit("connections-changed", {}); window.dispatchEvent(new Event("protos:connections")); } catch (e) { /* the list reloads when it opens */ } }
  function open(c) { cur = c; sh.body.replaceChildren(el("p", "fine", "Loading…")); T.open("appconn"); render(); }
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
 * - Apps: GET /api/connections (the same list Settings > Apps renders), grouped under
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
.st-row.static { cursor: default; }
.ax-txt, .st-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.ax-txt b, .st-txt b { font-size: var(--fs-body); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ax-txt span, .st-txt span { color: var(--muted); font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* monochrome app icons: a dark-glass disc with the initial, no brand colour */
.ax-ic { flex: none; width: 40px; height: 40px; border-radius: 12px; background: rgba(255,255,255,.08);
  border: 1px solid rgba(255,255,255,.08); color: var(--text); display: grid; place-items: center;
  font-size: var(--fs-lg); font-weight: 700; }
.ax-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.ax-dot.on { background: var(--good); box-shadow: 0 0 8px rgba(76,208,125,.9); }
.ax-stat { flex: none; font-size: var(--fs-sm); font-weight: 600; color: var(--text-2); }
.ax-stat.on { color: var(--good); }
.ax-connect { flex: none; border: 0; border-radius: 999px; padding: 7px 14px; background: var(--fill); color: var(--text);
  font: inherit; font-size: var(--fs-sm); font-weight: 600; }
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

  // ---------------------------------------------------------------- Apps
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

  // the same tap behaviour as app.js's appRow (Settings > Apps): setup apps open the
  // connect sheet, Google rows follow their connect_url, demo toggles in place.
  function openApp(c) {
    if (c.soon) { T.toast(`${c.name} isn't built yet. It's on the list.`, 3200); return; }
    if (c.setup && window.ThetaApps) { window.ThetaApps.open(c); return; }
    if (T.state.demo) {
      T.post("/api/connections/" + encodeURIComponent(c.id), {}).then(() => renderApps()).catch(() => {});
      return;
    }
    if (c.connect_url && !c.connected && /^\/api\//.test(c.connect_url)) { location.href = c.connect_url; return; }
    if (c.note && !c.connected) { T.toast(c.note, 5000); return; }
    T.toast(c.connected ? `${c.name} is connected.` : `${c.name} needs setting up on the server first.`, 3600);
  }
  function appRow(c) {
    const r = el("button", "ax-row"); r.type = "button";
    r.setAttribute("aria-label", `${c.name}: ${c.connected ? "Connected" : c.soon ? "Coming soon" : "Connect"}`);
    const ic = el("div", "ax-ic", (c.name || "?").trim()[0].toUpperCase());
    const t = el("div", "ax-txt");
    t.append(el("b", null, c.name), el("span", null, c.account ? c.account : (c.what || "")));
    r.append(ic, t);
    if (c.connected) {
      const dot = el("span", "ax-dot on");
      r.append(dot, el("span", "ax-stat on", "Connected"));
    } else if (c.soon) {
      r.append(el("span", "ax-dot"), el("span", "ax-stat", "Soon"));
    } else {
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
    box.replaceChildren();
    const group = (title, items) => {
      if (!items.length) return;
      box.append(el("div", "ax-sec", title));
      const g = el("div", "ax-group");
      for (const c of items) g.append(appRow(c));
      box.append(g);
    };
    group("Integrations", all.filter(c => !isSystem(c)));
    group("System connectivity", all.filter(isSystem));
    if (!all.length) box.append(el("p", "ax-note", "No apps listed. Connect one in Settings > Apps."));
  }
  window.addEventListener("protos:connections", () => { if (!appsSh.root.hidden) renderApps(); });

  // ---------------------------------------------------------------- Settings
  // Grouped rows that deep-link into the existing Settings sheet tabs. Two rows have
  // no existing control to link to, and are honest about it: Text Size follows the
  // device (Dynamic Type; web/style.css) and Background Runner has no dedicated
  // toggle — routines and workers are the nearest real controls.
  const stSh = T.sheet("settings-top", "Settings", () => renderSettings());
  let stHeadDone = false;
  function buildSettingsHeadOnce() {
    if (stHeadDone) return; stHeadDone = true;
    const stHead = stSh.root.querySelector(".sheet-head");
    const stHeadWrap = el("div", "st-head");
    stHeadWrap.append(drawerBtn("st-menu"), el("h2", "st-title", "Settings"));
    stHead.replaceChildren(stHeadWrap);
  }

  function navRow(title, sub, tab) {
    const r = el("button", "st-row"); r.type = "button";
    const t = el("div", "st-txt"); t.append(el("b", null, title), el("span", null, sub));
    r.append(t, el("span", "st-chev", "›"));
    r.addEventListener("click", () => T.open("settings", tab));
    return r;
  }
  function infoRow(title, sub) {
    const r = el("div", "st-row static");
    const t = el("div", "st-txt"); t.append(el("b", null, title), el("span", null, sub));
    r.append(t);
    return r;
  }
  function renderSettings() {
    buildSettingsHeadOnce();
    const box = el("div", "st");
    const group = (title, rows) => {
      box.append(el("div", "st-sec", title));
      const g = el("div", "st-group");
      for (const r of rows) g.append(r);
      box.append(g);
    };
    group("Appearance", [
      navRow("Look", "Accent, globe style and dots", "general"),
      infoRow("Text Size", "Follows your device's text size"),
    ]);
    group("Intelligence", [
      navRow("Primary Model", "Which model answers, and Check", "general"),
      navRow("Worker Cap", "Daily budget for background workers", "agentwork"),
    ]);
    group("Autonomy & Privacy", [
      navRow("Background Runner", "Routines and workers", "agentwork"),
      navRow("Approval Gates", "Ask first, or just do it", "security"),
      navRow("Memory & Data", "What's stored, and your data", "data"),
    ]);
    group("More Settings", [
      navRow("Profile", "Name, photo, how Theta talks to you", "profile"),
      navRow("Personalization", "Your instructions and preferences", "personalize"),
      navRow("Places", "Home, work and the places you go", "places"),
      navRow("Memory", "What Theta remembers about you", "memory"),
      navRow("Chips", "Shortcuts and skills", "chips"),
      navRow("Notifications", "Push and quiet hours", "notifications"),
      navRow("Usage", "Cost, models and calls", "usage"),
      navRow("Apps", "Connected apps and services", "connections"),
    ]);
    stSh.body.replaceChildren(box);
  }
})();
