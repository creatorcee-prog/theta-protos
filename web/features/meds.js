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
`;
  document.head.append(css);
  const t12 = t => { const [h, m] = t.split(":").map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const DEMO = () => ({meds: [{id: "d1", name: "Vitamin D", dose: "2000 IU", times: ["08:00"], active: true}, {id: "d2", name: "Magnesium", dose: "200 mg", times: ["21:00"], active: true}],
    today: [{med_id: "d1", name: "Vitamin D", dose: "2000 IU", time: "08:00", sched: today() + " 08:00", status: "taken", due: true},
            {med_id: "d2", name: "Magnesium", dose: "200 mg", time: "21:00", sched: today() + " 21:00", status: null, due: false}],
    week: {d1: {taken: 6, skipped: 0, missed: 1}, d2: {taken: 5, skipped: 1, missed: 0}}});
  let M = null, adding = false, confirmId = null, box = null;

  async function load() {
    M = T.state.demo ? (M && M.demo ? M : Object.assign(DEMO(), {demo: true})) : await T.api("/api/meds").catch(() => null);
    paint();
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
    box.append(el("p", "md-note", "Theta keeps this list and reminds you at each time. It doesn't give dosing advice; ask your doctor or pharmacist."));
  }

  // health.js: where the section goes. It loads on its own so the page's other numbers don't wait for it.
  T.healthMeds = parent => { box = el("div"); parent.append(box); if (M) paint(); load(); };
})();
