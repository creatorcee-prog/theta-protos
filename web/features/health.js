/* health: Apple Health (server/vitals.py) and Garage Gym (server/gym.py) on one page, in the Settings list's look (owner's
 * pick, Dec 3: the rings look for the day and trends for the week). Day: a readiness ring with Theta's line, rings for
 * sleep, steps and sessions, the numbers, James's card, and the day as a timeline. Week: bars and lines for the last 7
 * days. Sources at the bottom: setting up the iPhone Shortcut (a health-only token, shown once) and Garage Gym's link.
 * The drawer's Health row opens it; its dot is green when both are fresh today, amber when one is stale, grey when
 * neither is set up. A number shows only if it was read; anything else says "unknown" or isn't drawn. DOM nodes only. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el;
  const css = document.createElement("style");
  css.textContent = `
#health .sheet-body { padding-bottom: 40px; }
#health .hl-seg { display: flex; gap: 4px; margin: 4px 0 14px; padding: 3px; border-radius: 999px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); }
#health .hl-seg button { flex: 1; padding: 7px 10px; border-radius: 999px; font-size: var(--fs-sm); color: var(--muted); }
#health .hl-seg button[aria-selected="true"] { background: var(--fill-2); color: var(--text); font-weight: 600; }
#health .hl-hero { display: flex; align-items: center; gap: 14px; background: var(--fill); border-radius: 18px; padding: 14px; }
#health .hl-hero svg { width: 108px; height: 108px; flex: none; }
#health .hl-hero p { margin: 0; font-size: var(--fs-sm); line-height: 1.45; }
#health .hl-hero small { display: block; color: var(--muted); font-size: var(--fs-xs); margin-top: 6px; }
#health .hl-rings { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 10px 0; }
#health .hl-ring { background: var(--fill); border-radius: 14px; padding: 10px 6px; text-align: center; min-width: 0; }
#health .hl-ring svg { width: 54px; height: 54px; display: block; margin: 0 auto 4px; }
#health .hl-ring b { display: block; font-variant-numeric: tabular-nums; }
#health .hl-ring small { color: var(--muted); font-size: var(--fs-xs); }
#health .trk { fill: none; stroke: rgba(255,255,255,.08); }
#health .arc { fill: none; stroke-linecap: round; transform: rotate(-90deg); transform-origin: center; }
#health .hl-num { fill: var(--text); font: 700 30px var(--font, system-ui); }
#health .hl-lbl { fill: var(--muted); font: 500 11px var(--font, system-ui); }
#health .hl-coach { background: var(--fill); border-radius: 16px; padding: 12px 14px; display: grid; gap: 8px; }
#health .hl-coach p { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
#health .hl-btns { display: flex; flex-wrap: wrap; gap: 6px; }
#health .hl-btns button { padding: 8px 13px; border-radius: 999px; background: var(--fill-2); font-size: var(--fs-s); font-weight: 600; }
#health .hl-btns button.go { background: var(--accent); color: #062430; }
#health .hl-ask button { padding: 0 16px; border-radius: 12px; background: var(--fill-2); font-size: var(--fs-sm); font-weight: 600; }
#health .hl-btns button.james, #health .hl-ask button.james { background: #ff7a45; color: #1c0b03; } /* Garage Gym's Ember orange */
#health .hl-hint { font-size: var(--fs-xs); color: var(--muted); margin: 0; }
#health .hl-reply { white-space: pre-wrap; font-size: var(--fs-sm); background: rgba(255,255,255,.04); border-radius: 12px; padding: 10px 12px; }
#health .hl-ask { display: flex; gap: 8px; }
#health .hl-ask input { flex: 1; min-width: 0; background: rgba(255,255,255,.06); border: 0; border-radius: 12px; padding: 10px 12px; color: var(--text); font-size: var(--fs-m); outline: none; }
#health .hl-tl { list-style: none; margin: 0; padding: 4px 0 0 4px; }
#health .hl-tl li { position: relative; padding: 0 0 16px 22px; border-left: 2px solid rgba(255,255,255,.08); margin-left: 6px; }
#health .hl-tl li:last-child { padding-bottom: 2px; }
#health .hl-tl li::before { content: ""; position: absolute; left: -7px; top: 3px; width: 12px; height: 12px; border-radius: 50%; background: var(--c); box-shadow: 0 0 8px var(--c); }
#health .hl-tl time { color: var(--muted); font-size: var(--fs-xs); display: block; }
#health .hl-tl b { display: block; font-weight: 600; }
#health .hl-tl small { color: var(--muted); font-size: var(--fs-s); display: block; }
#health .hl-chart { background: var(--fill); border-radius: 16px; padding: 12px 14px; margin-bottom: 8px; }
#health .hl-ch { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
#health .hl-ch span { color: var(--muted); font-variant-numeric: tabular-nums; }
#health .hl-chart svg { width: 100%; height: auto; display: block; }
#health .hl-ax { display: grid; grid-template-columns: repeat(7, 1fr); text-align: center; color: var(--muted); font-size: var(--fs-xs); margin-top: 2px; }
#health .hl-goal { stroke: rgba(255,255,255,.28); stroke-dasharray: 4 4; }
#health .hl-tok { font-family: ui-monospace, Menlo, monospace; font-size: var(--fs-s); word-break: break-all; background: rgba(255,255,255,.06); border-radius: 10px; padding: 10px; user-select: all; }
#health .hl-steps { margin: 6px 0 0; padding-left: 20px; font-size: var(--fs-sm); color: var(--muted); }
#health .hl-steps li { margin: 4px 0; }
#health .hl-row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 50px; padding: 9px 0; text-align: left; color: inherit; }
#health .hl-row + .hl-row { border-top: 1px solid rgba(255,255,255,.07); }
#health .hl-row .txt { flex: 1; min-width: 0; display: grid; }
#health .hl-row .txt b { font-weight: 500; }
#health .hl-row .txt span { color: var(--muted); font-size: var(--fs-s); overflow: hidden; text-overflow: ellipsis; }
#health .hl-row .val { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
#health .hl-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; background: #6b6b6b; vertical-align: middle; }
.drawer-row[data-page="health"] .hl-ddot { width: 8px; height: 8px; border-radius: 50%; margin-left: auto; background: var(--c, #6b6b6b);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--c, #6b6b6b) 18%, transparent), 0 0 8px var(--c, transparent); }
.drawer-row[data-page="health"].hl-off { opacity: .45; }
.drawer-row[data-page="health"].hl-off .hl-ddot { box-shadow: none; }
`;
  document.head.append(css);
  const NS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); if (parent) parent.append(e); return e; };
  const C = {sleep: "#a78bfa", steps: "#4ade80", train: "#ff8a4c", heart: "#ff6b6b", hrv: "#4fd3ff", ok: "#4ade80", warn: "#fbbf24"};
  const hm = m => m == null ? "unknown" : `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`;
  const n0 = v => v == null ? "unknown" : Math.round(v).toLocaleString();
  const avg = a => { const v = a.filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const t12 = t => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const ago = s => { if (!s) return "never"; const d = Date.now() / 1000 - s; return d < 90 ? "just now" : d < 3600 ? `${Math.round(d / 60)} min ago` : d < 86400 ? `${Math.round(d / 3600)} h ago` : new Date(s * 1000).toLocaleDateString(); };

  function ring(frac, color, size, stroke, center) {
    const s = sv("svg", {viewBox: `0 0 ${size} ${size}`, "aria-hidden": "true"}), r = size / 2 - stroke / 2 - 1, L = 2 * Math.PI * r;
    sv("circle", {cx: size / 2, cy: size / 2, r, class: "trk", "stroke-width": stroke}, s);
    if (frac != null) sv("circle", {cx: size / 2, cy: size / 2, r, class: "arc", stroke: color, "stroke-width": stroke, "stroke-dasharray": `${Math.max(0.001, Math.min(frac, 1)) * L} ${L}`}, s);
    if (center) { const a = sv("text", {x: size / 2, y: size / 2 + 4, "text-anchor": "middle", class: "hl-num"}, s); a.textContent = center[0];
      const b = sv("text", {x: size / 2, y: size / 2 + 22, "text-anchor": "middle", class: "hl-lbl"}, s); b.textContent = center[1]; }
    return s;
  }
  const row = (title, sub, val, unit) => { const r = el("div", "hl-row"), t = el("div", "txt"); t.append(el("b", null, title)); if (sub) t.append(el("span", null, sub));
    r.append(t); const v = el("span", "val"); v.textContent = val == null ? "unknown" : String(val) + (unit ? " " + unit : ""); r.append(v); return r; };
  const group = (title, ...rows) => { const f = document.createDocumentFragment(); if (title) f.append(sec(title)); const g = el("div", "group"); g.append(...rows.filter(Boolean)); f.append(g); return f; };
  const sec = title => el("h3", "sec", title);

  const sh = T.sheet("health", "Health", () => load());
  let V = null, G = null, view = "day", reply = null, asking = false, newTok = null, setup = false;

  const DEMO = (() => { const d = [], now = new Date(); const sl = [412, 455, 380, 470, 352, 401, 408], st = [8120, 10440, 9310, 6020, 8890, 7600, 4210];
    for (let i = 6; i >= 0; i--) { const t = new Date(now - i * 864e5); d.push({day: t.toISOString().slice(0, 10), sleep_min: sl[6 - i], steps: st[6 - i], rhr: [60, 59, 61, 58, 60, 59, 58][6 - i], hrv: [41, 44, 39, 45, 40, 43, 47][6 - i], at: i ? 1 : Math.round(Date.now() / 1000 - 2400),
      ...(i === 0 ? {bed: "23:40", wake: "06:28", deep_min: 72, active_kcal: 310, weight_lb: 182.4, workouts: [{type: "Strength", start: "06:35", min: 52, kcal: 260}]} : {}), ...(i === 3 ? {workouts: [{type: "Strength", start: "06:30", min: 48}]} : {})}); }
    return {v: {days: d, goals: {sleep_h: 8, steps: 10000, workouts: 4}, token_set: true, last_at: Date.now() / 1000 - 2400, readiness: {score: 72, estimate: true, baseline: {hrv: 42.4, rhr: 59.6}}, line: "6 h 48 m of sleep, under your goal. HRV above your week's average. Push A is on today."},
      g: {linked: true, coach: "James", today: "Push A", plan: "Bench Press 4x6, Overhead Press 3x8, Dips 3xAMRAP", week: 3, target: 4, streak: 9, seen: Date.now() / 1000 - 120, units: "lb", stats: true,
        lifts: [{name: "Bench Press", e1rm: 211.7, best: {weight: 185, reps: 5, date: new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)}, change8w: 18.3},
                {name: "Back Squat", e1rm: 271.2, best: {weight: 235, reps: 5, date: new Date(Date.now() - 4 * 864e5).toISOString().slice(0, 10)}, change8w: 11.7},
                {name: "Overhead Press", e1rm: 127.5, best: {weight: 115, reps: 3, date: new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)}, change8w: null}],
        goals: [{text: "Bench Press est. 1RM 225 lb", progress: "211.7 / 225 lb", pct: 0.94, achieved: false, projected: "2027-03-10", deadline: null}],
        bodyweight: {value: 182.4, date: new Date().toISOString().slice(0, 10), change4w: -1.6},
        food: {calories: 1640, protein: 112, calorieTarget: 2600, proteinTarget: 180, entries: 3}}}; })();

  async function load() {
    if (T.state.demo) { V = DEMO.v; G = DEMO.g; return paint(); }
    sh.body.replaceChildren(el("p", "fine", "Loading…"));
    const [v, g] = await Promise.all([T.api("/api/vitals?days=7").catch(() => null), T.api("/api/gym").catch(() => null)]);
    V = v; G = g; paint(); paintDot();
  }

  function paint() {
    const b = sh.body; b.replaceChildren();
    if (!V) { b.append(el("p", "fine", "Couldn't load your health data.")); return; }
    const seg = el("div", "hl-seg"); seg.setAttribute("role", "tablist");
    for (const [id, label] of [["day", "Day"], ["week", "Week"]]) { const x = el("button", null, label); x.type = "button"; x.setAttribute("role", "tab"); x.setAttribute("aria-selected", String(view === id));
      x.addEventListener("click", () => { view = id; paint(); }); seg.append(x); }
    b.append(seg);
    if (view === "day") day(b); else week(b);
    sources(b);
  }

  // ---- Day: rings on top, the numbers, James, the timeline
  function day(b) {
    const d = V.days[V.days.length - 1] || {}, g = V.goals, r = V.readiness;
    const hero = el("div", "hl-hero");
    hero.append(r ? ring(r.score / 100, r.score >= 70 ? C.ok : r.score >= 45 ? C.warn : C.heart, 108, 10, [String(r.score), "ready"])
                  : ring(d.sleep_min != null ? d.sleep_min / 60 / g.sleep_h : null, C.sleep, 108, 10, [d.sleep_min != null ? hm(d.sleep_min) : "–", "sleep"]));
    const p = el("p"); p.append(document.createTextNode(V.line || (V.token_set ? "Nothing from Apple Health yet today. It arrives when the Shortcut runs." : "Link Apple Health and Garage Gym below and Theta will read your day here.")));
    if (r) p.append(el("small", null, "Readiness is Theta's estimate from sleep, HRV and resting heart rate, not a medical measure."));
    hero.append(p); b.append(hero);
    const wk = V.days.reduce((s, x) => s + ((x.workouts || []).length), 0);
    const tr = G && G.week != null ? [G.week, G.target, "Sessions"] : [wk, g.workouts, "Workouts"];
    const rings = el("div", "hl-rings");
    for (const [frac, color, big, small] of [
      [d.sleep_min != null ? d.sleep_min / 60 / g.sleep_h : null, C.sleep, hm(d.sleep_min), `Sleep · goal ${g.sleep_h}h`],
      [d.steps != null ? d.steps / g.steps : null, C.hrv, n0(d.steps), `Steps · ${Math.round(g.steps / 1000)}k`],
      [tr[0] != null && tr[1] ? tr[0] / tr[1] : null, C.train, tr[0] != null ? `${tr[0]}/${tr[1]}` : "unknown", tr[2]]]) {
      const c = el("div", "hl-ring"); c.append(ring(frac, color, 60, 7), el("b", null, big), el("small", null, small)); rings.append(c);
    }
    b.append(rings);
    const base = (r && r.baseline) || {};
    b.append(group(null,
      row("Resting heart rate", base.rhr ? `7-day average ${Math.round(base.rhr)}` : null, d.rhr, d.rhr != null ? "bpm" : ""),
      row("HRV", base.hrv && d.hrv ? `${d.hrv >= base.hrv ? "up" : "down"} ${Math.abs(Math.round(d.hrv - base.hrv))} from your week` : null, d.hrv, d.hrv != null ? "ms" : ""),
      d.active_kcal != null ? row("Active energy", "so far today", d.active_kcal, "kcal") : null,
      d.weight_lb != null ? row("Weight", "Apple Health", d.weight_lb, "lb") : null));
    coach(b);
    if (T.healthMeds) T.healthMeds(b);
    if (G && G.food) { const f = G.food, u = G.units || "";
      b.append(group(null,
        row("Food today", f.entries ? `${f.entries} logged in Garage Gym` + (f.calorieTarget ? ` · goal ${f.calorieTarget.toLocaleString()} kcal` : "") : "nothing logged yet", f.entries ? f.calories.toLocaleString() : null, f.entries ? "kcal" : ""),
        f.protein != null || f.proteinTarget ? row("Protein", f.proteinTarget ? `goal ${f.proteinTarget} g` : null, f.protein, f.protein != null ? "g" : "") : null)); }
    if (G && (G.lifts || []).length) b.append(group("Lifts · best in 8 weeks", ...G.lifts.slice(0, 3).map(liftRow)));
    b.append(sec("Today"));
    timeline(b, d);
  }

  function coach(b) {
    b.append(sec("Training · Garage Gym"));
    const c = el("div", "hl-coach");
    if (!G || !G.linked) { c.append(el("p", null, "Garage Gym isn't linked yet. See Sources below.")); b.append(c); return; }
    if (G.error) c.append(el("p", null, G.error));
    const head = el("div"); head.append(el("b", null, G.in_progress ? `In progress: ${G.in_progress.day}` : G.today ? `Today: ${G.today}` : G.rest ? "Rest day" : "Today: unknown"));
    if (G.streak != null) head.append(document.createTextNode(`  ·  ${G.streak}-week streak`));
    c.append(head);
    if (G.plan) c.append(el("p", null, G.plan));
    const btns = el("div", "hl-btns");
    const bt = (label, fn, go, cls) => { const x = el("button", cls || (go ? "go" : null), label); x.type = "button"; x.addEventListener("click", fn); btns.append(x); };
    bt("Log a set", () => { asking = "log"; paint(); }, true);
    bt("Ask James", () => { asking = "ask"; paint(); }, false, "james");
    bt("Done", () => run({command: "done"}));
    bt("Undo", () => run({command: "undo"}));
    c.append(btns);
    if (asking) {
      const f = el("form", "hl-ask"), i = el("input"); i.placeholder = asking === "log" ? "bench 185 4x8" : `Ask ${G.coach || "James"}, or /today, /lift bench…`; i.enterKeyHint = "send";
      i.autocapitalize = "off";
      const go = el("button", asking === "log" ? null : "james", asking === "log" ? "Log" : "Ask"); go.type = "submit"; f.append(i, go);
      f.addEventListener("submit", e => { e.preventDefault(); const t = i.value.trim(); if (!t) return;
        const cmd = asking === "log" ? {command: "log", options: {sets: t}} : slash(t);
        if (cmd && cmd.error) { reply = {text: cmd.error, buttons: []}; return paint(); }
        run(cmd || {question: t}); asking = false; });
      c.append(f);
      if (asking !== "log") c.append(el("p", "hl-hint", "Garage Gym's commands work here too: " + Object.keys(SLASH).map(k => "/" + k).join(" ")));
      setTimeout(() => i.focus({preventScroll: true}), 30);
    }
    if (reply) {
      const r = el("div", "hl-reply", reply.text); c.append(r);
      if ((reply.buttons || []).length) { const rb = el("div", "hl-btns");
        for (const x of reply.buttons) { const k = el("button", x.style === "success" || x.style === "primary" ? "go" : null, x.label); k.type = "button";
          k.addEventListener("click", () => run({component: x.id, values: x.value ? [x.value] : []})); rb.append(k); }
        c.append(rb); }
    }
    b.append(c);
  }

  function liftRow(l) {
    const u = (G && G.units) || "";
    const ch = l.change8w == null ? "" : ` · ${l.change8w >= 0 ? "+" : ""}${l.change8w} ${u} in 8 weeks`;
    return row(l.name, `${l.best.weight}×${l.best.reps} on ${new Date(l.best.date + "T12:00:00").toLocaleDateString([], {month: "short", day: "numeric"})}${ch}`, `e1RM ${l.e1rm}`, u);
  }

  // Garage Gym's Discord commands, typed in the Ask box: /today, /log bench 185 4x8, /lift bench, /bodyweight 182 ...
  const SLASH = {today: null, log: "sets", undo: null, done: null, skip: null, streak: null, goal: null, lift: "name",
                 bodyweight: "weight", plates: "weight", rest: "time", help: null};
  function slash(t) {
    const m = /^\/(\w+)\s*(.*)$/.exec(t); if (!m) return null;
    const name = m[1].toLowerCase(), arg = m[2].trim();
    if (!(name in SLASH)) return {error: `/${name} isn't one of Garage Gym's commands here. Try ` + Object.keys(SLASH).map(k => "/" + k).join(", ") + "."};
    const key = SLASH[name], options = {};
    if (key && arg) {
      if (key === "weight") { const w = /([\d.]+)\s*(lb|kg)?/i.exec(arg); if (!w) return {error: `/${name} needs a number, like /${name} 225.`};
        options.weight = Number(w[1]); if (w[2]) options.unit = w[2].toLowerCase(); }
      else options[key] = arg;
    }
    if ((name === "log" || name === "lift" || name === "plates") && !arg) return {error: `/${name} needs more, like ` + {log: "/log bench 185 4x8", lift: "/lift bench", plates: "/plates 225"}[name] + "."};
    return {command: name, options};
  }

  async function run(body) {
    if (T.state.demo) { reply = {text: "In demo mode nothing reaches Garage Gym.", buttons: []}; return paint(); }
    reply = {text: "…", buttons: []}; paint();
    try { const j = await T.post("/api/gym", body); reply = j.answer ? {text: j.answer, buttons: []} : j; G = await T.api("/api/gym").catch(() => G); }
    catch (e) { reply = {text: (e && e.message) || "Garage Gym didn't answer.", buttons: []}; }
    paint();
  }

  function timeline(b, d) {
    const items = [];
    if (d.sleep_min != null) items.push([d.bed || "00:00", C.sleep, d.bed ? t12(d.bed) : "Last night", "Asleep",
      [`${hm(d.sleep_min)} h`, d.deep_min != null ? `${hm(d.deep_min)} h deep` : null].filter(Boolean).join(" · "), true]);
    if (d.wake || d.rhr != null) items.push([d.wake || "05:00", C.hrv, d.wake ? t12(d.wake) : "Morning", "Awake",
      [d.rhr != null ? `resting HR ${d.rhr}` : null, d.hrv != null ? `HRV ${d.hrv} ms` : null].filter(Boolean).join(" · ")]);
    for (const w of d.workouts || []) items.push([w.start || "12:00", C.train, w.start ? t12(w.start) : "Today", w.type || "Workout",
      [w.min ? `${w.min} min` : null, w.kcal ? `${w.kcal} kcal` : null].filter(Boolean).join(" · ")]);
    if (G && G.in_progress) items.push(["23:58", C.train, "Now", `${G.in_progress.day} in Garage Gym`, `${G.in_progress.sets} working sets so far`]);
    if (d.steps != null) items.push(["23:59", C.steps, d.at ? `As of ${new Date(d.at * 1000).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"})}` : "Today",
      `${n0(d.steps)} steps`, d.active_kcal != null ? `${d.active_kcal} active kcal` : ""]);
    items.sort((a, z) => (a[5] ? -1 : 0) - (z[5] ? -1 : 0) || a[0].localeCompare(z[0]));
    if (!items.length) { b.append(el("p", "fine", "Nothing from Apple Health for today yet.")); return; }
    const ol = el("ol", "hl-tl");
    for (const [, c, when, title, sub] of items) { const li = el("li"); li.style.setProperty("--c", c); li.append(el("time", null, when), el("b", null, title)); if (sub) li.append(el("small", null, sub)); ol.append(li); }
    b.append(ol);
  }

  // ---- Week: trends
  function week(b) {
    const D = V.days, g = V.goals, lab = D.map(x => "SMTWTFS"[new Date(x.day + "T12:00:00").getDay()]);
    const bars = (title, key, color, goal, fmt) => {
      const vals = D.map(x => x[key]), a = avg(vals), box = el("div", "hl-chart"), h = el("div", "hl-ch");
      h.append(el("b", null, title), el("span", null, a == null ? "unknown" : "avg " + fmt(a))); box.append(h);
      const max = Math.max(goal || 0, ...vals.filter(v => v != null), 1) * 1.08, s = sv("svg", {viewBox: "0 0 280 90", role: "img", "aria-label": `${title}, last 7 days`});
      vals.forEach((v, i) => { if (v == null) return; const hh = Math.max(3, v / max * 86); sv("rect", {x: 8 + i * 40, y: 90 - hh, width: 26, height: hh, rx: 5, fill: color, opacity: i === 6 ? .55 : 1}, s); });
      if (goal) { const y = 90 - goal / max * 86; sv("line", {x1: 0, x2: 280, y1: y, y2: y, class: "hl-goal"}, s); }
      box.append(s); const ax = el("div", "hl-ax"); lab.forEach(l => ax.append(el("span", null, l))); box.append(ax); b.append(box);
    };
    const line = (title, key, color, unit) => {
      const vals = D.map(x => x[key]), have = vals.filter(v => v != null), a = avg(vals), box = el("div", "hl-chart"), h = el("div", "hl-ch");
      h.append(el("b", null, title), el("span", null, a == null ? "unknown" : `avg ${Math.round(a)} ${unit}`)); box.append(h);
      if (have.length >= 2) { const lo = Math.min(...have) - 2, hi = Math.max(...have) + 2, s = sv("svg", {viewBox: "0 0 280 60", role: "img", "aria-label": `${title}, last 7 days`});
        const pts = vals.map((v, i) => v == null ? null : `${21 + i * 40},${56 - (v - lo) / (hi - lo) * 50}`).filter(Boolean).join(" ");
        sv("polyline", {points: pts, fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round"}, s);
        vals.forEach((v, i) => { if (v != null) sv("circle", {cx: 21 + i * 40, cy: 56 - (v - lo) / (hi - lo) * 50, r: 3, fill: color}, s); });
        box.append(s); const ax = el("div", "hl-ax"); lab.forEach(l => ax.append(el("span", null, l))); box.append(ax); }
      else box.append(el("p", "fine", "Needs two days of data."));
      b.append(box);
    };
    bars("Sleep", "sleep_min", C.sleep, g.sleep_h * 60, m => hm(m) + " h");
    bars("Steps", "steps", C.steps, g.steps, v => Math.round(v).toLocaleString());
    line("Resting heart rate", "rhr", C.heart, "bpm");
    line("HRV", "hrv", C.hrv, "ms");
    const wk = D.reduce((s, x) => s + ((x.workouts || []).length), 0);
    b.append(group("Training", G && G.week != null ? row("Garage Gym sessions this week", G.streak != null ? `${G.streak}-week streak` : null, `${G.week}/${G.target}`) : null,
      row("Workouts in Apple Health", "last 7 days", `${wk}/${g.workouts}`)));
    if (G && (G.lifts || []).length) b.append(group("Lifts · best est. 1RM in 8 weeks", ...G.lifts.map(liftRow)));
    if (G && (G.goals || []).length) b.append(group("Goals", ...G.goals.map(x => row(x.text, x.achieved ? "reached" : x.projected ? `on pace for ${new Date(x.projected + "T12:00:00").toLocaleDateString([], {month: "short", day: "numeric"})}` : x.deadline ? `by ${x.deadline}` : null, x.progress))));
    if (G && G.bodyweight) { const bw = G.bodyweight; b.append(group("Bodyweight", row("Garage Gym", bw.change4w != null ? `${bw.change4w >= 0 ? "+" : ""}${bw.change4w} ${G.units} in 4 weeks` : bw.date, bw.value, G.units))); }
    const hi = [], sl = D.filter(x => x.sleep_min != null);
    if (sl.length >= 3) { const best = sl.reduce((a, x) => x.sleep_min > a.sleep_min ? x : a), worst = sl.reduce((a, x) => x.sleep_min < a.sleep_min ? x : a);
      hi.push(row("Best night", new Date(best.day + "T12:00:00").toLocaleDateString([], {weekday: "long"}), hm(best.sleep_min), "h"),
              row("Shortest night", new Date(worst.day + "T12:00:00").toLocaleDateString([], {weekday: "long"}), hm(worst.sleep_min), "h")); }
    const under = sl.filter(x => x.sleep_min < g.sleep_h * 60 - 30).length;
    if (sl.length) hi.push(row("Nights under your goal", `goal ${g.sleep_h} h`, `${under} of ${sl.length}`));
    if (hi.length) b.append(group("Highlights", ...hi));
  }

  // ---- Sources: the Shortcut and Garage Gym
  function sources(b) {
    const a = el("button", "hl-row"); a.type = "button";
    const at = el("div", "txt"), ad = el("span", "hl-dot"); const fresh = V.last_at && Date.now() / 1000 - V.last_at < 36 * 3600;
    ad.style.background = V.token_set ? (fresh ? C.ok : C.warn) : "#6b6b6b";
    const t1 = el("b"); t1.append(ad, document.createTextNode("Apple Health"));
    at.append(t1, el("span", null, V.token_set ? `via Shortcut · synced ${ago(V.last_at)}` : "not set up · tap to link your iPhone"));
    a.append(at, el("span", "val", "›")); a.addEventListener("click", () => { setup = !setup; paint(); });
    const gr = el("div", "hl-row"), gt = el("div", "txt"), gd = el("span", "hl-dot");
    gd.style.background = G && G.linked ? (G.error ? C.warn : C.ok) : "#6b6b6b";
    const t2 = el("b"); t2.append(gd, document.createTextNode("Garage Gym"));
    gt.append(t2, el("span", null, !G || !G.linked ? "not linked · the server needs GARAGE_GYM_SECRET" : G.error ? G.error : `${G.coach || "James"} answered ${ago(G.seen)}`));
    gr.append(gt);
    b.append(group("Sources", a, gr));
    if (setup) shortcut(b);
  }

  function shortcut(b) {
    const box = el("div", "hl-coach");
    box.append(el("b", null, "Send Apple Health from your iPhone"));
    box.append(el("p", null, "Apple doesn't let any app read Health from the web, so a Shortcut on your phone sends it. iOS locks Health while the phone is locked, so run it when your alarm stops, and tap it any time."));
    if (newTok) { box.append(el("p", null, "Your health-only token (shown once; it can send health numbers and nothing else):"), el("div", "hl-tok", newTok)); }
    const btns = el("div", "hl-btns"), mk = el("button", "go", V.token_set ? "Make a new token" : "Make a token"); mk.type = "button";
    mk.addEventListener("click", async () => { if (T.state.demo) return T.toast("Tokens aren't made in demo mode."); try { newTok = (await T.post("/api/vitals/token", {})).token; V.token_set = true; paint(); } catch (e) { T.toast("Couldn't make a token."); } });
    btns.append(mk); box.append(btns);
    const ol = el("ol", "hl-steps");
    for (const s of [
      "In Shortcuts, make a new shortcut. For each of Sleep Analysis (last night), Steps (today), Resting Heart Rate, Heart Rate Variability, Active Energy and Weight, add Find Health Samples with a limit and the date range.",
      "Add a Dictionary with keys sleep_h, bed, wake, steps, rhr, hrv, active_kcal and weight_lb set to those results (Calculate Statistics → Sum for steps and active energy).",
      `Add Get Contents of URL: ${location.origin}/api/vitals/ingest, Method POST, Request Body JSON = the Dictionary, Header x-theta-health = your token.`,
      "In Automation, make a Personal Automation: When Alarm Is Stopped → Run Shortcut, set to Run Immediately.",
      "Prefer the Health Auto Export app? Point its REST export at the same address with the same header. Theta reads its JSON too."]) ol.append(el("li", null, s));
    box.append(ol);
    b.append(box);
  }

  // ---- the drawer's dot
  async function paintDot() {
    const r = document.querySelector('.drawer-row[data-page="health"]'); if (!r) return;
    let v = V, g = G;
    if (T.state.demo) { v = DEMO.v; g = DEMO.g; }
    else if (!v) { [v, g] = await Promise.all([T.api("/api/vitals?days=1").catch(() => null), T.api("/api/gym").catch(() => null)]); }
    let dot = r.querySelector(".hl-ddot"); if (!dot) { dot = el("i", "hl-ddot"); r.append(dot); }
    const ah = v && v.token_set, fresh = ah && v.last_at && Date.now() / 1000 - v.last_at < 36 * 3600, gy = g && g.linked, gok = gy && !g.error;
    const on = ah || gy, all = (!ah || fresh) && (!gy || gok);
    r.classList.toggle("hl-off", !on);
    if (on) dot.style.setProperty("--c", all ? C.ok : C.warn); else dot.style.removeProperty("--c");
    r.title = !on ? "Apple Health and Garage Gym aren't set up" : all ? "Health: up to date" : "Health: something hasn't synced today";
  }
  const drawer = document.getElementById("drawer");
  if (drawer) new MutationObserver(() => { if (!drawer.inert) paintDot(); }).observe(drawer, {attributes: true, attributeFilter: ["inert"]});
  setTimeout(paintDot, 1600);
})();
