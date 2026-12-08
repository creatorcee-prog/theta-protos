/* calendar: the in-app calendar (server/gcal.py). Day view: a week strip over the 24-hour Dot-Dial
 * (a ring of dots with colored glowing arcs for events) and the day's cards. Month view: the month
 * grid with dot-density under each date, a white-circle selected day and a glowing cyan ring on
 * today. Both views and Home's dot grid share ONE dot language (web/features/dots.js: DOT_COLORS,
 * glowDot, gridField) — cyan / violet / mint, no orange. Also a "+" to add an event, calendar links
 * (ICS) to add or remove, and a Settings section for leave-by heads-ups and the Google account.
 * Uses window.Theta from app.js; DOM nodes only, never innerHTML.
 */
(() => {
  "use strict";
  function boot() {
    const T = window.Theta, el = T.el, svg = T.svg, demo = () => !!T.state.demo;
    const pad = n => String(n).padStart(2, "0");
    const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const parseDay = s => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
    const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
    const monday = d => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7));
    const hm = d => d.toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});

    // ---- styles (all under #calendar or .cal-)
    const css = el("style");
    css.textContent = `
#calendar .cal-nav { display: flex; align-items: center; gap: 8px; margin: 4px 0 10px; }
#calendar .cal-nav h3 { flex: 1; margin: 0; font-size: var(--fs-body); font-weight: 500; text-align: center; }
#calendar .cal-round { width: 40px; height: 40px; border-radius: 50%; background: var(--fill); display: grid; place-items: center; flex: none; }
#calendar .cal-round:active { background: var(--fill-2); }
#calendar .cal-round svg { width: 20px; height: 20px; }
#calendar .cal-today { background: var(--fill); border-radius: var(--r-pill); padding: 8px 14px; font-size: var(--fs-m); }
#calendar .cal-seg { display: flex; background: var(--sunk); border-radius: 999px; padding: 3px; margin: 2px auto 10px; width: max-content; }
#calendar .cal-seg button { border: 0; background: none; color: var(--muted); padding: 7px 20px; border-radius: 999px; font: inherit; font-size: var(--fs-m); font-weight: 600; }
#calendar .cal-seg button[aria-pressed="true"] { background: #fff; color: #111; }
#calendar .cal-strip { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; touch-action: pan-y; user-select: none; }
#calendar .cal-day { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 8px 0 7px; border-radius: var(--r-l); background: var(--sunk); min-width: 0; }
#calendar .cal-day small { color: var(--muted); font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: .04em; }
#calendar .cal-day b { font-size: var(--fs-body); font-weight: 500; }
#calendar .cal-day.today b { color: var(--accent); }
#calendar .cal-day[aria-pressed="true"] { background: #fff; color: #111; }
#calendar .cal-day[aria-pressed="true"] small { color: #555; }
#calendar .cal-day[aria-pressed="true"] b { color: #0b6f91; }
#calendar .cal-dots { display: flex; gap: 4px; height: 7px; }
#calendar .cal-dots i { width: 7px; height: 7px; border-radius: 50%; }
/* the month grid (design board: Monthly calendar) */
#calendar .cal-mhead { display: grid; grid-template-columns: repeat(7, 1fr); margin: 8px 0 2px; }
#calendar .cal-mhead span { text-align: center; color: var(--muted); font-size: var(--fs-xs); font-weight: 600; letter-spacing: .08em; }
#calendar .cal-mgrid { display: grid; grid-template-columns: repeat(7, 1fr); }
#calendar .cal-mday { display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 10px 0 12px; border-bottom: 1px solid var(--raised); background: none; min-width: 0; }
#calendar .cal-mday .cal-mnum { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; font-size: 20px; font-weight: 500; color: var(--text); }
#calendar .cal-mday.dim .cal-mnum { color: var(--muted); opacity: .55; }
#calendar .cal-mday.sel .cal-mnum { background: #fff; color: #111; }
#calendar .cal-mday.today .cal-mnum { border: 2px solid #4fd3ff; box-shadow: 0 0 12px rgba(79,211,255,.8), 0 0 3px rgba(79,211,255,.9); }
/* the 24-hour Dot-Dial (design board: Day view) */
#calendar .cal-dial { position: relative; width: min(100%, 340px); margin: 4px auto; aspect-ratio: 1; }
#calendar .cal-dial canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
#calendar .cal-dial-c { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 7px; pointer-events: none; padding: 0 46px; }
#calendar .cal-dial-c small { color: var(--muted); font-size: var(--fs-xs); font-weight: 600; letter-spacing: .08em; }
#calendar .cal-dial-c b { font-size: 24px; font-weight: 600; line-height: 1.15; overflow-wrap: anywhere; }
#calendar .cal-dial-pill { border: 1px solid rgba(79,211,255,.55); color: #4fd3ff; border-radius: 999px; padding: 6px 14px; font-size: var(--fs-sm); background: rgba(79,211,255,.07); white-space: nowrap; }
#calendar .cal-evhead { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 16px 2px 10px; }
#calendar .cal-evhead b { font-size: var(--fs-m); letter-spacing: .03em; }
#calendar .cal-evhead b em { font-style: normal; color: var(--accent); }
#calendar .cal-dial-link { border: 1px solid var(--fill-2); border-radius: 999px; padding: 7px 14px; background: var(--sunk); color: var(--text); font: inherit; font-size: var(--fs-m); }
#calendar .cal-agenda { margin-top: 14px; touch-action: pan-y; min-height: 120px; }
#calendar .cal-agenda h4 { margin: 0 2px 8px; font-size: var(--fs-m); font-weight: 500; color: var(--muted); }
#calendar .cal-ev { display: flex; gap: 12px; padding: 14px; border-radius: var(--r-l); background: var(--sunk); margin-bottom: 8px; align-items: center; }
#calendar .cal-dot { width: 12px; height: 12px; border-radius: 50%; flex: none; }
#calendar .cal-ev .cal-when { font-size: var(--fs-sm); color: var(--muted); margin-bottom: 2px; }
#calendar .cal-ev .cal-what { flex: 1; min-width: 0; }
#calendar .cal-ev .cal-what b { display: block; font-weight: 600; font-size: var(--fs-body); overflow-wrap: anywhere; }
#calendar .cal-tag { flex: none; border: 1px solid var(--fill-2); border-radius: 999px; padding: 6px 12px; font-size: var(--fs-sm); color: var(--muted); max-width: 46%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#calendar .cal-x { color: var(--muted); width: 32px; height: 32px; display: grid; place-items: center; flex: none; border-radius: 50%; }
#calendar .cal-x svg { width: 18px; height: 18px; }
#calendar .cal-form { background: var(--sunk); border-radius: var(--r-l); padding: 14px; margin: 6px 0 14px; display: grid; gap: 10px; }
#calendar .cal-form .cal-row { display: flex; gap: 8px; flex-wrap: wrap; }
#calendar .cal-form input, #calendar .cal-form select { flex: 1 1 120px; min-width: 0; height: 44px; border-radius: var(--r-m); border: 1px solid var(--fill-2);
  background: #000000; padding: 0 12px; font-size: var(--fs-callout); color: var(--text); color-scheme: dark; }
#calendar .cal-form .cal-btns { display: flex; gap: 8px; justify-content: flex-end; }
#calendar .cal-primary { background: #f2f2f2; color: #111; border-radius: var(--r-pill); padding: 9px 18px; font-size: var(--fs-m); }
#calendar .cal-sub { display: flex; align-items: center; gap: 10px; padding: 10px 2px; border-top: 1px solid var(--raised); }
#calendar .cal-sub:first-child { border-top: 0; }
#calendar .cal-sub i { width: 12px; height: 12px; border-radius: 50%; flex: none; }
#calendar .cal-sub .cal-what { flex: 1; min-width: 0; }
#calendar .cal-sub .cal-what b { display: block; font-weight: 500; }
#calendar .cal-sub .cal-what span { display: block; color: var(--muted); font-size: var(--fs-s); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#calendar .cal-note { color: var(--muted); font-size: var(--fs-sm); margin: 6px 2px; }
#calendar .cal-menu { font-size: 20px; font-weight: 700; line-height: 1; padding-bottom: 2px; }
#calendar .cal-sun { display: flex; justify-content: center; gap: 16px; font-size: 11.5px; color: var(--muted); margin: -2px 0 10px; font-variant-numeric: tabular-nums; }
#calendar .cal-sun span { display: inline-flex; align-items: center; gap: 6px; }
#calendar .cal-sun i { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
#calendar .cal-swatches { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
#calendar .cal-sw { width: 24px; height: 24px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; flex: none; padding: 0; }
#calendar .cal-sw.on { border-color: #fff; transform: scale(1.1); }
#calendar .cal-hex { width: 88px !important; flex: none !important; height: 34px !important; font-family: ui-monospace, monospace; font-size: 12px !important; text-transform: uppercase; }
#calendar .cal-tag-presets { display: flex; gap: 6px; flex-wrap: wrap; }
#calendar .cal-tp { padding: 4px 10px; border-radius: 999px; border: 1px solid var(--fill-2); background: #000; color: var(--muted); font-size: 11.5px; font-weight: 600; cursor: pointer; }
#calendar .cal-tp.on { border-color: var(--accent); color: var(--accent); background: rgba(79,211,255,.12); }
#calendar .cal-dot.edit { cursor: pointer; }
#calendar .cal-tag.edit { cursor: pointer; }
#calendar .cal-edit-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 12px; margin: -4px 0 8px; border-radius: var(--r-m); background: #111115; border: 1px solid var(--fill-2); }
#calendar .cal-edit-bar input[type=text] { flex: 1 1 110px; min-width: 0; height: 34px; border-radius: 10px; border: 1px solid var(--fill-2); background: #000; color: var(--text); padding: 0 10px; font-size: 12.5px; }
`;
    document.head.append(css);

    // a calendar icon for the menu, added to the page's icon sprite
    const sprite = document.querySelector("symbol[id^='i-']");
    if (sprite && !document.getElementById("i-cal")) {
      const NS = "http://www.w3.org/2000/svg", sym = document.createElementNS(NS, "symbol");
      sym.id = "i-cal"; sym.setAttribute("viewBox", "0 0 24 24");
      const g = document.createElementNS(NS, "g");
      for (const [k, v] of [["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "2"], ["stroke-linecap", "round"], ["stroke-linejoin", "round"]]) g.setAttribute(k, v);
      const r = document.createElementNS(NS, "rect");
      for (const [k, v] of [["x", "4"], ["y", "5.5"], ["width", "16"], ["height", "14.5"], ["rx", "2.5"]]) r.setAttribute(k, v);
      const p = document.createElementNS(NS, "path"); p.setAttribute("d", "M4 10h16M8.5 3.5v4M15.5 3.5v4");
      g.append(r, p); sym.append(g); sprite.parentNode.append(sym);
    }

    // ---- demo data (colors are the shared dot palette: Google cyan, links mint, Theta violet)
    const DEMO_SRC = {google: ["Google", "#4fd3ff"], team: ["Team (link)", "#3fe6a8"], theta: ["Theta", "#b18cff"]};
    let demoEvents = null, demoSubs = [{id: "d1", name: "Team (link)", url: "https://calendar.example.com/team.ics", color: "#3fe6a8"}];
    function demoList() {
      if (demoEvents) return demoEvents;
      const t0 = new Date(), mk = (dayOff, h, m, mins, title, src, loc) => {
        const d = addDays(new Date(t0.getFullYear(), t0.getMonth(), t0.getDate()), dayOff);
        if (h == null) return {id: "demo" + Math.random(), title, start: ymd(d), end: ymd(addDays(d, 1)), all_day: true, location: loc || "", source: DEMO_SRC[src][0], color: DEMO_SRC[src][1]};
        const s = new Date(d); s.setHours(h, m); const e = new Date(s.getTime() + mins * 60000);
        return {id: "demo" + Math.random(), title, start: s.toISOString(), end: e.toISOString(), all_day: false, location: loc || "", source: DEMO_SRC[src][0], color: DEMO_SRC[src][1]};
      };
      demoEvents = [];
      for (let i = -7; i < 21; i++) { const d = addDays(t0, i); if (d.getDay() > 0 && d.getDay() < 6) demoEvents.push(mk(i, 9, 30, 15, "Standup", "team")); }
      demoEvents.push(mk(0, 15, 0, 45, "Dentist", "google", "12 Main St"), mk(0, 19, 0, 90, "Dinner with Sam", "google", "Sushi Den"),
        mk(1, 12, 30, 60, "Lunch with Ana", "google", "Cafe Max"), mk(2, null, 0, 0, "Day off", "team"),
        mk(3, 17, 0, 60, "Gym", "theta"), mk(5, 10, 0, 120, "Team offsite", "team", "Union Station"), mk(-2, 18, 0, 60, "Book club", "google"));
      return demoEvents;
    }

    // ---- state
    let week = monday(new Date()), day = new Date(), events = [], info = {}, loadSeq = 0;
    // Day | Month. Month's cursor is the first of the month being shown; Day's is the week.
    let mode = "day", monthCursor = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    try { if (T.store("theta:cal-mode") === "month") mode = "month"; } catch (e) {}
    function setMode(m) { mode = m === "month" ? "month" : "day"; try { T.store("theta:cal-mode", mode); } catch (e) {} render(); load(); }
    function monthRange() { const start = addDays(monthCursor, -((monthCursor.getDay() + 6) % 7)); return [start, addDays(start, 41)]; }
    function viewRange() { return mode === "month" ? monthRange() : [week, addDays(week, 6)]; }
    const sh = T.sheet("calendar", "Calendar", () => { buildHeadOnce(); week = monday(day); render(); load(); loadSubs(); });
    sh.root.classList.add("cal-sheet");
    // No-tab-bar shell: the sheet-head's X close becomes the unified = drawer button
    // (the shell's T.drawerButton() when it exists, else a local =). Nothing else about the
    // sheet chrome changes; the body is the Day view (week strip + Dot-Dial + cards) or the
    // Month view (month grid + events header), switched by the Day | Month toggle.
    // Built lazily on first open, not at load: this file loads before drawer.js, so
    // T.drawerButton() only exists by the time a user can open the sheet.
    let headDone = false;
    function buildHeadOnce() {
      if (headDone) return; headDone = true;
      const drawerBtn = () => {
        if (T.drawerButton) { try { const b = T.drawerButton(); if (b) return b; } catch (e) {} }
        const b = el("button", "round cal-menu", "="); b.type = "button"; b.setAttribute("aria-label", "Open menu");
        b.addEventListener("click", () => {
          if (T.drawer && typeof T.drawer.open === "function") T.drawer.open();
          else T.close();
        });
        return b;
      };
      const calHeadBtn = sh.root.querySelector(".sheet-head button");
      if (calHeadBtn) calHeadBtn.replaceWith(drawerBtn());
      // the Day | Month toggle moves inline into the head, top-right: its body row
      // (~48 px) is gone, so the Dot-Dial / Monthly grid sit higher. The Demo pill
      // stays out of the head entirely (render() leaves it empty) — with the toggle
      // inline there is no room for "Calendar" + toggle + pill at 390 px.
      const head = sh.root.querySelector(".sheet-head");
      if (head && seg.parentNode !== head) head.insertBefore(seg, sh.pill);
    }
    const body = sh.body;
    T.menu("Calendar", document.getElementById("i-cal") ? "i-cal" : "i-grid", "calendar");

    const nav = el("div", "cal-nav"), prev = el("button", "cal-round"), next = el("button", "cal-round"),
      label = el("h3"), todayBtn = el("button", "cal-today", "Today"), plus = el("button", "cal-round");
    prev.type = next.type = todayBtn.type = plus.type = "button";
    prev.append(svg("i-back")); next.append(svg("i-chev")); plus.append(svg("i-plus"));
    prev.setAttribute("aria-label", "Previous week"); next.setAttribute("aria-label", "Next week"); plus.setAttribute("aria-label", "Add an event");
    nav.append(prev, label, next, todayBtn, plus);
    const seg = el("div", "cal-seg"), segDay = el("button", null, "Day"), segMonth = el("button", null, "Month");
    segDay.type = segMonth.type = "button"; segDay.dataset.mode = "day"; segMonth.dataset.mode = "month";
    segDay.setAttribute("aria-label", "Day view"); segMonth.setAttribute("aria-label", "Month view");
    segDay.addEventListener("click", () => setMode("day")); segMonth.addEventListener("click", () => setMode("month"));
    seg.append(segDay, segMonth);
    const strip = el("div", "cal-strip"); strip.setAttribute("role", "group"); strip.setAttribute("aria-label", "Days of the week");
    // the 24-hour Dot-Dial (Day view): a canvas ring, with the next-up text laid over its center
    const dialWrap = el("div", "cal-dial"), dialCv = el("canvas"); dialCv.setAttribute("aria-hidden", "true");
    const dialC = el("div", "cal-dial-c"), dialSmall = el("small"), dialTitle = el("b"), dialPill = el("span", "cal-dial-pill");
    dialC.append(dialSmall, dialTitle, dialPill); dialWrap.append(dialCv, dialC);
    const sunStrip = el("div", "cal-sun");
    // the month grid (Month view): MON–SUN header + 6 weeks of day cells
    const monthWrap = el("div"), mhead = el("div", "cal-mhead"), mgrid = el("div", "cal-mgrid");
    for (const d of ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]) mhead.append(el("span", null, d));
    monthWrap.append(mhead, mgrid);
    const form = el("form", "cal-form"); form.hidden = true;
    const agenda = el("div", "cal-agenda"); agenda.setAttribute("aria-live", "polite");
    const note = el("p", "cal-note");
    const subsHead = el("h3", "sec", "Calendar links"), subsBox = el("div", "group"), subsNote = el("p", "fine",
      "Add a calendar's ICS or webcal link (school, sports, a shared calendar). Read-only; refreshed every 15 minutes.");
    body.append(nav, seg, strip, dialWrap, sunStrip, monthWrap, form, agenda, note, subsHead, subsNote, subsBox);

    const shift = n => {
      if (mode === "month") { monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + n, 1); }
      else { week = addDays(week, 7 * n); day = addDays(day, 7 * n); }
      render(); load(); ripple();
    };
    prev.addEventListener("click", () => shift(-1));
    next.addEventListener("click", () => shift(1));
    todayBtn.addEventListener("click", () => { day = new Date(); week = monday(day); monthCursor = new Date(day.getFullYear(), day.getMonth(), 1); render(); load(); ripple(); });
    plus.addEventListener("click", () => { form.hidden = !form.hidden; if (!form.hidden) { fDate.value = ymd(day); fTitle.focus(); } });

    // swipe: the strip moves by a week, the agenda by a day
    function swipe(node, fn) {
      let x0 = null, y0 = 0;
      node.addEventListener("touchstart", e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; }, {passive: true});
      node.addEventListener("touchend", e => {
        if (x0 == null) return; const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
        if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) fn(dx < 0 ? 1 : -1);
      }, {passive: true});
    }
    swipe(strip, shift);
    swipe(mgrid, shift);
    swipe(agenda, n => { day = addDays(day, n); const w = monday(day); if (w.getTime() !== week.getTime()) { week = w; load(); } render(); ripple(); });

    // ---- which events fall on a day
    function onDay(e, d) {
      const key = ymd(d);
      if (e.all_day) { const s = e.start.slice(0, 10), en = (e.end || "").slice(0, 10) || s; return key >= s && (key < en || key === s); }
      const s = new Date(e.start), en = new Date(e.end || e.start), d0 = new Date(d.getFullYear(), d.getMonth(), d.getDate()), d1 = addDays(d0, 1);
      return (s < d1 && en > d0) || (s >= d0 && s < d1);
    }
    // ---- NOAA solar sunrise/sunset for user's location (defaults to Saint George, UT: 37.1041, -113.5841)
    let userLat = 37.1041, userLon = -113.5841;
    const SOLAR = { dayDot: "#f5b95e", nightDot: "#3d557d", dawnDot: "#ff9b54", duskDot: "#7d8cff",
      dayArc: "rgba(245,185,94,0.24)", nightArc: "rgba(61,85,125,0.16)" };
    const EVENT_SWATCHES = ["#4fd3ff", "#ff9f5a", "#3fe6a8", "#b18cff", "#ff6b8b", "#ffd166"];
    const TAG_PRESETS = ["Shift", "Focus", "Gym", "Personal", "Errand"];
    function solarTimes(d) {
      const start = new Date(d.getFullYear(), 0, 0);
      const doy = Math.floor((d - start) / 86400000);
      const rad = Math.PI / 180;
      const decl = 23.44 * rad * Math.sin(2 * Math.PI * (284 + doy) / 365);
      const latR = userLat * rad;
      const cosH = Math.max(-1, Math.min(1, (Math.cos(90.833 * rad) - Math.sin(latR) * Math.sin(decl)) / (Math.cos(latR) * Math.cos(decl))));
      const H = Math.acos(cosH) / rad; // degrees
      const B = 2 * Math.PI * (doy - 81) / 365;
      const eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B); // minutes
      const tzOff = -d.getTimezoneOffset() / 60; // local hours from UTC
      const noon = 720 - 4 * userLon - eot + tzOff * 60;
      return { sr: Math.max(0, Math.min(1439, Math.round(noon - 4 * H))), ss: Math.max(0, Math.min(1439, Math.round(noon + 4 * H))) };
    }
    function fmtMins(m) {
      const h24 = Math.floor(m / 60) % 24, mm = m % 60;
      return `${h24 % 12 || 12}:${pad(mm)} ${h24 >= 12 ? "PM" : "AM"}`;
    }

    // ---- the 24-hour Dot-Dial (Solar Quiet Matrix A1) ------------------------------------
    let dialWidget = null;
    function drawDial(g, t, W, H) {
      const D = window.ThetaDots, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 36;
      const N = 48, todays = events.filter(e => onDay(e, day) && !e.all_day);
      const ang = mins => (mins / 1440) * Math.PI * 2 - Math.PI / 2; // midnight at the top, clockwise
      const sol = solarTimes(day), srA = ang(sol.sr), ssA = ang(sol.ss);
      // Faint solar arcs (daylight vs nighttime allocation)
      g.lineWidth = 3;
      g.beginPath(); g.arc(cx, cy, R - 13, srA, ssA); g.strokeStyle = SOLAR.dayArc; g.stroke();
      g.beginPath(); g.arc(cx, cy, R - 13, ssA, srA + Math.PI * 2); g.strokeStyle = SOLAR.nightArc; g.stroke();
      g.font = "500 12px -apple-system, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      const labels = ["12a", "3a", "6a", "9a", "12p", "3p", "6p", "9p"];
      for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 - Math.PI / 2, m = k * 180;
        g.fillStyle = (m >= sol.sr && m <= sol.ss) ? "rgba(255,255,255,.68)" : "rgba(255,255,255,.34)";
        g.fillText(labels[k], cx + Math.cos(a) * (R + 22), cy + Math.sin(a) * (R + 22)); }
      const d0 = new Date(day.getFullYear(), day.getMonth(), day.getDate()), d1 = addDays(d0, 1);
      for (let i = 0; i < N; i++) {
        const mins = i * (1440 / N), a = ang(mins), x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R, major = i % 6 === 0;
        let color = null, evStart = 0;
        for (const e of todays) {
          const s = new Date(e.start), en = new Date(e.end || e.start);
          const sm = s < d0 ? 0 : (s.getHours() * 60 + s.getMinutes());
          const em = en >= d1 ? 1440 : (en.getHours() * 60 + en.getMinutes());
          if (mins >= sm && mins < em) { color = e.color || "#4fd3ff"; evStart = sm; break; }
        }
        if (color) {
          const br = D && D.breath ? D.breath(t - (evStart / 1440) * 5.5) : 1, rr = (major ? 5.5 : 5) * (1 + .12 * br);
          if (D && D.glowDot) D.glowDot(g, x, y, rr, color, .8 + .2 * br);
          else { g.fillStyle = color; g.globalAlpha = .8 + .2 * br; g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; }
        } else {
          const isDay = mins >= sol.sr && mins < sol.ss;
          g.fillStyle = isDay ? SOLAR.dayDot : SOLAR.nightDot;
          g.globalAlpha = isDay ? (major ? 0.82 : 0.48) : (major ? 0.62 : 0.34);
          g.beginPath(); g.arc(x, y, major ? 4 : 2.6, 0, Math.PI * 2); g.fill();
          g.globalAlpha = 1;
        }
      }
      // Two glowing horizon marker dots: Sunrise & Sunset
      for (const [m, col] of [[sol.sr, SOLAR.dawnDot], [sol.ss, SOLAR.duskDot]]) {
        const a = ang(m), x = cx + Math.cos(a) * (R - 13), y = cy + Math.sin(a) * (R - 13);
        if (D && D.glowDot) D.glowDot(g, x, y, 4.4, col, 1);
        else { g.fillStyle = col; g.beginPath(); g.arc(x, y, 4.4, 0, Math.PI * 2); g.fill(); }
        g.fillStyle = "#fff"; g.beginPath(); g.arc(x, y, 1.5, 0, Math.PI * 2); g.fill();
      }
      // now: a white dot on the ring when looking at today, with a calm continuous
      // radar halo — one ring expands and fades on a 2.4 s cycle (drawn once, still,
      // with Reduce Motion, where t is fixed)
      if (ymd(day) === ymd(new Date())) { const n = new Date(), a = ang(n.getHours() * 60 + n.getMinutes());
        const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R, ph = (((t % 2.4) + 2.4) % 2.4) / 2.4;
        g.strokeStyle = `rgba(255,255,255,${((1 - ph) * .35).toFixed(3)})`; g.lineWidth = 1;
        g.beginPath(); g.arc(x, y, 6 + ph * 14, 0, Math.PI * 2); g.stroke();
        if (D && D.glowDot) D.glowDot(g, x, y, 6, "#ffffff", 1);
        g.fillStyle = "#fff"; g.beginPath(); g.arc(x, y, 3.6, 0, Math.PI * 2); g.fill(); }
    }
    function ensureDial() { const D = window.ThetaDots; if (!dialWidget && D && D.widget) dialWidget = D.widget(dialCv, drawDial); if (dialWidget) dialWidget.kick(); else if (!ensureDial._retry) { ensureDial._retry = true; setTimeout(() => { ensureDial._retry = false; if (mode === "day") ensureDial(); }, 400); } }
    // a quick ripple along the dial's ring when the day changes or an event is tapped:
    // a CSS ring (A-living.css .cal-dial.rippling::after, inset:36px) traces the dot ring
    // exactly, so the canvas draw stays untouched. Day mode only — the dial is hidden
    // in Month view, where the day change shows as the white-circle selection instead.
    function ripple() {
      if (mode !== "day" || !dialWrap.isConnected) return;
      dialWrap.classList.remove("rippling"); void dialWrap.offsetWidth; dialWrap.classList.add("rippling");
      clearTimeout(ripple._t); ripple._t = setTimeout(() => dialWrap.classList.remove("rippling"), 950);
      ensureDial();
    }
    const half = v => String(Math.round(v * 2) / 2);
    function paintDialCenter() {
      const list = events.filter(e => onDay(e, day) && !e.all_day).sort((a, b) => new Date(a.start) - new Date(b.start));
      if (!list.length) { dialSmall.textContent = "NOTHING ON"; dialTitle.textContent = "A free day"; dialPill.textContent = "No events"; return; }
      if (ymd(day) !== ymd(new Date())) {
        const first = list[0], busy = list.reduce((s, e) => s + (new Date(e.end || e.start) - new Date(e.start)), 0) / 3600000;
        dialSmall.textContent = "FIRST UP · " + hm(new Date(first.start)).toUpperCase();
        dialTitle.textContent = first.title || "(no title)";
        dialPill.textContent = `${list.length} event${list.length > 1 ? "s" : ""} · ${half(busy)}h busy`;
        return;
      }
      const now = new Date(), upcoming = list.filter(e => new Date(e.end || e.start) > now);
      const end = new Date(now); end.setHours(23, 0, 0, 0);
      let busy = 0; for (const e of upcoming) { const s = Math.max(new Date(e.start), now), en = Math.min(new Date(e.end || e.start), end); if (en > s) busy += en - s; }
      const freeMs = Math.max(0, end - now - busy), freeH = freeMs / 3600000;
      const freeTxt = freeH >= 1 ? `${half(freeH)}h free today` : `${Math.round(freeMs / 60000)}m free today`;
      const next = upcoming[0];
      if (!next) { dialSmall.textContent = "ALL CLEAR"; dialTitle.textContent = "Nothing left today"; dialPill.textContent = freeTxt; return; }
      const start = new Date(next.start), mins = Math.round((start - now) / 60000);
      dialSmall.textContent = "NEXT UP · " + hm(start).toUpperCase();
      dialTitle.textContent = next.title || "(no title)";
      dialPill.textContent = (mins <= 0 ? "On now" : mins < 60 ? `In ${mins}m` : `In ${Math.floor(mins / 60)}h ${mins % 60}m`) + " · " + freeTxt;
    }
    // the shared dot-density row under a date: one glowing dot per source, at most three.
    // Each dot breathes on dot-breathe (A-living.css), staggered so the cluster shimmers.
    function dayDots(d) {
      const dots = el("span", "cal-dots");
      for (const c of [...new Set(events.filter(e => onDay(e, d)).map(e => e.color))].slice(0, 3)) {
        const i2 = el("i"); i2.style.background = c; i2.style.boxShadow = `0 0 6px ${c}`;
        i2.style.animationDelay = `${(dots.childElementCount * .12).toFixed(2)}s`;
        dots.append(i2);
      }
      return dots;
    }

    function render() {
      const today = ymd(new Date());
      segDay.setAttribute("aria-pressed", String(mode === "day"));
      segMonth.setAttribute("aria-pressed", String(mode === "month"));
      strip.hidden = mode !== "day"; dialWrap.hidden = mode !== "day"; sunStrip.hidden = mode !== "day"; monthWrap.hidden = mode !== "month";
      if (mode === "day") {
        const sol = solarTimes(day), dur = sol.ss - sol.sr;
        sunStrip.replaceChildren();
        const s1 = el("span"), i1 = el("i"); i1.style.background = SOLAR.dawnDot; i1.style.boxShadow = `0 0 8px ${SOLAR.dawnDot}`;
        s1.append(i1, document.createTextNode(`Sunrise ${fmtMins(sol.sr)}`));
        const s2 = el("span"), i2 = el("i"); i2.style.background = SOLAR.duskDot; i2.style.boxShadow = `0 0 8px ${SOLAR.duskDot}`;
        s2.append(i2, document.createTextNode(`Sunset ${fmtMins(sol.ss)} · ${Math.floor(dur / 60)}h ${dur % 60}m`));
        sunStrip.append(s1, s2);
      }
      if (mode === "month") {
        label.textContent = monthCursor.toLocaleDateString([], {month: "long", year: "numeric"});
        const [start] = monthRange();
        // only the weeks the month actually spans (5 for December 2026, 6 when it spills over),
        // so the events header and cards sit right under the grid like the board's
        const dim = monthCursor.getMonth(), daysInMonth = new Date(monthCursor.getFullYear(), dim + 1, 0).getDate();
        const weeks = Math.ceil((((monthCursor.getDay() + 6) % 7) + daysInMonth) / 7);
        mgrid.replaceChildren();
        for (let i = 0; i < weeks * 7; i++) {
          const d = addDays(start, i), inMonth = d.getMonth() === monthCursor.getMonth();
          const b = el("button", "cal-mday" + (inMonth ? "" : " dim") + (ymd(d) === ymd(day) ? " sel" : "") + (ymd(d) === today ? " today" : ""));
          b.type = "button";
          b.setAttribute("aria-pressed", String(ymd(d) === ymd(day)));
          b.setAttribute("aria-label", d.toLocaleDateString([], {weekday: "long", month: "long", day: "numeric"}));
          b.append(el("span", "cal-mnum", String(d.getDate())), dayDots(d));
          b.addEventListener("click", () => { day = d; render(); ripple(); });
          mgrid.append(b);
        }
      } else {
        const end = addDays(week, 6);
        label.textContent = week.getMonth() === end.getMonth()
          ? week.toLocaleDateString([], {month: "long", year: "numeric"})
          : `${week.toLocaleDateString([], {month: "short"})} – ${end.toLocaleDateString([], {month: "short", year: "numeric"})}`;
        strip.replaceChildren();
        for (let i = 0; i < 7; i++) {
          const d = addDays(week, i), b = el("button", "cal-day" + (ymd(d) === today ? " today" : "")); b.type = "button";
          b.setAttribute("aria-pressed", String(ymd(d) === ymd(day)));
          b.setAttribute("aria-label", d.toLocaleDateString([], {weekday: "long", month: "long", day: "numeric"}));
          b.append(el("small", null, d.toLocaleDateString([], {weekday: "short"}).slice(0, 3)), el("b", null, String(d.getDate())));
          b.addEventListener("click", () => { day = d; render(); ripple(); });
          strip.append(b);
        }
        paintDialCenter(); ensureDial();
      }
      // No Demo pill in the head: with the Day | Month toggle inline there is no
      // room for "Calendar" + toggle + pill at 390 px (the title clipped to
      // "Cale…"). Demo-ness is already signaled in the body ("Demo mode:
      // nothing is connected."), and in normal mode the pill is empty/hidden.
      sh.pill.textContent = "";
      agenda.replaceChildren();
      const list = events.filter(e => onDay(e, day)).sort((a, b) => (b.all_day - a.all_day) || (new Date(a.start) - new Date(b.start)));
      if (mode === "month") {
        const head = el("div", "cal-evhead"), t = el("b");
        t.append(document.createTextNode(day.toLocaleDateString([], {weekday: "short", month: "short", day: "numeric"}).toUpperCase() + " · "),
          el("em", null, `${list.length} EVENT${list.length === 1 ? "" : "S"}`));
        const dialBtn = el("button", "cal-dial-link", "Day Dial ↗"); dialBtn.type = "button";
        dialBtn.setAttribute("aria-label", "Open the day dial for " + day.toLocaleDateString([], {month: "long", day: "numeric"}));
        dialBtn.addEventListener("click", () => { week = monday(day); setMode("day"); ripple(); });
        head.append(t, dialBtn); agenda.append(head);
      }
      if (!list.length) agenda.append(info.loading ? el("p", "empty", "Loading…") : T.empty("i-cal", "Nothing on this day", "A free day. Tap + to add something, or ask Theta to plan it."));
      for (const e of list) agenda.append(row(e));
      const notes = [];
      if (info.google_note) notes.push(info.google_note);
      else if (info.google === false && !demo()) notes.push("Connect Google (Apps, in the menu) to see your Google Calendar here too.");
      for (const p of info.problems || []) notes.push(p + ".");
      note.textContent = notes.join(" ");
    }
    let editingId = null;
    function row(e) {
      const wrap = el("div");
      const r = el("div", "cal-ev"), dot = el("span", "cal-dot");
      const isLocal = String(e.id || "").startsWith("t:");
      r.addEventListener("click", () => ripple());
      dot.style.background = e.color || "#4fd3ff"; dot.style.boxShadow = `0 0 8px ${e.color || "#4fd3ff"}`;
      const when = el("div", "cal-when");
      if (e.all_day) when.textContent = "All day";
      else {
        const s = new Date(e.start), en = new Date(e.end || e.start);
        if (en > s) { const a = hm(s), b = hm(en);
          when.textContent = (a.slice(-2) === b.slice(-2) ? a.replace(/\s?[AP]M/i, "") : a) + " – " + b + " ·"; }
        else when.textContent = hm(s);
      }
      const what = el("div", "cal-what"); what.append(when, el("b", null, e.title || "(no title)"));
      r.append(dot, what);
      const tagTxt = [e.tag, e.location, e.tag ? "" : e.source].filter(Boolean).join(" · ");
      const tagEl = el("span", "cal-tag" + (isLocal ? " edit" : ""), isLocal ? (e.tag ? `● ${e.tag}` : "+ Tag / Color") : tagTxt);
      if (tagTxt || isLocal) r.append(tagEl);
      if (isLocal) {
        dot.classList.add("edit"); dot.title = "Change color & tag";
        const toggleEdit = ev => { ev.stopPropagation(); editingId = (editingId === e.id ? null : e.id); render(); };
        dot.addEventListener("click", toggleEdit);
        tagEl.addEventListener("click", toggleEdit);
        const x = el("button", "cal-x"); x.type = "button"; x.setAttribute("aria-label", "Remove " + (e.title || "event")); x.append(svg("i-close"));
        x.addEventListener("click", async ev => {
          ev.stopPropagation();
          try { await T.api("/api/calendar/events?id=" + encodeURIComponent(e.id), {method: "DELETE"}); load(); } catch (err) { T.toast("Couldn't remove that."); }
        });
        r.append(x);
      }
      wrap.append(r);
      if (isLocal && editingId === e.id) {
        const bar = el("div", "cal-edit-bar");
        const swRow = el("div", "cal-swatches");
        let pickedCol = e.color || "#4fd3ff";
        const hexInp = el("input", "cal-hex"); hexInp.type = "text"; hexInp.value = pickedCol; hexInp.maxLength = 7;
        const swBtns = [];
        for (const c of EVENT_SWATCHES) {
          const sb = el("button", "cal-sw" + (pickedCol.toLowerCase() === c ? " on" : "")); sb.type = "button"; sb.style.background = c;
          sb.addEventListener("click", () => { pickedCol = c; hexInp.value = c; swBtns.forEach(x => x.classList.toggle("on", x === sb)); });
          swBtns.push(sb); swRow.append(sb);
        }
        hexInp.addEventListener("input", () => { if (/^#[0-9a-f]{6}$/i.test(hexInp.value)) pickedCol = hexInp.value; });
        const tagInp = el("input"); tagInp.type = "text"; tagInp.value = e.tag || ""; tagInp.placeholder = "Custom tag (Shift, Gym...)"; tagInp.maxLength = 32;
        const okBtn = el("button", "cal-primary", "Save"); okBtn.type = "button";
        okBtn.addEventListener("click", async () => {
          try {
            await T.http("/api/calendar/events", {method: "PATCH", headers: {"content-type": "application/json"},
              body: JSON.stringify({id: e.id, tag: tagInp.value.trim(), color: pickedCol})});
            editingId = null; load();
          } catch (err) { T.toast("Couldn't update event."); }
        });
        bar.append(swRow, hexInp, tagInp, okBtn);
        wrap.append(bar);
      }
      return wrap;
    }
    async function load() {
      const seq = ++loadSeq, [fromD, toD] = viewRange(), from = ymd(fromD), to = ymd(toD);
      if (demo()) { events = demoList(); info = {google: true}; render(); return; }
      info = Object.assign({}, info, {loading: true}); render();
      try {
        const j = await T.api(`/api/calendar?from=${from}&to=${to}`);
        if (seq !== loadSeq) return;
        events = Array.isArray(j.events) ? j.events : []; info = j;
      } catch (e) {
        if (seq !== loadSeq) return;
        info = {problems: ["Couldn't load the calendar just now"]};
      }
      render();
    }

    // ---- add an event
    const fTitle = el("input"), fDate = el("input"), fTime = el("input"), fDur = el("select"), fLoc = el("input"), fTag = el("input");
    fTitle.placeholder = "Title"; fTitle.required = true; fTitle.maxLength = 200; fTitle.setAttribute("aria-label", "Title");
    fDate.type = "date"; fDate.required = true; fDate.setAttribute("aria-label", "Date");
    fTime.type = "time"; fTime.setAttribute("aria-label", "Time (empty for all day)");
    fLoc.placeholder = "Place (optional)"; fLoc.maxLength = 300; fLoc.setAttribute("aria-label", "Place");
    fTag.placeholder = "Tag (optional, e.g. Shift, Focus)"; fTag.maxLength = 32; fTag.setAttribute("aria-label", "Tag");
    for (const [v, t] of [[15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "1 hour"], [90, "1.5 hours"], [120, "2 hours"], [180, "3 hours"], [240, "4 hours"], [480, "8 hours"]]) {
      const o = el("option", null, t); o.value = v; if (v === 60) o.selected = true; fDur.append(o); }
    fDur.setAttribute("aria-label", "Duration");
    let formColor = "#4fd3ff";
    const swRow = el("div", "cal-swatches"), hexIn = el("input", "cal-hex");
    hexIn.type = "text"; hexIn.value = formColor; hexIn.maxLength = 7; hexIn.setAttribute("aria-label", "Hex color");
    const fSwBtns = [];
    for (const c of EVENT_SWATCHES) {
      const sb = el("button", "cal-sw" + (c === formColor ? " on" : "")); sb.type = "button"; sb.style.background = c;
      sb.addEventListener("click", () => { formColor = c; hexIn.value = c; fSwBtns.forEach(x => x.classList.toggle("on", x === sb)); });
      fSwBtns.push(sb); swRow.append(sb);
    }
    hexIn.addEventListener("input", () => { if (/^#[0-9a-f]{6}$/i.test(hexIn.value)) formColor = hexIn.value; });
    swRow.append(hexIn);
    const tpRow = el("div", "cal-tag-presets");
    for (const tp of TAG_PRESETS) {
      const tb = el("button", "cal-tp", tp); tb.type = "button";
      tb.addEventListener("click", () => { fTag.value = tp; });
      tpRow.append(tb);
    }
    const r1 = el("div", "cal-row"), r2 = el("div", "cal-row"), btns = el("div", "cal-btns"),
      cancel = el("button", "btn-dark", "Cancel"), save = el("button", "cal-primary", "Add");
    cancel.type = "button"; save.type = "submit";
    r1.append(fDate, fTime); r2.append(fDur, fLoc); btns.append(cancel, save);
    form.append(fTitle, r1, r2, fTag, tpRow, swRow, el("p", "fine", "Goes to your Google Calendar when Google is connected, else it's kept in Theta. Leave the time empty for all day."), btns);
    cancel.addEventListener("click", () => { form.hidden = true; });
    form.addEventListener("submit", async ev => {
      ev.preventDefault();
      const b = {title: fTitle.value.trim(), date: fDate.value, time: fTime.value, duration: Number(fDur.value), location: fLoc.value.trim(), tag: fTag.value.trim(), color: formColor};
      if (!b.title || !b.date) return;
      if (demo()) {
        const d = parseDay(b.date), s = new Date(d);
        if (b.time) { const [h, m] = b.time.split(":").map(Number); s.setHours(h, m); }
        demoList().push({id: "t:demo" + Date.now(), title: b.title, start: b.time ? s.toISOString() : b.date, end: b.time ? new Date(s.getTime() + b.duration * 60000).toISOString() : ymd(addDays(d, 1)),
          all_day: !b.time, location: b.location, tag: b.tag, source: "Theta", color: b.color || "#4fd3ff"});
        T.toast("Added (demo: kept on this page).");
      } else {
        save.disabled = true;
        try { const r = await T.post("/api/calendar/events", b); T.toast(r.where === "google" ? "Added to your Google Calendar." : "Added to your Theta calendar."); }
        catch (e) { save.disabled = false; T.toast("Couldn't add that: " + (e.status === 400 ? "check the date and time." : "try again in a moment.")); return; }
        save.disabled = false;
      }
      form.hidden = true; fTitle.value = ""; fTime.value = ""; fLoc.value = ""; fTag.value = "";
      day = parseDay(b.date); week = monday(day); render(); load();
    });
    // Instant cross-device & post-tool refresh via /api/events SSE
    T.on("sync", d => {
      if (!sh.root.hidden && (!d || !d.reason || /^(calendar|tool:calendar|tool:remind|reply)/.test(d.reason))) load();
    });

    // ---- calendar links
    let subs = [];
    async function loadSubs() {
      if (demo()) subs = demoSubs;
      else { try { subs = (await T.api("/api/calendar/subscriptions")).subscriptions || []; } catch (e) { subs = []; } }
      renderSubs();
    }
    const sName = el("input"), sUrl = el("input"), sAdd = el("button", "cal-primary", "Add link"), sForm = el("form", "cal-form");
    sName.placeholder = "Name, e.g. School"; sName.maxLength = 60; sName.setAttribute("aria-label", "Calendar name");
    sUrl.placeholder = "https://… or webcal://… (.ics)"; sUrl.type = "url"; sUrl.required = true; sUrl.setAttribute("aria-label", "Calendar link");
    sUrl.setAttribute("inputmode", "url"); sUrl.autocapitalize = "off"; sAdd.type = "submit";
    const sBtns = el("div", "cal-btns"); sBtns.append(sAdd);
    sForm.append(sName, sUrl, sBtns);
    sForm.addEventListener("submit", async ev => {
      ev.preventDefault();
      const url = sUrl.value.trim(), name = sName.value.trim();
      if (!url) return;
      if (demo()) { demoSubs.push({id: "d" + Date.now(), name: name || "Calendar", url, color: "#3fe6a8"}); T.toast("Added (demo)."); }
      else {
        try {
          const r = await T.http("/api/calendar/subscriptions", {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({url, name})});
          const j = await r.json().catch(() => ({}));
          if (!r.ok) { T.toast(j.error || "Couldn't add that link.", 4500); return; }
          T.toast("Calendar added.");
        } catch (e) { T.toast("Couldn't add that link right now."); return; }
      }
      sUrl.value = ""; sName.value = ""; loadSubs(); load();
    });
    function renderSubs() {
      subsBox.replaceChildren();
      for (const s of subs) {
        const r = el("div", "cal-sub"), dot = el("i"); dot.style.background = s.color || "#888";
        const w = el("div", "cal-what"); w.append(el("b", null, s.name || "Calendar"), el("span", null, s.url || ""));
        const x = el("button", "cal-x"); x.type = "button"; x.setAttribute("aria-label", "Remove " + (s.name || "calendar")); x.append(svg("i-close"));
        x.addEventListener("click", async () => {
          if (demo()) { demoSubs = demoSubs.filter(d => d.id !== s.id); subs = demoSubs; renderSubs(); return; }
          try { await T.api("/api/calendar/subscriptions?id=" + encodeURIComponent(s.id), {method: "DELETE"}); loadSubs(); load(); }
          catch (e) { T.toast("Couldn't remove that."); }
        });
        r.append(dot, w, x); subsBox.append(r);
      }
      if (!subs.length) subsBox.append(el("p", "cal-note", "No calendar links yet."));
      subsBox.append(sForm);
    }

    // ---- Settings: leave-by heads-ups and the Google account
    const g = T.settings("Calendar");
    const nRow = el("div", "row-set"), nTxt = el("div", "txt"), nSw = el("label", "switch"), nIn = el("input");
    nTxt.append(el("b", null, "Leave-by heads-ups"), el("span", null, "About 30 minutes before an event with a place, Theta texts you with directions."));
    nIn.type = "checkbox"; nIn.checked = true; nIn.setAttribute("aria-label", "Leave-by heads-ups"); nSw.append(nIn, el("i"));
    nRow.append(nTxt, nSw);
    const gRow = el("div", "row-set"), gTxt = el("div", "txt"), gInfo = el("span", null, "Gmail, Calendar and Drive."), gBtn = el("button", "btn-dark", "Connect");
    gBtn.type = "button"; gTxt.append(el("b", null, "Google account"), gInfo); gRow.append(gTxt, gBtn);
    g.append(nRow, gRow);
    let gConnected = false, gNote = "";
    async function loadSettings() {
      if (demo()) { gInfo.textContent = "Demo mode: nothing is connected."; return; }
      try { const s = await T.api("/api/calendar/settings"); nIn.checked = s.calendar_nudges !== false; } catch (e) {}
      try {
        const cons = await T.api("/api/connections"), gm = (Array.isArray(cons) ? cons : []).find(c => c.id === "gmail") || {};
        gConnected = !!gm.connected; gNote = gm.note || "";
        gInfo.textContent = gConnected ? `Connected${gm.account ? " as " + gm.account : ""}: Gmail, Calendar and Drive.` : (gNote || "Not connected. Connect to use Gmail, Calendar and Drive.");
        gBtn.textContent = gConnected ? "Disconnect" : (gNote && /7 days|signed/i.test(gNote) ? "Reconnect" : "Connect");
      } catch (e) {}
    }
    nIn.addEventListener("change", async () => {
      if (demo()) { T.toast(nIn.checked ? "Heads-ups on (demo)." : "Heads-ups off (demo)."); return; }
      try { await T.post("/api/calendar/settings", {calendar_nudges: nIn.checked}); } catch (e) { nIn.checked = !nIn.checked; T.toast("Couldn't save that."); }
    });
    gBtn.addEventListener("click", async () => {
      if (demo()) { T.toast("In demo mode nothing connects. On Theta this signs in with Google."); return; }
      if (!gConnected) { location.href = "/api/google/start"; return; }
      if (!confirm("Disconnect Google? Theta will stop reading your mail, calendar and files.")) return;
      try { await T.post("/api/google/disconnect"); T.toast("Google disconnected."); } catch (e) { T.toast("Couldn't disconnect right now."); }
      loadSettings();
    });
    const settingsEl = document.getElementById("settings");
    if (settingsEl) new MutationObserver(() => { if (!settingsEl.hidden) loadSettings(); }).observe(settingsEl, {attributes: true, attributeFilter: ["hidden"]});

    // ---- back from Google's sign-in
    const Q = new URLSearchParams(location.search);
    if (Q.has("connected") || Q.has("google_error")) {
      const err = Q.get("google_error"), msg = Q.get("connected") === "google" ? "Google is connected: Gmail, Calendar and Drive."
        : err === "not_configured" ? (T.state.dev ? "Google isn't set up on the server yet (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)."
          : "Google isn't set up on this Theta yet. Whoever runs your Theta can turn it on.")
        : err === "access_denied" ? "Google wasn't connected: the sign-in was cancelled." : "Google didn't connect. Try Connect again.";
      const u = new URL(location.href); u.searchParams.delete("connected"); u.searchParams.delete("google_error");
      try { history.replaceState(history.state, "", u.pathname + u.search + u.hash); } catch (e) {}
      setTimeout(() => T.toast(msg, 4500), 2600);
    }
  }
  if (window.Theta) boot(); else window.addEventListener("theta:ready", boot, {once: true});
})();
