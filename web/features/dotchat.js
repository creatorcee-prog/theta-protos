/* dotchat: Theta's dots in the chat (the "Living Dots" design; the engine is web/features/dots.js).
 * - Typing: Theta's typing bubble is iMessage's gray bubble with three tiny globes bouncing in a wave
 *   (ThetaDots.typing, used by app.js's send). While a tool runs it streams dots instead. When the reply comes, the
 *   globes burst into dots that land on its words while they fade in (app.js calls ThetaDots.burst).
 * - Workers as satellites: while Theta works, the background workers that are really running (GET /api/workers)
 *   show under the typing bubble, each with a small globe in its agent's color and a dot per step it has taken.
 * - A reaction instead of a reply: when Theta reacts to your message (server/quiet.py, the react tool), its dots fly
 *   from the header globe to the corner of your bubble and the tapback forms there.
 * - The suggested next message (server/suggest.py) is written in faint breathing dots in the empty box, with a small
 *   "Suggested" label; on send the dots fly up into your new blue bubble. Typing replaces it at once.
 * - doneText(card, state): the one line a finished approval folds into ("Sent the email to Sam").
 * DOM nodes only, never innerHTML. Styles prefixed dt-. */
(() => {
  "use strict";
  const T = window.Theta, D = window.ThetaDots;
  if (!T || !D) return;
  const el = T.el, {TAU, breath, clamp, orb, dot, col, hue} = D;

  const css = document.createElement("style");
  css.textContent = `
.pending-orb.dt-on { width: auto; height: auto; margin: 0; }
.dt-bub { position: relative; width: 72px; height: 42px; border-radius: 21px; background: var(--im-gray, #262629); }
.dt-bub::before, .dt-bub::after { content: ""; position: absolute; border-radius: 50%; background: var(--im-gray, #262629); }
.dt-bub::before { width: 11px; height: 11px; left: -2px; bottom: -2px; }
.dt-bub::after { width: 6px; height: 6px; left: -8px; bottom: -8px; }
.pending-orb .dt-bub canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.dt-wk { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; width: min(100%, 340px); }
.dt-wr { display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 6px 12px 6px 8px; border-radius: 14px; background: #1c1c1e; }
.dt-wr canvas { width: 30px; height: 30px; flex: none; }
.dt-wr .dt-t { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.dt-wr b { font-size: var(--fs-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dt-wr small { font-size: var(--fs-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dt-wr .dt-steps { width: 64px; height: 10px; flex: none; }
.dt-silent { align-self: center; font-size: var(--fs-xs); color: var(--im-meta, #8e8e93); margin-top: 4px; }
.c-row { position: relative; }
.dt-sg { position: absolute; left: 0; top: 0; pointer-events: none; }
.dt-sgl { position: absolute; left: 4px; bottom: calc(100% + 13px); font-size: var(--fs-2xs); font-weight: 600; letter-spacing: .02em; color: var(--accent); pointer-events: none; opacity: .85; }
.composer.dt-sug:not(.has-text) #c-text::placeholder { color: transparent; }
.composer:not(.dt-sug) .dt-sg, .composer:not(.dt-sug) .dt-sgl, .composer.has-text .dt-sg, .composer.has-text .dt-sgl { display: none; }
`;
  document.head.append(css);

  // ---------------------------------------------------------------- typing: three tiny globes in a gray bubble
  // mode "think" (the globes bounce in a wave) or "stream" (dots stream out while a tool works)
  D.typing = (box) => {
    box.classList.add("dt-on");
    const bub = el("div", "dt-bub"), cv = el("canvas"); cv.setAttribute("aria-hidden", "true"); bub.append(cv); box.append(bub);
    const st = {mode: "think", pulse: 0, gone: false};
    const w = D.widget(cv, (g, t, W, H) => {
      st.pulse *= .9;
      if (st.mode === "stream") {
        orb(g, 16, H / 2, 6, t, {n: 30, size: .8, state: "thinking"});
        g.save(); g.globalCompositeOperation = "lighter";
        for (let k = 0; k < 7; k++) { const p = (t / 1.7 + k / 7) % 1; g.fillStyle = col(hue(), 85, 70, Math.sin(p * Math.PI)); dot(g, 26 + p * (W - 34), H / 2, .9 + 1.1 * p, k); }
        g.restore(); return;
      }
      for (let i = 0; i < 3; i++) { const b = Math.max(0, Math.sin(t * 6 - i * .9)); orb(g, 21 + i * 15, H / 2 - b * 3.5, 4.9, t + i, {n: 26, size: .8, state: "thinking", pulse: st.pulse}); }
    });
    bub._t = st;
    return {
      ack() { st.pulse = 1; }, setState() {}, mode(m) { st.mode = m === "stream" ? "stream" : "think"; },
      // where the burst starts: the three globes
      points() { const r = cv.getBoundingClientRect(); if (!r.width) return null; return [0, 1, 2].map(i => ({x: r.left + 21 + i * 15, y: r.top + r.height / 2})); },
      destroy() { st.gone = true; w.destroy(); },
    };
  };

  // ---------------------------------------------------------------- workers as satellites, under the typing bubble
  let wkAt = 0, wkJobs = [];
  async function workers(prow) {
    if (!prow || !prow.isConnected) return;
    if (Date.now() - wkAt > 4000) { wkAt = Date.now(); try { const d = await T.api("/api/workers"); wkJobs = ((d && d.jobs) || []).filter(j => j.state === "running"); } catch (e) { wkJobs = []; } }
    if (!prow.isConnected) return;
    let box = prow.querySelector(".dt-wk");
    if (!wkJobs.length) { if (box) box.remove(); return; }
    if (!box) { box = el("div", "dt-wk"); box.setAttribute("aria-label", "Workers running now"); prow.append(box); }
    const have = new Set([...box.children].map(r => r.dataset.id));
    for (const j of wkJobs.slice(0, 4)) {
      if (have.has(j.id)) { const r = box.querySelector(`[data-id="${CSS.escape(j.id)}"]`); if (r) r._j = j; continue; }
      const ag = T.agents.list().find(a => a.id === j.agent) || {}, h = D.hexHue(ag.color);
      const r = el("div", "dt-wr"); r.dataset.id = j.id; r._j = j;
      const g1 = el("canvas"), g2 = el("canvas", "dt-steps"), t = el("div", "dt-t"); g1.setAttribute("aria-hidden", "true"); g2.setAttribute("aria-hidden", "true");
      t.append(el("b", null, j.address), el("small", null, j.title));
      r.setAttribute("aria-label", `${j.address}: ${j.title}, ${j.steps || 0} steps so far`);
      r.append(g1, t, g2); box.append(r);
      D.widget(g1, (g, tt, W, H) => orb(g, W / 2, H / 2, 8, tt + j.id.length, {n: 46, hue: h, state: "thinking"}));
      // a dot for each step the worker has really taken (up to 6), and one breathing for the step it's on
      D.widget(g2, (g, tt, W, H) => { const n = Math.min(6, Number(r._j.steps) || 0);
        for (let s = 0; s < 7; s++) { const on = s < n, cur = s === n; g.fillStyle = on ? col(h, 80, 65, .95) : cur ? col(h, 80, 65, .3 + .5 * breath(tt)) : "rgba(255,255,255,.14)"; dot(g, W - 4 - (6 - s) * 9, H / 2, 2, 0); } });
    }
    for (const r of [...box.children]) if (!wkJobs.some(j => j.id === r.dataset.id)) r.remove();
    clearTimeout(prow._wkT); prow._wkT = setTimeout(() => workers(prow), 4000);
  }
  const typingOf = prow => { const b = prow && prow.querySelector(".dt-bub"); return b && b._t; };
  T.on("tool", (d, ctx) => {
    const st = typingOf(ctx && ctx.pending); if (st) st.mode = d && d.state === "running" ? "stream" : "think";
    if (d && /^(start_job|agent_send|jobs)$/.test(d.name || "")) wkAt = 0;
    workers(ctx && ctx.pending);
  });
  T.on("activity", (d, ctx) => { const st = typingOf(ctx && ctx.pending); if (st && d && d.state !== "done") st.mode = "stream"; workers(ctx && ctx.pending); });
  T.on("delta", (d, ctx) => { const st = typingOf(ctx && ctx.pending); if (st) st.mode = "think"; });

  // ---------------------------------------------------------------- receipts for what a turn did (server/undo.py)
  // meta.receipts: [{text, undo: {path, body, what}, undone}] under the reply; an Undo message is a receipt itself
  T.decorate((m, row) => {
    const meta = m.meta || {};
    if (m.role !== "assistant") return;
    if (meta.source === "undo") {  // "14 emails are back in your inbox": a receipt line, not a bubble
      row.querySelectorAll(".msg.text").forEach(b => b.remove());
      if (!row.querySelector(".dr")) row.append(D.receipt({text: m.text || "Put back."}));
      return;
    }
    if (!Array.isArray(meta.receipts) || row.querySelector(".dr.turn")) return;
    for (const r of meta.receipts.slice(0, 6)) {
      if (!r || !r.text) continue;
      const line = D.receipt({text: r.undone || r.text, undo: r.undone ? null : D.undoFor({undo: r.undo, title: r.text})});
      line.classList.add("turn"); row.append(line);
    }
  });

  // ---------------------------------------------------------------- a reaction instead of a reply
  const reacted = new Set();
  T.decorate((m, row) => {
    const meta = m.meta || {};
    if (m.role === "assistant" && meta.silent && meta.reacted && !(meta.tools || []).length) row.append(el("div", "dt-silent", `${T.agents.name()} reacted instead of replying`));
    const r = meta.reactions; if (m.role !== "user" || !r || !r.theta || reacted.has(m.id)) return;
    reacted.add(m.id);
    if (!(Date.now() / 1000 - (m.t || 0) < 120)) return;  // only a reaction that just happened flies in
    const tb = row.querySelector(".tb.theirs"); if (!tb) return;
    tb.classList.add("waiting");
    requestAnimationFrame(() => {
      if (!tb.isConnected) { tb.classList.remove("waiting"); return; }
      D.emitTo(tb, {n: 70, hueTo: 345, dur: .8, size: 1.2}).then(() => { tb.classList.remove("waiting"); tb.classList.add("pop"); });
    });
  });

  // ---------------------------------------------------------------- the suggested next message, written in dots
  const form = document.getElementById("composer"), ta = document.getElementById("c-text"), crow = ta && ta.closest(".c-row");
  if (form && ta && crow) {
    const cv = el("canvas", "dt-sg"), lbl = el("span", "dt-sgl", "Suggested"); cv.setAttribute("aria-hidden", "true"); lbl.setAttribute("aria-hidden", "true");
    crow.append(cv, lbl);
    let pts = [], key = "";
    // the suggestion's words as points, drawn with the box's own font where the placeholder would be
    function sample() {
      const text = form.classList.contains("has-suggest") ? ta.placeholder : "";
      const r = ta.getBoundingClientRect(), k = `${text}|${Math.round(r.width)}|${Math.round(r.height)}`;
      if (k === key) return; key = k; pts = [];
      if (!text || !r.width) { form.classList.remove("dt-sug"); return; }
      const cs = getComputedStyle(ta), c = document.createElement("canvas"), s = 2, W = Math.ceil(r.width), H = Math.ceil(Math.min(r.height, 60));
      c.width = W * s; c.height = H * s; const g = c.getContext("2d"); g.scale(s, s);
      g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; g.textBaseline = "middle"; g.fillStyle = "#fff";
      const padL = parseFloat(cs.paddingLeft) || 0, max = W - padL - 6; let t = text;
      if (g.measureText(t).width > max) { while (t.length > 1 && g.measureText(t + "…").width > max) t = t.slice(0, -1); t += "…"; }
      const lh = parseFloat(cs.lineHeight) || 22; g.fillText(t, padL, (parseFloat(cs.paddingTop) || 0) + lh / 2);
      const d = g.getImageData(0, 0, c.width, c.height).data, step = 1.5;
      for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) { const i = (Math.round(y * s) * c.width + Math.round(x * s)) * 4; if (d[i + 3] > 110) pts.push({x, y}); }
      const R = D.rng(6); while (pts.length > 700) pts.splice(Math.floor(R() * pts.length), 1);
      cv.style.left = (r.left - crow.getBoundingClientRect().left) + "px"; cv.style.top = (r.top - crow.getBoundingClientRect().top) + "px";
      cv.style.width = W + "px"; cv.style.height = H + "px";
      form.classList.add("dt-sug"); w.kick();
    }
    const w = D.widget(cv, (g, t) => {
      if (!form.classList.contains("dt-sug")) return;
      g.globalCompositeOperation = "lighter";
      for (const p of pts) { const b = breath(t - p.x / 220); g.fillStyle = col(hue(), 70, 74, .4 + .45 * b); dot(g, p.x, p.y, .8, p.x); }
    });
    new MutationObserver(() => requestAnimationFrame(sample)).observe(form, {attributes: true, attributeFilter: ["class"]});
    new MutationObserver(() => requestAnimationFrame(sample)).observe(ta, {attributes: true, attributeFilter: ["placeholder"]});
    addEventListener("resize", () => { key = ""; sample(); });
    // sent as is: the dots fly up and become the new blue bubble
    T.on("suggest-sent", () => {
      const r = cv.getBoundingClientRect(), from = pts.filter((_, i) => i % 3 === 0).map(p => ({x: r.left + p.x, y: r.top + p.y}));
      requestAnimationFrame(() => { const us = document.querySelectorAll("#thread .msg.u"), b = us[us.length - 1]; if (b && from.length) D.fly(from, b, {toText: true, n: from.length, dur: .7, arc: 50, spread: .15, light: 78}); });
    });
  }

  // ---------------------------------------------------------------- what a finished approval folds into
  const plain = s => String(s || "").replace(/\*\*|__|`/g, "").replace(/^>\s?/, "").replace(/\s*<[^>]+@[^>]+>/g, "").trim();
  const VERB = {send_email_draft: "Sent the email", send_text: "Sent the text", call_someone: "Calling", calendar_invite: "Sent the invite",
    drive_share: "Shared", browse_submit: "Sent on the website", gmail_trash: "Moved to Trash", gmail_unsubscribe: "Unsubscribed",
    calendar_delete: "Deleted the event", calendar_move: "Moved the event", drive_trash: "Moved to Drive's trash"};
  D.title = c => { const cm = c.comm || {}; if (cm.kind && cm.to) return `${{email: "Email", text: "Text", call: "Call"}[cm.kind] || "Message"} to ${cm.to}`;
    return String(c.preview || "").split("\n").map(plain).filter(Boolean)[0] || "the action"; };
  D.doneText = (c, st) => {
    const cm = c.comm || {}, who = cm.to ? " to " + cm.to : "";
    if (st === "denied") return "Discarded: " + D.title(c);
    if (cm.kind === "email") return "Sent the email" + who;
    if (cm.kind === "text") return "Texted " + (cm.to || "them");
    if (cm.kind === "call") return "Calling" + (cm.to ? " " + cm.to : "");
    return (VERB[c.tool] || "Done") + ": " + D.title(c);
  };
  D.folds = st => st === "done" || st === "auto" || st === "denied";
  // Undo only where the action has a way back the app can call (card.undo {path, body, what, done}); no server card
  // carries one yet, so in the real app no Undo shows
  D.undoFor = c => c && c.undo && /^\/api\//.test(String(c.undo.path || "")) ? {what: c.undo.what || D.title(c), head: "Putting it back",
    run: async () => { const r = await T.post(c.undo.path, c.undo.body || {}); return (r && r.text) || c.undo.done || "Undone"; }} : null;

  // ---------------------------------------------------------------- demo: /?demo=1&dots=1, for screenshots
  // A drafted email waiting for a yes, a tidy-up done without asking (with a demo-only Undo, answered here: the real
  // server has no undo route yet), and a question card. Every name in them is an example.
  if (new URLSearchParams(location.search).get("dots") === "1") {
    const go = () => {
      if (!T.state.demo || !T.cards) return setTimeout(go, 150);
      const Dm = window.ThetaDemo, orig = Dm.fetch;
      if (!Dm.__dots) { Dm.__dots = true; Dm.fetch = async (input, init) => (new URL(typeof input === "string" ? input : input.url, location.href).pathname === "/api/demo-undo"
        ? new Response(JSON.stringify({text: "14 emails are back in your Inbox."}), {status: 200, headers: {"content-type": "application/json"}}) : orig(input, init)); }
      T.cards.patchDemo();
      T.cards.demoAdd("assistant", "Cleared this week's promo emails.", {cards: [{type: "approval", id: 9802, tool: "gmail_trash", state: "auto",
        preview: "14 promo emails from Temu, Amazon and Best Buy", undo: {path: "/api/demo-undo", what: "14 emails, back into your Inbox"}}]});
      T.cards.demoAdd("assistant", "Here's the email to Dana.", {cards: [{type: "approval", id: 9801, tool: "send_email_draft", state: "pending", preview: "Email to Dana",
        comm: {kind: "email", to: "Dana Kim", subject: "Thursday at 3", body: "See you Thursday at 3:00 at Café Zuni. Snow might slow me down a little."}}]});
      T.cards.demoAdd("assistant", "Your 3:00 is across town and it's snowing.", {cards: [{type: "ask", questions: [{question: "Leave at 2:20 for the 3:00?", header: "Snow",
        options: [{label: "Yes, remind me", description: "A nudge at 2:20"}, {label: "I'll work from home", description: "No reminder"}]}]}]});
      window.dispatchEvent(new Event("protos:inbox"));
    };
    const wait = () => (T.state.ready ? go() : setTimeout(wait, 150));
    wait();
  }
})();
