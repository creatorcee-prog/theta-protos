/* approvals: the card for an action waiting for the user's tap, and Settings > Security > Approvals.
 * - Card {type: "approval", id, tool, preview, state, result}: shown as a compact list, one line per action (one or
 *   many) with a check and a cross dot; tap a line for the code-written preview. The full card below is the fallback
 *   renderer the list replaces. Tapping calls POST /api/approve; the card then says what happened (Done, Discarded,
 *   Didn't go through, Expired). state "auto" is a receipt: done without a tap because the user allows that action.
 * - Settings > Security > Approvals: for each action, ask first or just do it (server/approvals.py).
 * DOM nodes only, never innerHTML. Uses window.Theta (app.js). */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el;
  const NS = "http://www.w3.org/2000/svg";
  // done becomes a dot (web/features/dots.js): a finished action folds into a one-line receipt
  const Dots = () => window.ThetaDots && window.ThetaDots.doneText ? window.ThetaDots : null;
  // POST /api/approve; in demo mode nothing is sent, and the card shows what would happen
  const approve = (c, decision) => T.state.demo ? (T.toast("Demo mode: nothing was sent."), Promise.resolve({state: decision === "deny" ? "denied" : "done"}))
    : T.post("/api/approve", {id: c.id, decision, quiet: true});

  const style = document.createElement("style");
  style.textContent = `
.ap-in { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; font-size: var(--fs-m); line-height: 1.4; min-width: 0; }
.ap-kick { display: flex; align-items: center; gap: 7px; font-size: var(--fs-xs); font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
.ap-kick svg { width: 15px; height: 15px; }
.ap-body { overflow-wrap: anywhere; }
.ap-body p { margin: 0 0 6px; }
.ap-body p:last-child { margin-bottom: 0; }
.ap-body blockquote { margin: 4px 0; padding-left: 10px; border-left: 2px solid #444; color: var(--text-2); }
.ap-btns { display: flex; gap: 8px; }
.ap-btns button { flex: 1; padding: 10px 0; border-radius: var(--r-pill); font-size: var(--fs-m); font-weight: 600; }
.ap-ok { background: #fff; color: #111; }
.ap-no { background: var(--fill-2); color: var(--text); }
.ap-btns button[disabled] { opacity: .5; }
.ap-state { display: flex; align-items: center; gap: 7px; font-size: var(--fs-sm); font-weight: 500; }
.ap-state svg { width: 16px; height: 16px; }
.ap-state.good { color: var(--good); } .ap-state.bad { color: var(--bad-text); } .ap-state.meh { color: var(--muted); }
.ap-res { color: var(--muted); font-size: var(--fs-s); }
/* two or more in one message: a compact list, one line each, with dot buttons */
.apl { padding: 6px 0; min-width: 0; }
.apl-head { display: flex; align-items: center; justify-content: space-between; padding: 8px 16px 6px; font-size: var(--fs-xs); font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
.apl-row { display: flex; align-items: center; gap: 10px; padding: 7px 10px 7px 16px; min-height: 44px; }
.apl-row + .apl-row { border-top: 1px solid var(--fill); }
.apl-txt { flex: 1; min-width: 0; text-align: left; color: var(--text); }
.apl-txt b { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; font-weight: 500; font-size: var(--fs-m); line-height: 1.3; overflow: hidden; white-space: normal; }
.apl-txt small { display: block; color: var(--muted); font-size: var(--fs-xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.apl-dot { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; flex: none; }
.apl-dot svg { width: 16px; height: 16px; }
.apl-dot.yes { background: #fff; color: #111; }
.apl-dot.no { background: var(--fill-2); color: var(--text-2); }
.apl-dot[disabled] { opacity: .45; }
.apl-done { display: grid; place-items: center; width: 34px; height: 34px; flex: none; }
.apl-done svg { width: 17px; height: 17px; }
.apl-done.good { color: var(--good); } .apl-done.bad { color: var(--bad-text); } .apl-done.meh { color: var(--muted); }
.apl-more { padding: 0 16px 10px; font-size: var(--fs-sm); color: var(--text-2); overflow-wrap: anywhere; }
.apl-more p { margin: 0 0 4px; }
.apl-lit { white-space: pre-wrap; }
/* emails, texts and calls, framed inside Theta's bubble so the words are always visible */
blockquote.q { margin: 8px 0; padding: 6px 12px; border-left: 3px solid #444; color: var(--text-2); white-space: pre-wrap; }
.cm.cm-quoted { margin: 10px 0; }
.cm { margin-top: 10px; border: 1px solid var(--fill-2); border-radius: var(--r-l); background: var(--sunk); padding: 11px 12px 12px; font-size: var(--fs-m); line-height: 1.4; text-align: left; }
.cm:first-child { margin-top: 0; }
.cm-head { display: flex; align-items: center; gap: 7px; font-size: var(--fs-xs); font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); margin-bottom: 6px; }
.cm-head svg { width: 15px; height: 15px; }
.cm-pill { margin-left: auto; text-transform: none; letter-spacing: 0; font-weight: 600; font-size: var(--fs-xs); padding: 2px 9px; border-radius: var(--r-pill); background: var(--fill); color: var(--text-2); }
.cm-pill.good { background: rgba(76, 208, 125, .16); color: var(--good); } .cm-pill.bad { background: rgba(255, 138, 128, .15); color: var(--bad-text); }
.cm-pill.wait { background: #fff; color: #111; }
.cm-line { color: var(--text-2); font-size: var(--fs-sm); overflow-wrap: anywhere; }
.cm-line span { color: var(--muted); display: inline-block; min-width: 3.2em; }
.cm-subj { font-weight: 600; font-size: var(--fs-m); margin: 4px 0 6px; overflow-wrap: anywhere; }
.cm-body { white-space: pre-wrap; overflow-wrap: anywhere; color: #eee; border-top: 1px solid var(--fill); padding-top: 8px; }
.cm-body.clamp { display: -webkit-box; -webkit-line-clamp: 9; -webkit-box-orient: vertical; overflow: hidden; }
.cm-more { color: var(--accent); font-size: var(--fs-sm); padding: 6px 0 0; }
.cm-sms { margin-top: 6px; padding: 8px 12px; border-radius: var(--r-l); white-space: pre-wrap; overflow-wrap: anywhere; max-width: 92%; }
.cm-sms.out { background: #0a84ff; color: #fff; margin-left: auto; border-bottom-right-radius: 6px; }
.cm-sms.in { background: var(--fill); color: #fff; border-bottom-left-radius: 6px; }
.cm-acts { display: flex; justify-content: flex-end; gap: 10px; margin-top: 10px; }
.cm-why { color: var(--bad-text); font-size: var(--fs-s); margin-top: 6px; }
.apl-why { color: var(--bad-text); padding-top: 0; font-size: var(--fs-s); }
.apl-all { font-size: var(--fs-s); font-weight: 600; color: var(--accent); letter-spacing: 0; text-transform: none; padding: 4px 0 4px 10px; }
.apl-all[disabled] { opacity: .45; }
.apl.apl-receipts { background: none; padding: 0; overflow: visible; width: auto; }
.apl.apl-receipts .apl-head { display: none; }
.apl.apl-docked-hidden { display: none; }
/* Antigravity-style Approval Bar docked directly on top of the Chat text box */
#ap-dock {
  width: 100%;
  margin: 0 auto 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
#ap-dock[hidden] { display: none; }
.apd-card {
  background: #0e1015;
  border: 1px solid rgba(79, 211, 255, .28);
  border-radius: 16px;
  padding: 11px 14px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, .55);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
}
.apd-info { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 2px; }
.apd-kick { font-size: 10.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--qm-btn, #4fd3ff); }
.apd-title { font-size: 13.5px; font-weight: 550; color: #f5f5f7; line-height: 1.35; overflow-wrap: anywhere; }
.apd-sub { font-size: 12px; color: rgba(255, 255, 255, .54); line-height: 1.35; overflow-wrap: anywhere; }
.apd-btns { display: flex; align-items: center; gap: 7px; flex: none; }
.apd-btn {
  padding: 7px 14px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
  border: 0; cursor: pointer; transition: opacity .14s ease, background .14s ease;
}
.apd-btn.yes { background: var(--qm-btn, #4fd3ff); color: var(--qm-btn-fg, #06080b); }
.apd-btn.no { background: rgba(255, 255, 255, .08); color: rgba(255, 255, 255, .82); }
.apd-btn:hover { opacity: .9; }
.apd-btn[disabled] { opacity: .45; cursor: default; }
`;
  document.head.append(style);

  const icon = d => { const v = document.createElementNS(NS, "svg"); v.setAttribute("viewBox", "0 0 24 24"); v.setAttribute("fill", "none"); v.setAttribute("stroke", "currentColor"); v.setAttribute("stroke-width", "2.2"); v.setAttribute("stroke-linecap", "round"); v.setAttribute("stroke-linejoin", "round"); v.setAttribute("aria-hidden", "true"); for (const p of [].concat(d)) { const n = document.createElementNS(NS, "path"); n.setAttribute("d", p); v.append(n); } return v; };
  const I = {check: () => icon("M5 12.5l4.5 4.5L19 7.5"), x: () => icon("M6 6l12 12M18 6L6 18"), clock: () => icon(["M12 8v4.5l3 2", "M12 3a9 9 0 100 18 9 9 0 000-18z"]), bolt: () => icon("M13 3L5 14h6l-1 7 8-11h-6z")};
  const LABEL = {send_email_draft: "Email", send_text: "Text", call_someone: "Phone call", calendar_invite: "Calendar invite",
    drive_share: "Share", browse_submit: "Website", gmail_trash: "Trash", gmail_unsubscribe: "Unsubscribe",
    calendar_delete: "Delete event", calendar_move: "Move event", drive_trash: "Drive trash"};
  const TOOL_LOGO = {send_email_draft: "gmail", gmail_trash: "gmail", gmail_unsubscribe: "gmail",
    calendar_invite: "calendar", calendar_delete: "calendar", calendar_move: "calendar",
    drive_share: "drive", drive_trash: "drive", call_someone: "phone", send_text: "phone"};
  const STATES = {done: ["good", "check", "Done"], auto: ["good", "bolt", "Done without asking"], denied: ["meh", "x", "Discarded"],
    failed: ["bad", "x", "Didn't go through"], expired: ["meh", "clock", "Expired: ask again if you still want it"],
    handled: ["meh", "clock", "Already handled: someone answered this one"], missing: ["meh", "x", "That request is gone"]};

  function stateLine(state, result) {
    const [cls, ic, text] = STATES[state] || ["meh", "clock", state];
    const n = el("div", "ap-state " + cls); n.append(I[ic](), el("span", null, text));
    const out = [n];
    if (result && state === "failed") out.push(el("div", "ap-res", String(result)));
    return out;
  }

  T.card("approval", (c, m) => {
    const box = el("div", "ap-in");
    box.dataset.ap = "1";
    const kick = el("div", "ap-kick");
    const lid = TOOL_LOGO[c.tool], logo = lid && (window.ThetaLogos || {})[lid];
    if (logo) {
      const badge = el("span");
      badge.style.cssText = "display:inline-grid;place-items:center;width:16px;height:16px;border-radius:4px;background:#fff;flex:none;";
      const s = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path");
      s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", "11"); s.setAttribute("height", "11"); s.setAttribute("aria-hidden", "true");
      p.setAttribute("d", logo[1]); p.setAttribute("fill", "#" + logo[0]);
      s.append(p); badge.append(s); kick.append(badge);
    }
    kick.append(el("span", null, LABEL[c.tool] || "Action"));
    const body = el("div", "ap-body"); body.append(T.md(c.preview || ""));
    box.append(kick, body);
    const key = "ap:" + c.id;
    const local = c.id != null ? T.store(key) : "";
    const state = c.state && c.state !== "pending" ? c.state : (local || "pending");
    if (state !== "pending") { box.append(...stateLine(state, c.result)); return box; }
    const btns = el("div", "ap-btns"), ok = el("button", "ap-ok", "Approve"), no = el("button", "ap-no", "Discard");
    ok.type = no.type = "button";
    ok.setAttribute("aria-label", "Approve: " + (LABEL[c.tool] || "action")); no.setAttribute("aria-label", "Discard: " + (LABEL[c.tool] || "action"));
    const decide = async decision => {
      if (T.state.demo) { T.toast("Demo mode: nothing was sent."); return; }
      ok.disabled = no.disabled = true;
      let st = null, res = null, why = "";
      try {
        res = await T.post("/api/approve", {id: c.id, decision});
        st = (res && res.state) || (decision === "deny" ? "denied" : "done");
      } catch (e) {
        // A settled card is not an error: /api/approve answers 200 with the real state (already denied, expired,
        // missing...). An older server may 409 instead: then say "already handled", never guess the direction.
        // Only a page served across a restart (stale token: 403) or a real fault leaves the buttons live.
        const code = e && e.status, msg = (e && e.message) || "";
        if (code === 409) st = "handled";
        else if (code === 404 && /can't find that request|not find that request/i.test(msg)) st = "missing";
        else { why = human(msg) || "That didn't go through. Try again."; }
      }
      if (st) {
        T.store(key, st);
        c.state = st;  // the object itself: a re-render (new message, agent switch) then shows the settled line too
        const [line] = stateLine(st, res && res.result);
        if (line && btns.isConnected) btns.replaceWith(line);
        // fold the card into its receipt (and offer Undo when the server said it can put it back), as a list row does
        const D = Dots();
        if (D && D.folds(st) && box.isConnected) D.foldCard(box, {text: D.doneText(c, st), undo: D.undoFor(c)});
      } else {
        ok.disabled = no.disabled = false;
        T.toast(why, 3600);
      }
      window.dispatchEvent(new Event("protos:inbox"));
    };
    ok.addEventListener("click", () => decide("approve"));
    no.addEventListener("click", () => decide("deny"));
    btns.append(ok, no); box.append(btns);
    return box;
  });

  // ---------------------------------------------------------------- every approval: a compact list (one line each)
  const plain = s => String(s || "").replace(/\*\*|__|`/g, "").replace(/^>\s?/, "").replace(/\s*<[^>]+@[^>]+>/g, "").trim();
  // a tool's error is written for the model ("Ask the user to..."): show the user the plain part
  function human(text) {
    const t = String(text || "").replace(/^Error:\s*/, "");
    if (/isn't connected|not connected|isn't set up|aren't set up/i.test(t)) {
      const what = (t.match(/^(Google|Gmail|Telnyx|Twilio|Texting|Phone calls|Google Drive)/i) || [])[1] || "That app";
      return `${what} isn't connected yet. Connect it in Apps (in the menu), then try again.`;
    }
    const first = t.split(/(?<=[.!?])\s+/)[0] || "It didn't go through.";
    return first.replace(/\b(the user|they)\b/g, "you").slice(0, 160);
  }
  function summary(c) {
    const lines = String(c.preview || "").split("\n").map(plain).filter(Boolean);
    return [lines[0] || (LABEL[c.tool] || "Action"), lines[1] || ""];
  }
  function stateOf(c) { return c.state && c.state !== "pending" ? c.state : ((c.id != null && T.store("ap:" + c.id)) || "pending"); }

  // ---- Antigravity-style Docked Approval Bar directly above the Chat composer
  const dockedMap = new Map(); // id -> { c, decide, box }
  function ensureDock() {
    let d = document.getElementById("ap-dock");
    if (!d) {
      const wrap = document.querySelector("#chat .composer-wrap");
      const shell = wrap && wrap.querySelector(".composer-shell");
      if (!wrap) return null;
      d = el("div"); d.id = "ap-dock"; d.hidden = true;
      d.setAttribute("role", "region");
      d.setAttribute("aria-label", "Pending approvals");
      if (shell) wrap.insertBefore(d, shell);
      else wrap.prepend(d);
    }
    return d;
  }
  function paintDock() {
    const dock = ensureDock();
    if (!dock) return;
    for (const [id, entry] of [...dockedMap.entries()]) {
      if (stateOf(entry.c) !== "pending") {
        dockedMap.delete(id);
        if (entry.box) entry.box.classList.remove("apl-docked-hidden");
      }
    }
    dock.replaceChildren();
    if (!dockedMap.size) { dock.hidden = true; return; }
    dock.hidden = false;
    for (const entry of dockedMap.values()) {
      const c = entry.c;
      const [title, sub] = summary(c);
      const card = el("div", "apd-card");
      const info = el("div", "apd-info");
      info.append(
        el("div", "apd-kick", "Approval needed"),
        el("div", "apd-title", title)
      );
      if (sub) info.append(el("div", "apd-sub", sub));
      const btns = el("div", "apd-btns");
      const ok = el("button", "apd-btn yes", "Approve"); ok.type = "button";
      const no = el("button", "apd-btn no", "Deny"); no.type = "button";
      ok.addEventListener("click", async () => { ok.disabled = no.disabled = true; await entry.decide(c, "approve"); paintDock(); });
      no.addEventListener("click", async () => { ok.disabled = no.disabled = true; await entry.decide(c, "deny"); paintDock(); });
      btns.append(ok, no);
      card.append(info, btns);
      dock.append(card);
    }
  }

  function listCard(items) {
    const box = el("div", "apl"), head = el("div", "apl-head");
    const waiting = () => items.filter(c => stateOf(c) === "pending");
    // the header says what actually happened: "3 waiting for you", "All set", or "2 didn't go through"
    const headText = () => {
      const w = waiting().length, bad = items.filter(c => stateOf(c) === "failed").length;
      if (w) return w === 1 ? "Waiting for you" : `${w} waiting for you`;
      if (bad) return items.length === 1 ? "Didn't go through" : `${bad} didn't go through`;
      return items.length === 1 && stateOf(items[0]) === "denied" ? "Discarded" : "All set";
    };
    head.append(el("span", null, headText()));
    const all = el("button", "apl-all", "Approve all"); all.type = "button";
    if (waiting().length > 1) head.append(all);
    box.append(head);
    const rowsById = new Map();

    const doneMark = st => { const [cls, ic] = STATES[st] || ["meh", "clock"]; const n = el("span", "apl-done " + cls); n.append(I[ic]()); n.setAttribute("aria-label", (STATES[st] || [0, 0, st])[2]); return n; };
    async function decide(c, decision) {
      const r = rowsById.get(c.id);
      r.btns.forEach(b => { b.disabled = true; });
      try {
        const res = await approve(c, decision);
        if (res && res.undo) c.undo = res.undo;  // what the server can put back (server/undo.py): the receipt's Undo
        const st = (res && res.state) || (decision === "deny" ? "denied" : "done");
        T.store("ap:" + c.id, st); c.state = st;
        const D = Dots();
        if (D && D.folds(st) && r.row.isConnected) { r.more.remove(); r.why.remove(); D.foldInto(r.row, {text: D.doneText(c, st), undo: D.undoFor(c)}); }
        else r.slot.replaceChildren(doneMark(st));
        if (st === "failed") { r.why.textContent = human(res && res.result); r.why.hidden = false; }
      } catch (e) {
        r.btns.forEach(b => { b.disabled = false; });
        T.toast((e && e.message) || "That didn't go through. Try again.", 3600);
      }
      head.firstChild.textContent = headText();
      if (waiting().length < 2) all.remove();
      if (box._allDone) box._allDone();
      paintDock();
      window.dispatchEvent(new Event("protos:inbox"));
    }

    for (const c of items) {
      if (stateOf(c) === "pending" && c.id != null) {
        dockedMap.set(c.id, { c, decide, box });
      }
      const [title, sub] = summary(c), st = stateOf(c);
      const row = el("div", "apl-row"), txt = el("button", "apl-txt"); txt.type = "button";
      txt.append(el("b", null, title)); if (sub) txt.append(el("small", null, sub));
      txt.setAttribute("aria-expanded", "false");
      // details: what the title and detail line don't already say (an email's body, a trash list), quotes unwrapped
      // quoted lines are the literal words being sent (an email body, a text): plain text, never markdown
      const rest = String(c.preview || "").split("\n").filter(l => l.trim()).slice(2);
      const more = el("div", "apl-more"); more.hidden = true;
      for (const l of rest) more.append(/^>/.test(l) ? el("p", "apl-lit", l.replace(/^>\s?/, "")) : T.md(l));
      if (rest.length) txt.addEventListener("click", () => { more.hidden = !more.hidden; txt.setAttribute("aria-expanded", String(!more.hidden)); });
      else txt.removeAttribute("aria-expanded");
      const why = el("div", "apl-more apl-why"); why.hidden = true;
      const slot = el("span"); slot.style.display = "contents";
      const btns = [];
      if (st === "pending" && c.id != null) {
        const yes = el("button", "apl-dot yes"), no = el("button", "apl-dot no");
        yes.type = no.type = "button"; yes.append(I.check()); no.append(I.x());
        yes.setAttribute("aria-label", "Approve: " + title); no.setAttribute("aria-label", "Discard: " + title);
        yes.addEventListener("click", () => decide(c, "approve"));
        no.addEventListener("click", () => decide(c, "deny"));
        slot.append(yes, no); btns.push(yes, no);
      } else slot.append(doneMark(st));
      row.append(txt, slot);
      const D = Dots();
      if (D && D.folds(st)) box.append(D.receipt({text: D.doneText(c, st), undo: D.undoFor(c)}));  // already done: its receipt
      else box.append(row, why, more);
      rowsById.set(c.id, {slot, btns, why, row, more});
    }
    // all of them done: just the receipts, no card around them
    const allDone = () => { const D = Dots(); if (D && items.every(c => D.folds(stateOf(c)))) box.classList.add("apl-receipts"); };
    allDone(); box._allDone = allDone;
    if (waiting().length && waiting().length === items.length) {
      box.classList.add("apl-docked-hidden");
    }
    requestAnimationFrame(paintDock);
    all.addEventListener("click", async () => {
      all.disabled = true;
      for (const c of waiting()) await decide(c, "approve");
    });
    return box;
  }

  // ---------------------------------------------------------------- emails, texts and calls, framed in the bubble
  const ICON = {
    email: () => icon(["M3.5 6.5h17v11h-17z", "M4 7l8 6 8-6"]),
    text: () => icon("M4 5h16v11H9l-4 3.5V16H4z"),
    text_in: () => icon("M4 5h16v11H9l-4 3.5V16H4z"),
    call: () => icon("M6.6 3.5l3 3.2-1.8 2.4a12 12 0 006.1 6.1l2.4-1.8 3.2 3-1.6 2.6C11 20 4 13 4 5.1z"),
    message: () => icon("M4 5h16v11H9l-4 3.5V16H4z"),
  };
  const fmtNum = n => (/^\+1\d{10}$/.test(String(n || "")) ? `+1 ${n.slice(2, 5)}-${n.slice(5, 8)}-${n.slice(8)}` : String(n || ""));
  const KIND = {email: "Email", text: "Text", text_in: "Text", call: "Call", message: "Message"};
  function pill(kind, st) {
    const map = {pending: ["wait", "Waiting for you"], auto: ["good", kind === "call" ? "Calling" : "Sent"],
      done: ["good", kind === "call" ? "Calling" : "Sent"], denied: ["", "Discarded"], failed: ["bad", "Didn't go through"],
      expired: ["", "Expired"], draft: ["", "Draft in Gmail"], in: ["", "Received"],
      mine: ["", "Draft"], quote: ["", "Quoted"]};
    const [cls, text] = map[st] || ["", st];
    return el("span", "cm-pill " + cls, text);
  }
  function frame(c) {
    const cm = c.comm || {}, kind = cm.kind || "email", st = ["in", "mine", "quote"].includes(c.type) ? c.type : (c.type === "comm" ? (c.state || "draft") : stateOf(c));
    const box = el("div", "cm cm-" + kind), head = el("div", "cm-head");
    head.append((ICON[kind] || ICON.email)(), el("span", null, KIND[kind] || "Message"));
    let p = pill(kind, st); head.append(p);
    box.append(head);
    const line = (label, value) => { const d = el("div", "cm-line"); d.append(el("span", null, label), document.createTextNode(value)); return d; };
    if (kind === "email" || kind === "message") {
      if (st === "in") { if (cm.from) box.append(line("From", cm.from)); }
      else if (st === "quote" || (st === "mine" && !cm.to)) {}
      else box.append(line("To", cm.to || ""));
      if (cm.cc) box.append(line("Cc", cm.cc));
      if (cm.subject) box.append(el("div", "cm-subj", cm.subject));
      const body = el("div", "cm-body", cm.body || ""); box.append(body);
      if ((cm.body || "").split("\n").length > 9 || (cm.body || "").length > 520) {
        body.classList.add("clamp");
        const more = el("button", "cm-more", "Show all"); more.type = "button";
        more.addEventListener("click", () => { body.classList.toggle("clamp"); more.textContent = body.classList.contains("clamp") ? "Show all" : "Show less"; });
        box.append(more);
      }
    } else if (kind === "text" || kind === "text_in") {
      const who = (cm.number && cm.number === cm.to ? fmtNum(cm.to) : (cm.to || "")) + (cm.number && cm.number !== cm.to ? " · " + fmtNum(cm.number) : "");
      if (who) box.append(line(kind === "text_in" ? "From" : "To", who));
      box.append(el("div", "cm-sms " + (kind === "text_in" ? "in" : "out"), cm.body || ""));
    } else {
      if (cm.to || cm.number) box.append(line("To", (cm.to || "") + (cm.number && cm.number !== cm.to ? " · " + fmtNum(cm.number) : "")));
      if (cm.body) box.append(el("div", "cm-body", cm.body));
    }
    if (st === "failed" && c.result) box.append(el("div", "cm-why", human(c.result)));
    if (c.type === "approval" && st === "pending" && c.id != null) {
      const acts = el("div", "cm-acts"), yes = el("button", "apl-dot yes"), no = el("button", "apl-dot no");
      yes.type = no.type = "button"; yes.append(I.check()); no.append(I.x());
      yes.setAttribute("aria-label", "Send it"); no.setAttribute("aria-label", "Discard it");
      const go = async decision => {
        yes.disabled = no.disabled = true;
        try {
          const res = await approve(c, decision);
          if (res && res.undo) c.undo = res.undo;
          const s2 = (res && res.state) || (decision === "deny" ? "denied" : "done");
          T.store("ap:" + c.id, s2); c.state = s2;
          const np = pill(kind, s2); p.replaceWith(np); p = np; acts.remove();
          if (s2 === "failed") box.append(el("div", "cm-why", human(res && res.result)));
          const D = Dots(); if (D && D.folds(s2)) D.foldCard(box, {text: D.doneText(c, s2), undo: D.undoFor(c), after: box.closest(".msg")});
        } catch (e) { yes.disabled = no.disabled = false; T.toast(human(e && e.message), 3600); }
        window.dispatchEvent(new Event("protos:inbox"));
      };
      yes.addEventListener("click", () => go("approve")); no.addEventListener("click", () => go("deny"));
      acts.append(yes, no); box.append(acts);
    }
    return box;
  }

  T.card("comm", () => { const n = el("div"); n.dataset.comm = "1"; return n; });

  T.decorate((m, row, bubble) => {
    const meta = m.meta || {}, cards = meta.cards || [];
    if (bubble) {  // a message someone sent, quoted in Theta's reply ("> " lines): a received-message card in place
      const tl = (meta.tools || []).join(" ");
      const kind = /gmail|email/.test(tl) ? "email" : /text|sms/.test(tl) ? "text_in" : "message";
      for (const q of bubble.querySelectorAll("blockquote.q")) {
        // which way it goes: a named sender means it came in; "here's a draft / what I'd send" just before it means it's
        // Theta's own words going out (it was labelled Received); neither, and it's just a quote
        const from = q.dataset.from || "", prev = q.previousElementSibling, lead = prev ? prev.textContent.slice(-200) : "";
        const mine = !from && /\b(draft|I'?d send|I'?ll send|I can send|reply with|here'?s (?:what|a|the|my))\b/i.test(lead);
        const st = from ? "in" : mine ? "mine" : "quote", k = mine && kind === "text_in" ? "text" : kind;
        const f = frame({type: st, comm: {kind: k, from, to: "", body: q.innerText.trim()}});
        f.classList.add("cm-quoted"); q.replaceWith(f);
      }
    }
    const comms = cards.filter(c => c && c.comm && (c.type === "approval" || c.type === "comm"));
    if (meta.comm) comms.unshift({type: "in", comm: meta.comm});
    const rest = cards.filter(c => c && c.type === "approval" && !c.comm);
    const nodes = [...row.querySelectorAll(".card")].filter(n => n.dataset.ap === "1" || n.dataset.comm === "1");
    if (!comms.length && !rest.length) return;
    if (rest.length) { const list = listCard(rest); list.classList.add("card"); (nodes[0] ? nodes[0].before(list) : row.append(list)); }
    nodes.forEach(n => n.remove());
    if (comms.length && bubble && bubble.classList.contains("msg")) {
      if (meta.comm) bubble.replaceChildren();  // an incoming text: the frame is the whole message
      const D = Dots(); let at = bubble;
      for (const c of comms) {
        const f = frame(c), st = c.type === "approval" ? stateOf(c) : "";
        // a draft already sent (or discarded) is its receipt, under the bubble; a tap opens the draft again
        if (D && D.folds(st)) { const w = D.receiptWrap(f, {text: D.doneText(c, st), undo: D.undoFor(c)}); at.after(w); at = w; }
        else bubble.append(f);
      }
    }
  });

  // ---------------------------------------------------------------- Settings > Security > Approvals
  const g = T.settings("Approvals", "security");
  const fine = el("p", "fine set-fine", "Switched on, Theta does it and shows a card of exactly what it did. Emails, texts, calls, invites, sharing and websites still wait for you when a routine starts them or when that turn read an email, a web page or a file, so outside text can never make Theta act alone.");
  let rows = [];
  function render() {
    g.replaceChildren();
    for (const p of rows) {
      const r = el("div", "row-set"), t = el("div", "txt");
      t.append(el("b", null, p.label), el("span", null, p.what + (p.auto ? ". Does it without asking." : ". Asks you first.")));
      const sw = el("label", "switch"), inp = el("input"); inp.type = "checkbox"; inp.setAttribute("switch", ""); inp.checked = !!p.auto;
      inp.setAttribute("aria-label", p.label + ": do it without asking");
      inp.addEventListener("change", async () => {
        try { rows = await T.post("/api/approvals/policy", {tool: p.tool, auto: inp.checked}); render(); }
        catch (e) { inp.checked = !inp.checked; T.toast("Couldn't change that. Try again.", 3000); }
      });
      sw.append(inp, el("i")); r.append(t, sw); g.append(r);
    }
    if (!rows.length) g.append(loaded ? T.empty("i-shield", "Nothing to set yet", T.state.demo ? "On Theta, each kind of action that reaches other people is listed here: ask first, or let Theta just do it."
      : "Once Theta can send email, texts or calls, each one is listed here.") : el("p", "fine", "Loading…"));
    if (!fine.isConnected) g.after(fine);
  }
  let loaded = false;
  async function load() {
    if (T.state.demo) { rows = []; loaded = true; render(); return; }
    try { rows = await T.api("/api/approvals/policy"); } catch (e) {}
    loaded = true; render();
  }
  render();
  const sheet = document.getElementById("settings");
  if (sheet) new MutationObserver(() => { if (!sheet.hidden) load(); }).observe(sheet, {attributes: true, attributeFilter: ["hidden"]});
})();
