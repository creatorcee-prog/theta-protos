/* agents: the assistants beside Theta (server/agents.py). On Home, a row under Theta's globe: one button per agent
   (a small globe in its own look, its name, a count of replies waiting) and "New agent". One sheet makes or edits
   any of them, Theta included: name (and job), look (shape, color, dots), instructions (and apps), personality.
   In a chat, the ... menu has "Edit <name>". Uses window.Theta (app.js). DOM only. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T || !T.agents) return;
  const {el, svg, toast} = T, $ = id => document.getElementById(id);
  // the drawer renders the agents list (its Agents section); expose the editor so its "New" pill can open it
  T.agents.new = () => editor(null);

  // ready-made starts: tap one to fill the form, then change anything
  const STARTS = [
    {name: "Job hunter", color: "#4cd07d", about: "Finds jobs that fit me and keeps my applications moving",
     instructions: "Look for roles that match my experience and what I've said I want. Keep a short list of open applications and what's next on each. Draft cover letters in my voice for me to check. Never apply or email anyone without asking me.",
     apps: ["email", "calendar", "drive", "browser"]},
    {name: "Coach", color: "#ffb35c", about: "Keeps me on track with training, sleep and food",
     instructions: "Be encouraging but direct. Check in on workouts and sleep, suggest the next session, and keep it realistic for my week. No medical advice: send me to a doctor for anything that sounds like an injury.",
     apps: ["calendar"]},
    {name: "Money", color: "#ffd54a", about: "Watches my spending and subscriptions",
     instructions: "Watch for unusual charges, upcoming bills and subscriptions I may have forgotten. Give me plain numbers from my accounts, never guesses. Don't move money.",
     apps: ["money", "email"]},
    {name: "Trip planner", color: "#a78bfa", about: "Plans trips: flights, places to stay, what to do",
     instructions: "Plan around my budget and dates. Compare a few real options with prices and links. Put the plan in my calendar when I say yes.",
     apps: ["calendar", "browser", "email"]},
    {name: "Study buddy", color: "#ff7ab6", about: "Helps me learn: explains, quizzes, plans study time",
     instructions: "Explain simply first, then go deeper if I ask. Quiz me with short questions. Plan study sessions in my calendar.",
     apps: ["calendar", "drive"]},
  ];
  let APPS = [{key: "email", label: "Email"}, {key: "calendar", label: "Calendar"}, {key: "drive", label: "Drive and docs"},
              {key: "texts", label: "Texts and contacts"}, {key: "calls", label: "Phone calls"}, {key: "browser", label: "Browser"},
              {key: "money", label: "Bank"}, {key: "routines", label: "Routines"}, {key: "images", label: "Images"}];
  let COLORS = ["#4fd3ff", "#a78bfa", "#ff7ab6", "#ffb35c", "#4cd07d", "#ff6a5c", "#5b7cff", "#ffd54a"];

  const css = document.createElement("style");
  css.textContent = `
/* a sideways-scrolling box in Home's grid may shrink to nothing (it did: 6 px), so it holds its chips' height */
.ag-row { min-height: 54px; flex: none; display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; padding: 4px 16px 2px; margin-top: 6px; justify-content: safe center; max-width: 100%; }
.ag-row::-webkit-scrollbar { display: none; }
.ag-chip { flex: none; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 6px 14px 6px 8px; border-radius: var(--r-pill);
  background: var(--fill); border: 1px solid var(--fill-2); font-size: var(--fs-sm); position: relative; }
