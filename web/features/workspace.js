/* workspace: a focused space for one project (job hunt, trip, money) with its own files,
 * instructions and memory, its own threads, and artifacts the model saves as it works.
 * Entry: the Projects sheet gets a "Workspaces" section at its top; tapping one opens this
 * full-screen sheet. The drawer keeps Workspaces active while it is open (see drawer.js currentPage).
 * DOM nodes only, never raw HTML strings with server or model text. Uses window.Theta.
 * API surface (server/workspaces.py, per the shared design contract):
 *   GET/POST /api/workspaces, GET/POST/DELETE /api/workspaces/<id>
 *   GET/POST /api/workspaces/<id>/files, DELETE .../files/<fid>
 *   GET/POST /api/workspaces/<id>/threads, GET .../threads/<tid>
 *   POST .../threads/<tid>/branch {message_id}, POST .../threads/<tid>/rewind {message_id}
 *   POST /api/workspaces/<id>/chat {thread_id, text, effort?} — SSE thought -> tool -> text ->
 *     artifact -> done (plus error). The "done" event may carry "cards" (card dicts), rendered
 *     under the reply with T.renderCard. Stop/steer are POST .../chat/stop and .../chat/steer,
 *     both taking {thread_id} (+ {text} for steer) in the body.
 *   POST /api/workspaces/handoff/accept {packet_id} — the handoff card's move (cards.js R.handoff).
 *   POST /api/workspaces/<id>/compact {thread_id?} — one-tap compaction; gauge is
 *     used_tokens ~= chars//4 over a 100_000-token budget.
 *   GET .../artifacts, GET .../artifacts/<aid>, POST .../artifacts/<aid>/run-background {goal?, ping_chat?}
 *     — the handoff goes through bg_tasks.start, so the result lands in the main Theta chat
 *     + push; there is no client-side background mechanism, and none is invented here. ping_chat
 *     opts the finish into one concise Primary Chat status message with the new artifact version
 *     attached (server/bg_tasks._maybe_ping_chat); it only fires for a workspace artifact that
 *     actually got a new version.
 *   POST .../memory {op: add|remove, fact|index}, POST .../instructions {text}
 * The client only ever sends the compact manifest (filename + 1-line summary); the backend
 * owns prompt injection and never gets full file contents in a chat request. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const el = T.el, svg = T.svg;
  const EFFORTS = ["Fast", "Balanced", "Deep"];
  const BUDGET = 100000;

  const style = document.createElement("style");
  style.textContent = `
/* Workspace: true-black canvas, dark glass over #000, hairlines. All selectors ws- scoped. */
#workspace.sheet.full { background: #000; }
#workspace .sheet-head { padding-top: 10px; }  /* the sheet itself already adds var(--sat) (.sheet.full);
  adding it again here put the header a whole safe-area too low on notched phones (128px at sat=59px) */
.ws-head { display: flex; align-items: center; gap: 5px; width: 100%; min-width: 0; }
/* the = drawer button is 32px here (not the shared 46px .round): at 390px the subtitle
   "theta@home · Balanced ⌄" needs 155px and only had 109px with a 46px = plus the old X */
.ws-head .drawer-btn { width: 32px; height: 32px; }
.ws-head .drawer-btn svg { width: 16px; height: 16px; }
.ws-x { flex: none; width: 32px; height: 32px; border-radius: 50%; border: 1px solid rgba(255,255,255,.12);
  background: rgba(255,255,255,.06); color: var(--text); display: flex; align-items: center; justify-content: center; padding: 0; }
