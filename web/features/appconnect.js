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
