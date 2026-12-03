/* meds: the Health page's Medications section (server/meds.py). Today's doses with Took/Skip, the list with each one's
 * last 7 days, and a form to add one. Theta keeps the list and reminds at each time (a chat message with buttons and a
 * push); it never advises on doses. health.js calls T.healthMeds(body) where the section goes. DOM nodes only. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el;
  const css = document.createElement("style");
  css.textContent = `
#health .md-st { font-size: var(--fs-s); color: var(--muted); white-space: nowrap; }
#health .md-st.taken { color: #4ade80; }
#health .md-st.skipped { color: #fbbf24; }
#health .md-act { display: flex; gap: 6px; flex: none; }
#health .md-act button { padding: 7px 12px; border-radius: 999px; background: var(--fill-2); font-size: var(--fs-s); font-weight: 600; }
#health .md-act button.go { background: var(--accent); color: #062430; }
#health .md-act button.warn { background: #ff6b6b; color: #2a0606; }
#health .md-add { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 8px; margin-top: 8px; }
#health .md-add input { min-width: 0; background: rgba(255,255,255,.06); border: 0; border-radius: 12px; padding: 10px 12px; color: var(--text); font-size: var(--fs-m); outline: none; }
#health .md-add .md-times { grid-column: 1 / -1; }
#health .md-add button { grid-column: 1 / -1; padding: 10px; border-radius: 12px; background: var(--fill-2); font-weight: 600; }
#health .md-note { font-size: var(--fs-xs); color: var(--muted); margin: 6px 0 0; }
#health .md-flag .txt b::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 7px; background: #fbbf24; vertical-align: middle; }
#health .md-flag.same .txt b::before { background: #ff6b6b; }
#health .md-flag .txt span, #health .md-lbl span { white-space: normal; }
#health .md-flag a, #health .md-lbl a { color: var(--accent); font-size: var(--fs-s); }
#health .md-tg { display: flex; gap: 6px; margin: 2px 0 8px; flex-wrap: wrap; }
#health .md-tg button { padding: 7px 12px; border-radius: 999px; background: var(--fill-2); font-size: var(--fs-s); }
#health .md-tg button[aria-pressed="true"] { background: var(--accent); color: #062430; font-weight: 600; }
#health details.md-lbl { padding: 9px 0; }
#health details.md-lbl + details.md-lbl { border-top: 1px solid rgba(255,255,255,.07); }
#health details.md-lbl summary { cursor: pointer; font-weight: 500; }
#health details.md-lbl p { margin: 6px 0 0; font-size: var(--fs-s); color: var(--muted); white-space: pre-wrap; }
`;
  document.head.append(css);
  const t12 = t => { const [h, m] = t.split(":").map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const DEMO = () => ({meds: [{id: "d1", name: "Vitamin D", dose: "2000 IU", times: ["08:00"], active: true}, {id: "d2", name: "Magnesium", dose: "200 mg", times: ["21:00"], active: true}],
    today: [{med_id: "d1", name: "Vitamin D", dose: "2000 IU", time: "08:00", sched: today() + " 08:00", status: "taken", due: true},
            {med_id: "d2", name: "Magnesium", dose: "200 mg", time: "21:00", sched: today() + " 21:00", status: null, due: false}],
    week: {d1: {taken: 6, skipped: 0, missed: 1}, d2: {taken: 5, skipped: 1, missed: 0}}});
  const DEMO_CHECK = () => ({pairs: [], unknown: ["Vitamin D", "Magnesium"], notes: [], profile: {pregnant: false, breastfeeding: false}});
  let M = null, K = null, adding = false, confirmId = null, box = null;

  async function load() {
    M = T.state.demo ? (M && M.demo ? M : Object.assign(DEMO(), {demo: true})) : await T.api("/api/meds").catch(() => null);
    paint();
    if (M && M.meds.length) { K = T.state.demo ? DEMO_CHECK() : await T.api("/api/meds/check").catch(() => ({failed: true})); paint(); }
  }

  // The FDA labels' word on these meds together, and on pregnancy and breastfeeding when the user has said so.
  function safety() {
    const f = document.createDocumentFragment();
    f.append(el("h3", "sec", "Interactions and warnings"));
    const g = el("div", "group");
    if (!K) { g.append(rowEl("Checking the labels…", "FDA drug labels, through openFDA")); f.append(g); return f; }
    if (K.failed) { g.append(rowEl("Couldn't check the labels", "openFDA didn't answer. Try again later.")); f.append(g); return f; }
    for (const p of K.pairs) {
      const same = p.items.some(x => x.where === "Same medicine");
      const r = el("div", "hl-row md-flag" + (same ? " same" : "")), t = el("div", "txt");
      t.append(el("b", null, p.meds.join(" + ")));
      const it = p.items[0];
      t.append(el("span", null, same ? it.text : `Possible interaction. ${it.a}'s label (${it.where}): ${it.text}`));
      if (it.source) { const a = el("a", null, "Read the label"); a.href = it.source; a.target = "_blank"; a.rel = "noopener"; t.append(a); }
      r.append(t); g.append(r);
    }
    if (!K.pairs.length) g.append(rowEl("No label flags between your meds", "Labels can miss pairings. Your pharmacist can check the whole list."));
    if (K.unknown.length) g.append(rowEl("No FDA label: " + K.unknown.join(", "), "Their interactions are unknown, not none. Supplements usually have no label."));
    f.append(g);
    const pr = K.profile || {}, tg = el("div", "md-tg");
    for (const [k, label] of [["pregnant", "Pregnant"], ["breastfeeding", "Breastfeeding"]]) {
      const x = btn(label, null, () => post({profile: {[k]: !pr[k]}})); x.setAttribute("aria-pressed", String(!!pr[k])); tg.append(x);
    }
    f.append(el("p", "md-note", "Turn one on and the labels' sections on it show here, and Theta keeps it in mind."), tg);
    const lg = el("div", "group");
    for (const n of K.notes) {
      for (const [show, title, txt] of [[!!n.boxed, "Boxed warning", n.boxed], [pr.pregnant && n.pregnancy, "Pregnancy", n.pregnancy],
                                         [pr.breastfeeding && n.lactation, "Breastfeeding", n.lactation]]) {
        if (!show) continue;
        const d = el("details", "md-lbl"); d.append(el("summary", null, `${n.name} · ${title}`), el("p", null, txt));
        if (n.source) { const a = el("a", null, "Read the label"); a.href = n.source; a.target = "_blank"; a.rel = "noopener"; d.append(a); }
        lg.append(d);
      }
    }
    if (lg.childNodes.length) f.append(lg);
    return f;
  }

  async function post(body, ok) {
    if (T.state.demo) return T.toast("Demo mode: nothing is saved.");
    try { await T.post("/api/meds", body); if (ok) T.toast(ok); } catch (e) { T.toast((e && e.message) || "That didn't save."); }
    await load();
  }

  function rowEl(title, sub) {
    const r = el("div", "hl-row"), t = el("div", "txt"); t.append(el("b", null, title)); if (sub) t.append(el("span", null, sub)); r.append(t); return r;
  }

  function btn(label, cls, fn) { const x = el("button", cls, label); x.type = "button"; x.addEventListener("click", fn); return x; }

  function paint() {
    if (!box) return;
    box.replaceChildren(el("h3", "sec", "Medications"));
    if (!M) { box.append(el("p", "fine", "Couldn't load your medications.")); return; }
    const g = el("div", "group");
    if (!M.meds.length) g.append(rowEl("No medications yet", "Add one and Theta will remind you at its times."));
    for (const d of M.today) {
      const r = rowEl(d.name + (d.dose ? " · " + d.dose : ""), t12(d.time));
      if (d.status) {
        const s = el("span", "md-st " + d.status, d.status === "taken" ? "Taken" : "Skipped");
        const flip = btn(d.status === "taken" ? "Skip" : "Took", null, () => post({log: {med_id: d.med_id, sched: d.sched, status: d.status === "taken" ? "skipped" : "taken"}}));
        const a = el("div", "md-act"); a.append(s, flip); r.append(a);
      } else if (d.due) {
        const a = el("div", "md-act");
        a.append(btn("Took", "go", () => post({log: {med_id: d.med_id, sched: d.sched, status: "taken"}})),
                 btn("Skip", null, () => post({log: {med_id: d.med_id, sched: d.sched, status: "skipped"}})));
        r.append(a);
      } else r.append(el("span", "md-st", "Later"));
      g.append(r);
    }
    box.append(g);
    if (M.meds.length) {
      box.append(el("h3", "sec", "Your list"));
      const l = el("div", "group");
      for (const m of M.meds) {
        const w = (M.week || {})[m.id];
        const tot = w ? w.taken + w.skipped + w.missed : 0;
        const r = rowEl(m.name + (m.dose ? " · " + m.dose : ""), (m.times.length ? m.times.map(t12).join(", ") : "no reminder") +
          (tot ? ` · last 7 days: ${w.taken} of ${tot} taken` + (w.missed ? `, ${w.missed} not logged` : "") : ""));
        const a = el("div", "md-act");
        a.append(confirmId === m.id ? btn("Remove?", "warn", () => { confirmId = null; post({remove: m.id}, `Removed ${m.name}.`); })
                                    : btn("Remove", null, () => { confirmId = m.id; paint(); setTimeout(() => { if (confirmId === m.id) { confirmId = null; paint(); } }, 4000); }));
        r.append(a); l.append(r);
      }
      box.append(l);
    }
    if (M.meds.length) box.append(safety());
    if (!adding) { const a = el("div", "hl-btns"); a.style.marginTop = "8px"; a.append(btn("Add a medication", null, () => { adding = true; paint(); })); box.append(a); }
    else {
      const f = el("form", "md-add");
      const name = el("input"), dose = el("input"), times = el("input");
      name.placeholder = "Name"; dose.placeholder = "Dose (optional)"; times.placeholder = "Times, like 8am, 9pm"; times.className = "md-times";
      name.required = true; name.autocapitalize = "words";
      const go = el("button", null, "Add"); go.type = "submit";
      f.append(name, dose, times, go);
      f.addEventListener("submit", e => { e.preventDefault(); const n = name.value.trim(); if (!n) return;
        adding = false; post({add: {name: n, dose: dose.value.trim(), times: times.value}}, `Added ${n}.`); });
      box.append(f);
      setTimeout(() => name.focus({preventScroll: true}), 30);
    }
    box.append(el("p", "md-note", "Theta keeps this list and reminds you at each time. Flags are FDA label text matched by name (openFDA), not medical advice; ask your pharmacist or doctor."));
  }

  // health.js: where the section goes. It loads on its own so the page's other numbers don't wait for it.
  T.healthMeds = parent => { box = el("div"); parent.append(box); if (M) paint(); load(); };
})();
