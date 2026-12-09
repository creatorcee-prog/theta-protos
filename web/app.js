/* Theta: the phone app. Talks to the HTTP API in docs/SPEC.md; in demo mode (?demo=1, or no API) to demo.js.
 * Views: home <-> chat, plus full-screen sheets (Settings, with its tabs; Connections is one), the attach sheet, the "..." menu,
 * voice mode, and a login screen when the server answers 401.
 * Theta's status is its globe's motion (orb.js): idle, ack, working, speaking, waiting on you, done. Its typing bubble is
 * iMessage's with three tiny globes of its dots (web/features/dotchat.js); the dots engine is web/features/dots.js.
 * Texting (0.4): bubbles group like a text thread (tails on the last of a group, time separators, Delivered/Read,
 * swipe left for times), tapbacks, screen and bubble effects, photos and GIFs, haptics, and human pacing: a short
 * chatty reply lands as a few bubbles with a typing beat each. Pacing is presentation only; the words are exactly
 * the model's, and the status line under the globe says what Theta is really doing.
 */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const Q = new URLSearchParams(location.search);
  const REDUCE = matchMedia("(prefers-reduced-motion: reduce)");
  const HOVER = matchMedia("(hover: hover) and (pointer: fine)");
  // this app's version (the files the phone loaded); the server says its own in /api/health. Keep in step with
  // server/__init__.py (tests/test_web.py checks).
  const APP_VERSION = "0.4.0";
  // BOT: the agent whose chat is open (Theta, or one the user made: server/agents.py, web/features/agents.js)
  let BOT = "theta"; try { BOT = localStorage.getItem("theta:agent") || "theta"; } catch (e) {}
  const POLL_MS = 20000, PAGE = 50, EARLIER = 30;
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const haptic = (kind, from) => { try { return window.ThetaHaptics ? window.ThetaHaptics.haptic(kind, from) : false; } catch (e) { return false; } };
  const wait = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));
  const svg = id => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", "#" + id); s.append(u); s.setAttribute("aria-hidden", "true"); return s; };

  const S = {
    demo: Q.get("demo") === "1", demoAuto: false, authed: true, version: "", ready: false,
    msgs: new Map(), lastId: 0, inboxId: 0, oldestId: null, noMore: false, loadingEarlier: false,
    streaming: false, unread: 0, lastProactive: null, routes: new Map(), settings: null, connections: null,
    agents: [], unreadBy: {},  // every agent, and unread replies from agents whose chat isn't open
  };

  // ---------------------------------------------------------------- API
  const realFetch = window.fetch.bind(window);
  const http = (path, init) => (S.demo ? window.ThetaDemo.fetch : realFetch)(path, Object.assign({credentials: "same-origin"}, init || {}));
  class AuthError extends Error {}
  async function api(path, init) {
    if (!S.authed && !/^\/api\/(health|login|passkeys\/)/.test(String(path || ""))) throw new AuthError("sign in");
    const r = await http(path, init);
    if (r.status === 401) { needLogin(); throw new AuthError("sign in"); }
    if (!r.ok) { // the server's reason when it gives one ({"error": "..."}), so a toast can say what to fix
      let why = ""; try { const j = await r.clone().json(); why = (j && typeof j.error === "string" && j.error) || ""; } catch (err) {}
      const e = new Error(why ? why[0].toUpperCase() + why.slice(1) + (/[.!?]$/.test(why) ? "" : ".") : `HTTP ${r.status}`); e.status = r.status; throw e;
    }
    return r.json();
  }
  const post = (path, body) => api(path, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body || {})});
  const timeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);

  // Is there a Theta server? "ok"; "none" when this page is plain files with no API behind it (a static preview: the
  // built-in demo is the only thing to show); "down" when the server exists but didn't answer (slow, offline,
  // restarting). Only "none" may show the demo: a real user must never see made-up data because their server was slow.
  async function detect() {
    if (S.demo) return "ok";
    let r;
    try { r = await timeout(realFetch("/api/health", {cache: "no-store", credentials: "same-origin"}), 8000); }
    catch (e) { return "down"; }
    let j = null; try { j = await r.json(); } catch (e) {}
    if (r.ok && j && j.ok) { S.version = j.version || ""; S.build = j.build || ""; return "ok"; }
    return r.status === 404 || (r.ok && !j) ? "none" : "down";
  }
  // keep trying a server that's down: every few seconds, sooner when the phone comes back online or the app is opened
  let retryT = 0, retryMs = 3000;
  function offline() {
    S.offline = true; renderHome();
    dock("offline", {err: true, icon: "i-bell", title: "Can't reach Theta right now", text: "Your messages are safe. I'll keep trying."});
    clearTimeout(retryT); retryT = setTimeout(reconnect, retryMs); retryMs = Math.min(retryMs * 1.6, 30000);
  }
  async function reconnect() {
    clearTimeout(retryT);
    const st = await detect();
    if (st !== "ok") return offline();
    try { S.offline = false; await loadAll(); retryMs = 3000; dock("offline", null); }
    catch (e) { if (e instanceof AuthError) showLogin(); else offline(); }
  }
  window.addEventListener("online", () => { if (!S.ready && !S.demo) reconnect(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !S.ready && !S.demo) reconnect(); });

  // SSE over a POST: fetch + a ReadableStream reader, parsing event:/data: frames
  async function readSSE(body, on) {
    const reader = body.getReader(), dec = new TextDecoder();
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
      on(ev, d);
    };
    try {
      for (;;) {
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

  // ---------------------------------------------------------------- markdown subset, built as DOM (never innerHTML)
  // **bold**, *italic*, `code`, [links](https://...) and bare https links, bullets, numbered lists, headings, ``` blocks.
  // [n] (or [1, 2]) right after a claim is a citation of meta.sources[n-1]: a small pill with the site's domain
  const INLINE = /(`[^`\n]+`)|(\*\*[^\n]+?\*\*)|(\[[^\]\n]+\]\([^)\s]+\))|(https:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?])|(\*[^*\s](?:[^*\n]*[^*\s])?\*)|(\n)|(\[\d{1,2}(?:\s*,\s*\d{1,2})*\](?!\())|(~~[^~\n]+~~)|(\b_[^_\s](?:[^_\n]*[^_\s])?_\b)/g;
  function safeHref(href) {
    try { const u = new URL(href); return u.protocol === "https:" ? u.href : null; } catch (e) { return null; }
  }
  // ---- cite: start (pure; tests/test_message_actions.py runs this block in node)
  function domain(href) {
    try { const u = new URL(String(href)); return u.protocol === "https:" && u.hostname ? u.hostname.replace(/^www\./, "") : null; } catch (e) { return null; }
  }
  // "[1]" or "[1, 2]" -> [{n, url, label, title}] when every number has an https source; else null (stays text)
  function citeParts(tok, sources) {
    if (!Array.isArray(sources) || !sources.length) return null;
    const out = [];
    for (const part of tok.slice(1, -1).split(",")) {
      const n = Number(part.trim()), s = sources[n - 1], d = s && typeof s.url === "string" ? domain(s.url) : null;
      if (!d) return null;
      out.push({n, url: new URL(s.url).href, label: d, title: String(s.title || d)});
    }
    return out.length ? out : null;
  }
  // "a claim [1]." drew the pill and then a lone "." (often wrapped onto its own line): put the stop first, "a claim. [1]",
  // with a no-break space so the pill stays with its sentence
  const CITE_PUNCT = /[ \t]*(\[\d{1,2}(?:\s*,\s*\d{1,2})*\])(?!\()([.,;:!?]+)/g;
  // markdown as the plain words someone reads (search results showed "> ", "[text](https://...)", "- " and "[1]")
  function plainText(src) {
    return String(src || "")
      .replace(/```[^\n]*\n?/g, "")
      .replace(/!?\[([^\]\n]+)\]\([^)\s]+\)/g, "$1")
      .replace(/[ \t]*\[\d{1,2}(?:\s*,\s*\d{1,2})*\]/g, "")
      .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/gm, "")
      .replace(/^\s*(?:>\s?|#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|\|)/gm, "")
      .replace(/\s*\|\s*$/gm, "").replace(/\s*\|\s*/g, " · ")
      .replace(/(\*\*|__|~~|`|\*)/g, "")
      .replace(/\s+/g, " ").trim();
  }
  // ---- cite: end
  function pill(c) {
    const a = el("a", "cite", c.label); a.href = c.url; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.title = c.title; a.setAttribute("aria-label", `Source ${c.n}: ${c.title} (${c.label})`); return a;
  }
  let mdSources = null; // the sources of the message md() is building
  function inline(parent, text, depth) {
    depth = depth || 0;
    if (mdSources && mdSources.length) text = text.replace(CITE_PUNCT, "$2\u00a0$1");
    let last = 0, m;
    const re = new RegExp(INLINE.source, "g");
    while ((m = re.exec(text))) {
      if (m.index > last) parent.append(text.slice(last, m.index));
      const tok = m[0];
      if (m[1]) parent.append(el("code", null, tok.slice(1, -1)));
      else if (m[2]) { const b = el("strong"); if (depth < 2) inline(b, tok.slice(2, -2), depth + 1); else b.textContent = tok.slice(2, -2); parent.append(b); }
      else if (m[3]) {
        const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok), href = mm && safeHref(mm[2]);
        if (href) { const a = el("a", null, mm[1]); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; parent.append(a); }
        else parent.append(mm ? mm[1] : tok);
      } else if (m[4]) {
        const href = safeHref(tok);
        if (href) { const a = el("a", null, tok.replace(/^https:\/\//, "")); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; parent.append(a); }
        else parent.append(tok);
      } else if (m[5]) { const i = el("em"); if (depth < 2) inline(i, tok.slice(1, -1), depth + 1); else i.textContent = tok.slice(1, -1); parent.append(i); }
      else if (m[6]) parent.append(el("br"));
      else if (m[7]) { const cs = citeParts(tok, mdSources); if (cs) cs.forEach(c => parent.append(pill(c))); else parent.append(tok); }
      else if (m[8]) { const d = el("s"); if (depth < 2) inline(d, tok.slice(2, -2), depth + 1); else d.textContent = tok.slice(2, -2); parent.append(d); }
      else if (m[9]) { const i = el("em"); if (depth < 2) inline(i, tok.slice(1, -1), depth + 1); else i.textContent = tok.slice(1, -1); parent.append(i); }
      last = re.lastIndex;
    }
    if (last < text.length) parent.append(text.slice(last));
  }
  function md(src, streaming, sources, opts) {
    mdSources = Array.isArray(sources) ? sources : null;
    src = String(src || "").replace(/\r\n?/g, "\n");
    if (streaming) { // close what's still open, so half-streamed **bold or `code` doesn't flash its markers
      if ((src.match(/\*\*/g) || []).length % 2) src += "**";
      if ((src.match(/`/g) || []).length % 2) src += "`";
    }
    const frag = document.createDocumentFragment();
    let para = [], list = null, code = null, codeWrap = null, quote = null, quoteLines = [], afterQuote = 0, table = [];
    // a finished ``` block gets a one-tap Copy button over its top-right corner (the
    // button is a sibling of the <pre>, positioned by .md-code in style.css); the copy
    // reads the code's own text, so nothing is ever pasted through HTML
    const finishCode = () => {
      if (!codeWrap) return;
      const src = code, wrap = codeWrap; codeWrap = null;
      const btn = el("button", "md-copy", "Copy"); btn.type = "button";
      btn.setAttribute("aria-label", "Copy code");
      btn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(src ? src.textContent || "" : ""); toast("Copied."); }
        catch (e) { toast("Couldn't copy."); }
      });
      wrap.prepend(btn);
    };
    // tables: "| a | b |" rows, with the "|---|---|" row under the header; wide ones scroll sideways in their own box.
    // The header row goes in a real <thead>, the rest in <tbody> (the artifact sheet and
    // the sticky header style both need them); without a separator row every row is a body row.
    const endTable = () => {
      if (!table.length) return;
      const cells = r => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
      const sep = table.length > 1 && /^[\s|:-]+$/.test(table[1]) && table[1].includes("-");
      const box = el("div", "md-table"), t = el("table");
      if (sep) {
        const thead = el("thead"), tr = el("tr");
        for (const c of cells(table[0])) { const th = el("th"); inline(th, c); tr.append(th); }
        thead.append(tr); t.append(thead);
      }
      const tbody = el("tbody");
      for (const r of (sep ? table.slice(2) : table)) {
        const tr = el("tr");
        for (const c of cells(r)) { const td = el("td"); inline(td, c); tr.append(td); }
        tbody.append(tr);
      }
      t.append(tbody);
      box.append(t); frag.append(box); table = [];
    };
    const flush = () => { endTable(); if (para.length) { const p = el("p"); inline(p, para.join("\n")); frag.append(p); para = []; } };
    const endQuote = () => { if (quote) { inline(quote, quoteLines.join("\n")); quote = null; quoteLines = []; afterQuote = 2; } };
    for (const line of src.split("\n")) {
      // "> " lines: a message someone sent, quoted (Theta.decorate turns it into a received-message card)
      const q = !code && /^\s*>\s?(.*)$/.exec(line);
      if (q) { flush(); list = null; if (!quote) { quote = el("blockquote", "q"); frag.append(quote); } quoteLines.push(q[1]); continue; }
      if (quote) endQuote();
      if (afterQuote && !code) {  // "From: Carson · Supervisor" (or "Name · role" in italics) right after it: who sent it
        if (!line.trim()) { afterQuote--; continue; }
        const last = frag.lastChild;
        if (last && last.tagName === "BLOCKQUOTE" && /^(?:from:|[*_]?[^.!?]{2,60}[*_]?\s+·\s)/i.test(line.trim()) && line.length < 240) {
          last.dataset.from = line.trim().replace(/^from:\s*/i, "").replace(/[*_]/g, ""); afterQuote = 0; continue;
        }
        afterQuote = 0;
      }
      if (/^\s*```/.test(line)) {
        if (code) { finishCode(); code = null; continue; }
        flush(); list = null;
        const lang = (line.match(/^\s*```\s*(\S*)/) || [])[1] || "";
        codeWrap = el("div", "md-code"); if (lang) codeWrap.dataset.lang = lang;
        const pre = el("pre"); code = el("code"); pre.append(code); codeWrap.append(pre); frag.append(codeWrap); continue;
      }
      if (code) { code.append((code.textContent ? "\n" : "") + line); continue; }
      if (/^\s*\|.*\|\s*$/.test(line)) { if (para.length) { const p = el("p"); inline(p, para.join("\n")); frag.append(p); para = []; } list = null; table.push(line); continue; }
      if (table.length) endTable();
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); list = null; frag.append(el("hr")); continue; }
      const b = /^\s*[-*•]\s+(.*)$/.exec(line), n = /^\s*(\d{1,3})[.)]\s+(.*)$/.exec(line), h = /^\s*#{1,6}\s+(.*)$/.exec(line);
      if (b || n) {
        flush();
        const type = b ? "ul" : "ol";
        if (!list || list.tagName.toLowerCase() !== type) { list = el(type); if (n && n[1] !== "1") list.start = Number(n[1]); frag.append(list); }
        const li = el("li"); inline(li, b ? b[1] : n[2]); list.append(li); continue;
      }
      if (!line.trim()) { flush(); list = null; continue; }
      if (list && /^\s{2,}\S/.test(line)) { list.lastChild.append(" "); inline(list.lastChild, line.trim()); continue; }
      if (h) {  // # and ## are section titles, ### a smaller heading, #### and below a label —
        // in chat they all flatten to h3/h4/h5 as before; opts.realHeadings (artifact sheet)
        // keeps the true h1/h2 levels instead
        flush(); list = null; const lvl = (/^\s*(#+)/.exec(line) || ["", "#"])[1].length;
        const e = el(opts && opts.realHeadings ? "h" + Math.min(lvl, 4) : (lvl <= 2 ? "h3" : lvl === 3 ? "h4" : "h5")); inline(e, h[1]); frag.append(e); continue;
      }
      list = null; para.push(line);
    }
    if (code) finishCode(); // an unclosed ``` at the end still gets its Copy button
    endQuote(); flush();
    mdSources = null;
    return frag;
  }

  // ---------------------------------------------------------------- views and history
  // no splash: the app launches straight into Home (view starts null so the first show()
  // runs for real, instead of early-returning on an initial "home")
  const views = ["login", "home", "chat"];
  let view = null;
  // a wide window (a desktop browser) shows Home and the chat side by side instead of one phone column
  const WIDE = matchMedia("(min-width: 1000px) and (min-height: 520px)");
  const pair = n => WIDE.matches && (n === "home" || n === "chat");
  function show(name) {
    if (view === name) return;
    if (listeners.view) for (const fn of listeners.view) { try { fn({from: view, to: name}, {}); } catch (err) { console.error(err); } }  // before the switch: features see both pages
    const wasShown = !$(name).hidden;
    view = name;
    for (const v of views) { const e = $(v); e.hidden = !(v === name || (pair(name) && (v === "home" || v === "chat"))); }
    const e = $(name);
    // cross-fade between pages (150ms) instead of a hard DOM swap; the re-trigger replays it
    if (!wasShown) { e.classList.remove("page-fade"); void e.offsetWidth; e.classList.add("page-fade"); }
    if (name === "chat" || (pair(name) && !wasShown)) { markRead(); requestAnimationFrame(() => { toBottom(false); }); }
    if (name === "home" || pair(name)) renderHome();
  }
  function applyWide() {
    document.documentElement.classList.toggle("wide", WIDE.matches);
    if (view === "home" || view === "chat") { const v = view; view = null; show(v); }
  }
  WIDE.addEventListener("change", applyWide);
  document.documentElement.classList.toggle("wide", WIDE.matches);
  const SHEETS = ["settings"];
  function render(st) {
    $("toast").hidden = true;  // a toast belongs to the screen it was shown on
    st = st || {v: "home"};
    if (!S.authed) return;
    show(st.v === "chat" ? "chat" : "home");
    // "connect" was its own sheet; it's now the Connections tab of Settings, and old links still land there
    const [sheet, tab] = reroute(st.sheet === "connect" ? "settings" : st.sheet, st.sheet === "connect" ? "connections" : st.tab);
    for (const s of SHEETS) { const open = sheet === s, e = $(s); if (open && e.hidden) openSheet(s); else if (!open && !e.hidden) closeSheetEl(e); }
    if (sheet === "settings") setTab(tab || "root");
  }
  const go = st => { history.pushState(st, "", location.href); render(st); };
  // Pages the owner merged or removed in the Dec 2 page review: old links land on the page that holds them now.
  // The old Settings list and its Apps and Workers pages are gone (the drawer's Settings list and the Apps page
  // replace them); Usage lives in Data and storage; Routines and Call history in Workers; Artifacts in Workspaces;
  // Shop in Spending & travel; Network in Memory. condense() below moves each merged page's content there.
  function reroute(sheet, tab) {
    if (sheet === "settings") {
      if (!tab || tab === "root" || tab === "agentwork") return ["settings-top", undefined];
      if (tab === "connections") return ["apps", undefined];
      if (tab === "usage") return ["settings", "data"];
    }
    const to = {routines: "workers", callhist: "workers", artifacts: "projects"}[sheet];
    if (to) return [to, undefined];
    if (sheet === "network") return ["settings", "memory"];
    return [sheet, tab];
  }
  const cur = () => history.state || {v: view === "chat" ? "chat" : "home"};
  addEventListener("popstate", e => { hideMenu(); closeAttach(); render(e.state); });

  // ---------------------------------------------------------------- toast, hint, dock
  let toastT = 0;
  function toast(msg, ms) {
    const t = $("toast"); t.textContent = msg; t.hidden = false; t.style.animation = "none"; void t.offsetWidth; t.style.animation = "";
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || 2800);
  }
  // cards docked above the composer: outages, limits, retries. Never a modal, never in the transcript.
  function dock(key, opts) {
    const d = $("dock"); let card = d.querySelector(`[data-key="${key}"]`);
    if (!opts) { if (card) card.remove(); return; }
    if (!card) { card = el("div", "sys"); card.dataset.key = key; d.append(card); }
    card.className = "sys" + (opts.err ? " err" : "");
    card.replaceChildren(svg(opts.icon || "i-bell"), el("b", null, opts.title));
    if (opts.text) card.append(el("p", null, opts.text));
    if (opts.actions) {
      const acts = el("div", "acts");
      for (const [label, fn, white] of opts.actions) { const b = el("button", white ? "btn-white" : "btn-dark", label); b.type = "button"; b.addEventListener("click", fn); acts.append(b); }
      card.append(acts);
    }
  }

  // ---------------------------------------------------------------- orbs
  const orbs = {};
  orbs.home = ThetaOrb.mount($("home-orb"), {dots: 520, scale: 1, hdr: true});  // hdr: the brighter-than-white light (web/hdr.js)
  orbs.head = ThetaOrb.mount($("head-orb"), {dots: 170, scale: 1.75, dotK: 1.6, glow: 0.7, maxDpr: 3, hdr: true});
  const both = (fn, ...a) => { orbs.head[fn](...a); orbs.home[fn](...a); };
  const setStatus = s => { orbs.head.setState(s); orbs.home.setState(s === "speaking" ? "speaking" : s); };

  // ---------------------------------------------------------------- chat thread
  const scroller = $("scroller"), thread = $("thread"), jump = $("jump");
  let stick = true, autoScroll = 0, prevTop = 0;
  const distBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  function toBottom(smooth) {
    closeBar(); // a jump to the bottom (jump button, chat title, new content) dismisses the bar, as scrolling used to
    autoScroll = performance.now() + (smooth ? 500 : 60);
    scroller.scrollTo({top: scroller.scrollHeight, behavior: smooth && !REDUCE.matches ? "smooth" : "auto"});
    jump.hidden = true; stick = true;
  }
  function follow(smooth) { if (view !== "chat" && !WIDE.matches) return; if (stick) toBottom(smooth); else jump.hidden = false; }
  scroller.addEventListener("scroll", () => {
    if (performance.now() > autoScroll) { stick = distBottom() < 90; if (stick) jump.hidden = true; }
    if (scroller.scrollTop < 160) loadEarlier();
    hideHint();
    // scrolling up in a thread dismisses the keyboard (reading, not typing); only on a real
    // user scroll, so programmatic jumps (new messages, focus) never steal the keyboard
    if (scroller.scrollTop < prevTop - 8 && performance.now() - lastUserScroll < 800) {
      const a = document.activeElement;
      if (a && (a.id === "c-text" || a.id === "home-text")) a.blur();
    }
    prevTop = scroller.scrollTop;
  }, {passive: true});
  for (const ev of ["touchstart", "touchmove", "wheel"]) scroller.addEventListener(ev, () => { autoScroll = 0; lastUserScroll = performance.now(); }, {passive: true});
  jump.addEventListener("click", () => toBottom(true));

  const fmtTime = t => new Date(t * 1000).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
  const SOURCES = {vantage: "an alert near you", brief: "your brief", reminder: "a reminder"};

  // ---- pace: start (pure: how a reply is split into bubbles, how long each one "types")
  // A short, chatty reply is split on its paragraph breaks into 2-4 bubbles, but only when every part is short and
  // there's no list, code, heading, image, citation or card in it. Anything longer or detailed stays one bubble
  // (and streams). The parts are the model's own text, cut only at blank lines.
  const SPLIT_PART = 160, SPLIT_MAX = 4, SPLIT_TOTAL = 480;
  const DETAILED = /```|^\s*(?:[-*•]|\d{1,3}[.)]|#{1,6}|>)\s/m;  // a quoted message (">") stays with its sender line
  function chatParts(text, meta) {
    text = String(text || "").trim(); meta = meta || {};
    if (!text || (Array.isArray(meta.sources) && meta.sources.length) || meta.task || (Array.isArray(meta.cards) && meta.cards.length) || meta.ack) return [text];
    if (text.length > SPLIT_TOTAL || DETAILED.test(text) || /\[(image|voice):/.test(text)) return [text];
    const parts = text.split(/\n[ \t]*\n/).map(x => x.trim()).filter(Boolean);
    if (parts.length < 2 || parts.length > SPLIT_MAX || parts.some(x => x.length > SPLIT_PART)) return [text];
    return parts;
  }
  // a typing beat: about 38 ms a character, at least 0.3 s, at most 1.8 s a bubble
  const typingMs = part => Math.round(Math.min(1800, Math.max(320, String(part || "").length * 38)));
  // a reply is "detailed" (it streams, as before) once it's long or has structure
  const detailed = buf => buf.length > SPLIT_TOTAL || DETAILED.test(buf);
  // "Reading your inbox" -> "read your inbox", for the line under a finished reply
  const PAST = {reading: "read", opening: "opened", searching: "searched", waking: "woke", drafting: "drafted", checking: "checked",
    looking: "looked", writing: "wrote", making: "made", calling: "called", browsing: "browsed", finding: "found", sending: "sent",
    getting: "got", running: "ran", planning: "planned", sorting: "sorted", adding: "added", saving: "saved", creating: "created",
    asking: "asked", loading: "loaded", summarizing: "summarized", generating: "generated", drawing: "drew", taking: "took",
    filling: "filled", clicking: "clicked", scrolling: "scrolled", moving: "moved", updating: "updated", reviewing: "reviewed",
    comparing: "compared", fetching: "fetched", watching: "watched", listening: "listened", thinking: "thought", reacting: "reacted",
    typing: "typed", choosing: "chose", picking: "picked", signing: "signed", setting: "set", archiving: "archived", trashing: "trashed",
    texting: "texted", pressing: "pressed", waiting: "waited", going: "went", attaching: "attached", removing: "removed",
    renaming: "renamed", copying: "copied", sharing: "shared", unsubscribing: "unsubscribed", marking: "marked", restoring: "restored",
    forgetting: "forgot", remembering: "remembered", digging: "dug", using: "used"};
  function pastTense(t) {
    t = String(t || "").trim(); const m = /^([A-Za-z]+)(.*)$/.exec(t);
    if (!m) return t;
    const w = m[1].toLowerCase();
    return (PAST[w] || (w[0] + w.slice(1))) + m[2];
  }
  function fmtDur(ms) {
    const s = Math.max(1, Math.round(Number(ms || 0) / 1000));
    return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s";
  }
  // "Took 6s · read your inbox, drafted the email": meta.timing and meta.activity (from the server), else the time
  // this phone measured. Nothing at all for a plain quick reply.
  // Clean, concise activity text: 1 word ("Thinking") or "<Verb> <short target>" (e.g. "Reading AGENTS.md")
  function cleanActivity(raw) {
    const s = String(raw || "").trim().replace(/[…\.]+$/, "");
    if (!s || /^(thinking|working|refining|processing|loading|connecting|reading prompt)/i.test(s)) return "Thinking";
    const mRead = /^(?:reading|opening|viewing|inspecting)\s+(.+)/i.exec(s);
    if (mRead) return "Reading " + mRead[1].replace(/[“”"]/g, "").split(/\s+/).slice(0, 3).join(" ");
    const mSearch = /^(?:searching|looking up|looking through)\s+(?:for\s+)?(.+)/i.exec(s);
    if (mSearch) return "Searching " + mSearch[1].replace(/[“”"]/g, "").split(/\s+/).slice(0, 3).join(" ");
    if (/calendar/i.test(s)) return /add|creat|mov|delet|updat/i.test(s) ? "Updating calendar" : "Checking calendar";
    if (/weather/i.test(s)) return "Checking weather";
    if (/call/i.test(s)) return "Calling";
    if (/research/i.test(s)) return "Researching";
    if (/screenshot|screen/i.test(s)) return "Inspecting screen";
    if (/command|terminal|shell|running/i.test(s)) return "Running";
    const words = s.replace(/[“”"]/g, "").split(/\s+/).filter(Boolean);
    return words.length <= 2 ? words.join(" ") : words.slice(0, 2).join(" ");
  }
  function afterText(meta, measuredMs) {
    meta = meta || {};
    // Completed replies with the Gemini-style Thoughts & Actions dropdown don't need a redundant bottom activity line
    if (Array.isArray(meta.trace) && meta.trace.length) return "";
    const acts = (Array.isArray(meta.activity) ? meta.activity : []).map(a => typeof a === "string" ? a : (a && a.text) || "").filter(a => a && !/^(thinking|connecting|reading prompt)/i.test(a.trim()));
    if (!acts.length) return "";
    return cleanActivity(acts[acts.length - 1]);
  }
  // screen effects, triggered by what a message says
  const FX_WORDS = [[/\bhappy\s+birthday\b|\bhbd\b/i, "balloons"], [/\bcongrat(?:s|ulations)\b/i, "confetti"], [/\bhappy\s+new\s+year\b/i, "fireworks"],
    [/\bpew\s*pew\b/i, "lasers"], [/\bhappy\s+anniversary\b/i, "celebration"]];
  const fxFor = text => { for (const [re, k] of FX_WORDS) if (re.test(String(text || ""))) return k; return null; };
  // ---- pace: end
  // screen effects (balloons, confetti...): a short, light canvas animation over the thread; skipped with
  // reduced motion. Each message plays its effect once.
  const fxPlayed = new Set();
  function playFx(kind, key) {
    if (!kind || REDUCE.matches || fxPlayed.has(key)) return;
    fxPlayed.add(key);
    const cv = el("canvas", "fx-canvas"); cv.setAttribute("aria-hidden", "true");
    cv.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:50";
    document.body.append(cv);
    const dpr = Math.min(2, devicePixelRatio || 1), W = cv.width = innerWidth * dpr, H = cv.height = innerHeight * dpr, g = cv.getContext("2d");
    const hues = kind === "lasers" ? [190, 280, 330] : [195, 220, 262, 330, 45];
    const n = kind === "balloons" ? 14 : kind === "lasers" ? 10 : 90, parts = [];
    for (let i = 0; i < n; i++) {
      const up = kind === "balloons";
      parts.push({x: Math.random() * W, y: up ? H + Math.random() * H * 0.4 : (kind === "fireworks" ? H * (0.2 + Math.random() * 0.3) : -Math.random() * H * 0.3),
        vx: (Math.random() - 0.5) * (kind === "fireworks" ? 14 : 3) * dpr, vy: (up ? -(2 + Math.random() * 2) : (kind === "fireworks" ? (Math.random() - 0.7) * 12 : 2 + Math.random() * 4)) * dpr,
        r: (up ? 26 + Math.random() * 14 : 3 + Math.random() * 4) * dpr, h: hues[i % hues.length], a: Math.random() * 6});
    }
    const t0 = performance.now();
    const frame = now => {
      const t = (now - t0) / 1000; g.clearRect(0, 0, W, H);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; if (kind !== "balloons") p.vy += 0.12 * dpr; p.a += 0.05;
        g.globalAlpha = Math.max(0, 1 - t / 2.6);
        g.fillStyle = `hsl(${p.h} 90% 62%)`;
        if (kind === "lasers") { g.strokeStyle = g.fillStyle; g.lineWidth = 3 * dpr; g.beginPath(); g.moveTo(p.x, 0); g.lineTo(p.x + Math.sin(p.a) * W * 0.3, H); g.stroke(); }
        else if (kind === "balloons") { g.beginPath(); g.ellipse(p.x + Math.sin(p.a) * 8 * dpr, p.y, p.r * 0.8, p.r, 0, 0, Math.PI * 2); g.fill(); }
        else { g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); g.restore(); }
      }
      if (t < 2.6) requestAnimationFrame(frame); else cv.remove();
    };
    requestAnimationFrame(frame);
  }

  // photos for the vision model: shrunk to at most 1600 px and sent as a data: URL (what the server reads)
  async function prepImages(imgs) {
    for (const i of imgs) {
      if (i.data || !i.blob) continue;
      try {
        const bmp = await createImageBitmap(i.blob), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
        i.data = c.toDataURL("image/jpeg", 0.85);
      } catch (e) {
        i.data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(i.blob); });
      }
    }
  }


  const UPLOAD = /^\/api\/uploads\/[0-9a-f]{32}$/;
  const viewUrl = new Map(); // /api/uploads/<id> -> the blob: URL this phone already has (no reload flash)
  // after the server has the message: keep its photos on Theta (the JPEG prepImages made, so an iPhone's HEIC
  // photo works too) and tie them to the message, so they show after a reload and on other devices
  async function attachImages(msg, imgs) {
    const urls = [];
    for (const i of imgs) {
      try {
        const r = await http("/api/uploads", {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({data: i.data})});
        const j = await r.json();
        if (r.ok && j.url) { urls.push(j.url); if (i.view) viewUrl.set(j.url, i.view); }
      } catch (e) {}
    }
    if (!urls.length) return;
    try { await post("/api/uploads/attach", {message_id: msg.id, urls}); msg.meta = Object.assign({}, msg.meta, {uploads: urls}); remember(msg); } catch (e) {}
  }
  function uploadsOf(m) {
    const u = (m.meta || {}).uploads;
    return (Array.isArray(u) ? u : []).filter(x => typeof x === "string" && (UPLOAD.test(x) || /^blob:/.test(x) || /^data:image\/(png|jpeg|gif|webp);/.test(x))).slice(0, 8);
  }
  function photoBubble(m, src) {
    const b = el("div", "msg photo " + (m.role === "user" ? "u" : "a")), img = el("img");
    img.alt = m.role === "user" ? "Photo you sent" : "Photo"; img.decoding = "async"; img.loading = "lazy";
    img.src = viewUrl.get(src) || src; img.draggable = false;
    img.addEventListener("load", () => b.classList.add("loaded"), {once: true});
    img.addEventListener("error", () => { b.classList.add("broken"); b.replaceChildren(el("span", "photo-gone", S.demo ? "(a photo)" : "This photo isn't available.")); }, {once: true});
    const open = el("button", "photo-open"); open.type = "button"; open.setAttribute("aria-label", "View photo full screen");
    b.append(img, open);
    return b;
  }
  function bubbles(m, streaming) {
    const meta = m.meta || {}, user = m.role === "user", out = [];
    for (const src of uploadsOf(m)) out.push(photoBubble(m, src));
    for (const f of (Array.isArray(meta.files) ? meta.files : []).slice(0, 5)) {
      if (!f || !/^[0-9a-f]{32}$/.test(String(f.id || ""))) continue;
      const b = el("div", "msg filemsg " + (user ? "u" : "a"));
      b.append(fileChip(String(f.name || "file"), f.size ? kb(f.size) : "", S.demo ? null : "/api/files/" + f.id)); out.push(b);
    }
    const text = m.text || "";
    if (text || (!out.length && !meta.silent)) {  // a silent reply (read, no words: server/quiet.py) has no bubble
      const parts = !user && !streaming ? chatParts(text, meta) : [text];
      parts.forEach((part, i) => {
        const b = el("div", "msg text " + (user ? "u" : "a"));
        if (user) b.textContent = part; else b.append(md(part, streaming, meta.sources));
        if (parts.length > 1) b.dataset.part = String(i);
        out.push(b);
      });
    }
    if (m.id != null) for (const b of out) {
      b.dataset.id = m.id;
      // on a mouse, a small "..." beside the bubble opens the same bar a long-press does
      if (!streaming) { const mb = el("button", "more-btn"); mb.type = "button"; mb.setAttribute("aria-label", "Message actions"); mb.setAttribute("aria-haspopup", "dialog"); mb.append(svg("i-more")); b.append(mb); }
    }
    return out;
  }
  function bubble(m, streaming) { return bubbles(m, streaming)[0]; }
  // tapbacks in the bubble's corner: yours and Theta's
  function tapbackBadges(m, pop) {
    const r = (m.meta || {}).reactions;
    if (!r || typeof r !== "object" || (!r.user && !r.theta)) return null;
    const box = el("div", "tbs");
    for (const who of ["theta", "user"]) {
      if (typeof r[who] !== "string" || !r[who]) continue;
      const t = el("span", "tb " + (who === "user" ? "mine" : "theirs") + (pop === who ? " pop" : ""), r[who]);
      t.setAttribute("role", "img"); t.setAttribute("aria-label", (who === "user" ? "You reacted " : "Theta reacted ") + r[who]);
      box.append(t);
    }
    return box;
  }
  // "1,234 in · 210 out · $0.0004": the finished reply's token use (meta.usage), never while streaming
  const fmtN = n => Number(n || 0).toLocaleString();
  const fmtUsd = c => c >= 1 ? c.toFixed(2) : c >= 0.01 ? c.toFixed(3) : c.toFixed(4);
  function usageLine(u) {
    const parts = [`${fmtN(u.in)} in`, `${fmtN(u.out)} out`];
    if (Number(u.cost_usd) > 0) parts.push("$" + fmtUsd(Number(u.cost_usd)));
    const d = el("div", "usage"), t = el("span", "u-txt", parts.join(" · ")); d.append(t);
    const full = `${fmtN(u.in)} tokens in${u.cached ? ` (${fmtN(u.cached)} cached)` : ""}, ${fmtN(u.out)} out` + (Number(u.cost_usd) > 0 ? `, about $${fmtUsd(Number(u.cost_usd))}` : "") + (u.model ? ` · ${u.model}` : "");
    t.title = full; t.setAttribute("aria-label", "Token use: " + full);
    return d;
  }
  function voteMark(v) {
    const i = el("span", "voted " + (v > 0 ? "up" : "down")); i.setAttribute("role", "img");
    i.setAttribute("aria-label", v > 0 ? "You liked this" : "You disliked this"); i.append(svg(v > 0 ? "i-like" : "i-dislike")); return i;
  }
  function sourcesRow(sources) {
    const seen = new Set(), row = el("div", "srcs"); row.setAttribute("role", "group"); row.setAttribute("aria-label", "Sources");
    row.append(el("span", "srcs-h", "Sources"));
    sources.forEach((s, i) => { const c = s && citeParts(`[${i + 1}]`, sources); if (c && !seen.has(c[0].url)) { seen.add(c[0].url); row.append(pill(c[0])); } });
    return seen.size ? row : null;
  }
  function taskCard(m) {
    const t = m.meta.task, state = t.state || "working", c = el("div", "task " + state);
    const cv = el("canvas"); cv.setAttribute("aria-hidden", "true");
    const txt = el("div", "t-txt"); txt.append(el("b", null, t.title || m.text || "Working on it"), el("span", null, {working: "Working on it…", done: "Done", failed: "Didn't finish", waiting: "Needs you"}[state] || state));
    c.append(cv, txt);
    requestAnimationFrame(() => { const o = ThetaOrb.mount(cv, Object.assign({dots: 150, scale: 1.7, dotK: 1.6, glow: 0.6, maxDpr: 3}, agentLook())); o.setState(state === "working" ? "working" : state === "waiting" ? "waiting" : "idle"); });
    return c;
  }
  // one message as a row: (the "Theta texted you" line) + bubble(s) or task card + (choice chips) + quiet lines
  function item(m, opts) {
    opts = opts || {};
    const row = el("div", "item " + (m.role === "user" ? "from-u" : "from-a")); row.dataset.key = m.id != null ? "m" + m.id : m.cid;
    row.dataset.role = m.role; row.dataset.t = String(Math.round(m.t || Date.now() / 1000));
    const meta = m.meta || {};
    if (meta.proactive && m.role === "assistant") {
      const t = el("div", "texted" + (opts.fresh ? " fresh" : ""), "Theta texted you · " + fmtTime(m.t || Date.now() / 1000));
      row.append(t);
    }
    if (m.role === "assistant" && !meta.ack && !meta.task && Array.isArray(meta.trace) && meta.trace.length) {
      const td = traceDropdown(meta);
      if (td) row.append(td);
    }
    let main, all;
    if (meta.task && typeof meta.task === "object") { main = taskCard(m); all = [main]; }
    else { all = bubbles(m); main = all.find(b => b.classList.contains("text")) || all[0]; }
    if (meta.silent) row.classList.add("silent");
    for (const b of all) {
      if (opts.pending) b.classList.add("pending");
      if (opts.fresh) { b.classList.add("fresh"); setTimeout(() => b.classList.add("settled"), 2500); }
      else if (opts.anim) b.classList.add("new");
      row.append(b);
    }
    if (meta.effect && main && main.classList.contains("text")) applyEffect(main, meta.effect, !!opts.effectNow);
    const tbs = all.length ? tapbackBadges(m, opts.popTb) : null;
    if (tbs) { all[0].append(tbs); row.classList.add("has-tb"); }
    // cards sit right under the words that brought them, before the status, sources and token lines (a link Theta
    // shared showed up below all of those, apart from the message it belonged to)
    // cards you act on (approvals, questions, checklists...) stay in full; the ones that only tell you something
    // (events, weather, emails, links, places) and the sources fold into one dropdown, so they don't crowd the words
    const infoCards = [];
    if (Array.isArray(meta.cards) && m.role === "assistant") {
      for (const c of meta.cards) {
        const fn = c && cardKinds[c.type];
        if (!fn) continue;
        if (TRAY.has(c.type)) { infoCards.push(c); continue; }
        try { const node = fn(c, m); if (node) { node.classList.add("card"); row.append(node); } } catch (err) { console.error(err); }
      }
    }
    const trayNode = m.role === "assistant" && !meta.ack && !meta.task ? tray(infoCards, Array.isArray(meta.sources) ? meta.sources : [], m) : null;
    if (trayNode) row.append(trayNode);
    if (Array.isArray(meta.actions) && meta.actions.length && m.role === "assistant") row.append(actionChips(meta.actions, m));
    if (m.role === "assistant" && !meta.ack && !meta.task && !(meta.silent && !(meta.tools || []).length)) {  // a silent read shows nothing; a silent act shows what it did
      const after = afterText(meta, opts.measuredMs);
      if (after) row.append(activityLine(after, m, false));
      const src = !trayNode && Array.isArray(meta.sources) && meta.sources.length ? sourcesRow(meta.sources) : null;
      if (src) row.append(src);
      if (meta.note) row.append(el("div", "note", String(meta.note)));
      const hasUse = meta.usage && typeof meta.usage === "object" && (meta.usage.in || meta.usage.out);
      if (hasUse || meta.vote) {
        const u = hasUse ? usageLine(meta.usage) : el("div", "usage bare");
        if (meta.vote) u.prepend(voteMark(meta.vote));
        row.append(u);
      }
    }
    if (m.role === "user" && meta.edited) row.append(el("div", "usage edited", "Edited"));
    for (const d of decorators) { try { d(m, row, main); } catch (err) { console.error(err); } }
    // the time, shown when you swipe the thread left
    const st = el("time", "stamp", fmtTime(m.t || Date.now() / 1000)); st.setAttribute("aria-hidden", "true"); row.append(st);
    return row;
  }
  // the status line: live under the working globe ("Reading your inbox · 4s"), or under a finished reply
  // ("Took 6s · read your inbox"). Tapping it tells features (the live browser view listens for this).
  function activityLine(text, m, live) {
    const b = el("button", "activity-line" + (live ? " live" : ""));
    b.type = "button"; if (m && m.id != null) b.dataset.msg = m.id;
    b.append(el("span", "al-txt", text));
    b.setAttribute("aria-label", (live ? "Theta is " : "What Theta did: ") + text);
    return b;
  }
  // ---- Gemini-style Thoughts & Actions dropdown (max 7 words on summary & each action)
  function maxWords(s, n) {
    return String(s || "").trim().split(/\s+/).filter(Boolean).slice(0, n || 7).join(" ");
  }
  function traceDropdown(meta) {
    const steps = Array.isArray(meta.trace) ? meta.trace : [];
    const thoughts = [], actions = [];
    for (const st of steps) {
      if (st && st.thought && String(st.thought).trim()) thoughts.push(String(st.thought).trim());
      if (st && Array.isArray(st.actions)) {
        for (const a of st.actions) if (a && (a.summary || a.name)) actions.push(a);
      }
    }
    if (!thoughts.length && !actions.length) return null;
    const ms = meta.timing && meta.timing.total_ms ? Math.round(meta.timing.total_ms / 1000) : 0;
    const dur = ms >= 1 ? `${ms}s` : "";
    let label = "Show thinking";
    if (thoughts.length && actions.length) {
      label = `Thought · ${actions.length} ${actions.length === 1 ? "action" : "actions"}${dur ? " · " + dur : ""}`;
    } else if (actions.length === 1) {
      label = maxWords(actions[0].summary || actions[0].name, 7);
    } else if (actions.length > 1) {
      label = `${actions.length} actions${dur ? " · " + dur : ""}`;
    } else if (dur) {
      label = `Show thinking · ${dur}`;
    }
    label = maxWords(label, 7);
    const box = el("div", "think-dd");
    const btn = el("button", "think-sum");
    btn.type = "button";
    btn.setAttribute("aria-expanded", "false");
    const dot = el("span", "think-dot"); dot.setAttribute("aria-hidden", "true");
    const chev = svg("i-chev"); chev.classList.add("think-chev");
    btn.append(dot, el("span", "think-lbl", label), chev);
    const body = el("div", "think-body");
    body.hidden = true;
    let built = false;
    const build = () => {
      if (actions.length) {
        const aWrap = el("div", "think-acts");
        for (const a of actions) {
          const r = el("div", "think-act" + (a.ok === false ? " err" : ""));
          const stDot = el("span", "ta-dot"); stDot.setAttribute("aria-hidden", "true");
          r.append(stDot, el("span", null, maxWords(a.summary || ("Used " + String(a.name || "").replace(/_/g, " ")), 7)));
          aWrap.append(r);
        }
        body.append(aWrap);
      }
      if (thoughts.length) {
        const tWrap = el("div", "think-txt", thoughts.join("\n\n"));
        body.append(tWrap);
      }
      built = true;
    };
    btn.addEventListener("click", () => {
      if (!built) build();
      body.hidden = !body.hidden;
      btn.setAttribute("aria-expanded", String(!body.hidden));
      box.classList.toggle("open", !body.hidden);
    });
    box.append(btn, body);
    return box;
  }
  // ---- the dropdown under a message: "3 events · 70° clear · 4 sources ⌄", opening to one compact row each
  const TRAY = new Set(["event", "weather", "email", "link", "place", "stock", "quote", "table", "steps", "comparison", "summary", "receipt", "note"]);
  const compactKinds = {};  // one-line renderers (cards.js): Theta.compact(type, fn)
  function tray(cards, sources, m) {
    const uniq = [], seen = new Set();
    sources.forEach((s, i) => { const c = s && citeParts(`[${i + 1}]`, sources); if (c && !seen.has(c[0].url)) { seen.add(c[0].url); uniq.push(c[0]); } });
    if (!cards.length && !uniq.length) return null;
    const n = t => cards.filter(c => c.type === t).length, plural = (k, w, ws) => k === 1 ? `1 ${w}` : `${k} ${ws}`;
    const parts = [];
    const ev = cards.filter(c => c.type === "event");
    if (ev.length === 1) parts.push(ev[0].title); else if (ev.length) parts.push(plural(ev.length, "event", "events"));
    const wx = cards.find(c => c.type === "weather"); if (wx) parts.push(`${Math.round(Number(wx.temp) || 0)}° ${wx.condition || ""}`.trim());
    if (n("email")) parts.push(plural(n("email"), "email", "emails"));
    const links = cards.filter(c => c.type === "link");
    if (links.length === 1 && !parts.length) parts.push(links[0].title || links[0].site || "1 link"); else if (links.length) parts.push(plural(links.length, "link", "links"));
    if (n("place")) parts.push(plural(n("place"), "place", "places"));
    for (const t of ["stock", "quote"]) if (n(t)) parts.push(plural(n(t), t, t + "s"));
    if (uniq.length) parts.push(plural(uniq.length, "source", "sources"));
    const box = el("div", "tray"), sum = el("button", "tray-sum"), list = el("div", "tray-list");
    sum.type = "button"; sum.setAttribute("aria-expanded", "false");
    const chev = svg("i-chev"); chev.classList.add("tray-chev");
    sum.append(el("span", "tray-txt", parts.join(" · ")), chev);
    list.hidden = true;
    let built = false;
    const build = () => {
      for (const c of cards) {
        const fn = compactKinds[c.type] || cardKinds[c.type];
        try { const node = fn && fn(c, m); if (node) { node.classList.add("tray-row"); list.append(node); } } catch (err) { console.error(err); }
      }
      for (const s of uniq) {
        const a = el("a", "tray-row tray-src"); a.href = s.url; a.target = "_blank"; a.rel = "noopener noreferrer";
        a.append(el("span", "tray-n", String(s.n)), el("span", "tray-st", s.title || s.label), el("span", "tray-site", s.label));
        list.append(a);
      }
      built = true;
    };
    sum.addEventListener("click", () => {
      if (!built) build();
      list.hidden = !list.hidden; sum.setAttribute("aria-expanded", String(!list.hidden)); box.classList.toggle("open", !list.hidden);
      if (!list.hidden) requestAnimationFrame(() => list.scrollIntoView({block: "nearest", behavior: REDUCE.matches ? "auto" : "smooth"}));
    });
    box.append(sum, list);
    return box;
  }
  const decorators = []; // features add things to a message (images, call transcripts): Theta.decorate(fn)
  const cardKinds = {};  // meta.cards [{type, ...}] -> Theta.card(type, fn(card, message) -> element)
  const listeners = {};  // live chat stream events (user, route, ack, tool, activity, delta, done...): Theta.on(ev, fn)
  function actionChips(actions, m) {
    const wrap = el("div", "actions"); wrap.setAttribute("role", "group"); wrap.setAttribute("aria-label", "Reply options");
    const usedKey = "protos:acted:" + m.id, used = store(usedKey);
    for (const a of actions.slice(0, 4)) {
      if (!a || !a.label) continue;
      const b = el("button", "act pressable", String(a.label)); b.type = "button";
      if (used && used === String(a.label)) b.classList.add("picked");
      b.addEventListener("click", () => {
        if (wrap.classList.contains("used") || S.streaming) return;
        wrap.classList.add("used"); b.classList.add("picked"); store(usedKey, String(a.label));
        send(String(a.value != null ? a.value : a.label), {show: String(a.label)});
      });
      wrap.append(b);
    }
    if (used) wrap.classList.add("used");
    return wrap;
  }
  function remember(m) {
    if (m.id == null) return;
    S.msgs.set(m.id, m);
    if (m.id > S.lastId) S.lastId = m.id;
    if (S.oldestId == null || m.id < S.oldestId) S.oldestId = m.id;
    if (m.meta && m.meta.proactive && (!S.lastProactive || m.id > S.lastProactive.id)) S.lastProactive = m;
  }
  function appendMsg(m, opts) {
    if (m.id != null && S.msgs.has(m.id) && thread.querySelector(`[data-key="m${m.id}"]`)) return null;
    remember(m);
    const row = item(m, opts);
    // keep id order: a message that arrives late (e.g. from the inbox) goes before any newer one already shown
    const later = m.id == null ? null : [...thread.querySelectorAll('[data-key^="m"]')].find(n => +n.dataset.key.slice(1) > m.id);
    if (later) thread.insertBefore(row, later); else thread.append(row);
    regroup();
    return row;
  }
  function emptyState() {
    if (thread.children.length) return;
    const c = el("div", "sys");
    c.append(svg("i-bell"), el("b", null, "Say hi to Theta"), el("p", null, "It picks the right model for each message, answers in one voice, and texts you first when something matters."));
    c.dataset.key = "welcome"; thread.append(c);
  }


  // ---------------------------------------------------------------- the thread's rhythm: groups, times, receipts
  // Messages from the same side within a minute of each other are one group: 2 px apart, the tail only on the
  // last bubble. More than 15 minutes between messages puts a centered time between them ("Today 9:41 AM").
  const GROUP_S = 60, SEP_S = 15 * 60;
  function sepText(t) {
    const d = new Date(t * 1000), now = new Date(), day = 86400000;
    const start = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((start(now) - start(d)) / day), time = fmtTime(t);
    if (diff === 0) return ["Today", time];
    if (diff === 1) return ["Yesterday", time];
    if (diff > 1 && diff < 7) return [d.toLocaleDateString([], {weekday: "long"}), time];
    return [d.toLocaleDateString([], {weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric"}), time];
  }
  function sepEl(t) {
    const [day, time] = sepText(t), s = el("div", "tsep"); s.dataset.t = String(t);
    s.append(el("b", null, day), " " + time); s.setAttribute("role", "separator"); return s;
  }
  const isBubble = c => c.classList.contains("msg") && !c.hidden;
  function regroup() {
    let prev = null, lastT = null;
    for (const n of [...thread.children]) {
      if (n.classList.contains("tsep")) { if (!n.nextElementSibling || !n.nextElementSibling.classList.contains("item")) n.remove(); continue; }
      if (!n.classList.contains("item")) { prev = null; continue; } // the working globe, cards: a group ends
      const t = Number(n.dataset.t) || 0, role = n.dataset.role;
      let sep = n.previousElementSibling && n.previousElementSibling.classList.contains("tsep") ? n.previousElementSibling : null;
      const need = !!t && (lastT == null || t - lastT > SEP_S);
      if (need && (!sep || sep.dataset.t !== String(t))) { const ns = sepEl(t); if (sep) sep.replaceWith(ns); else thread.insertBefore(ns, n); sep = ns; }
      else if (!need && sep) { sep.remove(); sep = null; }
      if (t) lastT = t;
      const bs = [...n.children].filter(isBubble);
      const cont = !!(prev && prev.open && prev.role === role && !sep && t && prev.t && t - prev.t <= GROUP_S && bs.length && !n.querySelector(".texted"));
      n.classList.toggle("g-cont", cont);
      if (cont) prev.last.classList.remove("tail");
      bs.forEach((b, i) => b.classList.toggle("tail", i === bs.length - 1));
      // a row ends its group when something sits under its last bubble (token use, sources, chips, a card)
      const tailEnd = [...n.children].filter(c => !c.hidden && !c.classList.contains("stamp") && !c.classList.contains("receipt") && getComputedStyle(c).display !== "none").pop();
      prev = bs.length ? {role, t, last: bs[bs.length - 1], open: tailEnd === bs[bs.length - 1]} : null;
    }
  }
  // "Delivered" under your message once Theta's server has it; "Read 9:41 AM" when Theta starts on its reply. Only
  // while your message is the newest thing in the chat (like any texting app): Theta's reply replaces it.
  function receipt(row, state, t) {
    thread.querySelectorAll(".receipt").forEach(r => r.remove());
    if (!state || !row || !row.isConnected) return;
    const r = el("div", "receipt" + (state === "read" ? " read" : ""));
    r.append(el("b", null, state === "read" ? "Read" : "Delivered"));
    if (state === "read") r.append(" " + fmtTime(t || Date.now() / 1000));
    row.append(r);
  }
  function historyReceipt() {
    const items = [...thread.querySelectorAll(".item[data-key^='m']")], last = items[items.length - 1];
    if (last && last.classList.contains("silent")) {  // Theta read it and had nothing to add
      const prev = items[items.length - 2];
      receipt(prev && prev.dataset.role === "user" ? prev : null, "read", Number(last.dataset.t) || null); return;
    }
    receipt(last && last.dataset.role === "user" ? last : null, "delivered");
  }

  // swipe the thread left to see every message's time, as in a texting app; it springs back when you let go
  const PEEK = 72;
  let swipe = null;
  thread.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse" || e.target.closest("button, a, input, .tb-more")) { swipe = null; return; }
    swipe = {x: e.clientX, y: e.clientY, id: e.pointerId, on: false};
  });
  thread.addEventListener("pointermove", e => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (!swipe.on) {
      if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.3) { swipe.on = true; thread.classList.remove("peek-back"); thread.classList.add("peek"); clearTimeout(pressT); pressAt = null; closeBar(); }
      else if (Math.abs(dy) > 12) { swipe = null; return; } else return;
    }
    const d = Math.min(0, dx + 10), x = d < -PEEK ? -PEEK - (-d - PEEK) * 0.18 : d;
    thread.style.setProperty("--peek", x.toFixed(1) + "px");
  });
  const endSwipe = e => {
    if (!swipe || (e && e.pointerId !== swipe.id)) return;
    const was = swipe.on; swipe = null;
    if (!was) return;
    thread.classList.add("peek-back"); thread.style.setProperty("--peek", "0px");
    setTimeout(() => { if (!swipe) thread.classList.remove("peek", "peek-back"); }, 420);
  };
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) thread.addEventListener(ev, endSwipe);

  // ---------------------------------------------------------------- agents: one chat each
  const agentOf = id => S.agents.find(a => a.id === id) || null;
  function agentName(id) {
    const a = agentOf(id || BOT);
    if (!a || a.id === "theta") return (S.settings && S.settings.bot_name) || "Theta";
    return a.name;
  }
  // the header, the box and the header globe take on the open agent (Theta's own name and look come from Settings)
  // an agent's globes wear its own look (server/agents.py: color, look.style, look.dot); Theta's use the global one
  function agentLook() {
    const a = agentOf(BOT);
    return {color: a && a.color ? a.color : undefined, style: a && a.look ? a.look.style : undefined, shape: a && a.look ? a.look.dot : undefined};
  }
  function applyAgent() {
    const a = agentOf(BOT), name = agentName();
    const cn = document.querySelector("#chat-name span"); if (cn) cn.textContent = name;
    $("chat-name").setAttribute("aria-label", name);
    if (ta) { if (!form.classList.contains("has-suggest")) ta.placeholder = "Ask " + name; ta.setAttribute("aria-label", "Message " + name); }
    const lk = agentLook();
    Object.assign(orbs.head.opt, lk); orbs.head._lk = null;
    const th = agentOf("theta");
    if (th && th.color) {
      if (window.ThetaOrb && ThetaOrb.setColor) ThetaOrb.setColor(th.color);
      orbs.home.opt.color = th.color; orbs.home._lk = null;
    }
    document.documentElement.dataset.agent = BOT;
    Theta.emit("agents", {open: BOT});
  }
  async function loadAgents() {
    try { const list = await api("/api/bots"); if (Array.isArray(list) && list.length) S.agents = list; } catch (e) {}
    if (!S.agents.length) S.agents = [{id: "theta", name: "Theta", builtin: true}];
    if (!agentOf(BOT)) { BOT = "theta"; store("theta:agent", null); }
    Theta.emit("agents", {list: S.agents});
    return S.agents;
  }
  // open another agent's chat: its own history, its own name and color. Not while a reply or queued message is
  // still on its way (they belong to the chat that's open).
  async function switchAgent(id) {
    if (id === BOT) return true;
    if (!agentOf(id)) await loadAgents();
    if (!agentOf(id)) { toast("That agent isn't there anymore."); return false; }
    if (S.streaming || later.length) { toast("One sec, " + agentName() + " is still answering."); return false; }
    BOT = id; store("theta:agent", id === "theta" ? null : id);
    S.msgs.clear(); S.oldestId = null; S.noMore = false; S.lastId = 0; delete S.unreadBy[id];
    thread.replaceChildren(); applyAgent();
    try { await loadHistory(); } catch (e) {}
    toBottom(false);
    return true;
  }

  // ---------------------------------------------------------------- history
  async function loadHistory() {
    const d = await api(`/api/messages?bot=${BOT}&limit=${PAGE}`);
    const list = d.messages || [];
    thread.replaceChildren();
    for (const m of list) { remember(m); thread.append(item(m)); }
    regroup(); historyReceipt();
    S.inboxId = list.length ? list[list.length - 1].id : 0;
    S.noMore = list.length < PAGE;
    $("earlier").textContent = S.noMore && list.length ? `This is the start of your chat with ${agentName()}.` : "";
    emptyState();
    suggestFor = null; setTimeout(refreshSuggest, 300);
  }
  async function loadEarlier() {
    if (S.noMore || S.loadingEarlier || S.oldestId == null || view !== "chat") return;
    S.loadingEarlier = true; $("earlier").textContent = "Loading earlier…";
    try {
      const d = await api(`/api/messages?bot=${BOT}&before=${S.oldestId}&limit=${EARLIER}`), list = (d.messages || []).filter(m => !S.msgs.has(m.id));
      const h0 = scroller.scrollHeight, top0 = scroller.scrollTop, frag = document.createDocumentFragment();
      for (const m of list) { remember(m); frag.append(item(m)); }
      thread.prepend(frag); regroup();
      scroller.scrollTop = top0 + (scroller.scrollHeight - h0); // keep the view where it was
      S.noMore = (d.messages || []).length < EARLIER;
      $("earlier").textContent = S.noMore ? `This is the start of your chat with ${agentName()}.` : "";
    } catch (e) { $("earlier").textContent = ""; }
    finally { S.loadingEarlier = false; }
  }

  // ---------------------------------------------------------------- inbox: new messages, incl. Theta texting first
  async function poll(force) {
    if (S.streaming) { S.pollAfter = true; return; } // checked again as soon as the reply is in
    if (!S.authed || !S.ready || (!force && document.visibilityState !== "visible")) return;
    try {
      // the cursor moves only with what the inbox (or history) returned: a proactive text stored while a reply was
      // streaming has a lower id than that reply, and must not be skipped
      const d = await api(`/api/inbox?since=${S.inboxId}`);
      dock("offline", null); if (S.offline) { S.offline = false; renderHome(); }
      for (const m of d.messages || []) {
        if (m.id > S.inboxId) S.inboxId = m.id;
        if (m.bot && m.bot !== BOT) {  // another agent's chat: a badge on its button, not a bubble in this one
          if (m.role === "assistant" && S.agents.some(a => a.id === m.bot)) { S.unreadBy[m.bot] = (S.unreadBy[m.bot] || 0) + 1; Theta.emit("agents", {unread: m.bot}); }
          continue;
        }
        if (!S.msgs.has(m.id)) incoming(m);
      }
    } catch (e) {
      if (!(e instanceof AuthError) && !e.status) { dock("offline", {err: true, icon: "i-bell", title: "Can't reach Theta right now", text: "Your messages are safe. I'll keep trying."}); if (!S.offline) { S.offline = true; renderHome(); } }
    }
  }
  function incoming(m) {
    const w = thread.querySelector('[data-key="welcome"]'); if (w) w.remove();
    const fresh = m.role === "assistant";
    appendMsg(m, {fresh, anim: !fresh});
    if (m.role === "assistant") {
      orbs.head.ack(); orbs.home.ack();
      receipt(null);
      if (view === "chat" && document.visibilityState === "visible") { haptic("light"); playFx(fxFor(m.text), m.id); }
      if (view !== "chat") { S.unread++; renderHome(); }
      if (Array.isArray((m.meta || {}).actions) || /\?\s*$/.test(m.text || "")) setStatus("waiting");
      setTimeout(refreshSuggest, 200);
    }
    follow(true);
  }
  setInterval(poll, POLL_MS);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") poll(); });
  addEventListener("protos:inbox", () => poll());
  addEventListener("online", () => poll());

  // ---------------------------------------------------------------- sending
  // A short, chatty reply is held until it's complete, then lands as one or a few bubbles, each after a typing
  // beat (pacing, presentation only: never longer than a person typing those words would take from the moment
  // Theta read your message). A long or detailed reply streams as it's written. LONG_WAIT_MS: a short reply that
  // still isn't finished by then starts showing as it comes, so nothing ever hangs behind the globe.
  const LONG_WAIT_MS = 1500;
  async function send(text, opts) {
    opts = opts || {};
    text = String(text || "").trim();
    const imgs = Array.isArray(opts.images) ? opts.images.filter(Boolean).slice(0, 4) : [];
    const sendFiles = Array.isArray(opts.files) ? opts.files : [];
    if (!text && !imgs.length && !sendFiles.length) return null;
    setSuggest(""); suggestFor = null;
    if (S.streaming) { // Theta is still working: the message queues above the box and sends when the reply ends;
      // "Send now" on it steers the turn in progress instead (server/runtime.py)
      if (opts.edit != null) { toast("One sec, Theta's still answering."); return null; }
      if (opts.now && !imgs.length && !sendFiles.length) return steer(text, opts);
      enqueue(text, opts); return null;
    }
    if (!WIDE.matches && view !== "chat") go({v: "chat"});
    const w = thread.querySelector('[data-key="welcome"]'); if (w) w.remove();
    dock("retry", null);
    // "Try again" reuses the id: if the server did get the first send (the stream dropped mid-answer), it hands back
    // that reply instead of answering twice
    const cid = opts.cid || "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const editId = opts.edit != null ? Number(opts.edit) : null, before = editId != null ? S.msgs.get(editId) : null;
    let row = editId != null ? thread.querySelector(`[data-key="m${editId}"]`) : null, userMsg = null;
    if (editId != null && !row) { toast("That message isn't on screen anymore."); return null; }
    if (row) { // editing: the same bubble takes the new words; the replies under it go when the server says so
      const ub0 = row.querySelector(".msg.text") || row.querySelector(".msg"); ub0.textContent = text; ub0.classList.add("pending");
    } else {
      const local = {id: null, cid, role: "user", text: opts.show || text, t: Date.now() / 1000,
        meta: Object.assign(imgs.length ? {uploads: imgs.map(i => i.view || i.url), images: imgs.length} : {}, opts.effect ? {effect: opts.effect} : {},
          sendFiles.length ? {files: sendFiles} : {})};
      row = item(local, {pending: true, effectNow: true}); thread.append(row);
      // optimistic: the message is on screen the moment you tap, with a 180ms slide-up + fade
      row.querySelectorAll(".msg").forEach(b => b.classList.add("msg-in"));
      if (opts.effect === "slam") { thread.classList.remove("jolt"); void thread.offsetWidth; thread.classList.add("jolt"); setTimeout(() => thread.classList.remove("jolt"), 700); }
    }
    let ub = row.querySelector(".msg.text") || row.querySelector(".msg");
    regroup(); receipt(null);
    haptic("light");
    playFx(fxFor(text), "c:" + cid);
    toBottom(true);
    S.streaming = true; busy(true); renderLater();
    const t0 = performance.now();
    // acknowledged: one pulse; then working: the swirl, in a small bubble where the reply will appear
    orbs.head.ack(); setStatus("working");
    const prow = el("div", "pending-row"), pend = el("div", "pending-orb");
    pend.setAttribute("role", "status"); pend.setAttribute("aria-label", "Theta is typing");
    prow.append(pend); thread.append(prow);
    const porb = typing(pend); porb.ack(); porb.setState("working");
    follow(true);

    // the live status line: what Theta is doing right now, and for how long
    let live = null, liveTick = 0, liveText = "", liveKind = "", liveAt = 0;
    const drawLive = () => {
      if (!live) return;
      live.querySelector(".al-txt").textContent = liveText;
    };
    const setLive = (d) => {
      if (!d || !d.text) return;
      const clean = cleanActivity(d.text);
      if (d.state === "done") { if (clean === liveText) live && live.classList.add("idle"); return; }
      if (clean !== liveText) liveAt = performance.now();
      liveText = clean; liveKind = d.kind || "";
      if (!live) { live = activityLine(liveText, userMsg, true); prow.append(live); liveTick = setInterval(drawLive, 1000); }
      live.classList.remove("idle"); live.classList.toggle("browse", liveKind === "browse" || liveKind === "pc");
      live.setAttribute("aria-label", liveText);
      pend.setAttribute("aria-label", liveText);
      drawLive(); follow(false);
    };
    const thinkT = setTimeout(() => {
      if (!live && !shown && !reply) setLive({text: "Thinking"});
    }, 700);
    let read = false, readAt = 0;
    const markRead = () => { if (read) return; read = true; readAt = performance.now(); if (userMsg) receipt(row, "read"); };

    let route = null, reply = null, buf = "", shown = null, firstAt = 0, frame = 0, timer = 0, sawReact = false;
    // streaming: finished paragraphs are rendered once and kept; only the paragraph still being written is rendered
    // again each frame (it re-parsed the whole reply every frame: 100 ms frames and jumps on long answers)
    let doneSrc = "", doneBox = null, tailBox = null;
    const draw = () => {
      frame = 0; if (!shown) return;
      if (!doneBox) { doneBox = el("div", "md-done"); tailBox = el("div", "md-tail"); shown.replaceChildren(doneBox, tailBox); }
      let cut = buf.lastIndexOf("\n\n");
      while (cut > 0 && (buf.slice(0, cut).split("\u0060\u0060\u0060").length - 1) % 2) cut = buf.lastIndexOf("\n\n", cut - 1);  // never inside a code block
      const done = cut > 0 ? buf.slice(0, cut) : "";
      if (done !== doneSrc) { doneSrc = done; doneBox.replaceChildren(md(done)); }
      tailBox.replaceChildren(md(cut > 0 ? buf.slice(cut + 2) : buf, true));
      follow(false);
    };
    const startShow = () => {
      if (shown || reply) return;
      clearTimeout(timer);
      const from = typedFrom(porb);
      prow.remove(); porb.destroy(); clearInterval(liveTick);
      receipt(null);
      shown = el("div", "msg a text streaming new"); const srow = el("div", "item from-a streaming-row"); srow.dataset.role = "assistant"; srow.dataset.t = String(Math.round(Date.now() / 1000));
      srow.append(shown); thread.append(srow); shown._row = srow; regroup();
      setStatus("speaking"); draw(); haptic("light"); dotsLand(from, shown);
    };
    try {
      if (imgs.length) await prepImages(imgs);
      const body = editId != null ? {bot: BOT, id: editId, text} : Object.assign({bot: BOT, text, client_id: cid},
        thinkVal ? {think: thinkVal} : {},
        opts.show ? {show: opts.show} : {},
        Array.isArray(opts.files) && opts.files.length ? {files: opts.files.map(f => f.id)} : {});
      // the vision model gets each picture as a data: URL (what the server's chat reads)
      if (imgs.length) body.images = imgs.map(i => i.data).filter(Boolean);
      activeAbort = new AbortController(); userStopped = false;
      const r = await http(editId != null ? "/api/messages/edit" : "/api/chat", {method: "POST", headers: {"content-type": "application/json", accept: "text/event-stream"},
        body: JSON.stringify(body), signal: activeAbort.signal});
      if (r.status === 401) { needLogin(); throw new AuthError("sign in"); }
      if (r.status === 409 && editId != null) throw Object.assign(new Error("Only your latest message can be edited."), {status: 409, edit409: true});
      if (!r.ok || !r.body) throw Object.assign(new Error(`HTTP ${r.status}`), {status: r.status});
      await readSSE(r.body, (ev, data) => {
        for (const fn of (listeners[ev] || [])) { try { fn(data, {text, reply: () => reply, pending: prow, follow: () => follow(false)}); } catch (err) { console.error(err); } }
        if (ev === "user" && data && data.id != null) {
          remember(data); userMsg = data; row.dataset.key = "m" + data.id; row.dataset.t = String(Math.round(data.t || Date.now() / 1000));
          row.querySelectorAll(".msg").forEach(b => { b.dataset.id = data.id; b.classList.remove("pending"); });
          if (live) live.dataset.msg = data.id;
          if (imgs.length) attachImages(data, imgs);
          if (opts.effect) { data.meta = Object.assign({}, data.meta, {effect: opts.effect}); post("/api/messages/effect", {id: data.id, effect: opts.effect}).catch(() => {}); }
          receipt(row, read ? "read" : "delivered");
        } else if (ev === "deleted" && data && Array.isArray(data.ids)) {
          // an edit: Theta's earlier replies to this message go (other texts stay)
          for (const id of data.ids) { S.msgs.delete(id); const n = thread.querySelector(`[data-key="m${id}"]`); if (n) n.replaceWith(); }
          regroup();
        } else if (ev === "route") route = data;
        else if (ev === "ack" && data && data.id != null) {
          // "On it." is its own message, above the working globe and the reply that follows
          markRead();
          if (!S.msgs.has(data.id)) { remember(data); receipt(null); thread.insertBefore(item(data, {anim: true}), prow.isConnected ? prow : null); regroup(); }
        } else if (ev === "ack_edit" && data && data.id != null) {
          // the live progress bubble on a long job: rewritten in place each round (server/agent.py on_update)
          const m = S.msgs.get(data.id);
          if (m) { m.text = data.text; const n = thread.querySelector(`[data-key="m${data.id}"]`);
            if (n) { const fresh = item(m, {}); fresh.classList.add("upd-in"); n.replaceWith(fresh); regroup(); } }
        } else if (ev === "activity" && data) {
          markRead(); setLive(data); Theta.emit("activity", Object.assign({bot: BOT}, data));  // the typing globe acts it out (web/features/props.js)
        } else if (ev === "tool" && data) {
          markRead();
          if (data.name === "react") sawReact = true;
          if (!liveText) pend.setAttribute("aria-label", data.state === "running" ? `Theta is using ${data.name}` : "Theta is typing");
        } else if (ev === "delta") {
          markRead();
          buf += (data && data.text) || "";
          orbs.head.pulse(Math.min(0.5, ((data && data.text) || "").length / 30));
          if (shown) { if (!frame) frame = requestAnimationFrame(draw); }
          else if (detailed(buf)) startShow();
          else if (!firstAt) { firstAt = performance.now(); timer = setTimeout(startShow, LONG_WAIT_MS); }
        } else if (ev === "reset") { // the server took the reply back (it claimed something no tool did): start over
          buf = ""; if (shown && !frame) frame = requestAnimationFrame(draw);
        } else if (ev === "done") reply = data;
        else if (ev === "error") throw new Error((data && data.error) || "Theta hit an error");
      });
      clearTimeout(timer); clearTimeout(thinkT); clearInterval(liveTick);
      if (!reply || reply.id == null) throw new Error("The reply was cut off");
      if (route) S.routes.set(reply.id, route);
      reply.meta = Object.assign({}, reply.meta || {});
      if (route && !reply.meta.model) Object.assign(reply.meta, {model: route.model, tier: route.tier});
      if (route && route.why && !reply.meta.why) reply.meta.why = route.why;
      if (frame) cancelAnimationFrame(frame);
      remember(reply);
      const measuredMs = performance.now() - t0;
      if (userMsg && row.isConnected) { const nr = item(userMsg); row.replaceWith(nr); row = nr; ub = nr.querySelector(".msg.text") || nr.querySelector(".msg"); } // its "..." and "Edited"
      if (shown) { // it streamed: the finished message takes the streaming bubble's place
        const final = item(reply, {measuredMs});
        shown._row.replaceWith(final); prow.remove(); porb.destroy();
        regroup(); follow(true);
      } else await land(reply, prow, porb, {measuredMs, readAt: readAt || t0});
      // read, no words: "Read 9:41 AM" stays under their message, like any texting app (server/quiet.py)
      if (reply.meta.silent && row.isConnected) receipt(row, "read", reply.t); else receipt(null);
      setTimeout(refreshSuggest, 200);
      playFx(fxFor(reply.text), reply.id);
      if (sawReact && userMsg) refreshReactions(userMsg);
      orbs.head.done(); orbs.home.done();
      if (Array.isArray(reply.meta.actions) || /\?\s*$/.test(reply.text || "")) setTimeout(() => { if (!S.streaming) setStatus("waiting"); }, 600);
      follow(true);
      return reply;
    } catch (e) {
      clearTimeout(timer); clearInterval(liveTick); if (frame) cancelAnimationFrame(frame);
      prow.remove(); porb.destroy();
      if (shown) { shown.classList.remove("streaming"); if (!buf) shown._row.remove(); }
      setStatus("idle"); receipt(null);
      if (e instanceof AuthError) return null;
      if (userStopped || (e && e.name === "AbortError")) {
        userStopped = false;
        row.querySelectorAll(".msg").forEach(b => b.classList.remove("pending"));
        setTimeout(poll, 350);
        return null;
      }
      haptic("warning");
      if (e.edit409) { // a newer message came in (another device): put the old words back
        if (before) { const nr = item(before); row.replaceWith(nr); } else ub.classList.remove("pending");
        regroup(); toast(e.message, 3600); return null;
      }
      row.querySelectorAll(".msg").forEach(b => { b.classList.remove("pending"); b.classList.add("failed"); });
      const offline = !navigator.onLine || !e.status;
      dock("retry", {err: true, icon: "i-bell", title: offline && !e.message.startsWith("HTTP") ? "Theta didn't answer" : "Theta couldn't answer just now",
        text: e.message && !/^HTTP|fetch|network/i.test(e.message) ? e.message : "The message didn't go through. Nothing was lost.",
        actions: [["Dismiss", () => dock("retry", null)], ["Try again", () => { if (editId == null) { row.replaceWith(); regroup(); } dock("retry", null); send(text, Object.assign({}, opts, editId == null ? {cid} : {})); }, true]]});
      return null;
    } finally { activeAbort = null; S.streaming = false; busy(false); Theta.emit("turn-end", {bot: BOT}); if (S.pollAfter) { S.pollAfter = false; setTimeout(poll, 300); } sendLater(); }
  }
  let activeAbort = null, userStopped = false;
  // "Send now" on a queued message: shown at once, and given to the running turn, which takes it into account at its
  // next step. If nothing is running any more (a plain reply finishing), it queues and goes when that's done.
  async function steer(text, opts) {
    try {
      const j = await post("/api/chat/steer", Object.assign({bot: BOT, text}, opts.show ? {show: opts.show} : {}));
      if (j && j.mode === "steered" && j.user) {
        remember(j.user);
        const row = item(j.user, {}); row.querySelectorAll(".msg").forEach(b => b.classList.add("msg-in"));
        const pend = thread.querySelector(".pending-row");
        thread.insertBefore(row, pend && pend.isConnected ? pend : null); regroup(); follow(true); haptic("light");
        toast("Sent to " + agentName() + " mid-turn.");
        return j.user;
      }
      toast(agentName() + " is wrapping up — sending right after.");
    } catch (e) {
      toast("Couldn't send mid-turn; queued for right after.");
    }
    enqueue(text, Object.assign({}, opts, {now: false}));
    return null;
  }
  // ---- queued messages: typed while Theta answers, shown above the box, sent in order when the reply ends. The box
  // stays free for the next one. Text-only ones are kept across a reload, and then wait for a tap (a reload shouldn't
  // send something by itself, maybe hours later).
  const later = [];  // {text, opts, kept}
  try { for (const q of JSON.parse(store("theta:queued") || "[]")) if (q && q.text) later.push({text: String(q.text), opts: q.show ? {show: q.show} : {}, kept: true}); } catch (e) {}
  function saveLater() {
    const keep = later.filter(q => !(q.opts.images || []).length && !(q.opts.files || []).length).map(q => ({text: q.text, show: q.opts.show || null}));
    store("theta:queued", keep.length ? JSON.stringify(keep) : null);
  }
  function enqueue(text, opts) {
    if (later.length >= 5) { toast("That's five waiting already. Send one now or remove one."); return; }
    later.push({text, opts: Object.assign({}, opts, {now: false})}); saveLater(); renderLater(); haptic("light");
  }
  function renderLater() {
    const box = $("c-queued"); if (!box) return;
    box.replaceChildren();
    for (const q of later) {
      const r = el("div", "q-item"); r.setAttribute("role", "listitem");
      const extra = (q.opts.images || []).length + (q.opts.files || []).length;
      const t = el("button", "q-txt"); t.type = "button";
      t.append(el("small", null, q.kept ? "Not sent yet" : S.streaming ? "Sends when Theta's done" : "Sending…"), el("span", null, (q.opts.show || q.text || "") + (extra ? ` (+${extra} attached)` : "")));
      t.setAttribute("aria-label", "Edit queued message: " + q.text);
      t.addEventListener("click", () => {  // back into the box to change it (if the box is empty)
        if (ta.value.trim() || extra) { toast(extra ? "Remove it and send again to change attachments." : "Send or clear what's in the box first."); return; }
        later.splice(later.indexOf(q), 1); saveLater(); renderLater(); ta.value = q.text; sizeTa(); ta.focus();
      });
      const now = el("button", "q-now", S.streaming && !extra ? "Send now" : "Send"); now.type = "button";
      now.hidden = !!(S.streaming && extra);
      now.setAttribute("aria-label", S.streaming ? "Send now, into Theta's current reply" : "Send");
      now.addEventListener("click", () => { later.splice(later.indexOf(q), 1); saveLater(); renderLater(); send(q.text, Object.assign({}, q.opts, {now: true})); });
      const x = el("button", "q-x"); x.type = "button"; x.setAttribute("aria-label", "Remove queued message"); x.append(svg("i-close"));
      x.addEventListener("click", () => { later.splice(later.indexOf(q), 1); saveLater(); renderLater(); });
      r.append(t, now, x); box.append(r);
    }
    box.hidden = !later.length;
  }
  function sendLater() {
    renderLater();
    if (S.streaming || !later.length || later[0].kept) return;
    const q = later.shift(); saveLater(); renderLater();
    setTimeout(() => send(q.text, q.opts), 300);
  }

  // Theta's typing bubble: three tiny globes of its dots (web/features/dotchat.js), or its globe if that didn't load
  function typing(pend) {
    if (window.ThetaDots && window.ThetaDots.typing) return window.ThetaDots.typing(pend);
    const pcv = el("canvas"); pcv.setAttribute("aria-hidden", "true"); pend.append(pcv);
    return ThetaOrb.mount(pcv, Object.assign({dots: 140, scale: 1.55, dotK: 1.5, glow: 0.8, maxDpr: 3}, agentLook()));
  }
  const typedFrom = porb => (porb && porb.points && view === "chat" ? porb.points() : null);
  // the typing globes burst into dots that land on the reply while it fades in (under half a second). The burst
  // is confined to the bubble's leading edge (dots.js): never on the words, and never on a card, a receipt or
  // an undo card, which are not .msg bubbles at all.
  function dotsLand(from, bubble) {
    if (!from || !bubble || !window.ThetaDots || REDUCE.matches) return;
    const msg = bubble.classList && bubble.classList.contains("msg") ? bubble : bubble.querySelector && bubble.querySelector(".msg");
    if (!msg || msg.closest(".card, .cards-ask, .dr, .dr-wrap, .dr-uc")) return;
    msg.classList.add("dots-in"); window.ThetaDots.burst(from, msg);
  }
  // a finished short reply lands bubble by bubble, each after its typing beat; the typing bubble stays between them
  async function land(reply, prow, porb, o) {
    const final = item(reply, {anim: true, measuredMs: o.measuredMs});
    const parts = [...final.children].filter(c => c.classList.contains("msg"));
    const rest = [...final.children].filter(c => !c.classList.contains("msg") && !c.classList.contains("stamp"));
    const hurry = () => document.visibilityState !== "visible" || view !== "chat";
    parts.slice(1).forEach(p => { p.hidden = true; });
    rest.forEach(r => { r.hidden = true; });
    const live = prow.querySelector(".activity-line"); if (live) live.remove();
    // the first bubble: only what's left of its typing beat since Theta read the message
    if (!hurry() && parts.length) await wait(typingMs(parts[0] && parts[0].textContent) - (performance.now() - o.readAt));
    const from = typedFrom(porb);
    thread.insertBefore(final, prow.isConnected ? prow : null);
    if (parts[0]) dotsLand(from, parts[0]);
    receipt(null);
    if (parts.length < 2) { prow.remove(); porb.destroy(); }
    regroup(); haptic("light"); setStatus("speaking"); follow(true);
    for (let i = 1; i < parts.length; i++) {
      if (!hurry()) await wait(typingMs(parts[i].textContent));
      const fromI = typedFrom(porb);
      parts[i].hidden = false; parts[i].classList.add("new"); dotsLand(fromI, parts[i]);
      if (i === parts.length - 1) { prow.remove(); porb.destroy(); }
      regroup(); follow(true);
    }
    rest.forEach(r => { r.hidden = false; });
    regroup(); follow(true);
    return final;
  }

  // ---------------------------------------------------------------- composer
  // grows with what you type (up to about six lines); the send arrow shows when there's something to send, the
  // mic and voice button when there isn't. Long-press the arrow to send with an effect.
  const form = $("composer"), ta = $("c-text");
  // Thinking effort state (rendered inline inside the combined Model + Effort selector in the composer)
  const THINK_CYCLE = [["auto", "Auto"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["off", "Off"]];
  let thinkVal = store("theta:think:" + BOT) || "auto";
  const paintThink = () => {
    const pair = THINK_CYCLE.find(x => x[0] === thinkVal) || THINK_CYCLE[0];
    const effEl = $("c-mt-eff");
    if (effEl) effEl.textContent = pair[1];
  };
  window.__thetaThink = {
    get: () => thinkVal,
    set: (v) => {
      thinkVal = v || "auto";
      store("theta:think:" + BOT, thinkVal);
      paintThink();
      if (!S.demo) post("/api/bots/" + encodeURIComponent(BOT), {think_effort: thinkVal}).catch(() => {});
    },
    cycle: THINK_CYCLE,
  };
  paintThink();
  const spaceBtn = $("c-space-btn");
  if (spaceBtn) spaceBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (window.Theta && Theta.openWorkspacePicker) Theta.openWorkspacePicker(spaceBtn);
    else if (window.Theta && Theta.go) Theta.go("workspaces");
    else go(Object.assign({}, cur(), {sheet: "projects"}));
  });
  requestAnimationFrame(renderLater);  // messages still queued from before a reload
  const queue = []; // photos waiting in the composer: {blob, view, type}
  function sizeTa() {
    // measured only when it's on screen: sized while the chat is hidden, scrollHeight is 0 and the box squeezed to its
    // padding, cutting the placeholder in half until the next keystroke
    if (suggestion && ta.offsetParent) fitSuggest();  // first: a long placeholder counts toward the box's height
    ta.style.height = "auto"; if (ta.offsetParent && ta.scrollHeight) ta.style.height = Math.min(140, ta.scrollHeight) + "px";
    const has = !!ta.value.trim() || queue.length > 0;
    if (has && !form.classList.contains("has-text")) { const d = $("c-send").querySelector(".disc"); d.classList.remove("in"); void d.offsetWidth; d.classList.add("in"); }
    form.classList.toggle("has-text", has);
    $("c-send").setAttribute("aria-label", has ? "Send" : S.streaming ? "Stop" : suggestion ? "Send: " + suggestion : "Voice mode");
  }
  // while Theta answers, the empty composer's button is Stop (typing turns it back into Send, which steers the turn)
  function busy(on) { form.classList.toggle("is-busy", !!on); sizeTa(); }

  // ---- the suggested next message (server/suggest.py), like Claude Code's: greyed in the empty box after a reply;
  // the send button (or Enter) sends it as is, Tab or the right arrow puts it in the box to change, typing replaces
  // it. While a suggestion shows, the button is the send arrow; a long-press on it opens voice mode instead.
  let suggestion = "", suggestFor = null;
  // a suggestion longer than the box shows on one line, cut with "…" (it wrapped onto a second line the box cut in
  // half); sending it sends all of it (`suggestion`), and the full words stay in the button's label
  const fitCtx = document.createElement("canvas").getContext("2d");
  function fitSuggest() {
    const cs = getComputedStyle(ta), room = ta.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 4;
    if (!(room > 40)) { ta.placeholder = suggestion; return; }
    fitCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    let txt = suggestion;
    if (fitCtx.measureText(txt).width > room) {
      while (txt.length > 1 && fitCtx.measureText(txt + "…").width > room) txt = txt.slice(0, -1);
      txt = txt.replace(/[\s,.;:]+$/, "") + "…";
    }
    if (ta.placeholder !== txt) ta.placeholder = txt;
  }
  addEventListener("resize", () => { if (suggestion) fitSuggest(); });
  function setSuggest(t) {
    suggestion = String(t || "").trim();
    ta.placeholder = suggestion || "Ask " + agentName();
    form.classList.toggle("has-suggest", !!suggestion);
    sizeTa();
  }
  async function refreshSuggest() {
    const last = [...S.msgs.values()].filter(m => m.id != null && !(m.meta || {}).ack).sort((a, b) => b.id - a.id)[0];
    if (!last || last.role !== "assistant" || (last.meta || {}).silent) { setSuggest(""); return; }
    if (suggestFor === last.id) return;
    suggestFor = last.id; setSuggest("");
    let t = (last.meta || {}).suggest;
    if (t == null) { try { t = (await api(`/api/suggest?id=${last.id}`)).text; } catch (e) { t = ""; } }
    if (suggestFor === last.id && !S.streaming && !later.length) setSuggest(t);
  }
  async function stopTurn() {
    haptic("light");
    userStopped = true;
    toast("Stopping…", 1800);
    const ac = activeAbort;
    const cut = setTimeout(() => { try { if (ac) ac.abort(); } catch (e) {} }, 1200);
    try {
      const r = await post("/api/chat/stop", {bot: BOT});
      if (r && !r.stopped && ac) { clearTimeout(cut); ac.abort(); }
    } catch (e) {
      clearTimeout(cut);
      if (ac) { try { ac.abort(); } catch (_) {} }
      if (!(e instanceof AuthError)) toast("Stopped.");
    }
  }
  ta.addEventListener("input", () => { sizeTa(); if (orbs.head.state === "waiting") setStatus("idle"); });
  ta.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && HOVER.matches) { e.preventDefault(); form.requestSubmit(); return; }
    if (e.key === "ArrowRight" && !ta.value && suggestion && !e.shiftKey) {  // ArrowRight accepts ghost suggestion without trapping Tab focus
      e.preventDefault(); ta.value = suggestion; sizeTa();
    }
  });
  // the thread's bottom space follows the message box's real height (it grows with text, photos and chips), so
  // the newest message always scrolls clear of it
  // Home's bottom bar (search, plus the banner when there is one) floats over the feed: the feed keeps exactly its
  // height free, so the banner never hides the last cards (it was a fixed 150px)
  const hbot = document.querySelector("#home .home-bottom");
  if (hbot && window.ResizeObserver) new ResizeObserver(() => {
    const h = Math.ceil(hbot.getBoundingClientRect().height); if (h) document.documentElement.style.setProperty("--home-bottom-h", h + "px");
  }).observe(hbot);
  const cwrap = document.querySelector(".composer-wrap");
  let cwrapH = 0;
  if (cwrap && window.ResizeObserver) {
    new ResizeObserver(() => {
      const h = Math.ceil(cwrap.getBoundingClientRect().height);
      if (!h) return; // hidden (another screen): keep the last real height
      const d = cwrapH ? h - cwrapH : 0; cwrapH = h;
      document.documentElement.style.setProperty("--composer-h", h + "px");
      if (stick) requestAnimationFrame(() => toBottom(false)); // the newest message stays in view as the box grows
      // scrolled up reading (the edit chip just appeared, say): the taller box would cover the lines it grew
      // over, so move the thread up by the same amount and keep the same lines visible
      else if (d) scroller.scrollTop = Math.max(0, scroller.scrollTop + d);
    }).observe(cwrap);
  }
  // files picked with the paperclip's File: uploaded at once (server/files.py), sent with the message as ids
  const fileQueue = []; // {name, size, id?, state: "up"|"ok"|"bad", why?}
  async function addFile(f) {
    if (fileQueue.length >= 5) { toast("Up to 5 files at a time."); return; }
    if (f.size > 20 * 1024 * 1024) { toast("Files can be at most 20 MB.", 3200); return; }
    const q = {name: f.name, size: f.size, state: "up"}; fileQueue.push(q); renderQueue(); sizeTa();
    if (S.demo) { q.state = "bad"; q.why = "demo"; renderQueue(); toast("Demo mode: files go to Theta on the real server."); return; }
    try {
      const r = await http("/api/files", {method: "POST", headers: {"content-type": f.type || "application/octet-stream", "x-file-name": encodeURIComponent(f.name)}, body: f});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "upload failed");
      Object.assign(q, {id: j.id, state: "ok", chars: j.chars, kind: j.kind});
    } catch (e) { q.state = "bad"; q.why = e.message; toast(`${f.name} didn't upload: ${e.message}`, 4000); }
    renderQueue();
  }
  const kb = n => n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB";
  function fileChip(name, sub, href) {
    const w = el(href ? "a" : "span", "file-chip"); if (href) { w.href = href; w.setAttribute("download", name); }
    w.append(svg("i-file"), el("b", null, name), el("small", null, sub)); return w;
  }
  function renderQueue() {
    const chip = $("attach-chip"); chip.replaceChildren();
    for (const q of fileQueue) {
      const c = fileChip(q.name, q.state === "up" ? "Uploading…" : q.state === "bad" ? "Didn't upload" : kb(q.size) + (q.chars === 0 && q.kind !== "text" ? " · no text inside" : ""));
      const x = el("button"); x.type = "button"; x.setAttribute("aria-label", "Remove " + q.name); x.append(svg("i-close"));
      x.addEventListener("click", () => { const i = fileQueue.indexOf(q); if (i >= 0) fileQueue.splice(i, 1); renderQueue(); sizeTa(); });
      c.append(x); chip.append(c);
    }
    if (!queue.length && !fileQueue.length) { chip.hidden = true; return; }
    for (const q of queue) {
      const t = el("img"); t.src = q.view; t.alt = "Photo to send"; t.style.cssText = "width:44px;height:44px;object-fit:cover;border-radius:10px";
      const x = el("button"); x.type = "button"; x.setAttribute("aria-label", "Remove photo"); x.append(svg("i-close"));
      x.addEventListener("click", () => { const i = queue.indexOf(q); if (i >= 0) queue.splice(i, 1); URL.revokeObjectURL(q.view); renderQueue(); sizeTa(); });
      const w = el("span"); w.style.cssText = "display:inline-flex;align-items:center;gap:4px"; w.append(t, x); chip.append(w);
    }
    chip.hidden = false;
  }
  window.__thetaQueue = (f, data) => { if (queue.length >= 4) { toast("Up to 4 photos at a time."); return; } queue.push({blob: f, view: URL.createObjectURL(f), type: f.type, data: data || undefined}); renderQueue(); sizeTa(); };
  function submit(effect) {
    const text = ta.value.trim();
    if (!text && !queue.length && !fileQueue.length && suggestion && !S.streaming && S.editing == null) {  // send the suggestion as is
      const t = suggestion; Theta.emit("suggest-sent", {text: t}); setSuggest(""); send(t); return;
    }
    if (!text && !queue.length && !fileQueue.length) { if (S.streaming && !S.demo) stopTurn(); else voiceMode(); return; }
    if (S.streaming && S.editing != null) { toast("One sec, Theta's still answering."); return; }
    if (fileQueue.some(q => q.state === "up")) { toast("One sec, the file is still uploading."); return; }
    const editing = S.editing; endEdit(false);
    const images = queue.splice(0).map(q => ({blob: q.blob, view: q.view, type: q.type}));
    renderQueue();
    stopMic(); ta.value = ""; sizeTa();
    const files = fileQueue.splice(0).filter(q => q.state === "ok").map(q => ({id: q.id, name: q.name, size: q.size, kind: q.kind}));
    renderQueue();
    const o = {}; if (editing != null) o.edit = editing; if (images.length) o.images = images; if (effect) o.effect = effect; if (files.length) o.files = files;
    send(text, o);
  }
  form.addEventListener("submit", e => { e.preventDefault(); submit(); });

  // long-press the send arrow: Slam, Loud, Gentle, Invisible Ink
  const EFFECTS = [["slam", "Slam", "Lands hard and shakes the thread"], ["loud", "Loud", "Big for a moment, then settles"],
    ["gentle", "Gentle", "Arrives small and soft"], ["ink", "Invisible Ink", "Hidden until it's tapped"]];
  let sendPress = 0, sendLong = false;
  $("c-send").addEventListener("pointerdown", () => {
    sendLong = false; clearTimeout(sendPress);
    if (S.editing != null || S.streaming) return;
    // with a suggestion showing (empty box), a long-press is voice mode: a tap sends the suggestion
    if (!ta.value.trim()) { if (suggestion && !queue.length && !fileQueue.length) sendPress = setTimeout(() => { sendLong = true; voiceMode(); }, 430); return; }
    sendPress = setTimeout(() => { sendLong = true; openFxPick(); }, 430);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) $("c-send").addEventListener(ev, () => clearTimeout(sendPress));
  $("c-send").addEventListener("click", e => { if (sendLong) { e.preventDefault(); e.stopPropagation(); sendLong = false; } }, true);
  $("c-send").addEventListener("contextmenu", e => { if (ta.value.trim()) { e.preventDefault(); openFxPick(); } });
  let fxChoice = null;
  function openFxPick() {
    const list = $("fx-list"); list.replaceChildren(); fxChoice = null;
    haptic("light");
    for (const [id, name, what] of EFFECTS) {
      const r = el("div", "fx-opt"); r.setAttribute("role", "listitem"); r.dataset.fx = id;
      const pick = el("button", "fx-name"); pick.type = "button"; pick.setAttribute("aria-pressed", "false");
      pick.append(el("b", null, name), el("span", null, what));
      const prev = el("div", "fx-prev msg u text tail", ta.value.trim().slice(0, 60));
      const go = el("button", "fx-send"); go.type = "button"; go.setAttribute("aria-label", "Send with " + name); go.append(el("span", "disc"));
      go.firstChild.append(svg("i-up"));
      pick.addEventListener("click", () => {
        fxChoice = id;
        list.querySelectorAll(".fx-opt").forEach(o => { const on = o.dataset.fx === id; o.classList.toggle("on", on); o.querySelector(".fx-name").setAttribute("aria-pressed", String(on)); });
        const p = r.querySelector(".fx-prev"); p.className = "fx-prev msg u text tail"; void p.offsetWidth; applyEffect(p, id, true);
        haptic("light");
      });
      go.addEventListener("click", () => { closeFxPick(); submit(id); });
      r.append(pick, prev, go); list.append(r);
    }
    $("fxpick").hidden = false; $("scrim").hidden = false;
    list.querySelector(".fx-name").focus({preventScroll: true});
  }
  function closeFxPick() { $("fxpick").hidden = true; if ($("attach").hidden && $("gifs").hidden) $("scrim").hidden = true; }
  $("fx-close").addEventListener("click", closeFxPick);

  // bubble effects: the animation plays once when sent (now=true); Invisible Ink stays until you tap it
  function applyEffect(b, fx, now) {
    if (!b || !fx) return;
    if (fx === "ink") { b.classList.add("ink"); ink.add(b); return; }
    if (now && ["slam", "loud", "gentle"].includes(fx)) { b.classList.add("fx-" + fx); setTimeout(() => b.classList.remove("fx-" + fx), 1600); }
  }
  // editing your last message: the composer holds its words, with an "Editing" chip to cancel
  function startEdit(m) {
    S.editing = m.id; ta.value = m.text; sizeTa();
    const chip = $("edit-chip"); chip.replaceChildren(svg("i-edit"), el("b", null, "Editing"), el("span", null, "Sending replaces your message and Theta answers again."));
    const x = el("button"); x.type = "button"; x.setAttribute("aria-label", "Cancel editing"); x.append(svg("i-close"));
    x.addEventListener("click", () => endEdit(true)); chip.append(x); chip.hidden = false;
    setTimeout(() => { ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {} }, 30);
  }
  function endEdit(clear) { if (S.editing == null) return; S.editing = null; $("edit-chip").hidden = true; if (clear) { ta.value = ""; sizeTa(); } }
  ta.addEventListener("keydown", e => { if (e.key === "Escape" && S.editing != null) { e.preventDefault(); endEdit(true); } });

  // mic: server-backed MediaRecorder -> /api/transcribe on iPhone PWA (or when Web Speech API is missing), else Web Speech API
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const IS_IOS_PWA = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  let rec = null, mrec = null, mstream = null;
  function stopMic() {
    if (rec) { try { rec.stop(); } catch (e) {} }
    if (mrec && mrec.state !== "inactive") { try { mrec.stop(); } catch (e) {} }
  }
  async function startServerMic() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      toast("Microphone recording isn't available in this browser."); return;
    }
    try {
      mstream = await navigator.mediaDevices.getUserMedia({audio: true});
    } catch (e) { toast("Microphone access is off for this site."); return; }
    const mime = MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4"
      : MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
    const chunks = [];
    mrec = new MediaRecorder(mstream, mime ? {mimeType: mime} : undefined);
    $("c-mic").classList.add("on");
    toast("Listening… tap mic again to transcribe", 2200);
    mrec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    mrec.onstop = async () => {
      $("c-mic").classList.remove("on");
      if (mstream) { mstream.getTracks().forEach(t => t.stop()); mstream = null; }
      const blob = new Blob(chunks, {type: mrec.mimeType || mime || "audio/webm"});
      mrec = null;
      if (blob.size < 200) return;
      toast("Transcribing…", 2000);
      try {
        const r = await http("/api/transcribe", {method: "POST", headers: {"Content-Type": blob.type || "audio/webm"}, body: blob});
        if (!r.ok) { const j = await r.json().catch(() => ({})); toast(j.error || "Couldn't transcribe audio.", 3000); return; }
        const j = await r.json();
        const txt = (j && j.text || "").trim();
        if (txt) {
          const base = ta.value ? ta.value.replace(/\s*$/, " ") : "";
          ta.value = base + txt; sizeTa();
        } else { toast("Didn't catch any speech.", 2000); }
      } catch (e) { toast("Couldn't reach server to transcribe.", 3000); }
    };
    mrec.start();
  }
  $("c-mic").addEventListener("click", () => {
    if (rec || mrec) { stopMic(); return; }
    if (!SR || IS_IOS_PWA) { startServerMic(); return; }
    const base = ta.value ? ta.value.replace(/\s*$/, " ") : "";
    rec = new SR(); rec.lang = navigator.language || "en-US"; rec.interimResults = true; rec.continuous = false;
    $("c-mic").classList.add("on");
    rec.onresult = e => { let s = ""; for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript; ta.value = base + s; sizeTa(); };
    rec.onerror = e => { if (e.error === "not-allowed") toast("Microphone access is off for this site."); };
    rec.onend = () => { rec = null; $("c-mic").classList.remove("on"); };
    try { rec.start(); } catch (e) { rec = null; $("c-mic").classList.remove("on"); startServerMic(); }
  });

  // voice mode: listen, send, read the reply aloud, listen again
  let voiceOn = false, vrec = null, vorb = null;
  function voiceMode() {
    if (!SR) { toast("Voice mode needs speech recognition, which this browser doesn't have."); return; }
    $("voice").hidden = false; voiceOn = true;
    if (!vorb) vorb = ThetaOrb.mount($("voice-orb"), {dots: 520, scale: 1.2, hdr: true});
    listen();
  }
  function listen() {
    if (!voiceOn) return;
    vorb.setState("waiting"); $("voice-cap").textContent = "Listening…";
    vrec = new SR(); vrec.lang = navigator.language || "en-US"; vrec.interimResults = true;
    let said = "";
    vrec.onresult = e => { said = ""; for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript; $("voice-cap").textContent = said; vorb.pulse(0.2); };
    vrec.onend = async () => {
      vrec = null; if (!voiceOn) return;
      if (!said.trim()) { $("voice-cap").textContent = "Tap the X when you're done."; return; }
      vorb.ack(); vorb.setState("working");
      const reply = await send(said);
      if (!voiceOn) return;
      if (reply && window.speechSynthesis) {
        const u = new SpeechSynthesisUtterance(reply.text.replace(/[*`#_]/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"));
        vorb.setState("speaking"); $("voice-cap").textContent = reply.text.replace(/[*`#]/g, "").slice(0, 160);
        u.onboundary = () => vorb.pulse(0.4);
        u.onend = () => { vorb.done(); setTimeout(listen, 400); };
        speechSynthesis.speak(u);
      } else { vorb.done(); setTimeout(listen, 600); }
    };
    try { vrec.start(); } catch (e) { $("voice-cap").textContent = "The microphone isn't available."; }
  }
  $("voice-close").addEventListener("click", () => {
    voiceOn = false; $("voice").hidden = true;
    if (vrec) { try { vrec.abort(); } catch (e) {} vrec = null; }
    if (window.speechSynthesis) speechSynthesis.cancel();
  });

  // ---------------------------------------------------------------- message actions: long-press (or "..." on a mouse)
  // A compact bar: Copy; on replies Copy with prompt, Like, Dislike, Sources; on your latest message Edit. Its small
  // "Model" line is the old route hint (which model answered), so long-press stays one gesture.
  let pressT = 0, pressAt = null, barFor = null, barFrom = null, barNudgeUntil = 0, lastUserScroll = 0;
  const bar = $("msgbar");
  const cleanCopy = t => String(t || "").replace(/\n*\[(image|voice):[^\]]+\]/g, "").trim();
  function copyText(text) {
    const fallback = () => {
      const t = el("textarea"); t.value = text; t.setAttribute("readonly", ""); t.setAttribute("aria-hidden", "true");
      t.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
      document.body.append(t); t.select(); try { t.setSelectionRange(0, text.length); } catch (e) {}
      let ok = false; try { ok = document.execCommand("copy"); } catch (e) {}
      t.replaceWith(); return ok;
    };
    const done = ok => toast(ok ? "Copied" : "Couldn't copy. Select the text instead.", 1600);
    // called straight from the tap, so the browser counts it as the user's action
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => done(true), () => done(fallback()));
    } else done(fallback());
  }
  function promptBefore(m) {
    let best = null;
    for (const x of S.msgs.values()) if (x.role === "user" && x.id < m.id && (!best || x.id > best.id)) best = x;
    return best;
  }
  const latestUser = () => { let best = null; for (const x of S.msgs.values()) if (x.role === "user" && (!best || x.id > best.id)) best = x; return best; };
  function modelLine(m) {
    const meta = m.meta || {}, r = S.routes.get(m.id) || {}, line = el("div", "mb-model");
    if (m.role === "user") line.append(meta.edited ? "You · edited · " : "You · ", fmtTime(m.t || 0));
    else if (meta.proactive) line.append("Theta texted first, from ", el("b", null, SOURCES[meta.source] || "something it noticed"), " · " + fmtTime(m.t || 0));
    else if (S.dev && (meta.model || r.model)) {
      const why = meta.why || r.why, tier = meta.tier || r.tier;
      line.append("Model: ", el("b", null, meta.model || r.model), tier ? ` · ${tier}` : "", why ? ` · ${why}` : "", " · " + fmtTime(m.t || 0));
      const d = meta.drafts;  // two drafts (server/drafts.py): which one the grader sent, and why
      if (d && d.picked) line.append(el("div", "mb-drafts", `Grader sent draft ${d.picked.toUpperCase()}${d.why ? ": " + d.why : ""}`));
    } else line.append("Theta · " + fmtTime(m.t || 0));
    return line;
  }
  function barBtn(label, icon, fn, opts) {
    const b = el("button", "mb-btn"); b.type = "button"; b.append(svg(icon), el("span", null, label));
    b.setAttribute("aria-label", (opts && opts.aria) || label);
    if (opts && opts.pressed != null) b.setAttribute("aria-pressed", String(!!opts.pressed));
    b.addEventListener("click", e => { e.stopPropagation(); fn(b); }); return b;
  }
  function refreshRow(m) {
    const old = thread.querySelector(`[data-key="m${m.id}"]`); if (old) old.replaceWith(item(m));
  }
  // Theta reacted with the react tool during the reply: show its tapback on their message (it was called but missing)
  async function refreshReactions(m) {
    try {
      const d = await api(`/api/messages?bot=${BOT}&limit=${PAGE}`), x = (d.messages || []).find(y => y.id === m.id);
      if (x) { remember(x); refreshRow(x); regroup(); }
    } catch (e) {}
  }
  async function vote(m, v, reason) {
    const prev = (m.meta || {}).vote;
    m.meta = Object.assign({}, m.meta || {}, {vote: v || undefined}); refreshRow(m);
    try { await post("/api/feedback", {message_id: m.id, vote: v, reason: reason || ""}); return true; }
    catch (e) { m.meta.vote = prev; refreshRow(m); if (!(e instanceof AuthError)) toast("Couldn't save that. Try again in a moment."); return false; }
  }
  const REASONS = ["Too long", "Wrong", "Not what I asked", "Tone"];
  function askWhy(m) {
    bar.replaceChildren();
    const h = el("div", "mb-head"); h.append(el("b", null, "What was off?"), el("span", null, "Theta learns from this."));
    const chips = el("div", "mb-chips"); chips.setAttribute("role", "group"); chips.setAttribute("aria-label", "What was off");
    for (const r of REASONS) {
      const c = el("button", "mb-chip", r); c.type = "button";
      c.addEventListener("click", async e => { e.stopPropagation(); closeBar(); if (await vote(m, -1, r)) toast("Thanks. Theta will keep that in mind."); });
      chips.append(c);
    }
    const f = el("form", "mb-why"), inp = el("input"); inp.type = "text"; inp.maxLength = 280; inp.placeholder = "Something else (optional)"; inp.setAttribute("aria-label", "What was off, in your words");
    const go = el("button", "mb-send"); go.type = "submit"; go.setAttribute("aria-label", "Send feedback"); go.append(svg("i-up"));
    f.append(inp, go);
    f.addEventListener("submit", async e => { e.preventDefault(); const t = inp.value.trim(); closeBar(); if (!t) return; if (await vote(m, -1, t)) toast("Thanks. Theta will keep that in mind."); });
    bar.append(h, chips, f);
    place(); nudgeBarIntoView();
    const first = chips.querySelector("button"); if (first) first.focus({preventScroll: true});
  }
  function showSources(m) {
    const list = el("div", "mb-srcs"); list.setAttribute("role", "list");
    for (const [i, s] of (m.meta.sources || []).entries()) {
      const c = citeParts(`[${i + 1}]`, m.meta.sources); if (!c) continue;
      const a = el("a", "mb-src"); a.href = c[0].url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.setAttribute("role", "listitem");
      a.append(el("span", "n", String(i + 1)), el("b", null, c[0].title), el("small", null, c[0].label)); list.append(a);
    }
    const old = bar.querySelector(".mb-srcs"); if (old) { old.replaceWith(); place(); return; }
    bar.insertBefore(list, bar.querySelector(".mb-model")); place(); nudgeBarIntoView();
  }
  function openBar(b, from) {
    const m = S.msgs.get(Number(b.dataset.id)); if (!m) return;
    if (barFor === m.id && !bar.hidden) return;
    closeBar(); barFor = m.id; barFrom = from || null;
    const meta = m.meta || {}, acts = el("div", "mb-acts");
    acts.setAttribute("role", "toolbar"); acts.setAttribute("aria-label", "Message actions");
    acts.append(barBtn("Copy", "i-copy", () => { closeBar(); copyText(cleanCopy(m.text)); }));
    if (m.role === "assistant" && !meta.ack && !meta.task) {
      acts.append(barBtn("With prompt", "i-copy2", () => {
        closeBar(); const u = promptBefore(m);
        copyText((u ? `You: ${cleanCopy(u.text)}\n\n` : "") + `Theta: ${cleanCopy(m.text)}`);
      }, {aria: "Copy with prompt"}));
      acts.append(barBtn(meta.vote > 0 ? "Liked" : "Like", "i-like", async () => {
        const on = meta.vote > 0; closeBar(); if (await vote(m, on ? 0 : 1)) toast(on ? "Like removed." : "Thanks. Theta will do more like this.");
      }, {pressed: meta.vote > 0, aria: "Like"}));
      acts.append(barBtn(meta.vote < 0 ? "Disliked" : "Dislike", "i-dislike", async () => {
        if (meta.vote < 0) { closeBar(); if (await vote(m, 0)) toast("Dislike removed."); return; }
        vote(m, -1); askWhy(m); // the tap is the vote; a reason is one more (optional) tap
      }, {pressed: meta.vote < 0, aria: "Dislike"}));
      if (Array.isArray(meta.sources) && meta.sources.length) acts.append(barBtn("Sources", "i-link", () => showSources(m), {aria: `Sources (${meta.sources.length})`}));
    }
    const lu = latestUser();
    if (m.role === "user" && lu && lu.id === m.id && !meta.tap && !meta.images) {
      acts.append(barBtn("Edit", "i-edit", () => {
        closeBar(); if (S.streaming) { toast("One sec, Theta's still answering."); return; } startEdit(m);
      }, {aria: "Edit message"}));
    }
    // tapbacks, like iMessage: tap one to put it in the bubble's corner; tap yours again to take it back
    const tbRow = el("div", "mb-tb"); tbRow.setAttribute("role", "group"); tbRow.setAttribute("aria-label", "React");
    const mine = ((meta.reactions || {}).user) || "";
    for (const e of ["❤️", "👍", "👎", "😂", "‼️", "❓"]) {
      const t = el("button", "mb-tbb" + (mine === e ? " on" : ""), e); t.type = "button";
      t.setAttribute("aria-label", "React " + e); t.setAttribute("aria-pressed", String(mine === e));
      t.addEventListener("click", () => { closeBar(); react(m, mine === e ? "" : e); });
      tbRow.append(t);
    }
    bar.replaceChildren(tbRow, acts, modelLine(m));
    bar.hidden = false; b.classList.add("held");
    place(); nudgeBarIntoView();
    if (navigator.vibrate && !from) try { navigator.vibrate(8); } catch (e) {}
    if (from) acts.querySelector("button").focus({preventScroll: true});
  }
  async function react(m, emoji) {
    const row = thread.querySelector(`[data-key="m${m.id}"]`);
    const apply = (reactions) => {
      m.meta = Object.assign({}, m.meta || {}, {reactions});
      if (!row) return;
      row.querySelectorAll(".tbs").forEach(x => x.remove()); row.classList.remove("has-tb");
      const tbs = tapbackBadges(m, emoji ? "user" : null), b = row.querySelector(".msg");
      if (tbs && b) { b.append(tbs); row.classList.add("has-tb"); }
    };
    const before = (m.meta || {}).reactions || {};
    apply(Object.assign({}, before, {user: emoji}));   // show it at once
    haptic(emoji ? "success" : "light");
    if (S.demo) return;
    try { const r = await post("/api/messages/react", {id: m.id, emoji}); if (r && r.reactions) apply(r.reactions); }
    catch (e) { apply(before); if (!(e instanceof AuthError)) toast("That reaction didn't save. Try again."); }
  }
  function place() {
    const b = barFor != null && thread.querySelector(`.msg[data-id="${barFor}"]`); if (!b) return;
    const rb = b.getBoundingClientRect(), ra = $("app").getBoundingClientRect(), w = Math.min(344, ra.width - 32);
    bar.style.width = w + "px";
    const left = b.classList.contains("u") ? rb.right - ra.left - w : rb.left - ra.left;
    bar.style.left = Math.max(16, Math.min(ra.width - w - 16, left)) + "px";
    // below the message it annotates, so it never covers the message's own last line (above used to sit on the
    // message over it); above only when there is no room below, and the nudge in openBar scrolls it into view
    const above = rb.top - ra.top - bar.offsetHeight - 8, below = rb.bottom - ra.top + 8;
    bar.style.top = (below + bar.offsetHeight <= ra.height - 80 || above < 64 ? below : above) + "px";
  }
  // the bar sits below its message: if either runs under the composer, scroll the thread up by the excess and
  // re-anchor once (a scroll this code makes must not close the bar, so hideHint stands down while it runs)
  function nudgeBarIntoView() {
    for (let i = 0; i < 2; i++) {
      const b = barFor != null && thread.querySelector(`.msg[data-id="${barFor}"]`); if (!b || bar.hidden) return;
      const ctop = document.querySelector(".composer-wrap").getBoundingClientRect().top;
      const bb = bar.getBoundingClientRect(), over = bb.bottom - ctop + 8, under = 64 - bb.top;
      if (over <= 0 && under <= 0) return;
      barNudgeUntil = performance.now() + 600;
      if (over > 0) scroller.scrollTop += over;
      else scroller.scrollTop = Math.max(0, scroller.scrollTop - under);
      place();
    }
  }
  function closeBar(restore) {
    if (bar.hidden) return;
    bar.hidden = true; bar.replaceChildren();
    thread.querySelectorAll(".msg.held").forEach(x => x.classList.remove("held"));
    const from = barFrom; barFor = null; barFrom = null;
    if (restore && from && from.isConnected) from.focus({preventScroll: true});
  }
  // only the user's own scrolling closes the bar: the app scrolls the thread itself (the nudge that seats the bar,
  // the toast slot opening/closing changing the scroller padding, the composer growing), and those programmatic
  // scrolls must not dismiss what the user is looking at. A scroll counts as the user's when a touch/wheel gesture
  // preceded it within 1.5s (covers momentum); keyboard/scrollbar scrolling on desktop does not close it, but
  // tapping elsewhere, Escape, resize, and toBottom still do.
  const hideHint = () => { if (performance.now() < barNudgeUntil) return; if (performance.now() - lastUserScroll > 1500) return; closeBar(); };
  thread.addEventListener("pointerdown", e => {
    if (e.target.closest(".more-btn, a, button")) return;
    const b = e.target.closest(".msg"); if (!b || !b.dataset.id) return;
    pressAt = [e.clientX, e.clientY]; clearTimeout(pressT);
    pressT = setTimeout(() => { pressAt = null; openBar(b); }, 480);
  });
  const cancelPress = e => { if (pressAt && (!e || e.type !== "pointermove" || Math.hypot(e.clientX - pressAt[0], e.clientY - pressAt[1]) > 8)) { clearTimeout(pressT); pressAt = null; } };
  for (const ev of ["pointerup", "pointercancel", "pointermove"]) thread.addEventListener(ev, cancelPress);
  thread.addEventListener("contextmenu", e => {
    const b = e.target.closest(".msg"); if (!b || !b.dataset.id || e.target.closest("a")) return;
    e.preventDefault(); clearTimeout(pressT); openBar(b);
  });
  thread.addEventListener("click", e => {
    const mb = e.target.closest(".more-btn"); if (!mb) return;
    e.stopPropagation(); const b = mb.closest(".msg");
    if (barFor != null && barFor === Number(b.dataset.id)) closeBar(); else openBar(b, mb);
  });
  document.addEventListener("pointerdown", e => { if (!e.target.closest("#msgbar") && !e.target.closest(".more-btn")) closeBar(); }, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !bar.hidden) { e.preventDefault(); e.stopPropagation(); closeBar(true); } }, true);
  addEventListener("resize", () => closeBar());

  // ---------------------------------------------------------------- home
  function markRead() { S.unread = 0; renderHome(); }
  function renderHome() {
    const badge = $("home-badge"); badge.hidden = !S.unread; badge.textContent = S.unread > 9 ? "9+" : String(S.unread);
    const last = [...S.msgs.values()].sort((a, b) => b.id - a.id)[0];
    $("home-sub").textContent = last ? (last.role === "user" ? "You: " : "") + last.text.replace(/[*`#]/g, "").replace(/\s+/g, " ").slice(0, 80) : "Your own assistant";
    // the banner slot: offline, or something Theta texted you that you haven't seen. Nothing else:
    // the opening screen is clean — the "Let Theta text you" opt-in used to be a third state here,
    // and now lives in Settings > Notifications, where the same switch + Test already were.
    const bn = $("home-banner"); bn.replaceChildren();
    if (S.offline) {
      const t = el("div", "b-txt"); t.append(el("span", null, "Can't reach Theta right now. Your messages are safe; I'll keep trying."));
      bn.append(svg("i-bell"), t); bn.hidden = false;
    } else if (S.unread && S.lastProactive) {
      const m = S.lastProactive, t = el("div", "b-txt");
      t.append(el("small", null, "Theta texted you · " + fmtTime(m.t)), el("span", null, m.text.replace(/[*`#]/g, "")));
      const b = el("button", "btn-white", "Open"); b.addEventListener("click", () => openChat(m.id));
      bn.append(svg("i-bell"), t, b); bn.hidden = false;
    } else bn.hidden = true;
  }
  function openChat(id) {
    if (!WIDE.matches && view !== "chat") go({v: "chat"});
    if (id != null) focusMsg(id);
  }
  async function focusMsg(id) {
    for (let i = 0; i < 6 && !thread.querySelector(`.msg[data-id="${id}"]`) && !S.noMore; i++) { await loadEarlier(); }
    const b = thread.querySelector(`[data-key="m${id}"] .msg, [data-key="m${id}"] .task`);
    if (!b) return;
    stick = false; autoScroll = performance.now() + 600;
    b.scrollIntoView({block: "center", behavior: REDUCE.matches ? "auto" : "smooth"});
    b.classList.add("target"); setTimeout(() => b.classList.remove("target"), 2200);
  }
  // Home's big globe is always Theta (chips, finds and Home's other buttons hand their jobs to it); the agents row
  // under it opens the others (web/features/agents.js)
  const openTheta = async () => { if (BOT === "theta" || await switchAgent("theta")) openChat(); };
  $("home-bot").addEventListener("click", openTheta);
  $("home-new").addEventListener("click", async () => { await openTheta(); setTimeout(() => ta.focus(), 50); });
  $("home-apps").addEventListener("click", () => go(Object.assign({}, cur(), {sheet: "settings", tab: "connections"})));

  // search what's loaded of the chat
  let searchT = 0;
  $("home-search").addEventListener("input", () => { clearTimeout(searchT); searchT = setTimeout(runSearch, 120); });
  $("home-search").addEventListener("keydown", e => { if (e.key === "Escape") { e.target.value = ""; runSearch(); } });
  function runSearch() {
    const q = $("home-search").value.trim().toLowerCase(), box = $("home-results");
    box.replaceChildren();
    $("home").querySelector(".home-mid").hidden = !!q;
    if (!q) { box.hidden = true; return; }
    const hits = [...S.msgs.values()].filter(m => (m.text || "").toLowerCase().includes(q)).sort((a, b) => b.id - a.id).slice(0, 30);
    if (!hits.length) box.append(Theta.empty("i-search", "No matches", "Nothing in your chat has those words. Try fewer, or ask Theta.", ["Ask Theta", () => { openChat(); }]));
    for (const m of hits) {
      const r = el("button", "result pressable"); r.setAttribute("role", "listitem");
      r.append(el("small", null, (m.role === "user" ? "You" : "Theta") + " · " + new Date(m.t * 1000).toLocaleDateString([], {month: "short", day: "numeric"}) + " " + fmtTime(m.t)));
      const s = el("span"), text = plainText(m.text), i = text.toLowerCase().indexOf(q), from = Math.max(0, i - 40);
      s.append((from ? "…" : "") + text.slice(from, i), el("mark", null, text.slice(i, i + q.length)), text.slice(i + q.length, i + q.length + 120));
      r.append(s);
      r.addEventListener("click", () => { $("home-search").value = ""; runSearch(); openChat(m.id); });
      box.append(r);
    }
    box.hidden = false;
  }

  // ---------------------------------------------------------------- chat header
  // no back button: the = drawer button navigates (Home is one tap away in the drawer)
  $("chat-name").addEventListener("click", () => toBottom(true));
  function hideMenu() { $("menu").hidden = true; }
  $("chat-more").addEventListener("click", e => { e.stopPropagation(); $("menu").hidden = !$("menu").hidden; });
  document.addEventListener("click", e => { if (!e.target.closest("#menu")) hideMenu(); });
  $("menu").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return; hideMenu();
    if (b.dataset.act === "connect" || b.dataset.act === "settings") go(Object.assign({}, cur(), {sheet: b.dataset.act}));
    if (b.dataset.act === "refresh") { poll(); toast("Checked. You're up to date."); }
    if (b.dataset.sheet) go(Object.assign({}, cur(), {sheet: b.dataset.sheet}));
  });

  // ---------------------------------------------------------------- sheets
  const sheetOpeners = {};
  function openSheet(name) {
    const e = $(name); clearTimeout(e._closeT); // cancel a pending hide from closeSheetEl (see below)
    e.classList.remove("closing"); e.hidden = false;
    if (name === "settings") loadSettings();
    if (sheetOpeners[name]) { try { sheetOpeners[name](e); } catch (err) { console.error(err); } }
  }
  function closeSheetEl(e) {
    if (REDUCE.matches) { e.hidden = true; return; }
    // the hide runs on a 250ms timer, so a sheet re-opened inside that window was hidden again by the
    // pending timer. Keep the timer per element and cancel it on re-open (openSheet) and on re-close.
    e.classList.add("closing"); clearTimeout(e._closeT);
    e._closeT = setTimeout(() => { e.hidden = true; e.classList.remove("closing"); }, 250);
  }
  document.querySelectorAll(".sheet.full [data-close]").forEach(b => b.addEventListener("click", () => {
    // a Settings page opened from the list is two steps deep: close goes back past both
    if (history.state && history.state.sheet) history.go(history.state.fromRoot ? -2 : -1); else render({v: view});
  }));

  // attach (bottom sheet): photos are stubbed in v0
  function openAttach() { $("gifs").hidden = true; $("attach").hidden = false; $("scrim").hidden = false; }
  function closeAttach() { $("attach").hidden = true; $("gifs").hidden = true; $("scrim").hidden = true; }
  $("c-plus").addEventListener("click", openAttach);
  $("scrim").addEventListener("click", closeAttach);
  for (const id of ["att-photo", "att-camera", "att-file"]) $(id).addEventListener("change", e => {
    const f = e.target.files && e.target.files[0]; closeAttach(); if (!f) return;
    e.target.value = "";
    if (/^image\/(jpeg|png|gif|webp|heic|heif)$/.test(f.type)) { window.__thetaQueue(f); return; } // a photo, from any picker
    addFile(f);
  });

  // GIFs (bottom sheet): search GIPHY through the server (server/gifs.py); in demo mode demo.js answers
  // /api/gifs with its own GIFs. The tile had no handler at all, so tapping it left the attach sheet unchanged.
  // Picking one queues it in the composer like a photo; it sends with your message.
  let gifTimer = 0;
  function openGifs() {
    $("attach").hidden = true; $("gifs").hidden = false; $("scrim").hidden = false;
    $("gif-q").value = ""; loadGifs("");
    setTimeout(() => { try { $("gif-q").focus({preventScroll: true}); } catch (e) {} }, 50);
  }
  function closeGifs() {
    $("gifs").hidden = true;
    if ($("attach").hidden && $("fxpick").hidden) $("scrim").hidden = true;
  }
  async function loadGifs(q) {
    const grid = $("gif-grid"); grid.replaceChildren(el("p", "fine center", "Searching…"));
    let j = null;
    try { j = await api("/api/gifs" + (q ? "?q=" + encodeURIComponent(q) : "")); }
    catch (e) { grid.replaceChildren(el("p", "fine center", "Couldn't reach Theta. Try again.")); return; }
    grid.replaceChildren();
    if (j && !j.configured) { grid.append(el("p", "fine center", (j.error || "GIFs need a GIPHY key.") + (j.fix ? " " + j.fix : ""))); return; }
    if (j && j.error) grid.append(el("p", "fine center", j.error));
    const list = (j && j.gifs) || [];
    if (!list.length) { grid.append(el("p", "fine center", "No GIFs found. Try different words.")); return; }
    for (const g of list) {
      const b = el("button"); b.type = "button"; b.setAttribute("aria-label", "Send GIF: " + (g.title || "GIF"));
      const img = el("img"); img.src = g.preview; img.alt = g.title || "GIF"; img.loading = "lazy"; img.decoding = "async";
      b.append(img);
      b.addEventListener("click", () => pickGif(g, b));
      grid.append(b);
    }
    $("gif-credit").hidden = !(j && j.configured);
  }
  async function pickGif(g, btn) {
    if (btn) btn.disabled = true;
    try {
      const j = await post("/api/gifs/pick", {id: g.id});
      if (!j || !j.url) throw new Error("That GIF isn't available.");
      const r = await fetch(j.url, {credentials: "same-origin"});
      if (!r.ok) throw new Error("That GIF isn't available.");
      const blob = await r.blob();
      const data = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(blob); });
      const f = new File([blob], (g.title || "GIF").replace(/[^\w-]+/g, "-").slice(0, 40) + ".gif", {type: "image/gif"});
      window.__thetaQueue(f, data); // the data: URL keeps the animation: prepImages skips a picture that already has one
      closeGifs(); toast("GIF added. Send it with your message.");
    } catch (e) { toast((e && e.message) || "Couldn't add that GIF."); if (btn) btn.disabled = false; }
  }
  $("att-gif").addEventListener("click", openGifs);
  $("gif-close").addEventListener("click", closeGifs);
  $("gif-q").addEventListener("input", () => { clearTimeout(gifTimer); gifTimer = setTimeout(() => loadGifs($("gif-q").value.trim()), 350); });

  // ---------------------------------------------------------------- Settings: a list of pages (like iOS Settings)
  // "root" is the list; each row opens a page (tab-<id>). Features fill pages with Theta.settings(title, page).
  const TABS = ["root", "profile", "personalize", "places", "memory", "chips", "agentwork", "notifications", "usage", "data", "security", "connections", "models", "general"];
  const TAB_TITLE = {root: "Settings", profile: "Profile", personalize: "Profile", places: "Profile", memory: "Memory", chips: "Chips & Skills", agentwork: "Theta & Models",
    notifications: "Notifications", usage: "Data, Usage & Backups", data: "Data, Usage & Backups", security: "Security", connections: "Apps & Connections", models: "Theta & Models", general: "General & Look"};
  let settingsTab = "root";
  function setTab(tab) {
    if (!TABS.includes(tab)) tab = "root";
    const changed = tab !== settingsTab || !$("tab-" + tab).dataset.shown;
    settingsTab = tab;
    for (const t of TABS) { const p = $("tab-" + t); if (p.dataset.joined) continue; p.hidden = t !== tab; }  // a joined page shows inside its host (review.js)
    $("tab-" + tab).dataset.shown = "1";
    $("settings-title").textContent = TAB_TITLE[tab];
    $("settings-back").hidden = tab === "root"; $("settings").querySelector(".sheet-head").classList.toggle("paged", tab !== "root");
    $("set-about").hidden = tab !== "root";
    if (changed) { $("settings").querySelector(".settings-body").scrollTop = 0; Theta.emit("settings-page", {page: tab}); }
  }
  $("settings-back").addEventListener("click", () => {
    const prev = history.state && history.state.fromRoot;
    if (prev) history.back(); else Theta.open("settings-top");
  });
  // Log out (Settings list > Account, features/appconnect.js)
  const logout = async () => {
    if (S.demo) { toast("Demo mode: there's no sign-in to leave."); return; }
    if (!confirm("Log out of Theta on this device? Your chats and memory stay on Theta.")) return;
    try { await post("/api/logout", {}); } catch (e) {}
    location.replace(location.pathname);
  };

  // the app tile (a brand logo when web/logos.js has one): T.logo, used by the Apps page and the connect panel
  const SVGNS = "http://www.w3.org/2000/svg";
  function appIcon(c) {
    const logo = (window.ThetaLogos || {})[c.id];
    if (logo) {
      const ic = el("div", "app-ic logo"), s = document.createElementNS(SVGNS, "svg"), p = document.createElementNS(SVGNS, "path");
      s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", logo[1]); p.setAttribute("fill", "#" + logo[0]);
      s.append(p); ic.append(s); return ic;
    }
    const ic = el("div", "app-ic", (c.name || "?").trim()[0].toUpperCase());
    let h = 0; for (const ch of c.id || c.name) h = (h * 31 + ch.charCodeAt(0)) % 360;
    ic.style.background = `linear-gradient(145deg, hsl(${h} 45% 34%), hsl(${(h + 30) % 360} 50% 22%))`;
    return ic;
  }
  // ---------------------------------------------------------------- Settings
  const pushOn = () => store("protos:push") === "1";
  function b64u(s) { const p = "=".repeat((4 - s.length % 4) % 4), raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
  const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  // a sign-up is tied to the server's key: if the key changed (new VAPID keys on the server), the old sign-up gets
  // every push refused, so sign up again with the current key
  const sameKey = (sub, key) => { try { const a = new Uint8Array(sub.options.applicationServerKey || []), b = b64u(key); return a.length === b.length && a.every((v, i) => v === b[i]); } catch (e) { return true; } };
  async function pushSignUp(key) {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, key)) { try { await sub.unsubscribe(); } catch (e) {} sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: b64u(key)});
    await post("/api/push/subscribe", {subscription: sub.toJSON()});
    return sub;
  }
  // on every open: keep the sign-up current and on the server (it may have been dropped as stale)
  async function refreshPush() {
    if (S.demo || !pushOn() || !canPush() || Notification.permission !== "granted") return;
    try { const {key} = await api("/api/push/key"); if (key) await pushSignUp(key); } catch (e) {}
  }
  async function enablePush() {
    if (!canPush()) { toast(/iPhone|iPad/.test(navigator.userAgent) ? "On iPhone, add Theta to your Home Screen first, then turn this on." : "This browser can't get push notifications.", 4000); return false; }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { toast("Notifications are blocked for this site in your settings."); return false; }
      if (S.demo) { store("protos:push", "1"); toast("Notifications on (demo)."); return true; }
      const {key} = await api("/api/push/key");
      if (!key) { toast("Push isn't set up on Theta's server yet."); return false; }
      await pushSignUp(key);
      store("protos:push", "1"); toast("Notifications on."); return true;
    } catch (e) { if (!(e instanceof AuthError)) toast("Couldn't turn on notifications: " + (e.message || e)); return false; }
  }
  async function disablePush() {
    store("protos:push", "0");
    try { const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) {}
  }
  for (const id of ["set-quiet-from", "set-quiet-to"]) for (let h = 0; h < 24; h++) {
    const o = el("option", null, new Date(2000, 0, 1, h).toLocaleTimeString([], {hour: "numeric"})); o.value = h; $(id).append(o); }
  const DOT_NAMES = {node: "Nodes", mote: "Motes", binary: "Binary", circuit: "Circuitry"};
  for (const s of ThetaOrb.shapes) { const o = el("option", null, DOT_NAMES[s] || s[0].toUpperCase() + s.slice(1) + "s"); o.value = s; $("set-dot").append(o); }
  let setOrb = null;
  function syncSettingsUi() {
    const st = S.settings || {};
    $("set-push").checked = pushOn();
    $("set-proactive").checked = st.proactive !== false;
    $("set-lookahead").checked = st.lookahead !== false;
    $("set-initiative").checked = st.initiative_on !== false;
    $("set-initiative-hours").value = String([2, 3, 6].includes(Number(st.initiative_hours)) ? st.initiative_hours : 3);
    const q = Array.isArray(st.quiet) ? st.quiet : [22, 7];
    $("set-quiet-from").value = q[0]; $("set-quiet-to").value = q[1];
    $("set-loc").checked = !!st.loc;
    $("set-loc-note").textContent = st.loc ? `Shared, rounded to about 10 km (${st.loc.lat}, ${st.loc.lon}). Used only for alerts near you.` : "Rounded to about 10 km. Used only for alerts near you.";
    $("set-dot").value = ThetaOrb.shape;
    $("set-opening").value = store("theta:opening") || "converge";
    $("set-usage").checked = showUsage();
    $("settings-mode").textContent = S.demo ? "Demo" : "";
    $("set-about").textContent = `${versionLine()}${S.demo ? " · demo mode: nothing leaves this page" : ""} · times in ${st.tz || Intl.DateTimeFormat().resolvedOptions().timeZone}`;
  }
  async function loadSettings() {
    if (!setOrb) setOrb = ThetaOrb.mount($("set-orb"), {dots: 520});
    syncSettingsUi();
    loadLessons();
    try { S.settings = await api("/api/settings"); syncSettingsUi(); applyDev(); } catch (e) {}
  }
  // token use under replies: a per-phone choice, default on
  const showUsage = () => store("protos:show-usage") !== "0";
  const applyUsage = () => document.documentElement.classList.toggle("no-usage", !showUsage());
  applyUsage();
  // HDR (web/hdr.js) is per device and set before anything draws, so a change reloads the app
  { const h = $("set-hdr"), H = window.ThetaHDR || {};
    if (h) {
      h.checked = !H.off;
      const sub = $("set-hdr-sub");
      if (sub && !H.off) sub.textContent += H.hdr ? " This screen shows HDR." : H.canP3 ? " This screen has wide color but no HDR, so the glow stays as it is." : " This screen shows neither, so nothing changes here.";
      h.addEventListener("change", () => { store("theta:hdr", h.checked ? null : "off"); toast(h.checked ? "HDR on. Reloading…" : "HDR off. Reloading…", 1500); setTimeout(() => location.reload(), 700); });
    } }
  $("set-dev").addEventListener("change", async e => {
    const on = e.target.checked;
    try { await post("/api/settings", {developer: on}); S.settings = Object.assign(S.settings || {}, {developer: on}); applyDev(); }
    catch (err) { e.target.checked = !on; if (!(err instanceof AuthError)) toast("Couldn't save that. Try again."); }
  });
  $("set-usage").addEventListener("change", e => { store("protos:show-usage", e.target.checked ? "1" : "0"); applyUsage(); });
  // what Theta learned from your likes and dislikes (it's in Theta's instructions; remove any you disagree with)
  function renderLessons(list) {
    const box = $("set-lessons"); box.replaceChildren();
    if (!list.length) {
      const r = el("div", "row-set"), t = el("div", "txt"); t.append(el("b", null, "Nothing yet"), el("span", null, "Long-press a reply and tap Like or Dislike. What Theta takes from it shows up here."));
      r.append(t); box.append(r); return;
    }
    for (const l of list) {
      const r = el("div", "row-set lesson"), t = el("div", "txt"); t.append(el("b", null, l.text));
      const STATUS = {helping: "Working: you've flagged this less since", "not helping": "Not sticking yet: Theta now applies it more strictly",
        early: "Too early to tell", recheck: "Learned with another model: Theta is checking it still holds",
        "waiting for review": "Proposed by Theta's self-check. Not used until Claude reviews it",
        "not adopted": "Proposed by Theta's self-check. Claude's review turned it down" + (l.why ? `: ${l.why}` : "")};
      const sub = [l.n > 1 ? `From ${l.n} replies` : "", STATUS[l.status] || ""].filter(Boolean).join(" · ");
      if (sub) t.append(el("span", null, sub));
      const sim = l.sim || {};
      if (sim.root_cause) { // the self-improvement log for this lesson: cause, why, predicted, observed, models, where
        const det = el("details", "sim"), sm = el("summary", null, "Details"), dl = el("dl");
        const pct = v => v == null ? "not enough replies yet" : `${v}%`, mix = o => Object.entries(o || {}).map(([k, v]) => `${k} ${typeof v === "object" ? (v.pct == null ? "" : v.pct + "% of " + v.n) : v + "%"}`.trim()).join(", ") || "none yet";
        const pr = sim.predicted || {}, ob = sim.observed || {};
        for (const [k, v] of [["Root cause", sim.root_cause], ["Why this fix", sim.rationale],
          ["Predicted", pr.base_pct != null ? `${pr.says}: from ${pr.base_pct}% to at most ${pr.target_pct}%` : (pr.says || "")],
          ["Observed", ob.pct != null ? `${ob.pct}% of the last ${ob.rated} replies (was ${pct(ob.base_pct)})` : `was ${pct(ob.base_pct)}; ${pct(null)}`],
          ["Models", mix(sim.models)], ["Where (kind of task: problem rate)", mix(sim.domains)]]) { dl.append(el("dt", null, k), el("dd", null, v)); }
        det.append(sm, dl); t.append(det);
      }
      const x = el("button", "btn-dark", "Remove"); x.type = "button"; x.setAttribute("aria-label", "Remove lesson: " + l.text);
      x.addEventListener("click", async () => {
        x.disabled = true;
        try { const j = await api("/api/feedback/summary?id=" + encodeURIComponent(l.id), {method: "DELETE"}); renderLessons(j.lessons || []); toast("Removed. Theta won't use that one."); }
        catch (e) { x.disabled = false; if (!(e instanceof AuthError)) toast("Couldn't remove that. Try again in a moment."); }
      });
      r.append(t, x); box.append(r);
    }
  }
  async function loadLessons() {
    try { const j = await api("/api/feedback/summary"); renderLessons(j.lessons || []); $("set-export").hidden = !(j.likes > 0) || S.demo; }
    catch (e) { if (!(e instanceof AuthError)) $("set-lessons").replaceChildren(el("p", "fine", "Couldn't load these right now.")); }
  }
  async function saveSetting(patch) {
    S.settings = Object.assign({}, S.settings || {}, patch);
    try { const r = await post("/api/settings", patch); if (r && typeof r === "object" && !Array.isArray(r)) S.settings = Object.assign(S.settings, r.settings || r); }
    catch (e) { if (!(e instanceof AuthError)) toast("Couldn't save that. Try again in a moment."); }
    syncSettingsUi();
  }
  $("set-push").addEventListener("change", async e => {
    if (e.target.checked) { if (!(await enablePush())) e.target.checked = false; } else await disablePush();
    renderHome();
  });
  $("set-push-test").addEventListener("click", async () => {
    if (S.demo) { toast("In demo mode a test is just this toast. On Theta it pushes to your phone."); return; }
    const btn = $("set-push-test"); btn.disabled = true;
    try {
      await refreshPush();
      const r = await post("/api/push/test");
      const bad = (r && r.results || []).filter(x => !x.ok);
      if (r && r.ok) toast(`Sent to ${(r.results || []).filter(x => x.ok).map(x => x.device).join(", ") || "your phone"}. It should land in a few seconds.`, 4000);
      else toast("It didn't send: " + ((bad[0] && bad[0].why) || (r && r.error) || "no reason given"), 7000);
    } catch (e) { if (!(e instanceof AuthError)) toast("The test didn't send: " + (e.message || e.status), 6000); }
    finally { btn.disabled = false; }
  });
  $("set-proactive").addEventListener("change", e => saveSetting({proactive: e.target.checked}));
  $("set-lookahead").addEventListener("change", e => saveSetting({lookahead: e.target.checked}));
  $("set-initiative").addEventListener("change", e => saveSetting({initiative_on: e.target.checked}));
  $("set-initiative-hours").addEventListener("change", e => saveSetting({initiative_hours: Number(e.target.value)}));
  for (const id of ["set-quiet-from", "set-quiet-to"]) $(id).addEventListener("change", () => saveSetting({quiet: [Number($("set-quiet-from").value), Number($("set-quiet-to").value)]}));
  $("set-loc").addEventListener("change", e => {
    if (!e.target.checked) { saveSetting({loc: null}); return; }
    if (!navigator.geolocation) { e.target.checked = false; toast("This browser can't share location."); return; }
    $("set-loc-note").textContent = "Finding you…";
    navigator.geolocation.getCurrentPosition(p => {
      // one decimal place is about 11 km north–south: Theta never gets your exact spot
      const r1 = v => Math.round(v * 10) / 10;
      saveSetting({loc: {lat: r1(p.coords.latitude), lon: r1(p.coords.longitude)}});
    }, () => { e.target.checked = false; syncSettingsUi(); toast("Location is off for this site."); }, {enableHighAccuracy: false, timeout: 15000, maximumAge: 600000});
  });
  $("set-dot").addEventListener("change", e => ThetaOrb.setShape(e.target.value));
  $("set-opening").addEventListener("change", e => store("theta:opening", e.target.value));

  // ---------------------------------------------------------------- login
  let loginOrb = null;
  function needLogin() {
    if (!S.authed && view === "login") return;
    S.authed = false;
    showLogin();
  }
  // "Theta 0.3.0 · server 0.3.0 (aaad836)": if the two differ, the phone is on old files
  function versionLine() {
    const srv = S.version ? `server ${S.version}${S.build ? " (" + S.build + ")" : ""}` : "server not reached";
    const stale = S.version && S.version !== APP_VERSION;
    if (!S.dev) return `Theta ${APP_VERSION}` + (stale ? " · an update is ready: close and reopen Theta" : "");
    return `Theta ${APP_VERSION} · ${srv}` + (stale ? " · update pending: close and reopen" : "");
  }
  function showLogin() {
    document.documentElement.classList.add("ds-unauthed");
    for (const s of SHEETS) $(s).hidden = true;
    show("login");
    if (!loginOrb) loginOrb = ThetaOrb.mount($("login-orb"), {dots: 420, scale: 1.1});
    if ($("login-ver")) $("login-ver").textContent = versionLine();
    setTimeout(() => $("login-key").focus(), 300);
  }
  $("login-form").addEventListener("submit", async e => {
    e.preventDefault();
    const key = $("login-key").value.trim(); if (!key) return;
    $("login-err").textContent = "";
    try {
      const r = await http("/api/login", {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({key})});
      if (!r.ok) { $("login-err").textContent = r.status === 401 || r.status === 403 ? "That key didn't work." : `Theta answered ${r.status}. Try again.`; loginOrb && loginOrb.ring(8); return; }
      S.authed = true; $("login-key").value = "";
      document.documentElement.classList.remove("ds-unauthed");
      await loadAll();
      Theta.emit("authed");
      history.replaceState({v: "home"}, "", location.href); show("home");
    } catch (err) { $("login-err").textContent = "Can't reach Theta right now."; }
  });

  // ---------------------------------------------------------------- service worker
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", {scope: "/", updateViaCache: "none"}).then(reg => {
      reg.update().catch(() => {});  // look for a new version every time the app opens
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
    }).catch(() => navigator.serviceWorker.register("/static/sw.js").catch(() => {}));
    // when a new version takes over, reload once so you're on it right away (not on the open after next)
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || reloaded || S.streaming) return;
      reloaded = true; location.reload();
    });
    navigator.serviceWorker.addEventListener("message", e => {
      const d = e.data || {};
      if (d.type === "push") poll();
      if (d.type === "open") { poll().then(() => openChat(d.id != null ? Number(d.id) : undefined)); }
    });
  }

  // keep the layout above the keyboard on iPhone
  // iOS doesn't shrink the page for the keyboard: it scrolls the visible part down by visualViewport.offsetTop and
  // leaves the page full height, so a full-screen app slides up and leaves a blank gap. So the app sizes itself to
  // what's visible, follows that scroll, and drops the home-bar padding while the keyboard is up.
  if (window.visualViewport) {
    // iOS, keyboard open: the page isn't shrunk; Safari scrolls the document (window.scrollY) and/or the visible
    // part (visualViewport.offsetTop), and while the keyboard is up it moves "fixed" elements with that scroll,
    // which slid the whole app up and left a blank gap. So: never let the document scroll (it's pinned in CSS and
    // put back here), size the app to the visible part, and follow any visible-part offset that remains.
    const root = document.documentElement, appEl = document.getElementById("app");
    let raf = 0;
    const fit = () => {
      raf = 0;
      if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
      const v = window.visualViewport, top = Math.max(0, Math.round(v.offsetTop));
      const wasKb = root.classList.contains("kb");
      const kb = window.innerHeight - v.height > 120 || screen.height - v.height > 200;
      root.classList.toggle("kb", kb);
      // keyboard down: the app is the whole screen (#app is inset: 0 in CSS). Sizing it to visualViewport here left
      // a strip under the box in the home-screen app, where iOS reports the visible height short by about the
      // status bar. Only while the keyboard is up does the app shrink to the visible part.
      if (kb) root.style.setProperty("--vh", Math.round(v.height) + "px"); else root.style.removeProperty("--vh");
      if (appEl) appEl.style.transform = kb && top ? `translateY(${top}px)` : "";
      // the keyboard just opened over the chat: keep the newest message in view above it
      if (!wasKb && root.classList.contains("kb") && view === "chat" && stick) toBottom(false);
    };
    const later = () => { if (!raf) raf = requestAnimationFrame(fit); };
    visualViewport.addEventListener("resize", later);
    visualViewport.addEventListener("scroll", later);
    addEventListener("scroll", later, {passive: true});
    // the keyboard slides in over ~300 ms: check a few times while it moves
    const settle = () => { for (const ms of [0, 60, 160, 320, 600]) setTimeout(later, ms); };
    addEventListener("focusin", settle);
    addEventListener("focusout", settle);
    fit();
  }

  // ---------------------------------------------------------------- boot
  // developer details: setup steps with server variables, model names, token use, the self-improvement log. The
  // account that runs Theta has them on; everyone else sees plain words (Settings > General > Developer details)
  function applyDev() {
    S.dev = !S.settings || S.settings.developer !== false;
    document.documentElement.classList.toggle("dev", S.dev);
    const d = $("set-dev"); if (d) d.checked = S.dev;
    window.dispatchEvent(new Event("theta:dev"));
  }
  async function loadAll() {
    if (!S.demo) { try { S.settings = Object.assign(S.settings || {}, await api("/api/settings")); } catch (e) { if (e instanceof AuthError) throw e; } }
    applyDev();
    await loadAgents(); applyAgent();
    await loadHistory();
    S.ready = true;
    connectEvents();
    refreshPush();  // keep this phone's push sign-up current (fixes one made with an older server key)
    if (S.demo && S.demoAuto) dock("demo", {icon: "i-bell", title: "Demo mode", text: "There's no Theta server behind this page, so this is a built-in demo. Nothing you type leaves this page.",
      actions: [["OK", () => dock("demo", null)]]});
    renderHome();
  }
  let evSrc = null, evRetry = 0;
  function connectEvents() {
    if (S.demo || !S.authed || typeof EventSource === "undefined" || evSrc) return;
    try {
      evSrc = new EventSource("/api/events");
      evSrc.addEventListener("sync", e => {
        let d = {}; try { d = JSON.parse(e.data || "{}"); } catch {}
        if (!S.sending) poll(true);
        if (window.Theta && window.Theta.emit) window.Theta.emit("sync", d);
      });
      evSrc.onerror = () => {
        if (evSrc) { try { evSrc.close(); } catch {} evSrc = null; }
        clearTimeout(evRetry);
        if (document.visibilityState === "visible") evRetry = setTimeout(connectEvents, 5000);
      };
    } catch {}
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S.ready && !evSrc) connectEvents(); });
  async function boot() {
    history.replaceState({v: "home"}, "", location.href);
    show("home"); // straight into Home: no splash, no artificial wait; content fills in as it loads
    const ready = (async () => {
      const st = await detect();
      if (st === "none") { S.demo = true; S.demoAuto = true; }
      if (st === "down") { renderHome(); offline(); return; }
      try { await loadAll(); } catch (e) { if (!(e instanceof AuthError)) { renderHome(); offline(); } }
    })();
    await ready;
    const target = Q.get("m");
    if (!S.authed) showLogin();
    else if (target) openChat(Number(target));
    if (target) { const u = new URL(location.href); u.searchParams.delete("m"); history.replaceState(history.state, "", u.href); }
  }
  window.ThetaApp = {send, poll, state: S, md}; // for tests and the console

  // ---- for feature screens (web/features/*.js; the list is in web/features.js). They build their own sheets
  // with Theta.sheet(), add rows to Settings and items to the "..." menu, and call the API through Theta.api.
  const SETTINGS_TAB = {"Web browsing": "connections", "Calendar": "connections", "Phone calls": "connections", "Sign-in": "security"};
  window.Theta = {
    api, post, http, toast, send, el, svg, store, md, state: S,
    agents: {list: () => S.agents, current: () => BOT, name: agentName, switch: switchAgent, reload: loadAgents, apply: () => applyAgent(),
             open: async id => { if (await switchAgent(id)) openChat(); }},
    logout,
    open(id, tab) { [id, tab] = reroute(id, tab); const c = cur();
      // Re-opening the sheet that is already on top must not push a second, identical
      // history entry: T.close() is a single history.back(), so the duplicate left the
      // sheet open after one X tap (the switcher row tap re-opened the workspace it
      // was already showing). render(c) is a no-op for the open sheet, exactly as the
      // pushed render would have been — only the duplicate entry is skipped.
      if (c.sheet === id && (!tab || c.tab === tab)) { render(c); return; }
      go(Object.assign({}, c, {sheet: id}, tab ? {tab} : {})); },
    // draw a message again (after its card changed), and open the chat at one message
    refresh(id) { const m = S.msgs.get(Number(id)); if (m) { refreshRow(m); regroup(); } },
    focus(id) { openChat(Number(id)); },
    status: s => setStatus(s),
    suggest: t => setSuggest(t),  // the suggested next message in the box (server/suggest.py; tests)  // the header globe's state (a voice note playing makes it speak)
    logo: c => appIcon(c), // the app tile used in Connections: a brand logo when web/logos.js has one
    // fn(message, rowEl, bubbleEl) runs for every message shown; add to rowEl, build DOM nodes only (no innerHTML)
    // Features load after boot, so history may already be on screen when a decorator registers: give the new
    // decorator its turn on the rows already rendered, or a voice note shows its raw [voice:...] marker when
    // the feature loses the load race. Each row gets each decorator exactly once (rows rendered later get it
    // from item() instead).
    decorate(fn) {
      decorators.push(fn);
      try {
        for (const row of thread.querySelectorAll(".item[data-key]")) {
          const m = S.msgs.get(Number(String(row.dataset.key).slice(1)));
          if (!m) continue;
          const main = row.querySelector(".msg.text") || row.querySelector(".msg");
          try { fn(m, row, main); } catch (err) { console.error(err); }
        }
      } catch (err) { console.error(err); }
    },
    // a renderer for one kind of card in meta.cards (weather, link, event, connect...): fn(card, msg) -> element
    card(type, fn) { cardKinds[type] = fn; },
    // render one card dict through its registered renderer (workspace threads use this for
    // done-event cards); null when no renderer is registered for the type
    renderCard(c, m) { const fn = c && cardKinds[c.type]; if (!fn) return null;
      try { const node = fn(c, m); if (node) node.classList.add("card"); return node || null; } catch (err) { console.error(err); return null; } },
    // a one-line version of a card kind, for the dropdown under a message: fn(card, msg) -> element
    compact(type, fn) { compactKinds[type] = fn; },
    // listen to the reply stream while Theta answers: fn(data, {text}) for "tool", "activity", "delta", "done"...
    on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    // tell features about something that isn't a stream event ("settings-page" when a Settings page opens)
    emit(ev, data) { for (const fn of (listeners[ev] || [])) { try { fn(data, {}); } catch (err) { console.error(err); } } },
    poll(force) { return poll(force); },
    close() { if (history.state && history.state.sheet) history.back(); else render({v: view}); },
    // a full-screen sheet like Settings: returns {root, body, foot}; onOpen(root) runs each time it opens
    // an empty state, the same everywhere: an icon in a soft circle, a short title, a line of help, an optional button
    empty(icon, title, text, action) {
      const box = el("div", "empty-state"), ic = el("div", "es-icon"); ic.append(svg(icon || "i-sparkle"));
      box.append(ic, el("b", null, title)); if (text) box.append(el("p", null, text));
      if (action) { const b = el("button", "btn-dark", action[0]); b.type = "button"; b.addEventListener("click", action[1]); box.append(b); }
      return box;
    },
    sheet(id, title, onOpen) {
      if (!$(id)) {
        const root = el("section", "sheet full"); root.id = id; root.hidden = true;
        root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", title);
        const head = el("header", "sheet-head"), x = el("button", "round"); x.setAttribute("aria-label", "Close"); x.append(svg("i-close"));
        x.addEventListener("click", () => Theta.close());
        head.append(x, el("h2", null, title), el("span", "count-pill"));
        root.append(head, el("div", "sheet-body"), el("div", "sheet-foot"));
        root.querySelector(".sheet-foot").hidden = true;
        $("app").append(root);
        if (!SHEETS.includes(id)) SHEETS.push(id);
      }
      if (onOpen) sheetOpeners[id] = onOpen;
      const root = $(id);
      return {root, body: root.querySelector(".sheet-body"), foot: root.querySelector(".sheet-foot"), pill: root.querySelector(".count-pill")};
    },
    // condense(src, host, title): show sheet src's content as a section at the end of another page. host is a
    // sheet id, or "settings:<tab>" for a Settings page. The src sheet's own body moves there (its feature still
    // renders into the same element), and its opener runs whenever the host opens. A host that redraws its body
    // drops the section, so it is put back after each redraw.
    condense(src, host, title) {
      const sec = $(src); if (!sec) return;
      const [hid, htab] = host.split(":");
      const target = htab ? $("tab-" + htab) : $(hid) && $(hid).querySelector(".sheet-body"); if (!target) return;
      // the whole sheet moves (its feature's #id styles keep applying); it stops being a sheet of its own
      const i = SHEETS.indexOf(src); if (i >= 0) SHEETS.splice(i, 1);
      const wrap = el("div", "condensed"); wrap.dataset.from = src;
      wrap.append(el("h3", "sec", title), sec);
      sec.hidden = false; sec.classList.remove("full", "sheet"); sec.classList.add("condensed-sheet"); sec.removeAttribute("role"); sec.removeAttribute("aria-modal");
      // stays below the host's own content; several merged sections keep their order among themselves
      const keep = () => { let n = wrap.nextElementSibling; while (n && n.classList.contains("condensed")) n = n.nextElementSibling;
        if (!target.contains(wrap) || n) target.append(wrap); };
      keep(); new MutationObserver(keep).observe(target, {childList: true});
      const run = () => { sec.hidden = false; const f = sheetOpeners[src]; if (f) try { f(); } catch (e) { console.warn(e); } };
      if (htab) Theta.on("settings-page", d => { if (d && d.page === htab) run(); });
      else { const prev = sheetOpeners[hid]; sheetOpeners[hid] = (...a) => { if (prev) prev(...a); run(); }; }
    },
    // a button in the chat "..." menu that opens a sheet (or runs fn)
    menu(label, icon, sheetOrFn) {
      const b = el("button"); b.setAttribute("role", "menuitem"); b.append(svg(icon || "i-grid"), document.createTextNode(label));
      if (typeof sheetOrFn === "function") b.addEventListener("click", sheetOrFn); else b.dataset.sheet = sheetOrFn;
      $("menu").append(b); return b;
    },
    // a section in Settings, above the "about" line: returns the group element to fill with .row-set rows
    // page: "profile" | "personalize" | "memory" | "chips" | "notifications" | "usage" | "data" | "security" |
    // "connections" | "general" (defaults by title, else general)
    settings(title, tab) {
      const panel = $("tab-" + (TABS.includes(tab) && tab !== "root" ? tab : (SETTINGS_TAB[title] || "general")));
      const h = el("h3", "sec", title), g = el("div", "group"); panel.append(h, g); return g;
    },
  };
  window.dispatchEvent(new Event("theta:ready"));
  boot();
})();
