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
  position: fixed; z-index: 95; width: min(290px, 88vw); max-height: 62vh; overflow-y: auto;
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
@media (max-width: 999px), (pointer: coarse) {
  .ms-item { min-height: 44px; padding: 10px 12px; }
  .ms-eff-btn { min-height: 44px !important; }
}
.ms-item:hover { background: rgba(255,255,255,.07); }
.ms-item.on { background: rgba(79,211,255,.14); color: var(--accent); font-weight: 600; }
.ms-item small { color: var(--muted); font-size: 11px; flex: none; }
`;
  document.head.append(style);

  const btn = $("c-model-think");
  const lbl = $("c-mt-mod");
  const icoEl = $("c-mt-ico");
  if (!btn || !lbl) return;

  const NS = "http://www.w3.org/2000/svg";
  let _gradSeq = 0;
  function mkSvg(paths, viewBox = "0 0 24 24", fill = "currentColor", color = "", gradStops = null) {
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", viewBox);
    s.setAttribute("width", "15");
    s.setAttribute("height", "15");
    s.setAttribute("aria-hidden", "true");
    s.style.cssText = "display:block;width:15px;height:15px;flex:none;";
    let paint = color || fill;
    if (gradStops) {
      const gid = "ms-g-" + (++_gradSeq);
      const defs = document.createElementNS(NS, "defs");
      const lg = document.createElementNS(NS, "linearGradient");
      lg.setAttribute("id", gid);
      lg.setAttribute("x1", "0%"); lg.setAttribute("y1", "0%");
      lg.setAttribute("x2", "100%"); lg.setAttribute("y2", "100%");
      for (const [off, col] of gradStops) {
        const st = document.createElementNS(NS, "stop");
        st.setAttribute("offset", off);
        st.setAttribute("stop-color", col);
        lg.append(st);
      }
      defs.append(lg);
      s.append(defs);
      paint = `url(#${gid})`;
    }
    for (const d of [].concat(paths)) {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      if (fill === "stroke") {
        p.setAttribute("fill", "none");
        p.setAttribute("stroke", paint);
        p.setAttribute("stroke-width", "2");
        p.setAttribute("stroke-linecap", "round");
        p.setAttribute("stroke-linejoin", "round");
      } else {
        p.setAttribute("fill", paint);
      }
      s.append(p);
    }
    return s;
  }
  function modelLogo(prov, name) {
    const key = (String(name || "") + " " + String(prov || "")).toLowerCase();
    // OpenAI / gpt-oss / GPT: crisp official white
    if (/gpt|openai/.test(key)) {
      return mkSvg("M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.2 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.08zM13.26 22.43a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.8.8 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5zM3.6 18.3a4.47 4.47 0 0 1-.54-3.01l.14.08 4.78 2.76a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06l-4.84 2.79a4.5 4.5 0 0 1-6.13-1.64zM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0L4.04 14a4.5 4.5 0 0 1-1.7-6.1zm16.6 3.85-5.84-3.38 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.67a.79.79 0 0 0-.4-.68zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.68zM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08-4.78 2.76a.8.8 0 0 0-.39.68zm1.1-2.37 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5z", "0 0 24 24", "#ffffff", "#ffffff");
    }
    // Google Gemini / Gemma: authentic Google rainbow sparkle gradient
    if (/gemini|gemma/.test(key)) {
      return mkSvg(
        "M12 1.5c.7 5.5 5 9.8 10.5 10.5-5.5.7-9.8 5-10.5 10.5-.7-5.5-5-9.8-10.5-10.5 5.5-.7 9.8-5 10.5-10.5z",
        "0 0 24 24", "fill", "",
        [["0%", "#4285f4"], ["30%", "#9b72cb"], ["58%", "#ea4335"], ["80%", "#fbbc05"], ["100%", "#34a853"]]
      );
    }
    // Anthropic Claude: official coral-terracotta starburst
    if (/claude|anthropic/.test(key)) {
      return mkSvg(["M12 2.5v19", "M2.5 12h19", "M5.2 5.2l13.6 13.6", "M18.8 5.2L5.2 18.8"], "0 0 24 24", "stroke", "#d97757");
    }
    // Qwen: official indigo-to-violet gradient geometric star
    if (/qwen/.test(key)) {
      return mkSvg(
        ["M12 2L20.66 7v10L12 22 3.34 17V7L12 2z", "M12 6.8L16.5 12 12 17.2 7.5 12 12 6.8z"],
        "0 0 24 24", "stroke", "",
        [["0%", "#615ced"], ["100%", "#a855f7"]]
      );
    }
    // DeepSeek: official cobalt blue
    if (/deepseek/.test(key)) {
      return mkSvg(
        "M21.2 12.6c-.7-3.4-3.3-6.1-7-6.6-3.7-.5-7.4 1.3-9.3 4.5-.8 1.4-1.3 2.9-1.4 4.5 2.1-1.4 4.5-1.6 6.8-.5 2.4 1.1 5.1 1.4 7.7.4 1.2-.5 2.3-1.2 3.2-2.3z",
        "0 0 24 24", "#4d6bfe", "#4d6bfe"
      );
    }
    // Auto / Theta: Theta cyan sparkle ring
    return mkSvg(["M12 3a9 9 0 1 0 9 9", "M12 7l1.2 3.8L17 12l-3.8 1.2L12 17l-1.2-3.8L7 12l3.8-1.2z"], "0 0 24 24", "stroke", "#4fd3ff");
  }

  const pop = el("div", "ms-pop");
  pop.setAttribute("role", "menu");
  pop.setAttribute("aria-label", "Model and thinking effort");
  pop.hidden = true;
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  document.body.append(pop);

  function closePop(restoreFocus = false) {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (restoreFocus) btn.focus();
  }

  const shortName = (prov, name) => {
    if (!prov && !name) return "Auto";
    if (name) {
      const clean = name.split("/").pop().replace(/-GGUF/i, "");
      return clean.length > 18 ? clean.slice(0, 17) + "…" : clean;
    }
    return prov.charAt(0).toUpperCase() + prov.slice(1);
  };

  let botsCache = [];
  const activeBotId = () => (T.agents && T.agents.current && T.agents.current()) || (T.state && T.state.bot) || "theta";
  const currentBot = () => botsCache.find(b => b.id === activeBotId()) || null;
  const parseBots = r => Array.isArray(r) ? r : ((r && (r.bots || r.agents)) || []);

  function syncBtn() {
    const b = currentBot();
    const prov = (b && (b.model_provider || (b.local_only ? "local" : ""))) || "";
    const name = (b && (b.model_name || (b.local_only ? b.local_model : ""))) || "";
    lbl.textContent = shortName(prov, name);
    if (icoEl) icoEl.replaceChildren(modelLogo(prov, name));
  }

  async function refreshBots() {
    if (T.state && (T.state.demo || !T.state.authed)) return;
    try {
      const r = await T.api("/api/bots");
      botsCache = parseBots(r);
      syncBtn();
    } catch {}
  }

  async function pick(prov, name) {
    closePop(true);
    const bid = activeBotId();
    // Optimistic UI update so the button swaps immediately on click
    lbl.textContent = shortName(prov, name);
    if (icoEl) icoEl.replaceChildren(modelLogo(prov, name));
    try {
      const updated = await T.post("/api/bots/" + encodeURIComponent(bid), {
        model_provider: prov,
        model_name: name,
        local_only: prov === "local",
        local_model: prov === "local" ? name : "",
      });
      if (updated && updated.id) {
        const idx = botsCache.findIndex(b => b.id === updated.id);
        if (idx >= 0) botsCache[idx] = updated; else botsCache.push(updated);
      }
      if (T.agents && T.agents.reload) { await T.agents.reload(); T.agents.apply && T.agents.apply(); }
      await refreshBots();
      T.toast("Model: " + shortName(prov, name));
    } catch {
      await refreshBots();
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
    btn.setAttribute("aria-expanded", "true");

    const [botsRes, olRes, stRes] = await Promise.all([
      T.api("/api/bots").catch(() => null),
      T.api("/api/desktop/ollama").catch(() => null),
      T.api("/api/models/status").catch(() => null),
    ]);
    if (botsRes) botsCache = parseBots(botsRes);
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
        const eb = el("button", "ms-item ms-eff-btn" + (val === curEff ? " on" : ""), text);
        eb.type = "button";
        eb.setAttribute("role", "menuitemradio");
        eb.setAttribute("aria-checked", val === curEff ? "true" : "false");
        eb.style.cssText = "flex:1;justify-content:center;padding:5px 4px;font-size:11.5px;";
        eb.addEventListener("click", () => {
          window.__thetaThink.set(val);
          row.querySelectorAll("button").forEach(x => { x.classList.remove("on"); x.setAttribute("aria-checked", "false"); });
          eb.classList.add("on");
          eb.setAttribute("aria-checked", "true");
        });
        row.append(eb);
      }
      pop.append(row);
    }
    const addItem = (title, sub, prov, name) => {
      const b = el("button", "ms-item");
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      const on = (prov === curProv && name === curName);
      b.setAttribute("aria-checked", on ? "true" : "false");
      if (on) b.classList.add("on");
      const left = el("span", null);
      left.style.cssText = "display:inline-flex;align-items:center;gap:8px;min-width:0;line-height:1;";
      const ic = el("span", null);
      ic.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;line-height:0;flex:none;";
      ic.append(modelLogo(prov, name));
      left.append(ic, el("span", null, title));
      b.append(left, el("small", null, on ? "✓" : (sub || "")));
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
    if (!pop.hidden) { closePop(false); return; }
    openPop();
  });
  document.addEventListener("click", e => {
    if (!pop.hidden && !pop.contains(e.target) && e.target !== btn && !btn.contains(e.target)) closePop(false);
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !pop.hidden) closePop(true); });
  T.on("sync", () => refreshBots());
  T.on("authed", () => refreshBots());
  setTimeout(refreshBots, 600);
})();
