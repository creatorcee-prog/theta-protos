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
  // Keep Location and Sign-in inside Security (per sorted Settings layout),
  // and merge Personalization + Places into Profile, Workers into Theta & Models.
  joinTab("personalize", "profile", null, "Personalization");
  joinTab("places", "profile", null, "Places");
  joinTab("agentwork", "models", null, "Background Runner & Workers");

  // Helper: mount a persistent grouped card section inside any Settings tab
  function tabSection(hostTab, id, title, fill) {
    const target = $("tab-" + hostTab); if (!target) return;
    const wrap = T.el("section", "condensed"); wrap.dataset.from = id;
    const h = T.el("h3", "sec", title), g = T.el("div", "group");
    wrap.append(h, g);
    const keep = () => { if (!target.contains(wrap)) target.append(wrap); };
    keep(); new MutationObserver(keep).observe(target, {childList: true});
    const run = () => { keep(); fill(g); };
    T.on("settings-page", d => { if (d && d.page === hostTab) setTimeout(run, 40); });
    return run;
  }

  // 1. Theta & Models: Local GPU Models, Cloud LLM Keys, Default Thinking Effort
  tabSection("models", "models-local", "Local GPU, Keys & Thinking", g => {
    g.replaceChildren();
    const row = (bText, sText, btnText, onClick) => {
      const r = T.el("div", "row-set"), t = T.el("div", "txt");
      t.append(T.el("b", null, bText), T.el("span", null, sText));
      const b = T.el("button", "btn-dark", btnText); b.type = "button";
      b.addEventListener("click", onClick);
      r.append(t, b); return r;
    };
    g.append(row("Installed GPU Models (Ollama)", "Manage local models, VRAM & downloads", "Manage", () => T.open("ollama-mgr")));
    if (window.thetaDesktop && window.thetaDesktop.openApiConfig) {
      g.append(row("Cloud LLM Keys & Local URL", "DeepSeek, Anthropic, Gemini, MiniMax & Ollama URL", "Configure", () => window.thetaDesktop.openApiConfig()));
    }
    const tr = T.el("div", "row-set"), tt = T.el("div", "txt");
    tt.append(T.el("b", null, "Default Thinking Effort"), T.el("span", null, "Controls local & cloud reasoning depth"));
    const sel = T.el("select"); sel.setAttribute("aria-label", "Default Thinking Effort");
    for (const [val, lbl] of [["auto", "Auto (Smart)"], ["low", "Low (Fast)"], ["medium", "Medium"], ["high", "High (Deep)"]]) {
      const o = T.el("option", null, lbl); o.value = val; sel.append(o);
    }
    try { sel.value = localStorage.getItem("protos:think") || "auto"; } catch (e) {}
    sel.addEventListener("change", () => {
      try { localStorage.setItem("protos:think", sel.value); } catch (e) {}
      T.toast("Thinking effort set to " + sel.value + ".");
    });
    tr.append(tt, sel);
    g.append(tr);
  });

  // 2. Memory: Post-Turn Learning Queue (Approve / Reject auto-distilled facts & skills)
  tabSection("memory", "learn-queue", "Learning Queue", async g => {
    g.replaceChildren(T.el("div", "row-set", "Checking learned proposals…"));
    try {
      const res = await T.api("/api/learn/pending");
      const items = (res && res.pending) || [];
      g.replaceChildren();
      if (!items.length) {
        const r = T.el("div", "row-set"), t = T.el("div", "txt");
        t.append(T.el("b", null, "No pending updates"), T.el("span", null, "When Theta learns a new preference or playbook, it appears here for 1-tap approval."));
        r.append(t); g.append(r); return;
      }
      for (const p of items) {
        const r = T.el("div", "row-set"), t = T.el("div", "txt");
        const title = p.kind === "skill" ? `Skill: ${p.skill_name || "update"}` : `${String(p.kind || "memory").toUpperCase()}.md`;
        t.append(T.el("b", null, title), T.el("span", null, p.fact || p.skill_description || p.reason || ""));
        const acts = T.el("div", null); acts.style.cssText = "display:flex;gap:6px;flex:none;";
        const okBtn = T.el("button", "btn-dark", "Approve"); okBtn.type = "button";
        const noBtn = T.el("button", "btn-dark", "Reject"); noBtn.type = "button";
        const decide = async dec => {
          okBtn.disabled = noBtn.disabled = true;
          try { await T.post("/api/learn/pending", {id: p.id, decision: dec}); r.remove(); T.toast(dec === "approve" ? "Applied." : "Dismissed."); }
          catch (e) { okBtn.disabled = noBtn.disabled = false; T.toast("Failed to save."); }
        };
        okBtn.addEventListener("click", () => decide("approve"));
        noBtn.addEventListener("click", () => decide("reject"));
        acts.append(okBtn, noBtn);
        r.append(t, acts); g.append(r);
      }
    } catch (e) {
      g.replaceChildren();
      const r = T.el("div", "row-set"), t = T.el("div", "txt");
      t.append(T.el("b", null, "Learning Queue"), T.el("span", null, "Unavailable offline."));
      r.append(t); g.append(r);
    }
  });

  // 3. Apps & Connections: Search & Tools Keys + MCP Connections manager
  section("apps", "MCP Connections & Tool Keys", async box => {
    const g = T.el("div", "group");
    box.replaceChildren(g);
    if (window.thetaDesktop && window.thetaDesktop.openApiConfig) {
      const kr = T.el("div", "row-set"), kt = T.el("div", "txt");
      kt.append(T.el("b", null, "Search & Tools Keys"), T.el("span", null, "Tavily web search, Garage Gym & external tool keys"));
      const kb = T.el("button", "btn-dark", "Configure"); kb.type = "button";
      kb.addEventListener("click", () => window.thetaDesktop.openApiConfig());
      kr.append(kt, kb); g.append(kr);
    }
    try {
      const res = await T.api("/api/mcp/servers");
      const srvs = (res && res.servers) || {};
      const names = Object.keys(srvs);
      if (!names.length) {
        const er = T.el("div", "row-set"), et = T.el("div", "txt");
        et.append(T.el("b", null, "No MCP servers connected"), T.el("span", null, "Add a stdio MCP server below (saved to ~/.config/theta-protos/mcp.json)."));
        er.append(et); g.append(er);
      }
      for (const name of names) {
        const spec = srvs[name] || {};
        const r = T.el("div", "row-set"), t = T.el("div", "txt");
        t.append(T.el("b", null, name), T.el("span", null, [spec.command].concat(spec.args || []).join(" ")));
        const del = T.el("button", "btn-dark", "Remove"); del.type = "button";
        del.addEventListener("click", async () => {
          const next = Object.assign({}, srvs); delete next[name];
          try { await T.post("/api/mcp/servers", {mcpServers: next}); r.remove(); T.toast("Removed MCP server " + name); }
          catch (e) { T.toast("Couldn't remove server."); }
        });
        r.append(t, del); g.append(r);
      }
      // Inline Add MCP Server row
      const addRow = T.el("div", "row-set"); addRow.style.cssText = "flex-direction:column;align-items:stretch;gap:8px;";
      const nIn = T.el("input"); nIn.placeholder = "Server name (e.g. filesystem)"; nIn.style.cssText = "padding:8px 10px;border-radius:10px;background:#141417;border:1px solid rgba(255,255,255,.12);color:var(--text);font:inherit;";
      const cIn = T.el("input"); cIn.placeholder = "Command & args (e.g. npx -y @modelcontextprotocol/server-filesystem /tmp)"; cIn.style.cssText = "padding:8px 10px;border-radius:10px;background:#141417;border:1px solid rgba(255,255,255,.12);color:var(--text);font:inherit;";
      const addBtn = T.el("button", "btn-dark", "+ Add MCP Server"); addBtn.type = "button";
      addBtn.addEventListener("click", async () => {
        const nm = nIn.value.trim(), parts = cIn.value.trim().split(/\s+/).filter(Boolean);
        if (!nm || !parts.length) { T.toast("Enter a server name and command."); return; }
        const next = Object.assign({}, srvs, {[nm]: {command: parts[0], args: parts.slice(1)}});
        try { await T.post("/api/mcp/servers", {mcpServers: next}); T.toast("Added MCP server " + nm); nIn.value = ""; cIn.value = ""; }
        catch (e) { T.toast("Couldn't save MCP server."); }
      });
      addRow.append(nIn, cIn, addBtn);
      g.append(addRow);
    } catch (e) {}
  });

  // 4. Data, Usage & Backups: Log Out grouped inside Data
  tabSection("data", "data-account", "Account", g => {
    g.replaceChildren();
    const r = T.el("div", "row-set"), t = T.el("div", "txt");
    t.append(T.el("b", null, "Log out"), T.el("span", null, "Your chats and memory stay on Theta"));
    const b = T.el("button", "btn-dark", "Log out"); b.type = "button";
    b.style.color = "#ff453a";
    b.addEventListener("click", () => T.logout && T.logout());
    r.append(t, b); g.append(r);
  });
})();
