/* mentions: the names Theta knows (server/vocab.py: agents and their addresses, contacts, chips, routines, workers,
   the apps), Discord-style:
   - as you type, a known name in the box is highlighted
   - "@" lists them all; the first letters of one suggest it. Arrows to move, Enter or Tab to take it, Esc to close
   - in the chat, the names of agents, contacts, chips and workers are highlighted too; an agent's opens its chat
   Uses window.Theta (app.js). DOM only; names are matched as text, never as markup. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const {el} = T, $ = id => document.getElementById(id);
  const ta = $("c-text"), form = $("composer");
  if (!ta || !form) return;
  const ICON = {agent: "◉", contact: "👤", chip: "◆", routine: "↻", worker: "⚙", app: "▣"};
  const LABEL = {agent: "Agent", contact: "Contact", chip: "Chip", routine: "Routine", worker: "Worker", app: "App"};
  let items = [], re = null, reChat = null;

  const css = document.createElement("style");
  css.textContent = `
.hl-wrap { position: relative; flex: 1; min-width: 0; display: flex; }
.hl-wrap textarea { position: relative; z-index: 1; width: 100%; }
.hl-mirror { position: absolute; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; white-space: pre-wrap; overflow-wrap: break-word;
  color: transparent; font-size: var(--fs-body); line-height: 1.35; padding: 10px 4px; }
.hl-mirror mark, .mention { color: transparent; border-radius: 6px; background: color-mix(in srgb, var(--accent) 26%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent); }
.hl-mirror mark.k-agent, .mention.k-agent { background: color-mix(in srgb, var(--agc, var(--accent)) 30%, transparent); }
.mention { color: inherit; padding: 0 2px; margin: 0 -1px; background: color-mix(in srgb, var(--accent) 18%, transparent); box-shadow: none; }
.mention.k-agent { cursor: pointer; }
.mn-pop { position: absolute; left: 8px; right: 8px; bottom: calc(100% + 6px); z-index: 30; background: var(--raised); border: 1px solid var(--fill-2);
  border-radius: var(--r-l); padding: 6px; display: grid; gap: 2px; box-shadow: 0 10px 30px rgba(0,0,0,.45); max-height: 260px; overflow-y: auto; }
.mn-it { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 10px; border-radius: var(--r-m); text-align: left; width: 100%; }
.mn-it[aria-selected="true"] { background: var(--fill-2); }
.mn-ic { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: var(--fill); font-size: var(--fs-xs); flex: none; }
.mn-t { flex: 1; min-width: 0; display: grid; }
.mn-t b { font-size: var(--fs-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mn-t small { font-size: var(--fs-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;
  document.head.append(css);

  // ---- the names
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function build() {
    const by = (list) => list.slice().sort((a, b) => b.length - a.length).map(esc).join("|");
    const all = [...new Set(items.flatMap(i => [i.text, i.insert]))].filter(t => t.length >= 2);
    re = all.length ? new RegExp(`(?<![\\w@.])(${by(all)})(?![\\w@])`, "gi") : null;
    const chat = [...new Set(items.filter(i => i.kind !== "app").flatMap(i => [i.text, i.insert]))].filter(t => t.length >= 3);
    reChat = chat.length ? new RegExp(`(?<![\\w@.])(${by(chat)})(?![\\w@])`, "gi") : null;
  }
  const find = t => items.find(i => i.text.toLowerCase() === t.toLowerCase() || i.insert.toLowerCase() === t.toLowerCase());
  async function load() {
    try {
      const j = await T.api("/api/vocab");
      if (j && Array.isArray(j.items)) { items = j.items; build(); paint(); document.querySelectorAll("#thread .msg.text").forEach(hl); }  // the history shown before the names came
    } catch (e) {}
  }

  // ---- highlighting in the box: a mirror of the text behind the textarea, with the names marked
  const wrap = el("span", "hl-wrap"), mirror = el("div", "hl-mirror"); mirror.setAttribute("aria-hidden", "true");
  ta.parentNode.insertBefore(wrap, ta); wrap.append(mirror, ta);
  function paint() {
    const v = ta.value; mirror.replaceChildren();
    if (!v || !re) return;
    let last = 0; re.lastIndex = 0; let m;
    while ((m = re.exec(v))) {
      if (m.index > last) mirror.append(v.slice(last, m.index));
      const it = find(m[0]), mk = el("mark", "k-" + (it ? it.kind : "app"), m[0]); mirror.append(mk);
      last = m.index + m[0].length;
    }
    mirror.append(v.slice(last) + "\n");
    mirror.scrollTop = ta.scrollTop;
  }
  ta.addEventListener("scroll", () => { mirror.scrollTop = ta.scrollTop; });

  // ---- suggestions while typing
  const pop = el("div", "mn-pop"); pop.hidden = true; pop.setAttribute("role", "listbox"); pop.setAttribute("aria-label", "Suggestions");
  form.parentNode.append(pop);
  let shown = [], sel = 0, tok = null;
  function token() {  // the word being typed at the caret: "@jo" or "Sa"
    const at = ta.selectionStart, before = ta.value.slice(0, at), m = /(^|[\s(])(@?[\w.'-]*)$/.exec(before);
    if (!m) return null;
    const word = m[2];
    if (!word.startsWith("@") && word.length < 2) return null;
    return {start: at - word.length, end: at, q: word.replace(/^@/, "").toLowerCase(), at: word.startsWith("@")};
  }
  function suggest() {
    tok = token();
    if (!tok || !items.length) { close(); return; }
    const q = tok.q;
    shown = items.filter(i => (tok.at || i.kind !== "app") && (!q || i.text.toLowerCase().startsWith(q) || i.text.toLowerCase().split(/\s+/).some(w => w.startsWith(q))
      || i.insert.toLowerCase().startsWith(q))).filter(i => tok.at || i.text.toLowerCase() !== q).slice(0, 6);
    if (!shown.length) { close(); return; }
    sel = 0; render();
  }
  function render() {
    pop.replaceChildren();
    shown.forEach((it, i) => {
      const b = el("button", "mn-it"); b.type = "button"; b.setAttribute("role", "option"); b.setAttribute("aria-selected", String(i === sel));
      const t = el("div", "mn-t"); t.append(el("b", null, it.text), el("small", null, it.kind === "agent" ? it.insert : (it.sub && it.sub !== LABEL[it.kind] ? `${LABEL[it.kind]} · ${it.sub}` : LABEL[it.kind])));
      b.append(el("span", "mn-ic", ICON[it.kind] || "•"), t);
      b.addEventListener("pointerdown", e => e.preventDefault());  // keep the keyboard up
      b.addEventListener("click", () => take(it));
      pop.append(b);
    });
    pop.hidden = false;
  }
  function close() { pop.hidden = true; shown = []; tok = null; }
  function take(it) {
    if (!tok) return;
    const ins = it.insert + " ", v = ta.value;
    ta.value = v.slice(0, tok.start) + ins + v.slice(tok.end);
    const c = tok.start + ins.length; ta.setSelectionRange(c, c); ta.focus();
    close(); ta.dispatchEvent(new Event("input", {bubbles: true}));
  }
  ta.addEventListener("keydown", e => {
    if (pop.hidden || !shown.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopImmediatePropagation(); sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length; render(); }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); e.stopImmediatePropagation(); take(shown[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  }, true);
  ta.addEventListener("input", () => { paint(); suggest(); });
  ta.addEventListener("blur", () => setTimeout(close, 150));
  form.addEventListener("submit", () => setTimeout(() => { paint(); close(); }, 0));

  // ---- in the chat: names in messages, highlighted (an agent's opens its chat)
  T.decorate((m, row, bubble) => hl(bubble));
  function hl(bubble) {
    if (!bubble || !reChat || bubble.dataset.mn === "1") return;
    bubble.dataset.mn = "1";
    const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT, {acceptNode: n => n.parentElement.closest("a, code, pre, .mention, .cm, .card") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const v = n.nodeValue; reChat.lastIndex = 0; if (!reChat.test(v)) continue;
      reChat.lastIndex = 0; const frag = document.createDocumentFragment(); let last = 0, mm;
      while ((mm = reChat.exec(v))) {
        if (mm.index > last) frag.append(v.slice(last, mm.index));
        const it = find(mm[0]), sp = el("span", "mention k-" + (it ? it.kind : "x"), mm[0]);
        if (it) sp.title = it.kind === "agent" ? it.insert : LABEL[it.kind];
        if (it && it.kind === "agent") { const id = it.insert.split("@")[0]; sp.addEventListener("click", () => T.agents && T.agents.open(id)); }
        frag.append(sp); last = mm.index + mm[0].length;
      }
      frag.append(v.slice(last)); n.replaceWith(frag);
    }
  }

  setTimeout(load, 1200);
  T.on("agents", () => setTimeout(load, 200));
  setInterval(load, 5 * 60 * 1000);
})();
