/* account: the Settings pages about you (server/account.py).
   Root: the profile card, the storage warning, and the small values beside rows.
   Profile: photo, full name, nickname, email, phone, occupation, home, time zone, more about you, instructions.
   Personalization: style, warmth, enthusiasm, emoji. Memory: on/off, what Theta remembers (remove a line, add one).
   Usage: replies, tokens and cost (today, 7 and 30 days, 14 days of bars, by model).
   Data and storage: whether Theta's data survives deploys, backups (download, restore, Google Drive).
   Every field saves as you leave it. DOM nodes only, never innerHTML. Demo mode shows samples and saves nothing. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el, svg} = T;
  const $ = id => document.getElementById(id);

  const css = document.createElement("style");
  css.textContent = `
.acc-photo { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 14px 0 6px; }
.acc-photo .set-avatar { width: 104px; height: 104px; font-size: 2.5882rem; }
.acc-pill { border: 1px solid #444; border-radius: var(--r-pill); padding: 7px 16px; font-size: var(--fs-m); color: var(--text); background: none; }
.acc-form { padding: 0 0 0 16px !important; }
.acc-f { display: flex; align-items: center; gap: 12px; min-height: 54px; padding-right: 16px; border-top: 1px solid var(--fill); }
.acc-f:first-child { border-top: 0; }
.acc-f label { width: 108px; flex: none; color: var(--muted); font-size: var(--fs-callout); }
.acc-f input, .acc-f select { flex: 1; min-width: 0; background: none; border: 0; color: var(--text); font-size: var(--fs-body); padding: 14px 0; outline: none; }
.acc-f select { appearance: none; -webkit-appearance: none; text-align: right; }
.acc-note { color: var(--muted); font-size: var(--fs-s); margin: 8px 4px 0; line-height: 1.4; }
.acc-area { width: 100%; min-height: 110px; background: var(--sunk); border: 0; border-radius: var(--r-l); padding: 14px 16px; color: var(--text);
  font-size: var(--fs-callout); line-height: 1.4; resize: vertical; outline: none; box-sizing: border-box; }
.acc-sel { display: flex; align-items: center; gap: 12px; min-height: 54px; padding-right: 16px; border-top: 1px solid var(--fill); }
.acc-sel:first-child { border-top: 0; }
.acc-sel span { flex: 1; font-size: var(--fs-body); }
.acc-sel select { background: none; border: 0; color: var(--muted); font-size: var(--fs-callout); text-align: right; }
.mem-line { display: flex; gap: 10px; align-items: flex-start; padding: 12px 0; border-top: 1px solid var(--fill); font-size: var(--fs-m); line-height: 1.4; padding-right: 12px; }
.mem-line:first-child { border-top: 0; }
.mem-line span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.mem-line button { color: var(--muted); font-size: var(--fs-lg); line-height: 1; padding: 0 4px; }
.mem-add { display: flex; gap: 8px; margin-top: 10px; }
.mem-add input { flex: 1; min-width: 0; background: var(--sunk); border: 0; border-radius: var(--r-m); padding: 11px 14px; color: var(--text); font-size: var(--fs-callout); }
.use-cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.use-card { background: var(--sunk); border-radius: var(--r-l); padding: 12px; }
.use-card small { display: block; color: var(--muted); font-size: var(--fs-xs); }
.use-card b { display: block; font-size: var(--fs-lg); font-weight: 600; margin: 3px 0 1px; font-variant-numeric: tabular-nums; }
.use-card span { color: var(--muted); font-size: var(--fs-xs); font-variant-numeric: tabular-nums; }
.use-bars { display: flex; align-items: flex-end; gap: 4px; height: 90px; padding: 10px 2px 0; }
.use-bars i { flex: 1; background: var(--accent); border-radius: 4px 4px 0 0; min-height: 2px; opacity: .85; }
.use-days { display: flex; justify-content: space-between; color: var(--muted); font-size: var(--fs-2xs); padding: 4px 2px 0; }
.use-model { display: flex; justify-content: space-between; gap: 10px; padding: 11px 16px 11px 0; border-top: 1px solid var(--fill); font-size: var(--fs-m); }
.use-model:first-child { border-top: 0; }
.use-model span { color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.dat-state { border-radius: var(--r-l); padding: 14px 16px; font-size: var(--fs-m); line-height: 1.45; }
.dat-state.ok { background: #13281a; border: 1px solid #22502f; color: #c9f1d4; }
.dat-state.bad { background: #3a1616; border: 1px solid #6b2525; color: #ffd7d2; }
.dat-state b { display: block; color: #fff; font-size: var(--fs-callout); margin-bottom: 2px; }
.dat-facts { color: var(--muted); font-size: var(--fs-sm); margin: 10px 4px 0; line-height: 1.5; }
.dat-bk { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 16px 10px 0; border-top: 1px solid var(--fill); font-size: var(--fs-m); }
.dat-bk:first-child { border-top: 0; }
#tab-data a.btn-dark { text-decoration: none; }
`;
  document.head.append(css);

  const DEMO = {profile: {name: "Sam Lee", nickname: "Sam", photo: "", email: "sam@example.com", phone: "+13035550142", occupation: "Designer",
      home: "Denver, CO", tz: "America/Denver", about: "Prefer short answers.", instructions: "Tell me when I'm wrong."},
    personalize: {style: "default", warmth: "more", enthusiasm: "less", emoji: "default", memory: true},
    storage: {persistent: true, why: "Saved on your Railway volume, so it survives deploys.", messages: 214, starts: 9,
      first_start: Date.now() / 1000 - 86400 * 21, oldest_message: Date.now() / 1000 - 86400 * 21, last_backup: {t: Date.now() / 1000 - 3600 * 5, where: "drive"}, drive_backup: true, drive_backup_on: true}};
  let acc = null;
  const demo = () => T.state.demo;
  const when = t => t ? new Date(t * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric", year: "numeric"}) : "never";
  const ago = t => { if (!t) return "never"; const s = Date.now() / 1000 - t; return s < 3600 ? Math.max(1, Math.round(s / 60)) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : when(t); };

  async function load() {
    if (demo()) { acc = acc || JSON.parse(JSON.stringify(DEMO)); return acc; }
    try { acc = await T.api("/api/account"); } catch (e) {}
    return acc;
  }
  async function save(part, patch) {
    if (demo()) { Object.assign(acc[part], patch); T.toast("Saved (demo)."); return true; }
    try { acc = await T.post("/api/account", {[part]: patch}); return true; }
    catch (e) { T.toast((e && e.message) || "Couldn't save that.", 4000); return false; }
  }
  function avatar(node, p) {
    node.textContent = p.photo ? "" : ((p.nickname || p.name || "?").trim()[0] || "?").toUpperCase();
    node.style.backgroundImage = p.photo ? `url("${p.photo}")` : "";
  }

  // ---------------------------------------------------------------- Profile
  const FIELDS = [["name", "Full name", "text", "name"], ["nickname", "Nickname", "text", "nickname"], ["email", "Email", "email", "email"],
    ["phone", "Phone", "tel", "tel"], ["occupation", "Occupation", "text", "organization-title"]];  // home and work: Settings > Places
  function zones() { try { return Intl.supportedValuesOf("timeZone"); } catch (e) { return ["America/Denver", "America/Los_Angeles", "America/Chicago", "America/New_York", "UTC"]; } }
  function profilePage() {
    const page = $("tab-profile"), p = acc.profile;
    const top = el("div", "acc-photo"), av = el("span", "set-avatar"); avatar(av, p);
    const pick = el("input"); pick.type = "file"; pick.accept = "image/*"; pick.hidden = true;
    const edit = el("button", "acc-pill", p.photo ? "Edit photo" : "Add photo"); edit.type = "button";
    edit.addEventListener("click", () => pick.click());
    pick.addEventListener("change", async () => {
      const f = pick.files && pick.files[0]; pick.value = ""; if (!f) return;
      if (demo()) { T.toast("Demo mode: photos save on the real server."); return; }
      try {
        const bmp = await createImageBitmap(f), side = Math.min(bmp.width, bmp.height), c = document.createElement("canvas");
        c.width = c.height = 384;
        c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 384, 384);
        const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.85));
        const r = await T.http("/api/uploads", {method: "POST", headers: {"content-type": "image/jpeg"}, body: blob});
        const j = await r.json(); if (!r.ok) throw new Error(j.error || "upload failed");
        if (await save("profile", {photo: j.url})) { avatar(av, acc.profile); edit.textContent = "Edit photo"; T.toast("Photo saved."); }
      } catch (e) { T.toast("That photo didn't work. Try a JPEG or PNG.", 4000); }
    });
    top.append(av, edit, pick);
    const g = el("div", "group acc-form");
    for (const [k, label, type, ac] of FIELDS) {
      const row = el("div", "acc-f"), lab = el("label", null, label), inp = el("input");
      inp.id = "acc-" + k; lab.htmlFor = inp.id; inp.type = type; inp.value = p[k] || ""; inp.autocomplete = ac;
      inp.addEventListener("change", async () => { if (await save("profile", {[k]: inp.value})) { inp.value = acc.profile[k] || ""; T.toast("Saved."); } });
      row.append(lab, inp); g.append(row);
    }
    const tzRow = el("div", "acc-f"), tzl = el("label", null, "Time zone"), tz = el("select"); tz.id = "acc-tz"; tzl.htmlFor = "acc-tz";
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    for (const z of zones()) { const o = el("option", null, z.replace(/_/g, " ")); o.value = z; tz.append(o); }
    tz.value = p.tz || here || "America/Denver";
    tz.addEventListener("change", async () => { if (await save("profile", {tz: tz.value})) T.toast("Saved."); });
    tzRow.append(tzl, tz); g.append(tzRow);
    const note = el("p", "acc-note", "Theta calls you by your nickname. Your phone is where Theta calls or texts you. Home, work and your other places are in Places.");
    const toPlaces = el("button", "acc-pill", "Places"); toPlaces.type = "button"; toPlaces.addEventListener("click", () => T.open("settings", "places"));
    const area = (k, title, hint, ph) => {
      const h = el("h3", "sec", title), a = el("textarea", "acc-area"); a.value = p[k] || ""; a.placeholder = ph; a.maxLength = 1500;
      a.setAttribute("aria-label", title);
      a.addEventListener("change", async () => { if (await save("profile", {[k]: a.value})) T.toast("Saved."); });
      return [h, a, el("p", "acc-note", hint)];
    };
    const quiz = el("div", "group"); quiz.style.marginTop = "18px";
    { const r = el("div", "row-set"), t = el("div", "txt"), b = el("button", "btn-dark", "Take it"); b.type = "button";
      t.append(el("b", null, "Get-to-know-you quiz"), el("span", null, "A few minutes of questions in the chat; Theta fills this page in and suggests chips. Skip any."));
      b.addEventListener("click", () => (T.startQuiz ? T.startQuiz() : T.toast("The quiz isn't loaded yet. Try again.")));
      r.append(t, b); quiz.append(r); }
    page.replaceChildren(top, g, note,
      ...area("about", "More about you", "Anything Theta should keep in mind: what you do, who's who, what you care about.", "e.g., I'm a student, I live with my sister Ana, I'm training for a half marathon"),
      quiz);  // Theta's instructions moved to its own sheet (Personalization)
    note.after(toPlaces);
  }

  // ---------------------------------------------------------------- Personalization
  function personalizePage() {
    // Theta and each agent, one row each; a row opens its sheet (web/features/agents.js): name, look, instructions,
    // personality. Under them, New agent. The intro group (onboarding.js) follows.
    const main = $("pz-main"); if (!main) return;
    const sett = T.state.settings || {}, list = (T.agents && T.agents.list()) || [{id: "theta", name: "Theta"}];
    const row = (a) => {
      const b = el("button", "nav-row pz-row"); b.type = "button";
      const cv = el("canvas", "pz-orb"); cv.setAttribute("aria-hidden", "true");
      const t = el("span", "pz-t"), theta = a.id === "theta";
      t.append(el("b", null, theta ? (sett.bot_name || "Theta") : a.name), el("small", null, theta ? "Your main assistant: name, look, instructions, personality" : (a.about || "An agent")));
      const ch = svg("i-chev"); ch.classList.add("chev"); b.append(cv, t, ch);
      b.addEventListener("click", () => T.agents && T.agents.edit && T.agents.edit(a));
      if (window.ThetaOrb) requestAnimationFrame(() => ThetaOrb.mount(cv, theta ? {dots: 90, scale: 1.45, dotK: 1.4, glow: 0.8, maxDpr: 3}
        : {dots: 90, scale: 1.45, dotK: 1.4, glow: 0.8, maxDpr: 3, color: a.color || undefined, style: (a.look && a.look.style) || "urchin", shape: (a.look && a.look.dot) || "circle"}));
      return b;
    };
    const g1 = el("div", "group nav-group"); g1.append(row(list.find(a => a.id === "theta") || {id: "theta"}));
    const g2 = el("div", "group nav-group"); list.filter(a => a.id !== "theta").forEach(a => g2.append(row(a)));
    const nb = el("button", "nav-row"); nb.type = "button"; nb.append(svg("i-plus"), el("span", null, "New agent"));
    nb.addEventListener("click", () => T.agents && T.agents.edit && T.agents.edit(null)); g2.append(nb);
    main.replaceChildren(el("h3", "sec", "Theta"), g1, el("h3", "sec", "Your agents"), g2);
  }
  { const css = document.createElement("style"); css.textContent = `
.pz-row { align-items: center; }
.pz-orb { width: 40px; height: 40px; flex: none; margin: -6px 0; }
.pz-t { flex: 1; min-width: 0; display: grid; gap: 1px; text-align: left; }
.pz-t b { font-weight: 500; font-size: var(--fs-body); }
.pz-t small { color: var(--muted); font-size: var(--fs-xs); overflow-wrap: anywhere; }`; document.head.append(css); }
  if (T.on) T.on("agents", () => { const p = $("tab-personalize"); if (p && !p.hidden) personalizePage(); });

  // ---------------------------------------------------------------- Memory
  async function memoryPage() {
    const page = $("tab-memory"), s = acc.personalize;
    const sw = el("div", "group"), row = el("div", "row-set"), tx = el("div", "txt");
    tx.append(el("b", null, "Use memory"), el("span", null, "Theta remembers facts about you across chats and uses them. Off: it stops reading and saving them (nothing is deleted)."));
    const lab = el("label", "switch"), inp = el("input"); inp.type = "checkbox"; inp.setAttribute("switch", ""); inp.checked = s.memory; inp.setAttribute("aria-label", "Use memory");
    inp.addEventListener("change", async () => { if (!(await save("personalize", {memory: inp.checked}))) inp.checked = !inp.checked; else T.toast(inp.checked ? "Memory is on." : "Memory is off."); });
    lab.append(inp, el("i")); row.append(tx, lab); sw.append(row);

    // Obsidian Memory Vault card (easy one-click local linking + two-way sync + open in Obsidian)
    const obGroup = el("div", "group");
    const obWrap = el("div"); obWrap.style.cssText = "padding:14px 16px;display:flex;flex-direction:column;gap:10px;";
    const obHead = el("div"); obHead.style.cssText = "display:flex;align-items:center;gap:10px;";
    const obLogo = (window.ThetaLogos || {}).obsidian;
    if (obLogo) {
      const badge = el("span"); badge.style.cssText = "width:28px;height:28px;border-radius:8px;background:#fff;display:grid;place-items:center;flex:none;";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", "18"); svg.setAttribute("height", "18"); svg.setAttribute("aria-hidden", "true");
      path.setAttribute("d", obLogo[1]); path.setAttribute("fill", "#" + obLogo[0]);
      svg.append(path); badge.append(svg); obHead.append(badge);
    }
    const obTxt = el("div", "txt");
    const obTitle = el("b", null, "Obsidian Memory Vault");
    const obSub = el("span", null, "Checking local vault…");
    obTxt.append(obTitle, obSub); obHead.append(obTxt);
    const obForm = el("form", "mem-add");
    const obPath = el("input"); obPath.placeholder = "~/Documents/Theta Vault"; obPath.setAttribute("aria-label", "Obsidian vault folder");
    const obLinkBtn = el("button", "btn-dark", "Link Vault"); obLinkBtn.type = "submit";
    obForm.append(obPath, obLinkBtn);
    const obActs = el("div"); obActs.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;";
    const obOpenBtn = el("button", "btn-dark", "Open in Obsidian"); obOpenBtn.type = "button"; obOpenBtn.hidden = true;
    const obSyncBtn = el("button", "btn-dark", "Sync Now"); obSyncBtn.type = "button"; obSyncBtn.hidden = true;
    obActs.append(obOpenBtn, obSyncBtn);
    const obChips = el("div"); obChips.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;";
    obWrap.append(obHead, obForm, obChips, obActs);
    obGroup.append(obWrap);

    const refreshObsidian = async () => {
      if (demo()) { obSub.textContent = "Demo mode: link a local vault on your PC."; return; }
      try {
        const st = await T.api("/api/obsidian/status");
        if (st.linked) {
          obSub.textContent = `Two-way synced with ${st.memory_file}`;
          obPath.value = st.path || "";
          obLinkBtn.textContent = "Switch Vault";
          obOpenBtn.hidden = false; obSyncBtn.hidden = false;
        } else {
          obSub.textContent = "Link any local Obsidian vault to store & edit Theta's Memory as Markdown.";
          obPath.value = st.default_path || "~/Documents/Theta Vault";
          obLinkBtn.textContent = "Link Vault";
          obOpenBtn.hidden = true; obSyncBtn.hidden = true;
        }
        obChips.replaceChildren();
        for (const v of (st.vaults || [])) {
          if (v.path === st.path) continue;
          const b = el("button", "btn-dark", `Use ${v.name}`); b.type = "button"; b.style.fontSize = "12px";
          b.addEventListener("click", () => { obPath.value = v.path; obForm.requestSubmit(); });
          obChips.append(b);
        }
      } catch (e) { obSub.textContent = "Local Obsidian linking unavailable."; }
    };
    obForm.addEventListener("submit", async e => {
      e.preventDefault();
      try {
        const r = await T.post("/api/obsidian/link", {path: obPath.value.trim()});
        T.toast(`Linked ${r.name} & transferred ${(r.memory && r.memory.lines) || 0} memories.`);
        await refreshObsidian();
      } catch (err) { T.toast((err && err.message) || "Couldn't link vault.", 3500); }
    });
    obSyncBtn.addEventListener("click", async () => {
      try { const r = await T.post("/api/obsidian/sync", {}); T.toast(`Synced ${r.lines || 0} memories to Obsidian.`); }
      catch (e) { T.toast("Sync failed.", 3000); }
    });
    obOpenBtn.addEventListener("click", async () => {
      try { await T.post("/api/obsidian/open", {memory: true}); T.toast("Opening in Obsidian…"); }
      catch (e) { T.toast("Couldn't open Obsidian.", 3000); }
    });

    const list = el("div", "group"), add = el("form", "mem-add"), ai = el("input"), ab = el("button", "btn-dark", "Add");
    ai.placeholder = "Add something Theta should remember"; ai.setAttribute("aria-label", "Add a memory"); ab.type = "submit"; add.append(ai, ab);
    lessonsWrap = lessonsWrap || $("set-lessons-wrap");  // held on to: re-rendering this page would drop it
    page.replaceChildren(sw, obGroup, el("h3", "sec", "What Theta remembers"), list, add, el("p", "acc-note", "Theta adds to this as you talk. Remove anything that's wrong or that you'd rather it forgot."));
    refreshObsidian();
    if (lessonsWrap) page.append(lessonsWrap);  // what it learned from your likes and dislikes, beside what it remembers
    let block = "";
    const paint = () => {
      const lines = block.split("\n").map(l => l.replace(/^[-*•]\s*/, "").trim()).filter(Boolean);
      list.replaceChildren(...(lines.length ? lines.map(l => {
        const r = el("div", "mem-line"), x = el("button", null, "×"); x.type = "button"; x.setAttribute("aria-label", "Forget: " + l);
        x.addEventListener("click", async () => {
          if (demo()) { block = block.split("\n").filter(b => !b.includes(l)).join("\n"); paint(); return; }
          try { const j = await T.post("/api/memory", {op: "remove", old: l}); block = j.block || ""; paint(); T.toast("Forgotten."); } catch (e) { T.toast("Couldn't remove that.", 3000); }
        });
        r.append(el("span", null, l), x); return r;
      }) : [el("p", "acc-note", "Nothing yet. Tell Theta about yourself, or add a line below.")]));
    };
    add.addEventListener("submit", async e => {
      e.preventDefault(); const t = ai.value.trim(); if (!t) return;
      if (demo()) { block += "\n- " + t; ai.value = ""; paint(); return; }
      try { const j = await T.post("/api/memory", {op: "add", text: t}); block = j.block || ""; ai.value = ""; paint(); } catch (err) { T.toast((err && err.message) || "Couldn't add that.", 3500); }
    });
    if (demo()) block = "- Calls me Sam\n- Training for a half marathon in April\n- Sister Ana lives in Boulder";
    else { try { block = (await T.api("/api/memory")).block || ""; } catch (e) {} }
    paint();
  }

  // ---------------------------------------------------------------- Usage
  const money = v => "$" + (v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2));
  const num = n => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n);
  async function usagePage() {
    const page = $("tab-usage");
    page.replaceChildren(el("p", "acc-note", "Loading…"));
    let u;
    if (demo()) u = {today: {replies: 12, tokens_in: 81000, tokens_out: 3200, cost_usd: 0.04}, week: {replies: 96, tokens_in: 610000, tokens_out: 24000, cost_usd: 0.31},
      month: {replies: 380, tokens_in: 2400000, tokens_out: 90000, cost_usd: 1.22}, models: [{provider: "deepseek", model: "deepseek-chat", replies: 350, tokens: 2300000, cost_usd: 0.9}],
      days: Array.from({length: 14}, (_, i) => ({day: "", replies: 5 + (i * 7) % 17, cost_usd: 0.02 + (i % 5) * 0.03}))};
    else { try { u = await T.api("/api/account/usage"); } catch (e) { page.replaceChildren(el("p", "acc-note", "Couldn't load usage.")); return; } }
    const cards = el("div", "use-cards");
    for (const [k, t] of [["today", "Today"], ["week", "7 days"], ["month", "30 days"]]) {
      const c = el("div", "use-card"), x = u[k];
      c.append(el("small", null, t), el("b", null, money(x.cost_usd)), el("span", null, `${x.replies} replies · ${num(x.tokens_in + x.tokens_out)} tokens`));
      cards.append(c);
    }
    const max = Math.max(0.0001, ...u.days.map(d => d.cost_usd));
    const bars = el("div", "use-bars"); bars.setAttribute("aria-label", "Cost per day, last 14 days");
    for (const d of u.days) { const i = el("i"); i.style.height = Math.round(d.cost_usd / max * 100) + "%"; i.title = `${d.day}: ${money(d.cost_usd)}, ${d.replies} replies`; bars.append(i); }
    const lbl = el("div", "use-days"); lbl.append(el("span", null, "14 days ago"), el("span", null, "Today"));
    const ms = el("div", "group acc-form");
    for (const m of u.models) {
      const r = el("div", "use-model"); r.append(document.createTextNode(m.model), el("span", null, `${m.replies} · ${money(m.cost_usd)}`)); ms.append(r);
      // what sent replies there: the router's reasons, most often first
      for (const w of m.why || []) { const s = el("div", "use-why"); s.append(document.createTextNode(w.why), el("span", null, `${w.n}× · ${money(w.cost_usd)}`)); ms.append(s); }
    }
    if (!u.models.length) ms.append(el("p", "acc-note", "No replies yet."));
    // every model call in the last 7 days, chat or not, by the part of Theta that made it
    const calls = el("div", "group acc-form");
    for (const c of u.calls || []) { const r = el("div", "use-model"); r.append(document.createTextNode(`${c.model} · ${c.caller}`), el("span", null, `${c.calls}× · ${money(c.cost_usd)}`)); calls.append(r); }
    if (!(u.calls || []).length) calls.append(el("p", "acc-note", "Nothing counted yet. Every model call from now on is."));
    page.replaceChildren(cards, el("h3", "sec", "Cost per day"), bars, lbl, el("h3", "sec", "By model, and what sent replies there (30 days)"), ms,
      el("h3", "sec", "Every model call, by what made it (7 days)"), calls,
      el("p", "acc-note", "Costs are estimates from each provider's published prices; your provider's bill is the real number."));
  }

  // Workers: what all background workers and research helpers together may spend a day (server/workers.py)
  const cents = v => v >= 1 ? "$" + v.toFixed(v % 1 ? 2 : 0) : (v * 100).toFixed((v * 100) % 1 ? 1 : 0) + "¢";
  const BUDGETS = [[0, "Off"], [0.01, "1¢"], [0.02, "2¢"], [0.05, "5¢"], [0.1, "10¢"], [0.25, "25¢"], [0.5, "50¢"], [1, "$1"], [2, "$2"]];
  let lessonsWrap = null;  // index.html's "What Theta learned from your feedback" (app.js fills it), shown on Memory
  T.workersGroup = () => workersGroup();  // shown in Settings > Workers and routines (web/features/agentwork.js)
  function workersGroup() {
    const wrap = el("div"), g = el("div", "group acc-form"), r = el("div", "row-set"), t = el("div", "txt");
    const cur = Number((T.state.settings || {}).subagent_daily_usd ?? 0.25);
    const sel = el("select"); sel.id = "set-worker-budget"; sel.setAttribute("aria-label", "Daily budget for workers");
    const opts = BUDGETS.some(([v]) => Math.abs(v - cur) < 1e-9) ? BUDGETS : BUDGETS.concat([[cur, money(cur)]]).sort((a, b) => a[0] - b[0]);
    for (const [v, l] of opts) { const o = el("option", null, l); o.value = String(v); o.selected = Math.abs(v - cur) < 1e-9; sel.append(o); }
    const sub = el("span", null, "All of them together, a day. They run on DeepSeek; at about 0.1 to 0.2¢ a step, 25¢ is 15 to 30 jobs.");
    t.append(el("b", null, "Daily budget"), sub); r.append(t, sel); g.append(r);
    // helpers: a worker reads each message alongside Theta (server/helpers.py)
    const hr = el("div", "row-set"), ht = el("div", "txt"), hl = el("label", "switch"), hi = el("input"); hi.type = "checkbox"; hi.id = "set-helpers";
    hi.setAttribute("switch", ""); hi.setAttribute("aria-label", "Helpers on every message"); hi.checked = (T.state.settings || {}).helpers !== false;
    hl.append(hi, el("i")); ht.append(el("b", null, "Helpers on every message"), el("span", null, "A worker reads each message with Theta and points out what matters, so answers start from a second look. About 0.05¢ a message, from the budget above."));
    hr.append(ht, hl); g.append(hr);
    // two drafts: Theta writes a second draft and a grader sends the better one (server/drafts.py)
    const dr = el("div", "row-set"), dt = el("div", "txt"), dl = el("label", "switch"), di = el("input"); di.type = "checkbox"; di.id = "set-drafts";
    di.setAttribute("switch", ""); di.setAttribute("aria-label", "Two drafts, the better one sent"); di.checked = !!(T.state.settings || {}).two_drafts;
    dl.append(di, el("i")); dt.append(el("b", null, "Two drafts, the better one sent"), el("span", null, "A second draft of each reply, and a grader picks the one that fits you best: your pace, the right cards, taking the job off your plate. It learns from each pick. Replies show whole, a few seconds later. About 0.1¢ a reply, from the budget above."));
    dr.append(dt, dl); g.append(dr);
    di.addEventListener("change", async () => {
      try { await T.post("/api/settings", {two_drafts: di.checked}); T.state.settings = Object.assign(T.state.settings || {}, {two_drafts: di.checked}); T.toast(di.checked ? "Two drafts on." : "Two drafts off."); }
      catch (e) { di.checked = !di.checked; T.toast("Couldn't save that."); }
    });
    hi.addEventListener("change", async () => {
      try { await T.post("/api/settings", {helpers: hi.checked}); T.state.settings = Object.assign(T.state.settings || {}, {helpers: hi.checked}); T.toast(hi.checked ? "Helpers on." : "Helpers off."); }
      catch (e) { hi.checked = !hi.checked; T.toast("Couldn't save that."); }
    });
    const used = el("p", "acc-note", ""); used.style.marginBottom = "18px";
    (async () => { try { const w = await T.api("/api/workers"); used.textContent = w.cap_usd ? `Today: ${(w.spent_usd * 100).toFixed(1)}¢ used of ${cents(w.cap_usd)}.` : "Workers are off.";
      // today's pool as dots, from the same numbers (web/features/dothome.js)
      const pool = window.ThetaDots && window.ThetaDots.budget ? window.ThetaDots.budget(w) : null; if (pool && used.parentNode) used.before(pool); } catch (e) {} })();
    sel.addEventListener("change", async () => {
      const v = Number(sel.value);
      try { await T.post("/api/settings", {subagent_daily_usd: v}); T.state.settings = Object.assign(T.state.settings || {}, {subagent_daily_usd: v});
        T.toast(v ? `Workers can spend ${sel.selectedOptions[0].textContent} a day.` : "Workers are off. Theta does every job in its replies.");
      } catch (e) { T.toast("Couldn't save that."); }
    });
    wrap.append(el("h3", "sec", "Workers"), g, used);
    return wrap;
  }

  // ---------------------------------------------------------------- Data and storage
  async function dataPage() {
    const page = $("tab-data"), st = acc.storage;
    const state = el("div", "dat-state " + (st.persistent ? "ok" : "bad"));
    state.append(el("b", null, st.persistent ? "Theta's data is safe across deploys" : "Theta forgets everything on each deploy"), document.createTextNode(st.why));
    const facts = el("p", "dat-facts",
      `Memory goes back to ${when(st.oldest_message || st.first_start)} · ${st.messages} messages · the server has started ${st.starts} time${st.starts === 1 ? "" : "s"}` +
      (st.last_start ? `, last ${ago(st.last_start)}` : "") + ".");
    const bk = el("div", "group acc-form");
    const row = (title, sub, node) => { const r = el("div", "row-set"), t = el("div", "txt"); t.append(el("b", null, title), el("span", null, sub)); r.append(t, node); bk.append(r); };
    const dl = el("a", "btn-dark", "Download"); dl.href = "/api/account/backup"; dl.setAttribute("download", "");
    if (demo()) dl.addEventListener("click", e => { e.preventDefault(); T.toast("Demo mode: backups download on the real server."); });
    row("Download a backup", "Everything Theta knows, as one file. Sign-ins to Google and your bank are left out.", dl);
    const file = el("input"); file.type = "file"; file.accept = ".db,application/x-sqlite3,application/octet-stream"; file.hidden = true;
    const rb = el("button", "btn-dark", "Restore"); rb.type = "button"; rb.addEventListener("click", () => file.click());
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0]; file.value = ""; if (!f) return;
      if (demo()) { T.toast("Demo mode: restoring works on the real server."); return; }
      if (!confirm(`Replace Theta's data with ${f.name}? What's there now is kept as a copy on the server first.`)) return;
      try { const r = await T.http("/api/account/restore", {method: "POST", headers: {"content-type": "application/octet-stream"}, body: f});
        const j = await r.json(); if (!r.ok) throw new Error(j.error || "restore failed");
        T.toast(`Restored: ${j.messages} messages. Reloading…`, 4000); setTimeout(() => location.reload(), 1500);
      } catch (e) { T.toast((e && e.message) || "That file didn't restore.", 5000); }
    });
    row("Restore from a file", "Put a downloaded backup back. Apps you're connected to now stay connected.", rb);
    bk.append(file);
    const dg = el("div", "group acc-form");
    const lb = st.last_backup;
    page.replaceChildren(state, facts, el("h3", "sec", "Backups"), bk, el("h3", "sec", "Google Drive"), dg,
      el("p", "acc-note", lb ? `Last backup: ${ago(lb.t)} (${lb.where === "drive" ? "Google Drive" : "downloaded"})${lb.error ? ". The last Drive try failed: " + lb.error : ""}.` : "No backup yet."));
    if (!st.drive_backup) {
      const c = el("button", "btn-dark", "Connect"); c.type = "button"; c.addEventListener("click", () => T.open("settings", "connections"));
      const r = el("div", "row-set"), t = el("div", "txt"); t.append(el("b", null, "Backups to Drive"), el("span", null, "Connect Google with full Drive access and Theta saves a dated backup to a “Theta backups” folder every 3 hours. After a reset, connecting Google brings everything back by itself.")); r.append(t, c); dg.append(r);
      return;
    }
    const r = el("div", "row-set"), t = el("div", "txt"), lab = el("label", "switch"), sw = el("input");
    sw.type = "checkbox"; sw.setAttribute("switch", ""); sw.checked = st.drive_backup_on; sw.setAttribute("aria-label", "Backups to Drive");
    sw.addEventListener("change", async () => { if (demo()) return; try { acc = await T.post("/api/account", {drive_backup: sw.checked}); T.toast(sw.checked ? "Drive backups are on." : "Drive backups are off."); } catch (e) { sw.checked = !sw.checked; } });
    t.append(el("b", null, "Backups to Drive"), el("span", null, "Every 3 hours, in your Drive's “Theta backups” folder: the newest 16, plus one a day for 2 weeks. After a reset, Theta loads the newest one by itself.")); lab.append(sw, el("i")); r.append(t, lab); dg.append(r);
    const now = el("button", "btn-dark", "Back up now"); now.type = "button";
    const list = el("div");
    const paintList = bs => list.replaceChildren(...bs.slice(0, 7).map(b => {
      const x = el("div", "dat-bk"), go = el("button", "btn-dark", "Restore"); go.type = "button";
      go.addEventListener("click", async () => {
        if (demo()) { T.toast("Demo mode."); return; }
        if (!confirm(`Restore ${b.name}? What's there now is kept as a copy on the server first.`)) return;
        try { const j = await T.post("/api/account/restore?drive=" + encodeURIComponent(b.id), {}); T.toast(`Restored: ${j.messages} messages. Reloading…`, 4000); setTimeout(() => location.reload(), 1500); }
        catch (e) { T.toast((e && e.message) || "That backup didn't restore.", 5000); }
      });
      x.append(document.createTextNode(b.name.replace(/^Theta backup /, "").replace(/\.db$/, "")), go); return x;
    }));
    now.addEventListener("click", async () => {
      if (demo()) { T.toast("Demo mode."); return; }
      now.disabled = true; now.textContent = "Backing up…";
      try { const j = await T.post("/api/account/drive-backups", {}); paintList(j.backups || []); T.toast("Backed up to Drive."); }
      catch (e) { T.toast((e && e.message) || "Drive didn't take it.", 4000); }
      now.disabled = false; now.textContent = "Back up now";
    });
    dg.append(list); page.append(now);
    if (demo()) paintList([{id: "x", name: "Theta backup 2026-11-27 03.00.db"}, {id: "y", name: "Theta backup 2026-11-26 03.00.db"}]);
    else { try { paintList((await T.api("/api/account/drive-backups")).backups || []); } catch (e) {} }
  }

  // ---- Quiet Matrix Theme Colors (Background + Main Button Color, Hex Input, Saved Swatches & Combos) ----
  const BG_PRESETS = [
    ["Pure Black", "#000000"],
    ["Obsidian", "#07080b"],
    ["Midnight", "#0c1018"],
    ["Charcoal", "#121215"],
  ];
  const BTN_PRESETS = [
    ["Matrix Cyan", "#4fd3ff"],
    ["Crisp White", "#f3f3f6"],
    ["Electric Blue", "#0a84ff"],
    ["Emerald", "#3ddc84"],
    ["Violet", "#a78bfa"],
    ["Amber", "#ffb84d"],
  ];
  const GREET_PRESETS = [
    ["Matrix Cyan", "#4fd3ff"],
    ["Crisp White", "#f5f5f7"],
    ["Violet", "#a78bfa"],
    ["Coral Rose", "#f472b6"],
    ["Emerald", "#3ddc84"],
    ["Amber", "#ffb84d"],
  ];
  const HOME_BG_PRESETS = [
    ["None", ""],
    ["Amber Glass", "/static/backgrounds/amber-glass.jpg"],
    ["Cobalt Silk", "/static/backgrounds/cobalt-silk.jpg"],
    ["Prism Ribbon", "/static/backgrounds/prism-ribbon.jpg"],
    ["Komodo Sunset", "/static/backgrounds/komodo-sunset.jpg"],
    ["Moonlit Coast", "/static/backgrounds/moonlit-lighthouse.jpg"],
    ["Moraine Lake", "/static/backgrounds/moraine-lake.jpg"],
    ["Seljalandsfoss", "/static/backgrounds/seljalandsfoss.jpg"],
    ["Nordic Shore", "/static/backgrounds/nordic-coast.jpg"],
  ];
  const VALID_BG_URLS = new Set(HOME_BG_PRESETS.map(p => p[1]).filter(Boolean));
  function normHex(s) {
    let v = String(s || "").trim();
    if (!v.startsWith("#")) v = "#" + v;
    if (/^#[0-9a-f]{3}$/i.test(v)) v = "#" + v[1] + v[1] + v[2] + v[2] + v[3] + v[3];
    return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
  }
  function lsJson(k, fb) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; } }
  function lsSet(k, v) { try { localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); } catch (e) {} }
  function btnContrast(hex) {
    const h = normHex(hex);
    if (!h) return "#041016";
    const n = parseInt(h.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 155 ? "#06080b" : "#ffffff";
  }
  function applyThemeColors() {
    let bg = "#000000", btn = "#4fd3ff", greet = "", homeImg = "";
    try {
      bg = normHex(localStorage.getItem("theta:qm_bg")) || bg;
      btn = normHex(localStorage.getItem("theta:qm_btn")) || btn;
      greet = normHex(localStorage.getItem("theta:qm_greet")) || "";
      homeImg = localStorage.getItem("theta:qm_home_bg_img") || "";
    } catch (e) {}
    const root = document.documentElement;
    const r = root.style;
    r.setProperty("--qm-bg", bg);
    r.setProperty("--qm-btn", btn);
    r.setProperty("--qm-btn-fg", btnContrast(btn));
    if (greet) {
      r.setProperty("--qm-greet", greet);
      root.classList.add("qm-greet-solid");
    } else {
      r.removeProperty("--qm-greet");
      root.classList.remove("qm-greet-solid");
    }
    if (homeImg && (homeImg.startsWith("data:image/") || VALID_BG_URLS.has(homeImg))) {
      r.setProperty("--qm-home-bg-img", `url("${homeImg.replace(/"/g, "")}")`);
      root.classList.add("qm-home-has-bg");
    } else {
      r.removeProperty("--qm-home-bg-img");
      root.classList.remove("qm-home-has-bg");
    }
    return {bg, btn, greet, homeImg};
  }
  applyThemeColors();

  function renderThemeColors(page) {
    if (!page) return;
    const prev = page.querySelector("[data-qm-theme]");
    if (prev) prev.remove();
    const cur = applyThemeColors();
    const g = el("div", "group acc-form");

    const makeRow = (title, sub, key, savedKey, presets, val) => {
      const r = el("div", "row-set");
      r.style.cssText = "flex-direction:column;align-items:stretch;gap:10px;";
      const top = el("div"); top.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;";
      const t = el("div", "txt");
      t.append(el("b", null, title), el("span", null, sub));
      const ctrl = el("div"); ctrl.style.cssText = "display:flex;align-items:center;gap:6px;";
      const pick = el("input"); pick.type = "color"; pick.value = val; pick.title = "Pick color";
      pick.style.cssText = "width:28px;height:28px;border:0;background:transparent;padding:0;cursor:pointer;flex:none;";
      const hexInp = el("input"); hexInp.type = "text"; hexInp.value = val.toUpperCase(); hexInp.placeholder = "#000000";
      hexInp.maxLength = 7; hexInp.setAttribute("aria-label", title + " hex code");
      hexInp.style.cssText = "width:84px;padding:5px 8px;border-radius:8px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:var(--text);text-transform:uppercase;";
      const saveCol = el("button", "btn-dark", "+ Save"); saveCol.type = "button";
      saveCol.style.cssText = "padding:5px 10px;font-size:11.5px;min-height:28px;border-radius:8px;";

      const setVal = (raw, rerender) => {
        const h = normHex(raw);
        if (!h) return;
        lsSet(key, h);
        pick.value = h;
        if (document.activeElement !== hexInp) hexInp.value = h.toUpperCase();
        applyThemeColors();
        if (rerender) renderThemeColors(page);
      };
      pick.addEventListener("input", () => { hexInp.value = pick.value.toUpperCase(); setVal(pick.value, false); });
      pick.addEventListener("change", () => setVal(pick.value, true));
      hexInp.addEventListener("input", () => { const h = normHex(hexInp.value); if (h) setVal(h, false); });
      hexInp.addEventListener("blur", () => {
        const h = normHex(hexInp.value);
        if (h) setVal(h, true);
        else {
          const now = applyThemeColors();
          const curVal = key === "theta:qm_bg" ? now.bg : key === "theta:qm_greet" ? (now.greet || "#4fd3ff") : now.btn;
          hexInp.value = curVal.toUpperCase();
        }
      });
      hexInp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); hexInp.blur(); } });
      saveCol.addEventListener("click", () => {
        const h = normHex(hexInp.value) || pick.value;
        const list = lsJson(savedKey, []);
        if (!list.includes(h) && !presets.some(p => p[1].toLowerCase() === h)) {
          list.push(h); lsSet(savedKey, list.slice(-12)); T.toast(`Saved ${h.toUpperCase()}`);
          renderThemeColors(page);
        } else { T.toast("Color already in palette."); }
      });
      ctrl.append(pick, hexInp, saveCol);
      top.append(t, ctrl);

      const swRow = el("div"); swRow.style.cssText = "display:flex;align-items:center;gap:7px;flex-wrap:wrap;";
      const addSwatch = (lbl, hex, removable) => {
        const wrapS = el("span"); wrapS.style.cssText = "position:relative;display:inline-flex;align-items:center;";
        const sw = el("button"); sw.type = "button"; sw.title = removable ? `${lbl} (right-click to remove)` : lbl;
        sw.setAttribute("aria-label", lbl);
        sw.style.cssText = `width:24px;height:24px;border-radius:50%;background:${hex};border:2px solid ${val.toLowerCase() === hex.toLowerCase() ? "#fff" : "rgba(255,255,255,.22)"};cursor:pointer;padding:0;`;
        sw.addEventListener("click", () => setVal(hex, true));
        if (removable) {
          sw.addEventListener("contextmenu", e => {
            e.preventDefault();
            lsSet(savedKey, lsJson(savedKey, []).filter(x => x !== hex));
            renderThemeColors(page);
          });
        }
        wrapS.append(sw); swRow.append(wrapS);
      };
      for (const [lbl, hex] of presets) addSwatch(lbl, hex, false);
      for (const hex of lsJson(savedKey, [])) addSwatch(hex.toUpperCase(), hex, true);

      r.append(top, swRow); g.append(r);
    };

    makeRow("Background color", "Main OLED canvas behind Home, Chat, and pages", "theta:qm_bg", "theta:qm_saved_bg", BG_PRESETS, cur.bg);
    makeRow("Main button color", "Send button and primary action buttons", "theta:qm_btn", "theta:qm_saved_btn", BTN_PRESETS, cur.btn);
    makeRow("Greeting text color", "Home greeting headline (or reset to gradient)", "theta:qm_greet", "theta:qm_saved_greet", GREET_PRESETS, cur.greet || "#4fd3ff");
    if (cur.greet) {
      const lastRow = g.lastElementChild;
      const rstBtn = el("button", "btn-dark", "Reset to gradient");
      rstBtn.type = "button";
      rstBtn.style.cssText = "align-self:flex-start;padding:4px 10px;font-size:11.5px;min-height:26px;border-radius:8px;";
      rstBtn.addEventListener("click", () => {
        try { localStorage.removeItem("theta:qm_greet"); } catch (e) {}
        applyThemeColors();
        renderThemeColors(page);
      });
      if (lastRow) lastRow.append(rstBtn);
    }

    // Home Background Image picker
    const imgRow = el("div", "row-set");
    imgRow.style.cssText = "flex-direction:column;align-items:stretch;gap:10px;";
    const itop = el("div"); itop.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;";
    const itxt = el("div", "txt");
    itxt.append(el("b", null, "Background image"), el("span", null, "Wallpaper behind Home, Chat, and all pages with an automatic dark readability scrim"));
    const ictrl = el("div"); ictrl.style.cssText = "display:flex;align-items:center;gap:6px;";
    const fileInp = el("input"); fileInp.type = "file"; fileInp.accept = "image/*"; fileInp.hidden = true;
    const pickImgBtn = el("button", "btn-dark", cur.homeImg ? "Change image" : "Choose image");
    pickImgBtn.type = "button";
    pickImgBtn.style.cssText = "padding:6px 12px;font-size:12px;min-height:30px;border-radius:10px;";
    pickImgBtn.addEventListener("click", () => fileInp.click());
    fileInp.addEventListener("change", () => {
      const f = fileInp.files && fileInp.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxW = 1920, scale = Math.min(1, maxW / Math.max(1, img.width));
          const cv = document.createElement("canvas");
          cv.width = Math.round(img.width * scale);
          cv.height = Math.round(img.height * scale);
          const ctx = cv.getContext("2d");
          ctx.drawImage(img, 0, 0, cv.width, cv.height);
          const dataUrl = cv.toDataURL("image/jpeg", 0.84);
          try {
            localStorage.setItem("theta:qm_home_bg_img", dataUrl);
            applyThemeColors();
            T.toast("Home background updated.");
            renderThemeColors(page);
          } catch (e) {
            T.toast("Image too large for local storage — try a smaller photo.");
          }
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(f);
    });
    ictrl.append(fileInp, pickImgBtn);
    if (cur.homeImg) {
      const clrImg = el("button", "btn-dark", "Remove");
      clrImg.type = "button";
      clrImg.style.cssText = "padding:6px 12px;font-size:12px;min-height:30px;border-radius:10px;";
      clrImg.addEventListener("click", () => {
        try { localStorage.removeItem("theta:qm_home_bg_img"); } catch (e) {}
        applyThemeColors();
        T.toast("Home background removed.");
        renderThemeColors(page);
      });
      ictrl.append(clrImg);
    }
    itop.append(itxt, ictrl);
    imgRow.append(itop);

    // Built-in Quiet Matrix default background presets
    const bgGrid = el("div");
    bgGrid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;";
    for (const [label, url] of HOME_BG_PRESETS) {
      const active = (cur.homeImg || "") === url;
      const tile = el("button");
      tile.type = "button";
      tile.setAttribute("aria-pressed", String(active));
      tile.style.cssText = `display:flex;flex-direction:column;gap:4px;padding:0;border-radius:10px;overflow:hidden;background:#0a0a0c;border:2px solid ${active ? "var(--qm-btn, #4fd3ff)" : "rgba(255,255,255,.12)"};cursor:pointer;text-align:left;`;
      const prevBox = el("div");
      prevBox.style.cssText = "height:50px;width:100%;background-size:cover;background-position:center;";
      if (url) {
        prevBox.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,.15), rgba(0,0,0,.35)), url("${url}")`;
      } else {
        prevBox.style.background = cur.bg || "#000000";
      }
      const cap = el("span", null, label);
      cap.style.cssText = "padding:4px 6px 5px;font-size:11px;font-weight:500;color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
      tile.append(prevBox, cap);
      tile.addEventListener("click", () => {
        try {
          if (url) localStorage.setItem("theta:qm_home_bg_img", url);
          else localStorage.removeItem("theta:qm_home_bg_img");
        } catch (e) {}
        applyThemeColors();
        T.toast(url ? `Background: ${label}` : "Home background cleared.");
        renderThemeColors(page);
      });
      bgGrid.append(tile);
    }
    imgRow.append(bgGrid);

    if (cur.homeImg && cur.homeImg.startsWith("data:image/")) {
      const thumb = el("div");
      thumb.style.cssText = "height:72px;border-radius:10px;border:1px solid rgba(255,255,255,.12);background-size:cover;background-position:center;";
      thumb.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,.35), rgba(0,0,0,.55)), url("${cur.homeImg.replace(/"/g, "")}")`;
      imgRow.append(thumb);
    }
    g.append(imgRow);

    // Saved Color Combos row (Background + Main Button pairs)
    const cr = el("div", "row-set");
    cr.style.cssText = "flex-direction:column;align-items:stretch;gap:10px;";
    const ctop = el("div"); ctop.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;";
    const ct = el("div", "txt");
    ct.append(el("b", null, "Saved color combos"), el("span", null, "Save your current background + button pairing for one-tap switching"));
    const saveCombo = el("button", "btn-dark", "+ Save combo"); saveCombo.type = "button";
    saveCombo.style.cssText = "padding:6px 12px;font-size:12px;min-height:30px;border-radius:10px;";
    saveCombo.addEventListener("click", () => {
      const now = applyThemeColors();
      const combos = lsJson("theta:qm_combos", []);
      if (!combos.some(c => c.bg === now.bg && c.btn === now.btn)) {
        combos.push({bg: now.bg, btn: now.btn, name: `${now.bg.toUpperCase()} / ${now.btn.toUpperCase()}`});
        lsSet("theta:qm_combos", combos.slice(-12));
        T.toast("Saved color combo.");
        renderThemeColors(page);
      } else { T.toast("That combo is already saved."); }
    });
    ctop.append(ct, saveCombo);

    const clist = el("div"); clist.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;";
    const combos = lsJson("theta:qm_combos", []);
    if (!combos.length) {
      const empty = el("span", null, "No saved combos yet — pick colors above and tap + Save combo.");
      empty.style.cssText = "font-size:12px;color:var(--muted);";
      clist.append(empty);
    } else {
      for (const c of combos) {
        const chip = el("div");
        const active = cur.bg === c.bg && cur.btn === c.btn;
        chip.style.cssText = `display:inline-flex;align-items:center;gap:7px;padding:4px 8px 4px 6px;border-radius:999px;background:#0a0a0c;border:1px solid ${active ? "var(--qm-btn)" : "rgba(255,255,255,.12)"};cursor:pointer;font-size:11.5px;`;
        const dot = el("span");
        dot.style.cssText = `width:18px;height:18px;border-radius:50%;border:1px solid rgba(255,255,255,.25);background:linear-gradient(135deg, ${c.bg} 50%, ${c.btn} 50%);flex:none;`;
        const lbl = el("span", null, c.name || `${c.bg} / ${c.btn}`);
        lbl.style.cssText = "font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--text-2);";
        const del = el("button", null, "×"); del.type = "button"; del.title = "Remove combo";
        del.style.cssText = "background:transparent;border:0;color:var(--muted);cursor:pointer;font-size:14px;line-height:1;padding:0 2px;";
        del.addEventListener("click", e => {
          e.stopPropagation();
          lsSet("theta:qm_combos", lsJson("theta:qm_combos", []).filter(x => !(x.bg === c.bg && x.btn === c.btn)));
          renderThemeColors(page);
        });
        chip.addEventListener("click", () => {
          lsSet("theta:qm_bg", c.bg); lsSet("theta:qm_btn", c.btn);
          applyThemeColors(); renderThemeColors(page);
        });
        chip.append(dot, lbl, del); clist.append(chip);
      }
    }
    cr.append(ctop, clist); g.append(cr);

    const wrap = el("div"); wrap.dataset.qmTheme = "1";
    wrap.append(el("h3", "sec", "Theme colors"), g);
    page.append(wrap);
  }

  const PAGES = {
    profile: profilePage,
    personalize: () => { personalizePage(); renderThemeColors($("tab-personalize")); },
    memory: memoryPage,
    usage: usagePage,
    data: dataPage,
  };
  T.on("settings-page", async d => {
    if (!d) return;
    await load();
    if (!acc) return;
    if (PAGES[d.page]) PAGES[d.page]();
  });
})();
