/* dothead: the chat header's dots (the "Living Dots" design; the engine is web/features/dots.js).
 * - The "..." button's three dots are Theta's dots, in its shape and color, breathing in a wave.
 * - What's waiting orbits the pill: each approval still waiting (they last 24 h) and each question card not yet
 *   answered, in the open chat, is a small dot circling the globe in Theta's pill. Tapping the pill then opens a
 *   short list of them; Approve sends it (POST /api/approve, as the card's own button does) and the row folds into a
 *   receipt; a question's row takes you to its card. With nothing waiting the pill still scrolls to the newest message.
 * DOM nodes only, never innerHTML. Styles prefixed dh-. */
(() => {
  "use strict";
  const T = window.Theta, D = window.ThetaDots;
  if (!T || !D) return;
  const el = T.el, $ = id => document.getElementById(id), {TAU, breath, col, dot, hue} = D;

  const css = document.createElement("style");
  css.textContent = `
#chat-more.dh-on svg { display: none; }
#chat-more canvas { width: 24px; height: 10px; }
.dh-orbit { position: absolute; left: -7px; top: 0; width: 58px; height: 44px; pointer-events: none; }
.dh-panel { position: absolute; z-index: 6; top: calc(var(--sat) + 60px); left: calc(var(--sal) + 12px); right: calc(var(--sar) + 12px); max-width: 420px; margin: 0 auto;
  background: rgba(28, 28, 30, .97); border: 1px solid rgba(255, 255, 255, .08); border-radius: 18px; padding: 8px 6px 6px;
  -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); box-shadow: 0 18px 40px -12px #000; animation: dhIn .22s ease both; }
.dh-h { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px 6px 12px; font-size: var(--fs-2xs); font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--im-meta, #8e8e93); }
.dh-row { display: flex; align-items: center; gap: 10px; min-height: 54px; padding: 4px 6px 4px 12px; }
.dh-row + .dh-row { border-top: 1px solid rgba(255, 255, 255, .06); }
.dh-row .dr-dot { flex: none; }
.dh-t { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.dh-t b { font-size: var(--fs-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dh-t small { font-size: var(--fs-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dh-b { flex: none; min-height: 34px; padding: 0 13px; border-radius: 999px; font-size: var(--fs-s); font-weight: 600; background: #3a3a3c; color: #e5e5ea; }
.dh-b.go { background: var(--im-blue, #0a84ff); color: #fff; }
.dh-b[disabled] { opacity: .5; }
.dh-panel .dr { padding-left: 12px; min-height: 54px; }
@keyframes dhIn { from { opacity: 0; transform: translateY(-6px) scale(.98); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .dh-panel { animation: none; } }
`;
  document.head.append(css);

  // ---- the "..." button: three of Theta's dots
  const more = $("chat-more");
  if (more) {
    const cv = el("canvas"); cv.setAttribute("aria-hidden", "true"); more.append(cv); more.classList.add("dh-on");
    D.widget(cv, (g, t, W, H) => { for (let i = 0; i < 3; i++) { const b = breath(t - i * .25); g.fillStyle = col(hue(), 30 + 40 * b, 86 + 8 * b, .95); dot(g, W / 2 - 7 + i * 7, H / 2, 1.9 + .25 * b, 0); } });
  }

  // ---- what's waiting: approvals not yet decided (24 h) and question cards not yet answered, in the open chat
  const stateOf = c => c.state && c.state !== "pending" ? c.state : ((c.id != null && T.store("ap:" + c.id)) || "pending");
  function waiting() {
    const out = [], msgs = [...T.state.msgs.values()].sort((a, b) => a.id - b.id), day = Date.now() / 1000 - 86400;
    const lastUser = msgs.filter(m => m.role === "user").reduce((x, m) => Math.max(x, m.id), 0);
    for (const m of msgs) {
      if (m.role !== "assistant") continue;
      for (const c of ((m.meta || {}).cards || [])) {
        if (!c) continue;
        if (c.type === "approval" && c.id != null && (m.t || 0) > day && stateOf(c) === "pending") out.push({kind: "approval", m, c});
        if (c.type === "ask" && m.id > lastUser && !T.store("cards:ask:" + m.id)) out.push({kind: "ask", m, c});
      }
    }
    return out;
  }
  let items = [];
  const recount = () => { items = waiting(); const pill = $("chat-name"); if (pill) pill.setAttribute("aria-label", T.agents.name() + (items.length ? `, ${items.length} waiting for you` : "")); };

  // ---- the orbit around the pill's globe
  const pill = $("chat-name");
  if (pill) {
    const cv = el("canvas", "dh-orbit"); cv.setAttribute("aria-hidden", "true"); pill.prepend(cv);
    D.widget(cv, (g, t, W, H) => {
      const n = Math.min(items.length, 6), o = $("head-orb"); if (!n || !o) return;
      const orr = o.getBoundingClientRect(), cr = cv.getBoundingClientRect(), cx = orr.left - cr.left + orr.width / 2, cy = orr.top - cr.top + orr.height / 2;
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < n; i++) { const a = t * 1.6 + i * TAU / n, z = Math.sin(a); g.fillStyle = col(hue(), 90, 70, .55 + .4 * (z + 1) / 2); dot(g, cx + Math.cos(a) * 19, cy + z * 8, 1.6 + .5 * (z + 1) / 2, a); }
    });
    // tapping the pill opens what's waiting (with nothing waiting it scrolls to the newest message, as before)
    pill.addEventListener("click", e => { recount(); if (!items.length && !panel) return; e.stopImmediatePropagation(); panel ? closePanel() : openPanel(); }, true);
  }

  // ---- the short list
  let panel = null;
  function closePanel() { if (panel) { panel.remove(); panel = null; } document.removeEventListener("keydown", onKey, true); }
  const onKey = e => { if (e.key === "Escape" && panel) { e.stopPropagation(); closePanel(); if (pill) pill.focus(); } };
  function openPanel() {
    const chat = $("chat"); if (!chat) return;
    panel = el("div", "dh-panel"); panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Waiting for you");
    const head = el("div", "dh-h"); head.append(el("span", null, items.length === 1 ? "Needs you" : `${items.length} need you`)); panel.append(head);
    for (const it of items.slice(0, 6)) panel.append(row(it));
    chat.append(panel); document.addEventListener("keydown", onKey, true);
    const first = panel.querySelector("button"); if (first) first.focus();
    D.unfold(D.headPoint(), panel, {n: 80});
  }
  function row(it) {
    const r = el("div", "dh-row"), d = el("i", "dr-dot"), t = el("div", "dh-t");
    if (it.kind === "ask") {
      const q = (it.c.questions || [])[0] || {};
      t.append(el("b", null, q.question || "A question"), el("small", null, (it.c.questions || []).length > 1 ? `${it.c.questions.length} questions` : "Pick an answer"));
      const go = el("button", "dh-b", "Answer"); go.type = "button";
      go.addEventListener("click", () => { closePanel(); T.focus && T.focus(it.m.id); });
      r.append(d, t, go); return r;
    }
    const cm = it.c.comm || {}, body = String(it.c.preview || "").split("\n").map(s => s.replace(/\*\*|`/g, "").replace(/^>\s?/, "").trim()).filter(Boolean);
    t.append(el("b", null, D.title(it.c)), el("small", null, cm.subject || cm.body || body[1] || ""));
    const show = el("button", "dh-b", "Show"), ok = el("button", "dh-b go", cm.kind ? "Send" : "Approve"); show.type = ok.type = "button";
    ok.setAttribute("aria-label", (cm.kind ? "Send: " : "Approve: ") + D.title(it.c));
    show.addEventListener("click", () => { closePanel(); T.focus && T.focus(it.m.id); });
    ok.addEventListener("click", async () => {
      ok.disabled = show.disabled = true;
      let st;
      try {
        if (T.state.demo) { T.toast("Demo mode: nothing was sent."); st = "done"; }
        else { const res = await T.post("/api/approve", {id: it.c.id, decision: "approve", quiet: true}); st = (res && res.state) || "done"; if (res && res.undo) it.c.undo = res.undo; }
      } catch (e) { ok.disabled = show.disabled = false; T.toast((e && e.message) || "That didn't go through. Try again.", 3600); return; }
      T.store("ap:" + it.c.id, st); it.c.state = st;
      if (D.folds(st)) D.foldInto(r, {text: D.doneText(it.c, st), undo: D.undoFor(it.c)});
      else { ok.textContent = "Didn't go through"; }
      if (T.refresh) T.refresh(it.m.id);
      recount(); window.dispatchEvent(new Event("protos:inbox"));
      if (!items.length) setTimeout(closePanel, 1600);
    });
    r.append(d, t, show, ok); return r;
  }
  // a tap outside closes it (composedPath: a row that just folded is no longer in the page, but the tap was inside)
  document.addEventListener("click", e => { if (panel && !e.composedPath().some(n => n === panel || (n.id && n.id === "chat-name"))) closePanel(); });

  // keep the count real: after the chat changes, an answer, an approval, or switching agents
  const later = () => setTimeout(recount, 60);
  T.on("done", later); T.on("agents", later); addEventListener("protos:inbox", () => setTimeout(recount, 400));
  T.on("view", d => { if (d && d.to !== "chat") closePanel(); later(); });
  setInterval(() => { if (!document.hidden) recount(); }, 4000);
  later();
})();