.ag-chip.on { border-color: color-mix(in srgb, var(--ag) 70%, transparent); }
.ag-dot { width: 26px; height: 26px; border-radius: 50%; flex: none;
  background: radial-gradient(circle at 38% 34%, #fff 0 8%, color-mix(in srgb, var(--ag) 85%, #fff) 22%, var(--ag) 48%, color-mix(in srgb, var(--ag) 30%, #000) 100%);
  box-shadow: 0 0 12px color-mix(in srgb, var(--ag) 55%, transparent); }
.ag-mini { width: 32px; height: 32px; flex: none; display: block; margin: -3px 0; }
.ag-new .ag-dot { background: var(--fill-2); box-shadow: none; display: grid; place-items: center; color: var(--text-2); }
.ag-new .ag-dot svg { width: 14px; height: 14px; }
.ag-badge { position: absolute; top: -3px; right: -3px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: var(--r-pill);
  background: var(--danger); color: #fff; font-size: var(--fs-2xs); font-weight: 700; display: grid; place-items: center; }
.ag-form { display: flex; flex-direction: column; gap: 12px; padding-bottom: 8px; }
.ag-hero { display: grid; justify-items: center; gap: 6px; padding: 4px 0 6px; }
.ag-pv { width: 150px; height: 150px; display: block; margin: -6px 0; }
.ag-pv.ag-crew { width: 100%; max-width: 360px; height: auto; aspect-ratio: 11 / 7; margin: 0; }
/* the look rows are compact here: smaller tiles, so a family fits four or five across */
#agent-edit .sheet-body { padding-bottom: 0; }  /* the Save bar sits at the very bottom, nothing shows under it */
#agent-edit .lk-tile { width: 70px; padding: 4px 2px 6px; font-size: var(--fs-xs); }
#agent-edit .lk-tile canvas { width: 54px; height: 54px; }
#agent-edit .lk-fam { margin: 2px 2px 2px; font-size: var(--fs-xs); }
.ag-hero input { width: 100%; max-width: 360px; text-align: center; background: transparent; border: 0; border-bottom: 1px solid var(--fill-2); color: var(--text); padding: 8px 6px; }
.ag-hero input:focus { outline: none; border-bottom-color: var(--accent); }
.ag-hero .ag-name { font-size: var(--fs-xl); font-weight: 600; }
.ag-hero .ag-job { font-size: var(--fs-sm); color: var(--text-2); }
.ag-card { background: var(--card); border-radius: 18px; padding: 14px; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.ag-h { margin: 0 2px; font-size: var(--fs-callout); font-weight: 600; }
.ag-look { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ag-sub { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ag-starts { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; margin: 0 -2px; padding: 2px; }
.ag-starts button { flex: none; min-height: 40px; padding: 0 14px; border-radius: var(--r-pill); background: var(--fill); border: 1px solid var(--fill-2); font-size: var(--fs-sm); }
.ag-f label, .ag-l { display: block; font-size: var(--fs-xs); color: var(--muted); margin: 4px 2px 2px; text-transform: uppercase; letter-spacing: .04em; }
.ag-f input, .ag-f textarea, .ag-f select { width: 100%; background: var(--fill); border: 1px solid var(--fill-2); border-radius: var(--r-m); padding: 12px 14px; font-size: var(--fs-body); color: var(--text); }
.ag-f textarea { min-height: 110px; resize: vertical; line-height: 1.4; }
.ag-colors { display: flex; gap: 8px; flex-wrap: wrap; }
.ag-colors button { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; }
.ag-colors button span { width: 28px; height: 28px; border-radius: 50%; background: var(--ag); }
.ag-colors button[aria-checked="true"] { box-shadow: inset 0 0 0 2px var(--ag); }
.ag-apps { display: flex; flex-wrap: wrap; gap: 8px; }
.ag-apps button { min-height: 38px; padding: 0 14px 0 10px; border-radius: var(--r-pill); background: var(--fill); border: 1px solid var(--fill-2); font-size: var(--fs-sm); color: var(--text-2); display: inline-flex; align-items: center; gap: 7px; }
.ag-apps button[aria-pressed="true"] { background: color-mix(in srgb, var(--accent) 22%, var(--fill)); border-color: var(--accent); color: var(--text); }
.ag-app-ico { width: 18px; height: 18px; border-radius: 5px; background: #fff; display: grid; place-items: center; flex: none; }
.ag-app-ico svg { width: 12px; height: 12px; display: block; }
.ag-app-ico.mono { background: rgba(255,255,255,.1); color: var(--text); }
.ag-pz { display: flex; flex-direction: column; gap: 4px; }
.ag-seg { display: flex; flex-wrap: wrap; gap: 4px; padding: 3px; border-radius: 18px; background: var(--fill); }
.ag-seg button { flex: 1 0 auto; min-height: 34px; padding: 0 12px; border-radius: var(--r-pill); font-size: var(--fs-sm); color: var(--text-2); white-space: nowrap; }
.ag-seg button[aria-checked="true"] { background: var(--fill-2); color: var(--text); font-weight: 600; }
.ag-note { font-size: var(--fs-xs); color: var(--muted); margin: 4px 2px 0; }
.ag-actions { display: flex; gap: 10px; position: sticky; bottom: 0; padding: 14px 0 calc(var(--sab) + 14px); background: linear-gradient(transparent, var(--bg) 26%); }
.ag-actions .ag-save { flex: 1; min-height: 50px; border-radius: var(--r-pill); background: var(--text); color: var(--bg); font-weight: 600; }
.ag-actions .ag-del { min-height: 50px; padding: 0 18px; border-radius: var(--r-pill); background: var(--fill); color: var(--bad-text); }
.ag-addr { font: 500 var(--fs-sm)/1.3 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text-2); margin: -6px 2px 0; user-select: all; }
.wk { width: 100%; max-width: 560px; padding: 0 16px; box-sizing: border-box; margin-top: 8px; display: grid; gap: 6px; }
.wk-h { display: flex; align-items: baseline; justify-content: space-between; margin: 4px 2px 2px; }
.wk-h h3 { margin: 0; font-size: var(--fs-callout); font-weight: 600; }
.wk-h span { font-size: var(--fs-xs); color: var(--muted); }
.wk-row { display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 6px 6px 6px 12px; border-radius: var(--r-m); background: var(--fill); text-align: left; width: 100%; }
.wk-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; background: var(--ag); }
.wk-row.running .wk-dot { animation: wkPulse 1.2s ease-in-out infinite; box-shadow: 0 0 10px var(--ag); }
@keyframes wkPulse { 50% { opacity: .35; } }
.wk-t { flex: 1; min-width: 0; display: grid; justify-items: start; text-align: left; }
.wk-t b { font-size: var(--fs-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wk-t small { font-size: var(--fs-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wk-stop { flex: none; min-height: 36px; padding: 0 12px; border-radius: var(--r-pill); background: var(--fill-2); font-size: var(--fs-s); }
html[data-agent]:not([data-agent="theta"]) #chat-name { border-color: color-mix(in srgb, var(--agc, var(--accent)) 50%, transparent); }
`;
  document.head.append(css);

  // ---- Home: the agents row under Theta's globe
  const hero = $("home-bot");
  const row = el("div", "ag-row"); row.setAttribute("role", "list"); row.setAttribute("aria-label", "Your agents");
  if (hero) hero.after(row);
  function renderRow() {
    row.replaceChildren();
    const list = T.agents.list().filter(a => a.id !== "theta"), cur = T.agents.current();
    for (const a of list) {
      const b = el("button", "ag-chip" + (a.id === cur ? " on" : "")); b.type = "button"; b.setAttribute("role", "listitem"); b.dataset.agent = a.id;
      b.style.setProperty("--ag", a.color || "var(--accent)");
      const n = (T.state.unreadBy || {})[a.id] || 0;
      const mini = el("canvas", "ag-mini"); mini.setAttribute("aria-hidden", "true");
      b.append(mini, el("span", null, a.name));
      if (window.ThetaOrb) requestAnimationFrame(() => ThetaOrb.mount(mini, {dots: 90, scale: 1.45, dotK: 1.4, glow: 0.8, maxDpr: 3,
        color: a.color || undefined, style: (a.look && a.look.style) || "urchin", shape: (a.look && a.look.dot) || "circle"}));
      if (n) b.append(el("span", "ag-badge", String(Math.min(n, 99))));
      b.setAttribute("aria-label", `Open chat with ${a.name}` + (a.about ? `, ${a.about}` : "") + (n ? `, ${n} new` : ""));
      b.addEventListener("click", () => T.agents.open(a.id));
      b.addEventListener("contextmenu", e => { e.preventDefault(); editor(a); });  // right-click or long-press: edit
      row.append(b);
    }
    const nb = el("button", "ag-chip ag-new"); nb.type = "button"; nb.setAttribute("role", "listitem");
    const d = el("span", "ag-dot"); d.append(svg("i-plus")); nb.append(d, el("span", null, list.length ? "New" : "New agent"));
    nb.setAttribute("aria-label", "Make a new agent");
    nb.addEventListener("click", () => editor(null));
    row.append(nb);
  }
  renderRow(); // at once, not only on the "agents" event: the boot load can emit before this file runs, and
  // until it re-renders there is no "New agent" button at all (the new-agent flow never opens in demo mode)
  // ---- Home: background workers, running and lately finished (server/workers.py)
  const wk = el("div", "wk"); wk.hidden = true; row.after(wk);
  let wkT = 0, wkData = null;
  const ago = t => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 1 ? "just now" : m < 60 ? m + " min ago" : Math.round(m / 60) + " h ago"; };
  async function loadWorkers() {
    clearTimeout(wkT);
    if (!T.state.ready && !T.state.demo) { wkT = setTimeout(loadWorkers, 2000); return; }
    try { wkData = await T.api("/api/workers"); } catch (e) { wkData = null; }
    T.emit("workers", wkData);  // Home acts out what each agent's workers are doing (web/features/props.js)
    renderWorkers();
    const running = wkData && wkData.jobs.some(j => j.state === "running");
    wkT = setTimeout(loadWorkers, running ? 4000 : 60000);
  }
  function renderWorkers() {
    wk.replaceChildren();
    const day = Date.now() / 1000 - 86400, jobs = ((wkData && wkData.jobs) || []).filter(j => j.state === "running" || (j.ended || j.started) > day).slice(0, 5);
    wk.hidden = !jobs.length; if (!jobs.length) return;
    const h = el("div", "wk-h"); h.append(el("h3", null, "Workers"));
    if (T.state.dev && wkData) h.append(el("span", null, `${(wkData.spent_usd * 100).toFixed(1)}¢ of ${(wkData.cap_usd * 100).toFixed(0)}¢ today · DeepSeek`));
    else if (wkData && wkData.left_usd < 0.003) h.append(el("span", null, "Resting until tomorrow"));
    wk.append(h);
    for (const j of jobs) {
      const ag = T.agents.list().find(a => a.id === j.agent) || {}, r = el("div", "wk-row " + j.state);
      r.style.setProperty("--ag", ag.color || "var(--accent)");
      const t = el("button", "wk-t"); t.type = "button";
      const state = {running: "working…", done: "done", stopped: "stopped", failed: "didn't finish"}[j.state] || j.state;
      t.append(el("b", null, j.title), el("small", null, `${j.address} · ${state}${j.ended ? " · " + ago(j.ended) : ""}`));
      t.setAttribute("aria-label", `${j.title}, ${state}, by ${ag.name || j.agent}`);
      t.addEventListener("click", () => T.agents.open(j.agent));
      r.append(el("span", "wk-dot"), t);
      if (j.state === "running") {
        const st = el("button", "wk-stop", "Stop"); st.type = "button";
        st.addEventListener("click", async () => { st.disabled = true; try { await T.post(`/api/workers/${encodeURIComponent(j.id)}/stop`, {}); toast("Stopping. What it has so far will be posted."); } catch (e) { toast("It already finished."); } loadWorkers(); });
        r.append(st);
      }
      wk.append(r);
    }
  }
  setTimeout(loadWorkers, 1500);
  addEventListener("protos:inbox", () => setTimeout(loadWorkers, 300));
  T.on("done", () => setTimeout(loadWorkers, 500));  // a reply that started a worker

  T.on("agents", data => {
    renderRow();
    const a = T.agents.list().find(x => x.id === T.agents.current());
    document.documentElement.style.setProperty("--agc", a && a.color ? a.color : "var(--accent)");
    const item = document.querySelector('#menu [data-act="agent-edit"]');  // "Edit <name>", Theta included
    if (item) { item.hidden = !a; const nm = a && a.id === "theta" ? (T.state.settings && T.state.settings.bot_name) || "Theta" : a && a.name;
      const tn = [...item.childNodes].find(n => n.nodeType === 3); if (tn && nm) tn.textContent = "Edit " + nm; }
    if (data && data.unread) { const who = T.agents.list().find(x => x.id === data.unread); if (who) toast(`${who.name} replied.`, 2400); }
  });
  document.getElementById("menu").addEventListener("click", e => {
    const b = e.target.closest('[data-act="agent-edit"]'); if (!b) return;
    const a = T.agents.list().find(x => x.id === T.agents.current()); if (a) setTimeout(() => editor(a), 50);
  });

  // ---- the sheet: make or edit an agent
  let editing = null;
  const sheet = T.sheet("agent-edit", "New agent", () => render());
  // T.agents.edit(agent or null) opens the sheet; T.agents.setup() opens Theta's for the intro and resolves true
  // once it's saved, false if it's closed first
  let setupDone = null;
  new MutationObserver(() => { if (sheet.root.hidden && setupDone) { const d = setupDone; setupDone = null; d(false); } })
    .observe(sheet.root, {attributes: true, attributeFilter: ["hidden"]});
  T.agents.edit = a => editor(a || null);
  T.agents.setup = () => new Promise(res => { setupDone = res; editor(T.agents.list().find(x => x.id === "theta") || {id: "theta", name: "Theta", builtin: true}); });
  async function editor(a) {
    editing = a; T.open("agent-edit");
    try { const j = await T.api("/api/bots?full=1"); if (j && j.apps) { APPS = j.apps; COLORS = j.colors || COLORS; } } catch (e) {}
    render();
  }
  // One sheet for Theta and every agent, in five short sections, each a card:
  //   a live preview of its globe, with its name (and, for an agent, its job) under it
  //   Look: shape (Default, Marble, Forms), color, and dots (only Default shapes are made of dots)
  //   Instructions: how it should work, in your words, and the apps it may use (Theta may use every app)
  //   Personality: tone, warmth, enthusiasm, emoji
  // New agents can start from a ready-made one. Theta's parts are saved where they always lived (its name in
  // settings, its look in /api/look, its instructions in your profile, its personality in Personalization).
  const TONES = [["default", "Default"], ["concise", "Concise"], ["detailed", "Detailed"], ["casual", "Casual"], ["professional", "Professional"]];
  const LEVELS = [["less", "Less"], ["default", "Default"], ["more", "More"]];
  async function thetaNow() {
    const look = {accent: T.store("theta:accent") || "#4fd3ff", style: (window.ThetaOrb && ThetaOrb.style) || "urchin", dot: (window.ThetaOrb && ThetaOrb.shape) || "circle"};
    let acc = null; if (!T.state.demo) try { acc = await T.api("/api/account"); } catch (e) { acc = null; }
    const pz = (acc && acc.personalize) || {};
    const thetaMeta = T.agents.list().find(x => x.id === "theta") || {};
    return {name: (T.state.settings && T.state.settings.bot_name) || "Theta", color: look.accent, style: look.style, dot: look.dot, opening: T.store("theta:opening") || "converge",
            about: "", instructions: (acc && acc.profile && acc.profile.instructions) || "", apps: null,
            model_provider: thetaMeta.model_provider || "", model_name: thetaMeta.model_name || "",
            think_effort: thetaMeta.think_effort || "auto",
            personality: {style: pz.style || "default", warmth: pz.warmth || "default", enthusiasm: pz.enthusiasm || "default", emoji: pz.emoji || "default"}};
  }
  async function render() {
    const a = editing, body = sheet.body, primary = !!(a && a.id === "theta");
    sheet.root.querySelector(".sheet-head h2").textContent = primary ? "Edit " + ((T.state.settings && T.state.settings.bot_name) || "Theta") : a ? "Edit " + a.name : "New agent";
    const used = new Set(T.agents.list().map(x => x.look && x.look.style).filter(Boolean));
    const freshStyle = "urchin";  // looks are colors now (Gen 10); the style field stays for saved agents
    const f = primary ? await thetaNow() : {
      name: a ? a.name : "", color: a ? a.color : COLORS[(T.agents.list().length - 1) % COLORS.length],
      style: (a && a.look && a.look.style) || (a ? "urchin" : freshStyle), dot: (a && a.look && a.look.dot) || "circle",
      about: a ? a.about || "" : "", instructions: a ? a.instructions || "" : "", apps: a ? a.apps : ["email", "calendar", "browser"],
      local_only: !!(a && a.local_only), local_model: (a && a.local_model) || "",
      model_provider: (a && a.model_provider) || (a && a.local_only ? "local" : ""),
      model_name: (a && a.model_name) || (a && a.local_only ? (a.local_model || "") : ""),
      think_effort: (a && a.think_effort) || "auto",
      personality: Object.assign({style: "default", warmth: "default", enthusiasm: "default", emoji: "default"}, (a && a.personality) || {})};
    if (editing !== a) return;  // closed or switched while Theta's settings loaded
    const form = el("form", "ag-form"), lookOf = () => ({accent: f.color, style: f.style, dot: f.dot, opening: f.opening || "converge"});
    const card = (title, ...kids) => { const c = el("section", "ag-card"); if (title) c.append(el("h3", "ag-h", title)); c.append(...kids); return c; };
    const field = (label, node) => { const w = el("div", "ag-f"), l = el("label", null, label); node.id = "ag-" + label.toLowerCase().replace(/\W+/g, "-"); l.htmlFor = node.id; w.append(l, node); return w; };

    // the preview: its globe as it will look, opening with its own animation when the shape changes
    const hero = el("div", "ag-hero"), pv = el("canvas", "ag-pv"); pv.setAttribute("aria-hidden", "true"); hero.append(pv);
    // the preview (Gen 10): your crew grid with this agent's dot in it, ringed and named, in the color you pick
    pv.classList.add("ag-crew");
    let pcrew = null;
    const paint = () => {
      if (!window.ThetaCrew) return; if (!pcrew) pcrew = ThetaCrew.mount(pv, {names: true});
      const me = primary ? "theta" : (a ? a.id : "new"), nm = (name.value || "").trim() || (primary ? "Theta" : "New agent");
      const others = T.agents.list().filter(x => x.id !== "theta" && x.id !== me);
      pcrew.update(primary ? others : others.concat([{id: me, name: nm, color: f.color}]), []); pcrew.highlight(me);
    };
    const name = el("input"); name.maxLength = 24; name.autocomplete = "off"; name.required = true; name.placeholder = primary ? "Theta" : "Name, e.g. Job hunter";
    name.className = "ag-name"; name.id = "ag-name"; name.setAttribute("aria-label", "Name");
    const about = el("input"); about.maxLength = 140; about.placeholder = "Its job, in a line"; about.className = "ag-job"; about.id = "ag-job"; about.setAttribute("aria-label", "Job");
    hero.append(name); if (!primary) hero.append(about);
    if (a && a.address) { const ad = el("p", "ag-addr", a.address); ad.title = "Its address: other agents hand it jobs here"; hero.append(ad); }
    form.append(hero);

    if (!a) {  // new: start from a ready-made one (fills everything below; change anything after)
      const st = el("div", "ag-starts"); st.setAttribute("aria-label", "Ready-made starts");
      for (const x of STARTS) { const b = el("button", null, x.name); b.type = "button"; b.addEventListener("click", () => { Object.assign(f, JSON.parse(JSON.stringify(x))); fill(); paint(true); }); st.append(b); }
      form.append(card("Start from", st));
    }

    // Look
    const lookBox = el("div", "ag-look"), dotsWrap = el("div", "ag-sub");
    const colors = el("div", "ag-colors"); colors.setAttribute("role", "radiogroup"); colors.setAttribute("aria-label", "Color");
    const PALETTE = primary && T.lookOptions ? T.lookOptions.accent.map(x => x[1]) : COLORS;
    let rows = [];
    function buildLook() {
      lookBox.replaceChildren(); rows = [];
      if (!T.lookRow) return;
      // Gen 10: an agent is a dot on your grid, so its look is its color. Shapes, dots and openings are archived.
      void lookOf; void dotsWrap;
      lookBox.append(colors, el("p", "ag-note", primary ? "Theta's dot sits in the middle of your grid." : "Its dot takes this color, and its workers sit beside it, dimmer."));
    }
    const refresh = () => rows.forEach(r => r.refresh && r.refresh());
    form.append(card("Color", lookBox));

    // Instructions
    const instr = el("textarea"); instr.maxLength = primary ? 1500 : 2000;
    instr.placeholder = "How it should work, in your words. What it should always do, and never do.";
    const apps = el("div", "ag-apps"), allB = el("button", null, "Every app"); allB.type = "button";
    const appBox = el("div", "ag-f");
    if (primary) appBox.append(el("span", "ag-l", "Apps"), el("p", "ag-note", "Theta may use every app you connect. Anything that sends, buys or deletes asks you first."));
    else appBox.append(el("span", "ag-l", "Apps it may use"), apps, el("p", "ag-note", "Search, memory and reminders always work. Anything that sends, buys or deletes still asks you first."));
    form.append(card("Instructions", field("What it should do", instr), appBox));

    // Personality
    const pzBox = el("div", "ag-pz");
    const seg = (key, label, opts) => {
      const w = el("div", "ag-seg-row"), g = el("div", "ag-seg"); g.setAttribute("role", "radiogroup"); g.setAttribute("aria-label", label);
      for (const [v, l] of opts) { const b = el("button", null, l); b.type = "button"; b.dataset.v = v; b.setAttribute("role", "radio");
        b.addEventListener("click", () => { f.personality[key] = v; g.querySelectorAll("button").forEach(x => x.setAttribute("aria-checked", String(x === b))); }); g.append(b); }
      w.append(el("span", "ag-l", label), g); w.sync = () => g.querySelectorAll("button").forEach(x => x.setAttribute("aria-checked", String(x.dataset.v === f.personality[key]))); return w;
    };
    const segs = [seg("style", "Tone", TONES), seg("warmth", "Warmth", LEVELS), seg("enthusiasm", "Enthusiasm", LEVELS), seg("emoji", "Emoji", LEVELS)];
    pzBox.append(...segs); form.append(card("Personality", pzBox));

    // Manual Model override for EVERY agent (including Theta!)
    const MODEL_PRESETS = {
      deepseek: ["deepseek-chat", "deepseek-reasoner"],
      gemini: ["gemini-3.8-flash", "gemini-2.5-flash", "gemini-2.5-pro"],
      anthropic: ["claude-sonnet-5-5", "claude-sonnet-4-5", "claude-haiku-5-5"],
      minimax: ["MiniMax-M1", "abab6.5s-chat"],
      groq: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
      local: [],
    };
    const provSel = el("select");
    for (const [val, lbl] of [
      ["", "Auto (Smart Router)"],
      ["deepseek", "DeepSeek"],
      ["gemini", "Google Gemini"],
      ["anthropic", "Anthropic (Claude)"],
      ["minimax", "MiniMax"],
      ["groq", "Groq"],
      ["local", "Local (Ollama / LM Studio)"],
    ]) {
      const o = el("option", null, lbl); o.value = val; provSel.append(o);
    }
    provSel.value = f.model_provider || "";
    const modelInp = el("input"); modelInp.maxLength = 100;
    modelInp.value = f.model_name || "";
    const dl = el("datalist"); dl.id = "ag-model-list";
    modelInp.setAttribute("list", "ag-model-list");
    const modelField = field("Model name", modelInp);
    const modelHint = el("p", "ag-note", "Choose Auto to let Theta pick the best model per task, or pin this agent to any specific provider and model.");

    const syncModelUI = () => {
      const p = provSel.value;
      f.model_provider = p;
      f.local_only = (p === "local");
      modelField.hidden = !p;
      if (!p) {
        f.model_name = ""; f.local_model = "";
        modelInp.value = "";
        return;
      }
      const list = MODEL_PRESETS[p] || [];
      dl.replaceChildren(...list.map(m => { const o = el("option"); o.value = m; return o; }));
      modelInp.placeholder = list.length ? `e.g. ${list[0]} (leave blank for default)` : "Model name (leave blank for default)";
    };
    T.api("/api/desktop/ollama").then(st => {
      if (st && Array.isArray(st.models)) {
        MODEL_PRESETS.local = st.models.map(m => m.name).filter(Boolean);
        if (provSel.value === "local") syncModelUI();
      }
    }).catch(() => {});
    provSel.addEventListener("change", () => {
      modelInp.value = ""; f.model_name = ""; f.local_model = "";
      syncModelUI();
    });
    modelInp.addEventListener("input", () => {
      f.model_name = modelInp.value;
      if (f.model_provider === "local") f.local_model = modelInp.value;
    });
    const thinkSel = el("select");
    for (const [val, lbl] of [
      ["auto", "Auto (balanced)"],
      ["off", "Off (fastest, no hidden thinking)"],
      ["low", "Low (quick reasoning)"],
      ["medium", "Medium (solid reasoning)"],
      ["high", "High (deepest local reasoning)"],
    ]) {
      const o = el("option", null, lbl); o.value = val; thinkSel.append(o);
    }
    thinkSel.value = f.think_effort || "auto";
    thinkSel.addEventListener("change", () => { f.think_effort = thinkSel.value; });
    syncModelUI();
    form.append(card("Model", field("AI Provider", provSel), modelField, field("Thinking / Reasoning", thinkSel), dl, modelHint));

    function fill() {
      name.value = f.name; about.value = f.about || ""; instr.value = f.instructions || "";
      colors.replaceChildren();
      for (const c of PALETTE) {
        const b = el("button"); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(c.toLowerCase() === String(f.color).toLowerCase())); b.setAttribute("aria-label", "Color " + c);
        b.style.setProperty("--ag", c); b.append(el("span")); b.addEventListener("click", () => { f.color = c; fill(); refresh(); paint(); }); colors.append(b);
      }
      const APP_LOGO = { email: "gmail", calendar: "calendar", drive: "drive", calls: "phone", texts: "whatsapp" };
      const APP_SPRITE = { browser: "i-link", money: "i-db", routines: "i-repeat", images: "i-image" };
      apps.replaceChildren(allB); allB.setAttribute("aria-pressed", String(f.apps == null));
      for (const ap of APPS) {
        const on = f.apps == null || f.apps.includes(ap.key), b = el("button"); b.type = "button";
        b.setAttribute("aria-pressed", String(on));
        const lid = APP_LOGO[ap.key] || ap.key;
        const logo = (window.ThetaLogos || {})[lid];
        if (logo) {
          const ic = el("span", "ag-app-ico");
          const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
          s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
          p.setAttribute("d", logo[1]); p.setAttribute("fill", "#" + logo[0]);
          s.append(p); ic.append(s); b.append(ic);
        } else if (APP_SPRITE[ap.key]) {
          const ic = el("span", "ag-app-ico mono");
          ic.append(svg(APP_SPRITE[ap.key]));
          b.append(ic);
        }
        b.append(document.createTextNode(ap.label));
        b.addEventListener("click", () => {
          const set = new Set(f.apps == null ? APPS.map(x => x.key) : f.apps);
          set.has(ap.key) ? set.delete(ap.key) : set.add(ap.key);
          f.apps = set.size === APPS.length ? null : [...set]; fill();
        });
        apps.append(b);
      }
      segs.forEach(x => x.sync());
      if (!rows.length) buildLook();
    }
    allB.addEventListener("click", () => { f.apps = f.apps == null ? [] : null; fill(); });
    name.addEventListener("input", () => { f.name = name.value; paint(); }); about.addEventListener("input", () => { f.about = about.value; });
    instr.addEventListener("input", () => { f.instructions = instr.value; });

    const acts = el("div", "ag-actions"), save = el("button", "ag-save", a ? "Save" : "Make agent"); save.type = "submit";
    acts.append(save);
    if (a && !primary) {
      const del = el("button", "ag-del", "Remove"); del.type = "button"; let armed = false;
      del.addEventListener("click", async () => {
        if (!armed) { armed = true; del.textContent = "Tap again to remove"; setTimeout(() => { armed = false; del.textContent = "Remove"; }, 3000); return; }
        try {
          await T.api("/api/bots/" + encodeURIComponent(a.id), {method: "DELETE"});
          if (T.agents.current() === a.id) await T.agents.switch("theta");
          await T.agents.reload(); T.close(); toast(a.name + " removed. Its chat is kept, just hidden.");
        } catch (e) { toast("Couldn't remove it. Try again."); }
      });
      acts.append(del);
    }
    form.append(acts);
    form.addEventListener("submit", async e => {
      e.preventDefault();
      if (!f.name.trim() && !primary) { name.focus(); return; }
      save.disabled = true;
      try {
        if (primary) {
          const nm = f.name.trim() || "Theta";
          if (T.state.demo) {  // the demo shows the look on this phone, and saves nothing on a server
            if (T.applyLook) T.applyLook({accent: f.color, style: f.style, dot: f.dot, opening: f.opening}, false);
            if (setupDone) { const d = setupDone; setupDone = null; d(true); } toast("Demo mode: the look shows here; nothing else is saved."); T.close(); return; }
          if (nm !== ((T.state.settings && T.state.settings.bot_name) || "Theta")) { await T.post("/api/settings", {bot_name: nm}); if (T.state.settings) T.state.settings.bot_name = nm; if (T.applyName) T.applyName(nm); }
          if (T.applyLook) T.applyLook({accent: f.color, style: f.style, dot: f.dot, opening: f.opening}, true);
          await T.post("/api/account", {profile: {instructions: f.instructions.trim()}, personalize: f.personality});
          await T.post("/api/bots/theta", {model_provider: f.model_provider || "", model_name: (f.model_name || "").trim(), think_effort: f.think_effort || "auto"});
          await T.agents.reload(); T.agents.apply();
          if (setupDone) { const d = setupDone; setupDone = null; d(true); }
          T.close(); toast("Saved. " + nm + "'s next reply uses it.");
          return;
        }
        const payload = {name: f.name.trim(), color: f.color, about: (f.about || "").trim(), instructions: (f.instructions || "").trim(), apps: f.apps,
                         model_provider: f.model_provider || "", model_name: (f.model_name || "").trim(),
                         think_effort: f.think_effort || "auto",
                         local_only: f.model_provider === "local", local_model: f.model_provider === "local" ? (f.model_name || "").trim() : "",
                         look: {style: f.style, dot: f.dot}, personality: f.personality};
        const out = await T.post(a ? "/api/bots/" + encodeURIComponent(a.id) : "/api/bots", payload);
        await T.agents.reload(); T.agents.apply(); T.close();
        if (!a && out && out.id) { toast(`${out.name} is ready. Say hi.`); setTimeout(() => T.agents.open(out.id), 250); }
        else toast("Saved.");
      } catch (err) { toast(err && err.message && !/^(HTTP|timeout)/.test(err.message) ? err.message : "Couldn't save that.", 3200); }
      finally { save.disabled = false; }
    });
    fill();
    body.replaceChildren(form);
    requestAnimationFrame(() => paint(true));
  }
})();
