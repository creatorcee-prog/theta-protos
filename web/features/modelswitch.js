/* modelswitch: Quick Model Switcher pill in the Chat header (Desktop + iPhone).
 * One tap switches the active agent between Auto, Cloud (Gemini/etc.), and installed local Ollama GPU models.
 * DOM nodes only, never innerHTML. Uses window.Theta (app.js). */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const { el } = T;
  const $ = id => document.getElementById(id);

  const style = document.createElement("style");
  style.textContent = `
#chat-name .ms-sub {
  display: inline-flex; align-items: center; gap: 5px;
  color: var(--muted); font-size: 12px; font-weight: 500;
  max-width: 145px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#chat-name .ms-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; background: var(--accent); }
#chat-name .ms-dot.local { background: var(--good); }
#chat-name .ms-chev { color: var(--muted); font-size: 11px; margin-left: 1px; }
.ms-pop {
  position: fixed; z-index: 80; width: min(280px, 88vw); max-height: 62vh; overflow-y: auto;
  background: #0d0d10; border: 1px solid rgba(255,255,255,.14); border-radius: 16px;
  box-shadow: 0 18px 48px rgba(0,0,0,.78); padding: 6px;
}
.ms-pop[hidden] { display: none; }
.ms-sec { font-size: 10.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
  color: var(--muted); padding: 7px 9px 4px; }
.ms-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  width: 100%; text-align: left; padding: 8px 10px; border-radius: 10px;
  background: transparent; border: 0; color: var(--text); font-size: 13px; cursor: pointer;
}
.ms-item:hover { background: rgba(255,255,255,.07); }
.ms-item.on { background: rgba(79,211,255,.14); color: var(--accent); font-weight: 600; }
.ms-item small { color: var(--muted); font-size: 11px; flex: none; }
`;
  document.head.append(style);

  const btn = $("c-model-think");
  const lbl = $("c-mt-mod");
  if (!btn || !lbl) return;

  const pop = el("div", "ms-pop");
  pop.hidden = true;
  document.body.append(pop);

  const shortName = (prov, name) => {
    if (!prov && !name) return "Auto";
    if (name) {
      const clean = name.split("/").pop().replace(/-GGUF/i, "");
      return clean.length > 18 ? clean.slice(0, 17) + "…" : clean;
    }
    return prov.charAt(0).toUpperCase() + prov.slice(1);
  };

  let botsCache = [];
  const activeBotId = () => (T.state && T.state.bot) || "theta";
  const currentBot = () => botsCache.find(b => b.id === activeBotId()) || null;

  function syncBtn() {
    const b = currentBot();
    const prov = (b && (b.model_provider || (b.local_only ? "local" : ""))) || "";
    const name = (b && (b.model_name || (b.local_only ? b.local_model : ""))) || "";
    lbl.textContent = shortName(prov, name);
  }

  async function refreshBots() {
    if (T.state && T.state.demo) return;
    try {
      const r = await T.api("/api/bots");
      botsCache = (r && r.bots) || [];
      syncBtn();
    } catch {}
  }

  async function pick(prov, name) {
    pop.hidden = true;
    const bid = activeBotId();
    try {
      await T.post("/api/bots/" + encodeURIComponent(bid), {
        model_provider: prov,
        model_name: name,
        local_only: prov === "local",
        local_model: prov === "local" ? name : "",
      });
      if (T.agents && T.agents.reload) { await T.agents.reload(); T.agents.apply && T.agents.apply(); }
      await refreshBots();
      T.toast("Model: " + shortName(prov, name));
    } catch {
      T.toast("Couldn't switch model.", 2600);
    }
  }

  async function openPop() {
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 292)) + "px";
    pop.style.right = "auto";
    pop.style.top = "auto";
    pop.style.bottom = Math.max(12, window.innerHeight - r.top + 8) + "px";
    pop.replaceChildren(el("div", "ms-sec", "Loading models…"));
    pop.hidden = false;

    const [botsRes, olRes, stRes] = await Promise.all([
      T.api("/api/bots").catch(() => null),
      T.api("/api/desktop/ollama").catch(() => null),
      T.api("/api/models/status").catch(() => null),
    ]);
    if (botsRes && botsRes.bots) botsCache = botsRes.bots;
    syncBtn();
    const cur = currentBot();
    const curProv = (cur && (cur.model_provider || (cur.local_only ? "local" : ""))) || "";
    const curName = (cur && (cur.model_name || (cur.local_only ? cur.local_model : ""))) || "";

    pop.replaceChildren();
    if (window.__thetaThink) {
      pop.append(el("div", "ms-sec", "Thinking Effort"));
      const row = el("div", null);
      row.style.cssText = "display:flex;gap:4px;padding:2px 6px 6px;";
      const curEff = window.__thetaThink.get();
      for (const [val, text] of window.__thetaThink.cycle) {
        const eb = el("button", "ms-item" + (val === curEff ? " on" : ""), text);
        eb.type = "button";
        eb.style.cssText = "flex:1;justify-content:center;padding:5px 4px;font-size:11.5px;";
        eb.addEventListener("click", () => {
          window.__thetaThink.set(val);
          row.querySelectorAll("button").forEach(x => x.classList.remove("on"));
          eb.classList.add("on");
        });
        row.append(eb);
      }
      pop.append(row);
    }
    const addItem = (title, sub, prov, name) => {
      const b = el("button", "ms-item");
      b.type = "button";
      const on = (prov === curProv && name === curName);
      if (on) b.classList.add("on");
      b.append(el("span", null, title), el("small", null, on ? "✓" : (sub || "")));
      b.addEventListener("click", () => pick(prov, name));
      pop.append(b);
    };

    pop.append(el("div", "ms-sec", "Routing"));
    addItem("Auto (Smart)", "Best per task", "", "");

    const localModels = (olRes && olRes.models) || [];
    if (localModels.length) {
      pop.append(el("div", "ms-sec", "Local GPU (Ollama)"));
      for (const m of localModels) {
        const mn = typeof m === "string" ? m : (m.name || "");
        if (!mn || /embed/i.test(mn)) continue;
        const sz = (typeof m === "object" && m.size_gb) ? `${m.size_gb} GB` : "Local";
        addItem(mn.split("/").pop().replace(/-GGUF/i, ""), sz, "local", mn);
      }
    }

    const providers = (stRes && stRes.providers) || [];
    const hasKey = k => providers.some(p => p.id === k && p.key);
    const cloud = [];
    if (!providers.length || hasKey("gemini")) {
      cloud.push(["Gemini 2.5 Flash", "Fast", "gemini", "gemini-2.5-flash"]);
      cloud.push(["Gemini 2.5 Pro", "Deep", "gemini", "gemini-2.5-pro"]);
    }
    if (hasKey("anthropic")) cloud.push(["Claude Sonnet", "Cloud", "anthropic", "claude-sonnet-4-6"]);
    if (hasKey("deepseek")) cloud.push(["DeepSeek Chat", "Cloud", "deepseek", "deepseek-chat"]);
    if (hasKey("openai")) cloud.push(["GPT-5.4 Mini", "Cloud", "openai", "gpt-5.4-mini"]);
    if (cloud.length) {
      pop.append(el("div", "ms-sec", "Cloud"));
      for (const [t, s, p, n] of cloud) addItem(t, s, p, n);
    }
  }

  btn.addEventListener("click", e => {
    e.stopPropagation();
    if (!pop.hidden) { pop.hidden = true; return; }
    openPop();
  });
  document.addEventListener("click", e => {
    if (!pop.hidden && !pop.contains(e.target) && e.target !== btn && !btn.contains(e.target)) pop.hidden = true;
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !pop.hidden) pop.hidden = true; });
  T.on("sync", () => refreshBots());
  setTimeout(refreshBots, 600);
})();
