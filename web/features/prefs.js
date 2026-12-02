/* prefs: "Which answer do you like more?" (server/prefs.py). Every so often a reply comes as two versions, written by
 * different models (DeepSeek, Claude Haiku 5.5), unlabeled and in random order. The user taps one: it becomes the
 * reply, and that model writes the final reply more often from then on. Until then the reply's own bubble is hidden
 * and the two versions show in its place. DOM nodes only, never innerHTML (versions render through T.md). */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T || !T.decorate) return;
  const el = T.el;
  const css = document.createElement("style");
  css.textContent = `
.pf { display: grid; gap: 8px; width: min(100%, 520px); margin: 2px 0 4px; }
.pf-q { font-size: var(--fs-sm); color: var(--muted); margin: 0 4px; }
.pf-opt { text-align: left; display: grid; gap: 6px; padding: 12px 14px; border-radius: 18px; color: var(--text);
  background: rgba(255, 255, 255, .05); border: 1px solid rgba(255, 255, 255, .1); font: inherit; cursor: pointer;
  transition: border-color .2s var(--ease), background .2s var(--ease); }
.pf-opt:active { transform: scale(.99); }
.pf-opt:hover { border-color: rgba(79, 211, 255, .45); }
.pf-opt > b { font-size: var(--fs-xs); font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.pf-opt .pf-t { font-size: var(--fs-body); line-height: 1.4; overflow-wrap: anywhere; }
.pf-opt .pf-t p { margin: 0 0 6px; } .pf-opt .pf-t p:last-child { margin: 0; }
.pf-opt[disabled] { opacity: .5; cursor: default; }
.item.pf-open .msg.text { display: none; }
`;
  document.head.append(css);

  T.decorate((m, row) => {
    const c = (m.meta || {}).compare;
    if (m.role !== "assistant" || !c || !Array.isArray(c.options) || c.options.length < 2) return;
    const old = row.querySelector(".pf"); if (old) old.remove();
    if (c.picked) { row.classList.remove("pf-open"); return; }  // picked: the chosen version is the reply now
    row.classList.add("pf-open");
    const box = el("div", "pf"); box.setAttribute("role", "group"); box.setAttribute("aria-label", "Which answer do you like more?");
    box.append(el("p", "pf-q", "Which answer do you like more?"));
    const buttons = [];
    c.options.forEach((o, i) => {
      const b = el("button", "pf-opt"); b.type = "button"; b.setAttribute("aria-label", `Answer ${i + 1}`);
      const t = el("div", "pf-t"); t.append(T.md ? T.md(o.text || "") : document.createTextNode(o.text || ""));
      b.append(el("b", null, `Answer ${i + 1}`), t);
      b.addEventListener("click", async () => {
        buttons.forEach(x => { x.disabled = true; });
        try {
          const r = await T.post("/api/prefs/pick", {msg_id: m.id, id: c.id, k: o.k});
          const nm = r && r.message;
          if (nm) { m.text = nm.text; m.meta = nm.meta; } else { m.text = o.text; m.meta = Object.assign({}, m.meta, {compare: Object.assign({}, c, {picked: o.k})}); }
          T.refresh(m.id);
          T.toast("Thanks. Theta will lean that way.");
        } catch (e) { buttons.forEach(x => { x.disabled = false; }); T.toast("Couldn't save that. Try again."); }
      });
      buttons.push(b); box.append(b);
    });
    row.append(box);
  });
})();