.ws-x svg { width: 16px; height: 16px; }
.ws-titles { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 0; }
.ws-title { border: 0; background: none; color: var(--text); font: inherit; font-size: var(--fs-body); font-weight: 600;
  padding: 2px 4px; margin-left: -4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.ws-sub { border: 0; background: none; color: var(--muted); font: inherit; font-size: var(--fs-sm);
  padding: 0 4px; margin-left: -4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
/* narrow phones (390px): the subtitle "theta@home · Balanced ⌄" needs ~180px at 14px but the
   title column only gets ~153px next to the Context pill — step it down so it never clips */
@media (max-width: 420px) { .ws-sub { font-size: var(--fs-xs); } }
.ws-head .ws-ctxpill { flex: none; }
.ws-ctxpill { display: inline-flex; align-items: center; gap: 6px; border: 1px solid rgba(255,255,255,.1);
  border-radius: 999px; padding: 6px 9px; background: rgba(255,255,255,.06); color: var(--text);
  font: inherit; font-size: var(--fs-sm); font-weight: 600; white-space: nowrap;
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.ws-ctxpill svg { width: 15px; height: 15px; }
.ws-more { flex: none; width: 32px; height: 32px; border-radius: 50%; border: 0; background: rgba(255,255,255,.06);
  color: var(--text); display: flex; align-items: center; justify-content: center; padding: 0; }
.ws-more svg { width: 18px; height: 18px; }
.ws-feed { display: flex; flex-direction: column; gap: 14px; padding: 10px 0 24px; max-width: 680px; margin: 0 auto;
  scroll-padding-top: 12px; }
#workspace .sheet-body { padding-top: 6px; scroll-padding-top: 12px; background: #000;
  /* assistant replies sit nearer the left border: the sheet body's 16px side padding + the
     feed's 4px put the reply text ~20px in; 8px here + 0 in the feed leaves a readable 8px */
  padding-left: calc(var(--sal) + 8px); padding-right: calc(var(--sar) + 12px); }
/* the empty-state hero ("Start the thread"): collapses with a cross-fade once the first message
   is sent (see send()), instead of vanishing instantly */
.ws-hero { overflow: hidden; transition: opacity .35s ease, height .35s ease; }
.ws-hero.ws-hero-hide { opacity: 0; }
.ws-note { color: var(--muted); font-size: var(--fs-sm); text-align: center; padding: 8px 16px; }
.ws-msg-u { align-self: flex-end; max-width: 85%; background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.08);
  border-radius: 18px 18px 6px 18px; padding: 10px 13px; font-size: var(--fs-body); line-height: 1.45; overflow-wrap: anywhere; }
.ws-msg-a { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.ws-reply { font-size: var(--fs-body); line-height: 1.5; overflow-wrap: anywhere; }
.ws-reply p { margin: 0 0 8px; } .ws-reply p:last-child { margin-bottom: 0; }
.ws-rowacts { display: flex; gap: 14px; }
/* one "···" per reply opens the action menu (Copy / Branch / Rewind / Save as Artifact); the bare Branch/Rewind
   text buttons are gone. No Like/Dislike here: workspace messages share no feedback store with
   main chat and their integer ids can collide with main-chat message ids, so /api/feedback
   cannot take them. */
.ws-rowacts .ws-menu-btn { border: 0; background: none; color: var(--muted); font: inherit; font-size: 18px;
  letter-spacing: 2px; padding: 2px 6px; line-height: 1; }
/* chain of thought: borderless, indented, faint left hairline ONLY while expanded; a collapsed
   row has no hairline */
.ws-cot { margin-left: 2px; border-left: 1px solid transparent; padding-left: 12px; }
.ws-cot.ws-open { border-left-color: rgba(255,255,255,.12); }
.ws-cot-head { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: none; color: var(--text-2);
  font: inherit; font-size: var(--fs-sm); padding: 4px 0; text-align: left; }
.ws-cot-head .ws-status { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ws-cot-head .ws-chev { color: var(--muted); flex: none; }
.ws-cot-body { display: flex; flex-direction: column; gap: 5px; padding: 4px 0 2px; }
.ws-thought { color: var(--muted); font-size: var(--fs-sm); line-height: 1.45; }
.ws-tool { display: flex; align-items: center; gap: 7px; color: var(--text-2); font-size: var(--fs-sm); }
.ws-tool svg { width: 14px; height: 14px; flex: none; color: var(--muted); }
.ws-tool code { font: inherit; color: var(--muted); overflow-wrap: anywhere; }
.ws-steer-note { color: var(--muted); font-size: var(--fs-sm); font-style: italic; }
/* the working indicator: three small blue-cyan dots in a shallow arch — the middle dot sits
   raised above the outer two, pulsing in a staggered wave with a cyan glow. There is no such
   animation in the repo's Calendar code (its loading state is "Loading…" text and .cal-dots are
   static event-color dots); the arch comes from the Oct 25 recording frames, rendered in
   Theta's existing blue-cyan glow style. It animates while a turn is live and sits calm
   (.ws-calm: frozen, dimmed) on a finished or collapsed row — never removed (see syncCotHead). */
.ws-dots { display: inline-flex; gap: 4px; flex: none; align-items: flex-end; height: 10px; }
.ws-dots i { width: 5px; height: 5px; border-radius: 50%; background: #6ee7ff; box-shadow: 0 0 6px rgba(110,231,255,.8);
  --dy: 0px; animation: wsArch 1.1s ease-in-out infinite; }
.ws-dots i:nth-child(2) { --dy: -3px; animation-delay: .18s; } .ws-dots i:nth-child(3) { animation-delay: .36s; }
@keyframes wsArch { 0%, 100% { opacity: .35; transform: translateY(var(--dy)) scale(.8); }
  50% { opacity: 1; transform: translateY(calc(var(--dy) - 2px)) scale(1.15); } }
/* calm dots: the same shallow arch, frozen and dimmed, left of a finished/collapsed
   "Thought for Ns" row — the indicator stays visible so the row keeps its shape */
.ws-dots.ws-calm i { animation: none; opacity: .45; transform: translateY(var(--dy)); }
@media (prefers-reduced-motion: reduce) { .ws-dots i { animation: none; opacity: .8; transform: translateY(var(--dy)); } }
/* artifact card: dark glass, file icon + title + version badge + expand arrow */
.ws-art { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 16px;
  padding: 12px 14px; display: flex; flex-direction: column; gap: 8px;
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.ws-art-head { display: flex; align-items: center; gap: 8px; }
.ws-art-head svg { width: 17px; height: 17px; flex: none; color: var(--muted); }
.ws-art-head b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-body); }
.ws-ver { flex: none; font-size: var(--fs-2xs); font-weight: 700; color: var(--text-2); background: rgba(255,255,255,.08);
  border-radius: 999px; padding: 3px 8px; }
.ws-art-head .ws-open { border: 0; background: none; color: var(--muted); font-size: 16px; padding: 2px 4px; }
.ws-art-snip { color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.ws-art-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.ws-art-tags span { font-size: var(--fs-2xs); color: var(--muted); background: rgba(255,255,255,.05);
  border: 1px solid rgba(255,255,255,.07); border-radius: 999px; padding: 3px 8px; }
.ws-art-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.ws-pill { border: 1px solid rgba(255,255,255,.1); border-radius: 999px; padding: 8px 13px;
  background: rgba(255,255,255,.06); color: var(--text); font: inherit; font-size: var(--fs-sm); font-weight: 600; }
.ws-pill:disabled { opacity: .5; }
/* composer: glass bar pinned in the sheet foot */
#workspace .sheet-foot { background: linear-gradient(rgba(0,0,0,0), #000 45%); }
.ws-composer { display: flex; align-items: flex-end; gap: 8px; max-width: 680px; margin: 0 auto; }
.ws-composer textarea { flex: 1; min-width: 0; border: 1px solid rgba(255,255,255,.1); border-radius: 20px;
  background: rgba(255,255,255,.06); color: var(--text); font: inherit; font-size: var(--fs-body);
  padding: 10px 14px; resize: none; max-height: 140px; line-height: 1.4; }
.ws-composer textarea::placeholder { color: var(--muted); }
.ws-send { flex: none; width: 38px; height: 38px; border-radius: 50%; border: 0;
  /* empty box: dim dark glass; text present (.ws-has-text): white button, black arrow */
  background: rgba(255,255,255,.12); color: var(--text); display: flex; align-items: center; justify-content: center; padding: 0; }
.ws-send svg { width: 17px; height: 17px; }
.ws-send.ws-has-text { background: #fff; color: #000000; }
.ws-send.ws-stop { background: rgba(255,255,255,.12); color: var(--text); }
/* "+" attach button on the left of the composer: files land in the workspace (see attachWorkspaceFile) */
.ws-attach { flex: none; width: 38px; height: 38px; border-radius: 50%; border: 1px solid rgba(255,255,255,.1);
  background: rgba(255,255,255,.06); color: var(--text); display: flex; align-items: center; justify-content: center; padding: 0; }
.ws-attach svg { width: 18px; height: 18px; }
/* medium-detent bottom sheets (Context, switcher): half-height, expandable, drag handle — never a void */
.ws-detent { position: fixed; left: 0; right: 0; bottom: 0; z-index: 60; height: auto; max-height: 62vh;
  display: flex; flex-direction: column; border-radius: 28px 28px 0 0; border-top: 1px solid rgba(255,255,255,.08);
  background: rgba(28,28,30,.94); box-shadow: 0 -12px 40px rgba(0,0,0,.5);
  -webkit-backdrop-filter: blur(18px) saturate(1.4); backdrop-filter: blur(18px) saturate(1.4); }
.ws-detent .grab { flex: none; width: 40px; height: 5px; border-radius: 999px; background: rgba(255,255,255,.28); margin: 10px auto 2px; }
.ws-detent-head { flex: none; display: flex; align-items: center; gap: 10px; padding: 6px 16px 10px; }
.ws-detent-head b { flex: 1; min-width: 0; font-size: var(--fs-body); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ws-gauge { flex: none; border: 1px solid rgba(255,255,255,.1); border-radius: 999px; padding: 7px 11px;
  background: rgba(255,255,255,.06); color: var(--text); font: inherit; font-size: var(--fs-sm); font-weight: 600; white-space: nowrap; }
.ws-detent-body { flex: 1; min-height: 0; overflow-y: auto; padding: 2px 16px calc(var(--sab) + 20px); }
.ws-seg { flex: none; display: flex; gap: 4px; padding: 0 16px 10px; }
.ws-seg button { flex: 1; border: 0; border-radius: 999px; padding: 8px 4px; background: rgba(255,255,255,.05);
  color: var(--text-2); font: inherit; font-size: var(--fs-sm); font-weight: 600; }
.ws-seg button.on { background: rgba(255,255,255,.14); color: var(--text); }
.ws-file { display: flex; align-items: center; gap: 10px; padding: 11px 2px; border-bottom: 1px solid rgba(255,255,255,.06); }
.ws-file .ws-fgrow { flex: 1; min-width: 0; }
.ws-file b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-body); font-weight: 500; }
.ws-file small { display: block; color: var(--muted); font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ws-file .ws-del, .ws-mem .ws-del { flex: none; border: 0; background: none; color: var(--muted); font-size: 18px; padding: 4px 6px; }
.ws-add { display: flex; flex-direction: column; gap: 8px; padding: 14px 0 6px; }
.ws-add input, .ws-add textarea, .ws-mem input, .ws-sw input { border: 1px solid rgba(255,255,255,.1); border-radius: 12px;
  background: rgba(255,255,255,.05); color: var(--text); font: inherit; font-size: var(--fs-body); padding: 10px 12px; width: 100%; box-sizing: border-box; }
.ws-add textarea, .ws-instr textarea { min-height: 90px; resize: vertical; }
.ws-instr textarea { border: 1px solid rgba(255,255,255,.1); border-radius: 12px; background: rgba(255,255,255,.05);
  color: var(--text); font: inherit; font-size: var(--fs-body); padding: 10px 12px; width: 100%; box-sizing: border-box; min-height: 140px; }
.ws-mem { display: flex; align-items: center; gap: 8px; padding: 10px 2px; border-bottom: 1px solid rgba(255,255,255,.06); }
.ws-mem span { flex: 1; min-width: 0; font-size: var(--fs-body); }
.ws-memrow { display: flex; gap: 8px; padding: 12px 0 4px; }
.ws-memrow input { flex: 1; min-width: 0; }
.ws-sw-row { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; background: none; color: var(--text);
  font: inherit; text-align: left; padding: 12px 2px; border-bottom: 1px solid rgba(255,255,255,.06); }
.ws-sw-row b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.ws-sw-row small { color: var(--muted); font-size: var(--fs-sm); flex: none; }
/* switcher workspace rows: 2-line iOS layout — name + checkmark on line 1, muted
   "files · artifacts · last active" on line 2, compact "···" for Rename / Delete */
.ws-sw-rowwrap { display: flex; align-items: center; gap: 2px; border-bottom: 1px solid rgba(255,255,255,.06); }
.ws-sw-main { flex: 1; min-width: 0; border: 0; background: none; color: var(--text); font: inherit;
  text-align: left; padding: 12px 2px; }
.ws-sw-line1 { display: flex; align-items: center; gap: 8px; }
.ws-sw-line1 b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.ws-sw-check { flex: none; color: var(--accent, #0a84ff); font-weight: 700; font-size: var(--fs-body); }
.ws-sw-meta { display: block; color: var(--muted); font-size: var(--fs-sm); overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; padding-top: 2px; }
.ws-sw-more { flex: none; width: 34px; height: 34px; border-radius: 50%; border: 0; background: none;
  color: var(--muted); font-size: 18px; letter-spacing: 1px; padding: 0; display: flex; align-items: center; justify-content: center; }
.ws-sw h3 { margin: 14px 0 2px; font-size: var(--fs-xs); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
/* Projects hub rows: clean iOS-native #000000 list; the whole row opens the workspace */
.ws-hub-list { display: flex; flex-direction: column; gap: 10px; }
.ws-hub .pj-card { background: #000000; border: 1px solid rgba(255,255,255,.1); cursor: pointer; }
.ws-hub-row { display: flex; align-items: center; gap: 10px; }
.ws-hub-row .pj-grow { flex: 1; min-width: 0; }
.ws-hub-chev { flex: none; color: var(--muted); font-size: 20px; }
.ws-pop { position: absolute; z-index: 70; min-width: 180px; max-width: 260px; border-radius: 14px; padding: 6px;
  background: rgba(44,44,46,.97); border: 1px solid rgba(255,255,255,.1); box-shadow: 0 12px 32px rgba(0,0,0,.5); }
.ws-pop button { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: none; color: var(--text);
  font: inherit; font-size: var(--fs-body); text-align: left; padding: 10px 12px; border-radius: 9px; }
.ws-pop button.on { color: var(--accent, #0a84ff); }
/* artifact sheet */
#ws-artifact .sheet-body { background: #000; }
.ws-avers { display: flex; gap: 6px; flex-wrap: wrap; padding: 4px 0 12px; }
.ws-avers button { border: 1px solid rgba(255,255,255,.1); border-radius: 999px; padding: 7px 12px;
  background: rgba(255,255,255,.05); color: var(--text); font: inherit; font-size: var(--fs-sm); font-weight: 600; }
.ws-avers button.on { background: rgba(255,255,255,.15); }
.ws-acontent { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: var(--fs-body); line-height: 1.55;
  background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-radius: 14px; padding: 14px; margin: 0 0 12px; }
.ws-arevise { display: flex; gap: 8px; padding: 4px 0 12px; }
.ws-arevise input { flex: 1; min-width: 0; border: 1px solid rgba(255,255,255,.1); border-radius: 12px;
  background: rgba(255,255,255,.05); color: var(--text); font: inherit; font-size: var(--fs-body); padding: 10px 12px; }
.ws-aactions { display: flex; gap: 8px; flex-wrap: wrap; padding-bottom: 20px; }
`;
  document.head.append(style);

  // ---- state ---------------------------------------------------------------
  const S = {
    ws: null, thread: null, threads: [], files: [], artifacts: [],
    effort: "Balanced", running: null, // {abort, threadId, cot, replyEl, text}
    pendingSteer: [], devDetails: false, gauge: null,
  };
  const DEMO = {
    ws: {id: "demo", name: "Job hunt", instructions: "Keep cover letters under 250 words. Prefer plain, direct language.",
      memory: ["Prefers concise cover letters", "Target roles: product design"], default_effort: "Balanced"},
    files: [{id: 1, name: "Resume.pdf", size: 48210, summary: "Product designer, 6 years, B2B SaaS."},
      {id: 2, name: "Acme job post.md", size: 3210, summary: "Senior product designer, remote, $140–170k."}],
    threads: [{id: "demo-t1", title: "Cover letter for Acme"}],
    artifacts: [{id: 1, workspace_id: "demo", thread_id: "demo-t1", title: "Cover Letter", version: 1, kind: "text",
      content: "Dear Acme hiring team,\n\nI am applying for the Senior Product Designer role. For six years I have shipped B2B SaaS products end to end, from discovery to polished UI.\n\nI would love to bring that to Acme.\n\nBest,\nCaleb", source_files: ["Resume.pdf", "Acme job post.md"]},
      {id: 2, workspace_id: "demo", thread_id: "demo-t1", title: "Landing Page Draft", version: 1, kind: "html",
        content: "<!doctype html>\n<html><head><style>body{font-family:system-ui,sans-serif;text-align:center;padding:40px}button{font-size:18px;padding:10px 20px;border-radius:999px;border:0;background:#0a84ff;color:#fff}</style></head>\n<body><h1>Hello, Acme</h1><p>Tap the button — the counter is live JavaScript.</p><button onclick=\"document.getElementById('n').textContent=+document.getElementById('n').textContent+1\">Tap me</button><p>Taps: <b id=\"n\">0</b></p></body></html>",
        source_files: []},
      {id: 3, workspace_id: "demo", thread_id: "demo-t1", title: "Pricing Comparison", version: 1, kind: "table",
        content: "| Plan | Price | Seats |\n|---|---|---|\n| Starter | $0 | 1 |\n| Team | $12 | 5 |\n| Business | $29 | Unlimited |",
        source_files: []},
      {id: 4, workspace_id: "demo", thread_id: "demo-t1", title: "Debounce Helper", version: 1, kind: "code", language: "javascript",
        content: "// Run fn only after calls stop for `wait` ms.\nfunction debounce(fn, wait) {\n  let timer = null;\n  return function (...args) {\n    clearTimeout(timer);\n    timer = setTimeout(() => fn.apply(this, args), wait);\n  };\n}\n\nconst save = debounce(() => console.log('saved'), 300);",
        source_files: []},
      {id: 5, workspace_id: "demo", thread_id: "demo-t1", title: "Launch Report", version: 1, kind: "markdown",
        content: "# Launch Report\n\nThe beta is live. Signups beat the plan in week one.\n\n| Week | Signups | Churn |\n|---|---:|---:|\n| 1 | 120 | 2% |\n| 2 | 210 | 1% |\n\n```js\nconst total = [120, 210].reduce((a, b) => a + b, 0);\nconsole.log('total signups:', total);\n```\n\n- Keep the onboarding flow as-is\n- Next: invite-only pricing page",
        source_files: []}],
  };

  const fmtSize = n => {
    n = Number(n) || 0;
    if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
    if (n >= 1024) return (n / 1024).toFixed(0) + " KB";
    return n + " B";
  };
  const fmtSecs = ms => Math.max(1, Math.round((ms || 0) / 1000));
  const dots = calm => { const d = el("span", "ws-dots" + (calm ? " ws-calm" : "")); d.setAttribute("aria-hidden", "true");
    d.append(el("i"), el("i"), el("i")); return d; };
  const layersIcon = () => {
    const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    for (const y of [5, 10, 15]) { const p = document.createElementNS(NS, "path");
      p.setAttribute("d", `M12 ${y}l8 3-8 3-8-3z`); p.setAttribute("fill", "none");
      p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "1.6");
      p.setAttribute("stroke-linejoin", "round"); s.append(p); }
    return s;
  };

  // ---- API (never called in demo mode) --------------------------------------
  const api = (p, init) => T.api(p, init);
  const post = (p, body) => T.post(p, body);

  // Small SSE reader (app.js readSSE is internal, not exported): fetch + TextDecoder,
  // parse `event:` / `data:` frames. Calls onEvent(ev, data) per frame.
  async function readSSE(resp, onEvent, signal) {
    const reader = resp.body.getReader(), dec = new TextDecoder();
    let buf = "";
    const handle = frame => {
      let ev = "message"; const data = [];
      for (const line of frame.split(/\r?\n/)) {
        if (!line || line[0] === ":") continue;
        const c = line.indexOf(":"), f = c < 0 ? line : line.slice(0, c);
        let v = c < 0 ? "" : line.slice(c + 1); if (v[0] === " ") v = v.slice(1);
        if (f === "event") ev = v; else if (f === "data") data.push(v);
      }
      if (!data.length) return;
      let d = data.join("\n"); try { d = JSON.parse(d); } catch (e) {}
      onEvent(ev, d);
    };
    try {
      for (;;) {
        if (signal && signal.aborted) throw new DOMException("aborted", "AbortError");
        const {value, done} = await reader.read();
        if (done) break;
        buf += dec.decode(value, {stream: true});
        let m;
        while ((m = /\r?\n\r?\n/.exec(buf))) { const frame = buf.slice(0, m.index); buf = buf.slice(m.index + m[0].length); handle(frame); }
      }
      buf += dec.decode();
      if (buf.trim()) handle(buf);
    } finally { try { reader.releaseLock(); } catch (e) {} }
  }

  async function loadWorkspace(id) {
    if (T.state.demo) {
      S.ws = DEMO.ws; S.files = DEMO.files.slice(); S.threads = DEMO.threads.slice();
      S.artifacts = DEMO.artifacts.slice(); S.gauge = {pct: 22, label: "22% used · Compact", used_tokens: 22000, budget: BUDGET};
      S.thread = S.threads[0]; return;
    }
    const j = await api("/api/workspaces/" + encodeURIComponent(id));
    S.ws = j.workspace; S.files = j.workspace.files || []; S.threads = j.workspace.threads || [];
    S.artifacts = j.workspace.artifacts || [];
    S.effort = S.ws.default_effort && EFFORTS.includes(S.ws.default_effort) ? S.ws.default_effort : "Balanced";
    S.thread = S.threads[0] || null;
  }
  async function loadThread(tid) {
    if (T.state.demo) { S.thread = S.threads.find(t => t.id === tid) || S.threads[0]; return demoMessages(); }
    const j = await api(`/api/workspaces/${encodeURIComponent(S.ws.id)}/threads/${encodeURIComponent(tid)}`);
    S.thread = j.thread; S.gauge = j.thread.gauge || S.gauge;
    S.artifacts = j.thread.artifacts || S.artifacts;
    return j.thread.messages || [];
  }
  function demoMessages() {
    return [
      {id: 1, role: "user", content: "Draft a cover letter for the Acme role using my resume.", thoughts: [], tools: [], duration_ms: 0},
      {id: 2, role: "assistant", content: DEMO.artifacts[0].content,
        thoughts: ["Reading Resume.pdf…", "Reading Acme job post.md…", "Drafting a short cover letter…"],
        tools: ["workspace_read_file", "workspace_read_file", "workspace_save_artifact"], duration_ms: 6000},
    ];
  }

  // ---- screen: compact header, transcript, composer -------------------------
  const sh = T.sheet("workspace", "Workspace", () => refresh());
  sh.foot.hidden = false;
  const head = sh.root.querySelector(".sheet-head");
  const feed = el("div", "ws-feed");
  sh.body.replaceChildren(feed);

  // compact header (replaces the sheet's default head): = drawer button + "Workspace ⌄" title with
  // "theta@home · Balanced ⌄" subtitle + ••• menu + Context (N) pill. No X close button: the
  // restyled sheets in this shell close via the back gesture / Escape (dialogs.js pops the
  // sheet's history entry) or the ••• menu's Close workspace item — and the X's 32px plus a
  // 46px = is what the subtitle needed at 390px to stop clipping (it needs 155px, had 109px).
  // the unified top bar's = drawer button (drawer.js loads before workspace.js, so T.drawerButton
  // exists; fallback opens the drawer directly). 32px here, not the shared 46px .round, so the
  // subtitle still fits (see .ws-head .drawer-btn below).
  const drawerBtn = (() => {
    if (T.drawerButton) { try { const b = T.drawerButton(); if (b) return b; } catch (e) {} }
    const b = el("button", "ws-x"); b.type = "button"; b.setAttribute("aria-label", "Menu");
    b.append(document.createTextNode("=")); b.addEventListener("click", () => T.drawer ? T.drawer.open() : T.close());
    return b;
  })();
  const titleBtn = el("button", "ws-title", "Workspace ⌄"); titleBtn.type = "button";
  // the Workspaces page is the one list of workspaces (Dec 2 review): the title opens it instead of a second list here
  titleBtn.addEventListener("click", () => { T.close(); setTimeout(() => T.open("projects"), 350); });
  const subBtn = el("button", "ws-sub", "theta@home · Balanced ⌄"); subBtn.type = "button";
  subBtn.addEventListener("click", e => openEffortMenu(e.currentTarget));
  const titles = el("div", "ws-titles"); titles.append(titleBtn, subBtn);
  const ctxPill = el("button", "ws-ctxpill"); ctxPill.type = "button";
  ctxPill.append(layersIcon(), el("span", null, "Context"));
  ctxPill.addEventListener("click", () => openContext());
  const moreBtn = el("button", "ws-more"); moreBtn.type = "button"; moreBtn.setAttribute("aria-label", "Workspace options");
  moreBtn.append(svg("i-more")); moreBtn.addEventListener("click", e => openWsMenu(e.currentTarget));
  const headWrap = el("div", "ws-head"); headWrap.append(drawerBtn, titles, ctxPill, moreBtn);
  head.replaceChildren(headWrap);

  // composer in the sheet foot
  const box = el("textarea"); box.rows = 1; box.placeholder = "Message theta@home…";
  box.setAttribute("aria-label", "Message theta@home");
  box.addEventListener("input", () => { box.style.height = "auto"; box.style.height = Math.min(140, box.scrollHeight) + "px";
    sendBtn.classList.toggle("ws-has-text", box.value.trim().length > 0); });
  box.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submitComposer(); }
  });
  const sendBtn = el("button", "ws-send"); sendBtn.type = "button"; sendBtn.setAttribute("aria-label", "Send");
  sendBtn.append(svg("i-up"));
  sendBtn.addEventListener("click", () => { if (S.running) stopTurn(); else submitComposer(); });
  // "+" on the left: files/images land in the workspace via the same add-file path the Context
  // sheet Files tab uses (POST /api/workspaces/<ws>/files; non-text goes through the chat
  // attach upload /api/files first and is stored as a workspace link file, exactly as the
  // Files tab stores links).
  const attachInp = el("input"); attachInp.type = "file"; attachInp.hidden = true;
  attachInp.setAttribute("aria-label", "Attach a file to this workspace");
  const attachBtn = el("button", "ws-attach"); attachBtn.type = "button"; attachBtn.setAttribute("aria-label", "Attach a file");
  attachBtn.append(svg("i-plus"));
  attachBtn.addEventListener("click", () => attachInp.click());
  attachInp.addEventListener("change", () => {
    const files = [...attachInp.files]; attachInp.value = "";
    for (const f of files) attachWorkspaceFile(f);
  });
  const composer = el("div", "ws-composer"); composer.append(attachBtn, box, sendBtn, attachInp);
  sh.foot.replaceChildren(composer);

  const WS_FILE_CAP = 200 * 1024; // the Files tab's server cap for pasted text content
  const isWsTextFile = f => (f.type || "").startsWith("text/")
    || /\.(md|txt|json|csv|js|ts|py|html|css|xml|yml|yaml)$/i.test(f.name || "");
  async function attachWorkspaceFile(f) {
    if (!S.ws) return;
    if (T.state.demo) {
      if (isWsTextFile(f)) {
        const text = await f.text().catch(() => "");
        S.files.push({id: Date.now(), name: f.name, size: text.length,
          summary: text.split("\n").find(l => l.trim()) || "(no summary)", url: null});
      } else {
        S.files.push({id: Date.now(), name: f.name, size: f.size, summary: "Attached file.", url: null});
      }
      updateHeader(); T.toast("Demo mode: attached locally only."); return;
    }
    try {
      let j;
      if (isWsTextFile(f)) {
        if (f.size > WS_FILE_CAP) { T.toast("That file is over the 200 KB workspace cap."); return; }
        j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/files`, {name: f.name, content: await f.text()});
      } else {
        // chat attach flow: upload the bytes, then store the result as a workspace link file
        const r = await T.http("/api/files", {method: "POST",
          headers: {"content-type": f.type || "application/octet-stream", "x-file-name": encodeURIComponent(f.name)}, body: f});
        const up = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(up.error || "upload failed");
        j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/files`, {name: f.name, url: "/api/files/" + up.id});
      }
      if (j.file) S.files.push(j.file);
      updateHeader(); T.toast("Added to Workspace Context.");
    } catch (e) { T.toast("Couldn't attach that file."); }
  }

  // The workspace's own agent (server/workspaces.py agent_id): Theta unless the user picked another in the header.
  const who = () => (S.ws && S.ws.agent_address) || "theta@home";
  function setRunningUI(on) {
    box.placeholder = on ? `Steer ${who()}…` : `Message ${who()}…`;
    sendBtn.classList.toggle("ws-stop", !!on);
    sendBtn.setAttribute("aria-label", on ? "Stop" : "Send");
    sendBtn.replaceChildren(svg(on ? "i-stop" : "i-up"));
  }
  function updateHeader() {
    titleBtn.textContent = (S.ws ? S.ws.name : "Workspace") + " ⌄";
    subBtn.textContent = who() + " · " + S.effort + " ⌄";
    if (!sendBtn.classList.contains("ws-stop")) { box.placeholder = `Message ${who()}…`; box.setAttribute("aria-label", `Message ${who()}`); }
    // compact pill: just the stacked-layers icon + "0" with no files, "Context (N)" with files —
    // the full "Context (0)" never fits next to "theta@home · Balanced" at 390px
    ctxPill.querySelector("span").textContent = S.files.length ? "Context (" + S.files.length + ")" : "0";
  }
  function scrollFeed() { requestAnimationFrame(() => { sh.body.scrollTop = sh.body.scrollHeight; }); }

  // Small popover menus. opts.align "left" left-anchors the popover to the anchor's left edge
  // (the message "···" menu: the button sits at the message's left edge, so a right-anchored
  // popover ran 140px off the left of a 390px viewport) and clamps it to the viewport with a
  // 16px horizontal safe margin; the default right anchor (header menus) is unchanged, except
  // a right-anchored popover is also kept from running off the left edge on narrow screens.
  // The top is clamped the same way so a low anchor opens upward instead of off-screen.
  let pop = null;
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  function openPop(anchor, items, opts) {
    opts = opts || {};
    closePop();
    pop = el("div", "ws-pop");
    for (const it of items) {
      const b = el("button", it.on ? "on" : null, it.label); b.type = "button";
      if (it.check) b.prepend(document.createTextNode("✓ "));
      b.addEventListener("click", () => { closePop(); it.fn(); });
      pop.append(b);
    }
    sh.root.append(pop);
    const r = anchor.getBoundingClientRect(), root = sh.root.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    if (opts.align === "left") {
      pop.style.left = Math.max(16, Math.min(r.left - root.left, root.width - pw - 16)) + "px";
    } else {
      pop.style.right = Math.max(8, root.right - r.right) + "px";
      // a right-anchored popover wider than the space left of its anchor would still run off
      // the left edge — fall back to a left-anchored 8px position instead
      if (root.width - Math.max(8, root.right - r.right) - pw < 8) { pop.style.right = ""; pop.style.left = "8px"; }
    }
    pop.style.top = Math.max(8, Math.min(r.bottom - root.top + 6, root.height - ph - 8)) + "px";
    setTimeout(() => document.addEventListener("pointerdown", outside, {once: true}), 0);
    function outside(e) { if (pop && !pop.contains(e.target)) closePop(); else if (pop) setTimeout(() => document.addEventListener("pointerdown", outside, {once: true}), 0); }
  }
  // One menu for who answers and how hard: the agents first (the one picked runs every thread in this workspace),
  // then the effort levels.
  function openEffortMenu(anchor) {
    const list = (T.agents && T.agents.list && T.agents.list()) || [];
    const cur = (S.ws && S.ws.agent_id) || "theta";
    const ag = (list.length ? list : [{id: "theta", name: "Theta"}]).map(a => ({label: a.name, check: a.id === cur, on: a.id === cur,
      fn: () => setAgent(a)}));
    openPop(anchor, ag.concat(EFFORTS.map(e => ({label: e, check: e === S.effort, on: e === S.effort,
      fn: () => { S.effort = e; updateHeader(); }}))));
  }
  async function setAgent(a) {
    if (!S.ws || a.id === S.ws.agent_id) return;
    if (T.state.demo) { T.toast("Demo mode: changing the agent is off."); return; }
    try {
      const j = await post("/api/workspaces/" + encodeURIComponent(S.ws.id), {agent_id: a.id});
      if (j.workspace) { Object.assign(S.ws, {agent_id: j.workspace.agent_id, agent_name: j.workspace.agent_name,
                                               agent_address: j.workspace.agent_address}); updateHeader(); }
      T.toast(`${a.name} runs this workspace now.`);
    } catch (e) { T.toast("Couldn't change the agent."); }
  }
  function openWsMenu(anchor) {
    openPop(anchor, [
      {label: "New thread", fn: () => newThread()},
      {label: "Developer details: " + (S.devDetails ? "on" : "off"), fn: () => { S.devDetails = !S.devDetails; refresh(); }},
      {label: "Rename workspace…", fn: () => renameWorkspace()},
      {label: "Delete workspace", fn: () => deleteWorkspace()},
      {label: "Close workspace", fn: () => T.close()},
    ]);
  }
  async function renameWorkspace() { if (S.ws) await renameWorkspaceById(S.ws); }
  // Rename any workspace (the header menu renames the open one; a switcher row renames that
  // row). POST /api/workspaces/<id> {name} and DELETE /api/workspaces/<id> both exist
  // (server/workspaces.py route()); the prompt row goes in the switcher body when it is open,
  // otherwise in the feed, as before.
  async function renameWorkspaceById(w) {
    if (!w) return;
    if (T.state.demo) { T.toast("Demo mode: renaming is off."); return; }
    const parent = (swSheet && swSheet.querySelector(".ws-detent-body")) || feed;
    try {
      const j = await post("/api/workspaces/" + encodeURIComponent(w.id), {name: await askName(w.name || "", parent)});
      if (j.workspace) {
        if (S.ws && S.ws.id === w.id) { S.ws = j.workspace; updateHeader(); }
        T.toast("Renamed.");
        if (swSheet) renderSwitcher(swSheet.querySelector(".ws-detent-body"));
      }
    } catch (e) { T.toast("Couldn't rename it."); }
  }
  // Inline prompt row inside the feed (no window.prompt in this codebase's UI style).
  function askName(current, parent) {
    return new Promise(res => {
      const row = el("div", "ws-memrow"), inp = el("input"); inp.value = current || "";
      inp.setAttribute("aria-label", "Workspace name");
      const ok = el("button", "ws-pill", "Save"); ok.type = "button";
      row.append(inp, ok); (parent || feed).append(row); inp.focus(); inp.select();
      ok.addEventListener("click", () => { const v = inp.value.trim(); row.remove(); res(v || current); });
      inp.addEventListener("keydown", e => { if (e.key === "Enter") ok.click(); });
    });
  }
  async function deleteWorkspace() { if (S.ws) await deleteWorkspaceById(S.ws); }
  async function deleteWorkspaceById(w) {
    if (!w) return;
    if (T.state.demo) { T.toast("Demo mode: nothing to delete."); return; }
    try {
      await T.http("/api/workspaces/" + encodeURIComponent(w.id), {method: "DELETE"});
      if (S.ws && S.ws.id === w.id) {
        S.ws = null; S.thread = null;
        if (swSheet) { swSheet.remove(); swSheet = null; }
        T.toast("Workspace deleted."); T.close(); return;
      }
      T.toast("Workspace deleted.");
      if (swSheet) renderSwitcher(swSheet.querySelector(".ws-detent-body"));
    } catch (e) { T.toast("Couldn't delete it."); }
  }

  // ---- transcript ------------------------------------------------------------
  function cotSummary(thoughts, tools, duration_ms) {
    const secs = fmtSecs(duration_ms);
    const nTools = (tools || []).length;
    const files = (tools || []).filter(t => t === "workspace_read_file").length;
    // zero segments are omitted ("Thought for 1s" alone when nothing ran); the joined format
    // with N > 0 is unchanged ("Thought for 6s · 3 tools used · 2 files checked")
    const parts = ["Thought for " + secs + "s"];
    if (nTools) parts.push(nTools + " tool" + (nTools === 1 ? "" : "s") + " used");
    if (files) parts.push(files + " file" + (files === 1 ? "" : "s") + " checked");
    return parts.join(" · ");
  }
  // One assistant turn: collapsible chain-of-thought block above the reply. Auto-expanded
  // while working, auto-collapsed to one quiet row when finished (unless the user pinned it open).
  // The dots are always present left of the status: animating while the turn is live, calm
  // (.ws-calm) once it finishes or collapses. The hairline shows only while expanded.
  function cotBlock(msg, live) {
    const wrap = el("div", "ws-cot");
    const headBtn = el("button", "ws-cot-head"); headBtn.type = "button";
    const status = el("span", "ws-status", live ? "Working…" : cotSummary(msg.thoughts, msg.tools, msg.duration_ms));
    const chev = el("span", "ws-chev", live ? "⌃" : "⌄");
    headBtn.append(dots(!live), status, chev);
    const body = el("div", "ws-cot-body");
    const state = {expanded: !!live, pinned: false, thoughts: (msg.thoughts || []).slice(),
      tools: (msg.tools || []).slice(), statusEl: status, chevEl: chev, bodyEl: body, live: !!live,
      wrap, headBtn};
    headBtn.addEventListener("click", () => {
      state.expanded = !state.expanded; state.pinned = state.expanded;
      renderCotBody(state); syncCotHead(state);
    });
    wrap.append(headBtn, body);
    renderCotBody(state); syncCotHead(state);
    wrap._cot = state;
    return wrap;
  }
  function syncCotHead(st) {
    st.bodyEl.style.display = st.expanded ? "" : "none";
    st.chevEl.textContent = st.expanded ? "⌃" : "⌄";
    st.wrap.classList.toggle("ws-open", st.expanded);
    const hasDots = st.headBtn.querySelector(".ws-dots");
    if (!hasDots) st.headBtn.prepend(dots(!st.live));
    else hasDots.classList.toggle("ws-calm", !st.live);
    st.statusEl.textContent = st.live
      ? (st.lastStatus || "Working…")
      : cotSummary(st.thoughts, st.tools, st.duration_ms || 0);
  }
  function renderCotBody(st) {
    st.bodyEl.replaceChildren();
    for (const t of st.thoughts) st.bodyEl.append(el("div", "ws-thought", t));
    for (const t of st.tools) st.bodyEl.append(toolRow(t));
    if (!st.thoughts.length && !st.tools.length && !st.live) st.bodyEl.append(el("div", "ws-thought", "No working notes for this turn."));
  }
  const TOOL_ICON = {workspace_read_file: "i-file", workspace_search: "i-search", workspace_save_artifact: "i-edit"};
  const TOOL_VERB = {workspace_read_file: "Read", workspace_search: "Searched", workspace_save_artifact: "Saved artifact"};
  function toolRow(t) {
    // t is a tool name (string, as stored) or the live tool event object {name, args?...}
    const name = typeof t === "string" ? t : (t.name || "tool");
    const row = el("div", "ws-tool");
    row.append(svg(TOOL_ICON[name] || "i-sparkle"));
    if (S.devDetails && typeof t !== "string") {
      const c = el("code", null, name + " " + JSON.stringify(t.args || t.input || {}));
      row.append(c); return row;
    }
    let label = TOOL_VERB[name] || name;
    const args = (typeof t === "object" && t) ? (t.args || t.input || {}) : {};
    const target = args.file || args.query || args.title || "";
    if (target) label += " " + String(target).slice(0, 80);
    row.append(el("span", null, label));
    return row;
  }
  function replyEl(content) {
    const d = el("div", "ws-reply");
    d.append(T.md(content || "", false));
    return d;
  }
  // Copy with the same approach as app.js Copy: the secure-context clipboard, textarea +
  // execCommand fallback, one toast either way.
  function copyWsText(text) {
    const fallback = () => {
      const t = el("textarea"); t.value = text; t.setAttribute("readonly", ""); t.setAttribute("aria-hidden", "true");
      t.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
      document.body.append(t); t.select(); try { t.setSelectionRange(0, text.length); } catch (e) {}
      let ok = false; try { ok = document.execCommand("copy"); } catch (e) {}
      t.remove(); return ok;
    };
    const done = ok => T.toast(ok ? "Copied" : "Couldn't copy. Select the text instead.");
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => done(true), () => done(fallback()));
    } else done(fallback());
  }
  function rowActions(msg) {
    const row = el("div", "ws-rowacts");
    const menu = el("button", "ws-menu-btn", "···"); menu.type = "button";
    menu.setAttribute("aria-label", "Message actions"); menu.setAttribute("aria-haspopup", "menu");
    menu.addEventListener("click", () => openPop(menu, [
      {label: "Copy", fn: () => copyWsText(msg.content || "")},
      {label: "Branch from here", fn: () => branchThread(msg.id)},
      {label: "Rewind to here", fn: () => rewindThread(msg.id)},
      {label: "Save as Artifact", fn: () => saveReplyAsArtifact(msg)},
    ], {align: "left"}));
    row.append(menu); return row;
  }
  function renderMessages(msgs) {
    feed.replaceChildren();
    // Demo note on every render, not show-once: opening the sheet runs refresh(),
    // which re-renders the feed and wipes the note, so a flag would leave it gone.
    if (T.state.demo) feed.append(el("p", "ws-note", "Demo mode — a sample workspace. Nothing here is sent or saved."));
    if (!msgs.length) {
      const hero = el("div", "ws-hero");
      hero.append(T.empty("i-sparkle", "Start the thread", "Ask about this workspace's files, or paste something new to work on."));
      feed.append(hero);
    }
    const artsByMsg = new Map(); // artifacts arrive with the done event; also render thread artifacts after the turn that saved them
    for (const m of msgs) {
      if (m.role === "user") { feed.append(el("div", "ws-msg-u", m.content)); continue; }
      const wrap = el("div", "ws-msg-a");
      if ((m.thoughts && m.thoughts.length) || (m.tools && m.tools.length) || m.duration_ms) {
        const c = cotBlock(m, false); c._cot.duration_ms = m.duration_ms || 0; syncCotHead(c._cot);
        wrap.append(c);
      }
      wrap.append(replyEl(m.content));
      wrap.append(rowActions(m));
      feed.append(wrap);
    }
    void artsByMsg;
    updateHeader(); scrollFeed();
  }
  async function refresh() {
    // A detent left open when the sheet closed hid with it; drop the stale ref so the next
    // Context/switcher tap opens a fresh one instead of just removing the hidden one.
    if (ctxSheet) { ctxSheet.remove(); ctxSheet = null; }
    if (swSheet) { swSheet.remove(); swSheet = null; }
    if (!S.ws) { T.close(); setTimeout(() => T.open("projects"), 350); return; }  // no workspace yet: pick one there
    try {
      const msgs = S.thread ? await loadThread(S.thread.id) : [];
      renderMessages(msgs);
      renderThreadArtifacts();
    } catch (e) { T.toast("Couldn't open that thread."); }
  }
  // Artifacts saved in this thread render under the latest assistant reply.
  function renderThreadArtifacts() {
    const arts = (S.artifacts || []).filter(a => !S.thread || a.thread_id === S.thread.id);
    if (!arts.length) return;
    const last = feed.querySelector(".ws-msg-a:last-child");
    if (!last) return;
    for (const a of arts) {
      if (last.querySelector(`[data-art="${a.id}"]`)) continue;
      last.append(artifactCard(a));
    }
  }
  async function branchThread(messageId) {
    if (!S.ws || !S.thread) return;
    if (T.state.demo) { T.toast("Demo mode: branching is off."); return; }
    try {
      const j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/threads/${encodeURIComponent(S.thread.id)}/branch`, {message_id: messageId});
      S.thread = j.thread; S.threads.unshift(j.thread); T.toast("Branched into a new thread."); refresh();
    } catch (e) { T.toast("Couldn't branch that thread."); }
  }
  async function rewindThread(messageId) {
    if (!S.ws || !S.thread) return;
    if (T.state.demo) { T.toast("Demo mode: rewinding is off."); return; }
    try {
      await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/threads/${encodeURIComponent(S.thread.id)}/rewind`, {message_id: messageId});
      T.toast("Rewound — later turns and artifact versions removed."); refresh();
    } catch (e) { T.toast("Couldn't rewind that thread."); }
  }
  // "Save as Artifact" on a reply: there is no client-side artifact-save endpoint by design
  // (see renderArtifactSheet) — the model saves artifacts with workspace_save_artifact, so
  // the request goes through the thread, like a revision. A short excerpt pins which reply
  // when it is not the latest one; while a turn runs it queues behind it (pendingSteer).
  function saveReplyAsArtifact(msg) {
    if (!S.ws || !S.thread) { T.toast("Open a thread first."); return; }
    if (T.state.demo) { T.toast("Demo mode: saving artifacts is off."); return; }
    const excerpt = String(msg.content || "").replace(/\s+/g, " ").trim().slice(0, 200);
    const req = "Save this reply as an artifact" + (excerpt ? ": \"" + excerpt + "\"" : ".");
    if (S.running) { S.pendingSteer.push(req); T.toast("Queued — it will save once this turn finishes."); return; }
    send(req);
  }
  async function newThread() {
    if (!S.ws) return;
    if (T.state.demo) { S.thread = {id: "demo-t" + Date.now(), title: "New thread"}; S.threads.unshift(S.thread); renderMessages([]); return; }
    try {
      const j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/threads`, {title: ""});
      S.thread = j.thread; S.threads.unshift(j.thread); refresh();
    } catch (e) { T.toast("Couldn't start a thread."); }
  }

  // ---- send / steer / stop -----------------------------------------------------
  function submitComposer() {
    const text = box.value.trim();
    if (!text) return;
    box.value = ""; box.style.height = "auto"; sendBtn.classList.remove("ws-has-text");
    if (S.running) { steer(text); return; }
    send(text);
  }
  async function steer(text) {
    // While a turn runs, text is a steer instruction: POST it (the server queues it into the
    // live turn's inbox and it lands at the next tool step). If the steer endpoint has not
    // landed yet, queue locally and send it as the next user message once the turn completes.
    if (T.state.demo) { S.pendingSteer.push(text); T.toast("Steer queued — it will go in after this turn."); return; }
    try {
      await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/chat/steer`, {thread_id: S.thread.id, text});
      noteSteer(text);
    } catch (e) {
      S.pendingSteer.push(text);
      noteSteer(text + " (queued locally)");
    }
  }
  function noteSteer(text) {
    const run = S.running; if (!run) return;
    run.cot.bodyEl.append(el("div", "ws-steer-note", "Steer queued: " + text));
    run.cot.statusEl.textContent = "Steering…";
  }
  async function stopTurn() {
    const run = S.running; if (!run) return;
    if (T.state.demo) { finishTurn(run, {summary: "Thought for 2s · stopped", stopped: true}); return; }
    try { await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/chat/stop`, {thread_id: run.threadId}); } catch (e) { /* abort still cancels the stream */ }
    run.abort.abort();
  }
  function send(text) {
    if (!S.ws) { openSwitcher(); return; }
    // the hero cross-fades and collapses so the conversation anchors at the top
    const hero = feed.querySelector(".ws-hero");
    if (hero) {
      hero.style.height = hero.offsetHeight + "px"; void hero.offsetHeight;
      hero.classList.add("ws-hero-hide"); hero.style.height = "0px";
      setTimeout(() => hero.remove(), 400);
    }
    feed.append(el("div", "ws-msg-u", text));
    const wrap = el("div", "ws-msg-a");
    const cot = cotBlock({thoughts: [], tools: [], duration_ms: 0}, true);
    const reply = el("div", "ws-reply");
    wrap.append(cot, reply); feed.append(wrap);
    const run = {abort: new AbortController(), threadId: S.thread ? S.thread.id : null,
      cot: cot._cot, replyEl: reply, text: "", artifacts: [], t0: performance.now()};
    S.running = run; setRunningUI(true); scrollFeed();
    if (T.state.demo) { demoTurn(run, text); return; }
    (async () => {
      try {
        const resp = await T.http(`/api/workspaces/${encodeURIComponent(S.ws.id)}/chat`, {
          method: "POST", headers: {"content-type": "application/json", "accept": "text/event-stream"},
          body: JSON.stringify({thread_id: run.threadId, text, effort: S.effort}), signal: run.abort.signal});
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        await readSSE(resp, (ev, d) => onStream(run, ev, d || {}), run.abort.signal);
      } catch (e) {
        if (e && e.name === "AbortError") { /* stopTurn posts the stop flag; done may still arrive via abort path */ }
        else if (S.running === run) {
          run.cot.statusEl.textContent = "Something went wrong — try again.";
          finishTurn(run, null);
        }
      }
    })();
  }
  function onStream(run, ev, d) {
    if (S.running !== run) return;
    if (ev === "thought" && d.text) {
      run.cot.thoughts.push(d.text); run.cot.lastStatus = d.text;
      run.cot.statusEl.textContent = d.text; renderCotBody(run.cot);
    } else if (ev === "tool") {
      if (d.name) run.cot.tools.push(d.name);
      run.cot.bodyEl.append(toolRow(d)); run.cot.statusEl.textContent = "Using " + (d.name || "a tool") + "…";
    } else if (ev === "text" && d.text) {
      run.text += d.text;
      run.replyEl.replaceChildren(T.md(run.text, true));
      scrollFeed();
    } else if (ev === "artifact" && d.title) {
      run.artifacts.push(d);
    } else if (ev === "user" && d.id) {
      // the server echoes the stored user message and its thread. With no thread open, the server made one:
      // keep it, or the next message starts yet another thread and the agent forgets this one.
      if (d.thread_id && (!S.thread || S.thread.id !== d.thread_id)) {
        S.thread = {id: d.thread_id, title: d.thread_title || ""};
        if (!S.threads.some(t => t.id === d.thread_id)) S.threads.unshift(S.thread);
      }
      run.threadId = d.thread_id || run.threadId;
      if (d.workspace_name && S.ws && d.workspace_name !== S.ws.name) { S.ws.name = d.workspace_name; updateHeader(); }
    } else if (ev === "error" && d.error) {
      run.cot.statusEl.textContent = d.error;
    } else if (ev === "done") {
      finishTurn(run, d);
    }
  }
  function finishTurn(run, done) {
    if (S.running === run) { S.running = null; setRunningUI(false); }
    const cot = run.cot;
    cot.live = false; cot.duration_ms = (done && done.duration_ms) || Math.round(performance.now() - run.t0);
    if (done && done.message) { cot.thoughts = done.message.thoughts || cot.thoughts; cot.tools = done.message.tools || cot.tools; }
    renderCotBody(cot);
    if (!cot.pinned) { cot.expanded = false; }
    if (done && done.summary) cot.statusEl.textContent = done.summary;
    syncCotHead(cot);
    if (run.text && !run.replyEl.textContent.trim() && done && done.message) {
      run.replyEl.replaceChildren(T.md(done.message.content || "", false));
    }
    for (const a of (done && done.artifacts) || run.artifacts) {
      const wrap = run.replyEl.closest(".ws-msg-a");
      if (wrap && !wrap.querySelector(`[data-art="${a.id}"]`)) wrap.append(artifactCard(a));
    }
    // cards the turn attached (SSE "done" event's cards): render each under the reply with the
    // registered card renderer (app.js T.renderCard); a handoff card works the same here as in
    // Main Chat, since handoff is not a TRAY kind
    const wrap = run.replyEl.closest(".ws-msg-a");
    for (const c of (done && done.cards) || []) {
      if (!wrap || !T.renderCard) continue;
      try { const node = T.renderCard(c, (done && done.message) || null); if (node) wrap.append(node); }
      catch (e) { console.error(e); }
    }
    if (done && done.message && done.message.id) {
      if (wrap && !wrap.querySelector(".ws-rowacts")) wrap.append(rowActions(done.message));
    }
    if (done && done.stopped) T.toast("Stopped.");
    if (S.thread && done && done.message) { /* thread list refresh keeps ordering honest */ }
    // locally queued steers (steer endpoint unavailable) go in as the next user message
    if (S.pendingSteer.length) {
      const next = S.pendingSteer.splice(0).join("\n");
      setTimeout(() => send(next), 300);
    }
    scrollFeed();
  }
  function demoTurn(run, text) {
    const steps = ["Checking Resume.pdf…", "Checking Acme job post.md…", "Drafting a short cover letter…"];
    let i = 0;
    const tick = () => {
      if (S.running !== run) return;
      if (i < steps.length) { onStream(run, "thought", {text: steps[i]}); i++; setTimeout(tick, 700); return; }
      onStream(run, "tool", {name: "workspace_save_artifact", args: {title: "Cover Letter"}});
      onStream(run, "text", {text: "Here is a short draft — it pulls the two strongest lines from your resume against the Acme post."});
      finishTurn(run, {summary: "Thought for 2s · 3 tools used · Drafting a short cover letter…",
        duration_ms: 2100, artifacts: [DEMO.artifacts[0]],
        // demo turn attaches a handoff card, so the done-cards path renders in demo too
        cards: [{type: "handoff", packet_id: "demo-handoff-1", target: "workspace", workspace_name: "Job hunt",
          handoff_goal: "Draft the Acme cover letter", reason: "This thread is building a draft from workspace files."}],
        message: {id: 99, role: "assistant", content: "Here is a short draft — it pulls the two strongest lines from your resume against the Acme post.",
          thoughts: steps, tools: ["workspace_read_file", "workspace_read_file", "workspace_save_artifact"], duration_ms: 2100}});
    };
    setTimeout(tick, 600);
  }

  // ---- artifacts ---------------------------------------------------------------
  // Registered as a card kind too, so an artifact saved to the main chat renders the same way.
  function artifactCard(a) {
    const card = el("div", "ws-art"); card.dataset.art = String(a.id);
    const headEl = el("div", "ws-art-head");
    const openBtn = el("button", "ws-open", "↗"); openBtn.type = "button"; openBtn.setAttribute("aria-label", "Open artifact");
    openBtn.addEventListener("click", () => openArtifact(a));
    headEl.append(svg("i-file"), el("b", null, a.title), el("span", "ws-ver", "v" + a.version), openBtn);
    const snip = el("div", "ws-art-snip", (a.content || "").slice(0, 220) || "(empty)");
    const tags = el("div", "ws-art-tags");
    if (a.kind) tags.append(el("span", null, a.kind));
    for (const f of (a.source_files || []).slice(0, 3)) tags.append(el("span", null, f));
    const actions = el("div", "ws-art-actions");
    const openPill = el("button", "ws-pill", "Open Artifact"); openPill.type = "button";
    openPill.addEventListener("click", () => openArtifact(a));
    const runPill = el("button", "ws-pill", "Run in Background"); runPill.type = "button";
    runPill.addEventListener("click", () => runInBackground(a, runPill));
    actions.append(openPill, runPill);
    card.append(headEl, snip, tags, actions);
    return card;
  }
  T.card("artifact", (card) => artifactCard(card));
  // An artifact card can also render in Main Chat (a global artifact, workspace_id "").
  // Then there is no open workspace: run-background and the version fetch use the
  // global /api/artifacts endpoints instead of the workspace-scoped ones.
  async function runInBackground(a, btn) {
    if (T.state.demo) { T.toast("Demo mode: background runs are off. In the real app the result lands in main Theta chat + push."); return; }
    if (btn) btn.disabled = true;
    const url = (S.ws && a.workspace_id)
      ? `/api/workspaces/${encodeURIComponent(S.ws.id)}/artifacts/${encodeURIComponent(a.id)}/run-background`
      : `/api/artifacts/${encodeURIComponent(a.id)}/run-background`;
    try {
      // ping_chat: the tap itself opts the run's finish into one concise Primary Chat status
      // message with the new artifact version attached (server/bg_tasks._maybe_ping_chat); it
      // only fires for a workspace artifact that actually got a new version.
      await post(url, {ping_chat: true});
      T.toast("Running in the background — the result lands in main Theta chat + push.");
    } catch (e) { T.toast("Couldn't start the background run."); }
    if (btn) btn.disabled = false;
  }
  // Full-screen artifact sheet: version switcher, inline revision, Copy, Export, Save to Context.
  const artSheet = T.sheet("ws-artifact", "Artifact", null);
  let artCurrent = null, artVersions = [];
  async function openArtifact(a) {
    artCurrent = a;
    artVersions = [a];
    if (!T.state.demo) {
      try {
        const j = (S.ws && a.workspace_id)
          ? await api(`/api/workspaces/${encodeURIComponent(S.ws.id)}/artifacts`)
          : await api(`/api/artifacts?title=${encodeURIComponent(a.title)}`);
        artVersions = (j.artifacts || []).filter(x => x.title === a.title);
        if (!artVersions.length) artVersions = [a];
      } catch (e) { /* single version is fine */ }
    } else {
      artVersions = DEMO.artifacts.filter(x => x.title === a.title);
    }
    renderArtifactSheet(a);
    T.open("ws-artifact");
  }
  function renderArtifactSheet(a) {
    const body = artSheet.body;
    body.replaceChildren();
    const vers = el("div", "ws-avers");
    for (const v of artVersions) {
      const b = el("button", v.id === a.id ? "on" : null, "v" + v.version); b.type = "button";
      b.addEventListener("click", () => { artCurrent = v; renderArtifactSheet(v); });
      vers.append(b);
    }
    const content = T.renderArtifactContent
      ? T.renderArtifactContent(a.kind, a.content, a)
      : el("pre", "ws-acontent", a.content || "");
    const rev = el("div", "ws-arevise");
    const revInp = el("input"); revInp.placeholder = "Revise: e.g. make it shorter, warmer…";
    revInp.setAttribute("aria-label", "Revision prompt");
    const revBtn = el("button", "ws-pill", "Revise"); revBtn.type = "button";
    revBtn.addEventListener("click", () => {
      const p = revInp.value.trim(); if (!p) return;
      // A revision goes through the thread — a global artifact opened from the
      // Projects tab has no thread, so it must be revised from its workspace.
      if (!S.ws || !S.thread) { T.toast("Open the artifact's workspace to revise it."); return; }
      T.close();
      // No client-side artifact-save endpoint exists by design: the revision goes through
      // the thread, and the model saves the new version with workspace_save_artifact.
      setTimeout(() => send("Revise the artifact \"" + a.title + "\" (v" + a.version + "): " + p), 300);
    });
    rev.append(revInp, revBtn);
    const actions = el("div", "ws-aactions");
    const copyBtn = el("button", "ws-pill", "Copy"); copyBtn.type = "button";
    copyBtn.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(a.content || ""); T.toast("Copied."); }
      catch (e) { T.toast("Couldn't copy."); }
    });
    const dl = (ext, mime) => {
      const blob = new Blob([a.content || ""], {type: mime});
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = (a.title || "artifact").replace(/[^\w\-]+/g, "-") + ext;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const mdBtn = el("button", "ws-pill", "Export .md"); mdBtn.type = "button";
    mdBtn.addEventListener("click", () => dl(".md", "text/markdown"));
    const txtBtn = el("button", "ws-pill", "Export .txt"); txtBtn.type = "button";
    txtBtn.addEventListener("click", () => dl(".txt", "text/plain"));
    const pdfBtn = el("button", "ws-pill", "Export .pdf"); pdfBtn.type = "button";
    pdfBtn.addEventListener("click", () => {
      // Print view: the browser's print-to-PDF. Content is inserted as text, never HTML.
      const w = window.open("", "_blank");
      if (!w) { T.toast("Pop-up blocked — use Export .md instead."); return; }
      w.document.title = a.title;
      const pre = w.document.createElement("pre");
      pre.textContent = a.content || ""; pre.style.cssText = "font: 14px/1.5 system-ui; white-space: pre-wrap;";
      w.document.body.append(pre); w.focus(); w.print();
    });
    const saveBtn = el("button", "ws-pill", "Save to Workspace Context"); saveBtn.type = "button";
    saveBtn.addEventListener("click", async () => {
      if (T.state.demo) { T.toast("Demo mode: saving is off."); return; }
      // The artifact's own workspace, not S.ws: a workspace artifact opened from the
      // Projects tab has no workspace loaded in this sheet.
      const wsId = a.workspace_id || (S.ws && S.ws.id);
      if (!wsId) { T.toast("This artifact has no workspace to save into."); return; }
      try {
        await post(`/api/workspaces/${encodeURIComponent(wsId)}/files`,
          {name: (a.title || "artifact") + " v" + a.version + ".md", content: a.content || ""});
        if (S.ws && S.ws.id === wsId) S.files = (await api("/api/workspaces/" + encodeURIComponent(wsId))).workspace.files || S.files;
        updateHeader(); T.toast("Saved to Workspace Context.");
      } catch (e) { T.toast("Couldn't save it to the workspace."); }
    });
    const runBtn = el("button", "ws-pill", "Run in Background"); runBtn.type = "button";
    runBtn.addEventListener("click", () => runInBackground(a, runBtn));
    // "Save to Workspace Context" needs a workspace: a global artifact opened from the
    // Projects tab has none, so the pill is left off rather than posting to a null id.
    // Kind-specific actions (Copy CSV for tables, Copy code for code) come from the shared
    // artifact renderers and sit next to Copy.
    const extra = T.artifactSheetActions ? T.artifactSheetActions(a.kind, a.content, a) : [];
    actions.append(copyBtn, ...extra, mdBtn, txtBtn, pdfBtn, ...((S.ws || a.workspace_id) ? [saveBtn] : []), runBtn);
    body.append(vers, content, rev, actions);
    const h = artSheet.root.querySelector(".sheet-head h2");
    if (h) h.textContent = a.title + " · v" + a.version;
  }

  // ---- medium-detent sheets (Context + switcher) --------------------------------
  // T.sheet() is always full-screen, so these are plain fixed divs using the #appconn 62vh
  // pattern: half-height, expandable by content, drag handle, drag-down-to-close.
  function makeDetent() {
    const d = el("div", "ws-detent");
    const grab = el("div", "grab"); d.append(grab);
    // Inside the workspace sheet, NOT document.body: dialogs.js treats everything outside the
    // top modal as escaped focus, so a body-level detent's inputs got focus and then had it yanked
    // back to the sheet's first button (.ws-x) on the next #app mutation; it also stayed tappable
    // above sheets opened later (e.g. the artifact sheet), since setInert() never saw it. As a
    // child of the sheet it is inert exactly when the sheet is, and focus inside it counts as
    // inside the modal. position:fixed still anchors to the viewport once the sheet's open
    // animation has finished (and the sheet is inset:0, so even during it the box matches).
    sh.root.append(d);
    // Drag-to-dismiss, mirroring dialogs.js dragToClose (.sheet.bottom): the detent
    // is a plain fixed div, not a .sheet.bottom, so dialogs.js's observer never
    // binds it — this is its only drag handler. Same shape: top-strip-or-grab
    // start (lists still scroll), rubber-band past the top detent, 80px or a
    // 0.5 px/ms downward fling to close, spring snap-back, scrim dimming with
    // drag progress. The close clears the owner's ref (ctxSheet/swSheet), so a
    // drag-dismissed detent re-opens on the next tap instead of needing two.
    // (The old basic drag did d.remove() without clearing the ref, leaving a
    // stale detached node behind.)
    const RM = matchMedia("(prefers-reduced-motion: reduce)");
    const SHEET_SPRING = "cubic-bezier(0.22, 1, 0.36, 1)";
    const scrimOf = () => document.getElementById("scrim");
    const closeDetent = () => {
      if (ctxSheet === d) ctxSheet = null;
      if (swSheet === d) swSheet = null;
      d.remove();
    };
    let y0 = null, dy = 0, lastDy = 0, lastT = 0, dragging = false;
    d.addEventListener("pointerdown", e => {
      if (d._flingT) { clearTimeout(d._flingT); d._flingT = null; d.style.transition = ""; d.style.transform = ""; }
      if (d._paintT) { clearTimeout(d._paintT); d._paintT = null; }
      if (e.button != null && e.button !== 0) return;
      const r = d.getBoundingClientRect();
      if (e.clientY - r.top > 56 && !e.target.closest(".grab")) return; // only from the top strip, so lists still scroll
      y0 = e.clientY; dy = 0; lastDy = 0; lastT = performance.now(); dragging = false;
      try { d.setPointerCapture(e.pointerId); } catch (err) {}
    });
    d.addEventListener("pointermove", e => {
      if (y0 == null) return;
      const raw = e.clientY - y0;
      if (!dragging) { if (Math.abs(raw) < 4) return; dragging = true; d.style.transition = "none"; }
      lastDy = dy; lastT = performance.now();
      dy = raw < 0 ? raw * 0.3 : raw; // rubber-band past the top detent
      if (!RM.matches) {
        d.style.transform = "translateY(" + dy.toFixed(1) + "px)";
        const s = scrimOf();
        if (s && !s.hidden) s.style.opacity = String(Math.max(0, 1 - Math.max(0, dy) / d.getBoundingClientRect().height));
      }
    });
    const end = () => {
      if (y0 == null) return;
      const vel = (dy - lastDy) / Math.max(1, performance.now() - lastT); // px per ms, last segment
      y0 = null;
      const s = scrimOf();
      const clearPaint = () => { d.style.transition = ""; d.style.transform = ""; if (s) { s.style.transition = ""; s.style.opacity = ""; } };
      if (dy > 80 || vel > 0.5) {
        if (RM.matches) { clearPaint(); closeDetent(); return; }
        d.style.transition = "transform .26s " + SHEET_SPRING;
        d.style.transform = "translateY(110%)";
        if (s && !s.hidden) { s.style.transition = "opacity .26s ease"; s.style.opacity = "0"; }
        d._flingT = setTimeout(() => {
          d._flingT = null;
          if (!d.isConnected || d.style.transform !== "translateY(110%)") return; // already gone, or grabbed again meanwhile
          clearPaint(); closeDetent();
        }, 260);
      } else {
        if (!RM.matches) {
          d.style.transition = "transform .32s " + SHEET_SPRING;
          d.style.transform = "";
          if (s && !s.hidden) { s.style.transition = "opacity .32s ease"; s.style.opacity = ""; }
          d._paintT = setTimeout(() => { d._paintT = null; clearPaint(); }, 340);
        } else clearPaint();
      }
    };
    d.addEventListener("pointerup", end); d.addEventListener("pointercancel", end);
    d.addEventListener("keydown", e => { if (e.key === "Escape") closeDetent(); });
    return d;
  }
  let ctxSheet = null;
  function openContext() {
    if (!S.ws) return;
    if (ctxSheet) { ctxSheet.remove(); ctxSheet = null; return; }
    const d = makeDetent(); ctxSheet = d;
    const headEl = el("div", "ws-detent-head");
    const gaugeBtn = el("button", "ws-gauge", (S.gauge && S.gauge.label) || "Context");
    gaugeBtn.type = "button"; gaugeBtn.title = "Compact older turns into a checkpoint";
    gaugeBtn.addEventListener("click", () => compactThread(gaugeBtn));
    headEl.append(el("b", null, "Workspace Context"), gaugeBtn);
    const seg = el("div", "ws-seg");
    const body = el("div", "ws-detent-body");
    d.append(headEl, seg, body);
    const tabs = [["Files", () => filesTab(body)], ["Instructions", () => instrTab(body)], ["Memory", () => memTab(body)]];
    tabs.forEach(([label, fn], i) => {
      const b = el("button", i === 0 ? "on" : null, label + (label === "Files" ? " (" + S.files.length + ")" : ""));
      b.type = "button";
      b.addEventListener("click", () => {
        seg.querySelectorAll("button").forEach(x => x.classList.remove("on")); b.classList.add("on"); fn();
      });
      seg.append(b);
    });
    filesTab(body);
    refreshGauge(gaugeBtn);
  }
  async function refreshGauge(btn) {
    if (T.state.demo) { if (btn) btn.textContent = S.gauge.label; return; }
    if (!S.ws || !S.thread) return;
    try {
      const j = await api(`/api/workspaces/${encodeURIComponent(S.ws.id)}/threads/${encodeURIComponent(S.thread.id)}`);
      S.gauge = j.thread.gauge || S.gauge;
      if (btn && S.gauge) btn.textContent = S.gauge.label;
    } catch (e) { /* keep the last gauge */ }
  }
  async function compactThread(btn) {
    if (!S.ws) return;
    if (T.state.demo) { T.toast("Demo mode: compaction is off."); return; }
    if (btn) btn.disabled = true;
    try {
      const j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/compact`, {thread_id: S.thread ? S.thread.id : null});
      if (j.gauge) { S.gauge = j.gauge; if (btn) btn.textContent = j.gauge.label; }
      T.toast("Compacted — older turns folded into a checkpoint.");
    } catch (e) { T.toast("Couldn't compact this thread."); }
    if (btn) btn.disabled = false;
  }
  function filesTab(body) {
    body.replaceChildren();
    if (!S.files.length) body.append(el("p", "ws-note", "No files yet. Add one below — only its name and one-line summary travel with the chat."));
    for (const f of S.files) {
      const row = el("div", "ws-file"), grow = el("div", "ws-fgrow");
      grow.append(el("b", null, f.name), el("small", null, (f.url ? "Link · " : fmtSize(f.size) + " · ") + (f.summary || "(no summary)")));
      const del = el("button", "ws-del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete " + f.name);
      del.addEventListener("click", async () => {
        if (T.state.demo) { S.files = S.files.filter(x => x.id !== f.id); filesTab(body); updateHeader(); return; }
        try {
          await T.http(`/api/workspaces/${encodeURIComponent(S.ws.id)}/files/${encodeURIComponent(f.id)}`, {method: "DELETE"});
          S.files = S.files.filter(x => x.id !== f.id); filesTab(body); updateHeader();
        } catch (e) { T.toast("Couldn't delete that file."); }
      });
      row.append(grow, del); body.append(row);
    }
    const add = el("div", "ws-add");
    const nameInp = el("input"); nameInp.placeholder = "File name, e.g. Notes.md";
    const urlInp = el("input"); urlInp.placeholder = "Link (optional) — https://…";
    const contentInp = el("textarea"); contentInp.placeholder = "Paste text content here (optional, capped at 200 KB by the server)";
    const addBtn = el("button", "ws-pill", "+ Add file or link"); addBtn.type = "button";
    addBtn.addEventListener("click", async () => {
      const name = nameInp.value.trim(); if (!name) { T.toast("Give the file a name first."); return; }
      if (T.state.demo) {
        S.files.push({id: Date.now(), name, size: (contentInp.value || "").length,
          summary: (contentInp.value || urlInp.value || "").split("\n").find(l => l.trim()) || "(no summary)",
          url: urlInp.value.trim() || null});
        filesTab(body); updateHeader(); return;
      }
      try {
        const j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/files`,
          {name, content: contentInp.value || undefined, url: urlInp.value.trim() || undefined});
        S.files.push(j.file); filesTab(body); updateHeader(); T.toast("Added.");
      } catch (e) { T.toast("Couldn't add that file."); }
    });
    add.append(nameInp, urlInp, contentInp, addBtn); body.append(add);
  }
  function instrTab(body) {
    body.replaceChildren();
    const wrap = el("div", "ws-instr");
    wrap.append(el("p", "ws-note", "Standing instructions for this workspace only — they apply to threads here, nowhere else."));
    const ta = el("textarea"); ta.value = (S.ws && S.ws.instructions) || "";
    ta.setAttribute("aria-label", "Workspace instructions");
    const save = el("button", "ws-pill", "Save instructions"); save.type = "button";
    save.addEventListener("click", async () => {
      if (T.state.demo) { S.ws.instructions = ta.value; T.toast("Demo mode: saved locally only."); return; }
      try {
        const j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/instructions`, {text: ta.value});
        S.ws = j.workspace; T.toast("Instructions saved.");
      } catch (e) { T.toast("Couldn't save instructions."); }
    });
    wrap.append(ta, save); body.append(wrap);
  }
  function memTab(body) {
    body.replaceChildren();
    body.append(el("p", "ws-note", "Facts for this workspace only — isolated from Theta's global memory."));
    const facts = (S.ws && S.ws.memory) || [];
    if (!facts.length) body.append(el("p", "ws-note", "No facts yet."));
    facts.forEach((f, i) => {
      const row = el("div", "ws-mem");
      row.append(el("span", null, f));
      const del = el("button", "ws-del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete fact");
      del.addEventListener("click", async () => {
        if (T.state.demo) { S.ws.memory.splice(i, 1); memTab(body); return; }
        try {
          const j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/memory`, {op: "remove", index: i});
          S.ws = j.workspace; memTab(body);
        } catch (e) { T.toast("Couldn't delete that fact."); }
      });
      row.append(del); body.append(row);
    });
    const addRow = el("div", "ws-memrow");
    const inp = el("input"); inp.placeholder = "Add a fact…"; inp.setAttribute("aria-label", "New memory fact");
    const addBtn = el("button", "ws-pill", "Add"); addBtn.type = "button";
    addBtn.addEventListener("click", async () => {
      const fact = inp.value.trim(); if (!fact) return;
      if (T.state.demo) { S.ws.memory.push(fact); memTab(body); return; }
      try {
        const j = await post(`/api/workspaces/${encodeURIComponent(S.ws.id)}/memory`, {op: "add", fact});
        S.ws = j.workspace; memTab(body);
      } catch (e) { T.toast("Couldn't add that fact."); }
    });
    addRow.append(inp, addBtn); body.append(addRow);
  }

  // ---- workspace / thread switcher ---------------------------------------------
  let swSheet = null;
  function openSwitcher() {
    if (swSheet) { swSheet.remove(); swSheet = null; return; }
    const d = makeDetent(); swSheet = d;
    const headEl = el("div", "ws-detent-head");
    headEl.append(el("b", null, "Workspaces"));
    // "+ New" focuses the same inline create row at the bottom of the list (the existing
    // create flow) — it does not invent a second one.
    const newBtn = el("button", "ws-pill", "+ New"); newBtn.type = "button";
    newBtn.setAttribute("aria-label", "New workspace");
    newBtn.addEventListener("click", () => {
      const inp = swSheet && swSheet.querySelector(".ws-sw-create input");
      if (inp) { inp.scrollIntoView({block: "nearest"}); inp.focus(); }
    });
    headEl.append(newBtn);
    const body = el("div", "ws-detent-body");
    d.append(headEl, body);
    renderSwitcher(body);
  }
  async function renderSwitcher(body) {
    body.replaceChildren();
    let list = [];
    if (T.state.demo) list = [Object.assign({}, DEMO.ws, {counts: {files: 2, artifacts: 1, threads: 1}, updated_at: Date.now() / 1000 - 300})];
    else {
      try { list = (await api("/api/workspaces")).workspaces || []; }
      catch (e) { body.append(el("p", "ws-note", "Couldn't list workspaces.")); }
    }
    const wsSec = el("div", "ws-sw");
    // No "Workspaces" sublabel here: the sheet header already says it.
    if (!list.length) wsSec.append(el("p", "ws-note", "No workspaces yet. Start one below."));
    // The list API carries flat numeric counts (w.files is a number); the single-workspace
    // GET carries arrays — accept either, so the meta line never shows "undefined"
    // (same helper as projectsSection).
    const num = v => (typeof v === "number" ? v : (Array.isArray(v) ? v.length : 0));
    const metaFor = w => {
      const counts = w.counts || {};
      const nFiles = counts.files != null ? num(counts.files) : num(w.files);
      const nArts = counts.artifacts != null ? num(counts.artifacts) : num(w.artifacts);
      const nThreads = counts.threads != null ? num(counts.threads) : num(w.threads);
      return [nFiles + " file" + (nFiles === 1 ? "" : "s"), nArts + " artifact" + (nArts === 1 ? "" : "s"),
        nThreads + " thread" + (nThreads === 1 ? "" : "s")].join(" · ")
        + (w.updated_at ? " · " + fmtRel(w.updated_at) : "");
    };
    for (const w of list) {
      const isOpen = w.id === (S.ws && S.ws.id);
      const wrap = el("div", "ws-sw-rowwrap");
      const main = el("button", "ws-sw-main"); main.type = "button";
      const line1 = el("div", "ws-sw-line1");
      line1.append(el("b", null, w.name));
      if (isOpen) line1.append(el("span", "ws-sw-check", "✓"));
      main.append(line1, el("div", "ws-sw-meta", metaFor(w)));
      main.addEventListener("click", async () => {
        if (swSheet) { swSheet.remove(); swSheet = null; }
        await openWorkspace(w.id);
      });
      const more = el("button", "ws-sw-more", "···"); more.type = "button";
      more.setAttribute("aria-label", "Actions for " + w.name); more.setAttribute("aria-haspopup", "menu");
      more.addEventListener("click", () => openPop(more, [
        {label: "Rename…", fn: () => renameWorkspaceById(w)},
        {label: "Delete", fn: () => deleteWorkspaceById(w)},
      ]));
      wrap.append(main, more);
      wsSec.append(wrap);
    }
    const addRow = el("div", "ws-memrow ws-sw-create");
    const inp = el("input"); inp.placeholder = "New workspace name…"; inp.setAttribute("aria-label", "New workspace name");
    const addBtn = el("button", "ws-pill", "Create"); addBtn.type = "button";
    addBtn.addEventListener("click", async () => {
      const name = inp.value.trim(); if (!name || addBtn.disabled) return;
      if (T.state.demo) { T.toast("Demo mode: creating is off."); return; }
      addBtn.disabled = true;  // one tap, one workspace (fast taps once made eight called "Testing")
      try {
        const j = await post("/api/workspaces", {name});
        if (swSheet) { swSheet.remove(); swSheet = null; }
        await openWorkspace(j.workspace.id);
      } catch (e) { T.toast("Couldn't create that workspace."); addBtn.disabled = false; }
    });
    addRow.append(inp, addBtn); wsSec.append(addRow);
    body.append(wsSec);
    if (S.ws && S.threads.length) {
      const thSec = el("div", "ws-sw");
      thSec.append(el("h3", null, "Threads in " + S.ws.name));
      for (const t of S.threads) {
        const b = el("button", "ws-sw-row"); b.type = "button";
        b.append(el("b", null, t.title || "Untitled thread"), el("small", null, t.id === (S.thread && S.thread.id) ? "open" : ""));
        b.addEventListener("click", async () => {
          if (swSheet) { swSheet.remove(); swSheet = null; }
          S.thread = t; refresh();
        });
        thSec.append(b);
      }
      const nt = el("button", "ws-pill", "+ New thread"); nt.type = "button";
      nt.style.marginTop = "10px";
      nt.addEventListener("click", () => { if (swSheet) { swSheet.remove(); swSheet = null; } newThread(); });
      thSec.append(nt); body.append(thSec);
    }
  }
  async function openWorkspace(id, threadId) {
    try {
      await loadWorkspace(id);
      if (threadId) S.thread = S.threads.find(t => t.id === threadId) || S.thread;
      if (S.thread) { const msgs = await loadThread(S.thread.id); renderMessages(msgs); renderThreadArtifacts(); }
      else renderMessages([]);
      T.open("workspace");
    } catch (e) { T.toast("Couldn't open that workspace."); }
  }

  function fmtRel(ts) {
    const t = Number(ts) || 0, ms = t > 1e12 ? t : t * 1000, s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 86400 * 7) return Math.floor(s / 86400) + "d ago";
    return new Date(ms).toLocaleDateString([], {month: "short", day: "numeric"});
  }

  // ---- Projects-sheet entry + public handle --------------------------------------
  // Called from projects.js render(): a "Workspaces" section at the top of the Projects sheet.
  // Clean iOS-native #000000 list: title, file/artifact/thread counts, relative last-active,
  // "+ New Workspace" (the existing create flow: the workspace switcher's inline Create).
  async function projectsSection(box) {
    const sec = el("div", "ws-hub");
    sec.append(el("h3", null, "Workspaces"));
    const listEl = el("div", "ws-hub-list");
    sec.append(listEl);
    const mk = el("button", "pj-ask", "+ New Workspace"); mk.type = "button";
    mk.addEventListener("click", () => {
      if (T.state.demo) { T.toast("Demo mode: creating is off."); return; }
      T.close();
      setTimeout(() => { T.open("workspace"); openSwitcher(); }, 300);
    });
    sec.append(mk);
    box.prepend(sec);
    let list = [];
    if (T.state.demo) {
      list = [Object.assign({}, DEMO.ws, {counts: {files: 2, artifacts: 1, threads: 1}, updated_at: Date.now() / 1000 - 300})];
      // Demo has no API await to yield on, so this runs before render() attaches the
      // box and the isConnected guard below would drop the list. Yield one tick so
      // render() finishes attaching the box first; the guard still drops stale renders.
      await Promise.resolve();
    }
    else {
      try { list = (await api("/api/workspaces")).workspaces || []; } catch (e) { list = []; }
    }
    if (!box.isConnected) return;
    listEl.replaceChildren();
    if (!list.length) listEl.append(el("p", "pj-sub", "No workspaces yet. A workspace keeps one project's files, instructions and memory together."));
    for (const w of list) {
      const counts = w.counts || {};
      // the list API carries flat numeric counts (w.files is a number); the single-workspace
      // GET carries arrays — accept either, so the hub never shows "undefined"
      const num = v => (typeof v === "number" ? v : (Array.isArray(v) ? v.length : 0));
      const nFiles = counts.files != null ? num(counts.files) : num(w.files);
      const nArts = counts.artifacts != null ? num(counts.artifacts) : num(w.artifacts);
      const nThreads = counts.threads != null ? num(counts.threads) : num(w.threads);
      const sub = [nFiles + " file" + (nFiles === 1 ? "" : "s"), nArts + " artifact" + (nArts === 1 ? "" : "s"),
        nThreads + " thread" + (nThreads === 1 ? "" : "s")].join(" · ")
        + (w.updated_at ? " · " + fmtRel(w.updated_at) : "");
      const c = el("div", "pj-card"); c.setAttribute("role", "button"); c.tabIndex = 0;
      const row = el("div", "ws-hub-row"), t = el("div", "pj-grow");
      t.append(el("b", null, w.name), el("div", "pj-sub", sub));
      row.append(t, el("span", "ws-hub-chev", "›"));
      c.append(row);
      const open = () => { T.close(); setTimeout(() => openWorkspace(w.id), 300); };
      c.addEventListener("click", open);
      c.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
      listEl.append(c);
    }
  }
  // No workspace open yet: the Workspaces list is the Projects sheet on its Workspaces
  // segment. (The switcher detent lives inside the workspace sheet, so opening it here
  // created it hidden — the empty-Composer Work tap showed nothing at all.)
  function openWorkspacesList() {
    T.open("projects");
    const b = [...document.querySelectorAll('#projects [role="tab"]')].find(x => x.textContent.trim() === "Workspaces");
    if (b && b.getAttribute("aria-selected") !== "true") b.click();
  }
  // "+" on the Workspaces page: a new, empty workspace, opened straight to its first chat. It's called "New
  // workspace" until the first message names it (server/workspaces.py). One at a time, however fast the taps.
  let creating = false;
  async function createWorkspace() {
    if (T.state.demo) { T.toast("Demo mode: creating is off."); return; }
    if (creating) return;
    creating = true;
    try {
      const j = await post("/api/workspaces", {name: "New workspace"});
      S.ws = null; S.thread = null; S.threads = [];
      await openWorkspace(j.workspace.id);
    } catch (e) { T.toast("Couldn't make a workspace."); }
    finally { creating = false; }
  }
  T.workspace = {
    create: createWorkspace,
    open: (id, threadId) => (id ? openWorkspace(id, threadId) : (S.ws ? T.open("workspace") : openWorkspacesList())),
    openArtifact,
    projectsSection,
  };
  T.menu("Workspace", "i-book", () => T.workspace.open());
})();
