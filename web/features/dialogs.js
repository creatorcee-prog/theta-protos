/* dialogs: one behavior for every sheet, menu and overlay (Settings, feature sheets, Attach, GIFs, effects, the photo
   viewer, voice mode, the chat menu). Each used to handle opening and closing on its own, so Escape, focus and swipes
   worked in some and not others. Watching the `hidden` attribute, this gives all of them:
   - focus moves into the overlay when it opens and back to what opened it when it closes; Tab stays inside it
   - everything behind it is `inert` (not tappable, not read out by VoiceOver) while it's open
   - Escape closes the top one, through its own close button, so its own cleanup runs
   - bottom sheets with a grab handle close when dragged down; full-screen sheets close with a swipe from the left
     edge, like iOS's back gesture
   - the chat menu: arrow keys move between items, Home/End jump, Escape returns to the ... button
   DOM nodes only. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const app = document.getElementById("app") || document.body;
  const SEL = "#settings, .sheet, #fxpick, #viewer, #voice, #menu";
  const CLOSERS = ["[data-close]", ":scope > .sheet-head button[aria-label='Close']", "#gif-close", "#fx-close", "#viewer-close", "#voice-close"];
  const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
  const open = [];   // overlays now showing, newest last: {el, from}
  // focus moved into a sheet shows the keyboard focus ring only when the keyboard was used to get there (a tap
  // that opened Settings drew a blue ring round its close button)
  let byKeys = false;
  document.addEventListener("keydown", () => { byKeys = true; }, true);
  document.addEventListener("pointerdown", () => { byKeys = false; }, true);
  const focusOpt = () => ({preventScroll: true, focusVisible: byKeys});
  const visible = e => !e.hidden && e.getClientRects().length > 0;
  const focusables = e => [...e.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null && !x.closest("[hidden]"));

  const DESK_SPLIT = matchMedia("(min-width: 1000px) and (min-height: 520px)");
  function setInert() {  // the chat menu isn't modal (a tap outside closes it), so it never makes anything inert
    const modal = [...open].reverse().find(o => o.el.id !== "menu");
    const top = modal ? modal.el : null;
    const keepChatLive = !!(top && DESK_SPLIT.matches && top.classList.contains("sheet") && top.classList.contains("full"));
    for (const c of app.children) {
      if (c.id === "scrim" || c.classList.contains("toast")) continue;
      if (keepChatLive && c.id === "chat") { c.inert = false; continue; }
      c.inert = !!top && !(c === top || c.contains(top));
    }
  }
  function opened(e) {
    if (open.some(o => o.el === e)) return;
    // a sheet re-opened inside a drag fling's window: cancel the pending close
    if (e._flingT) { clearTimeout(e._flingT); e._flingT = null; e.style.transition = ""; e.style.transform = "";
      const s = document.getElementById("scrim"); if (s) { s.style.transition = ""; s.style.opacity = ""; } }
    open.push({el: e, from: document.activeElement});
    setInert();
    requestAnimationFrame(() => {
      if (e.hidden || e.contains(document.activeElement)) return;
      const first = e.id === "menu" ? e.querySelector("[role=menuitem]") : (e.querySelector("[autofocus]") || focusables(e)[0]);
      if (first) first.focus(focusOpt());
      else { if (!e.hasAttribute("tabindex")) e.tabIndex = -1; e.focus(focusOpt()); }
    });
  }
  function closed(e) {
    const i = open.findIndex(o => o.el === e);
    if (i < 0) return;
    const [{from}] = open.splice(i, 1);
    setInert();
    if (from && from.isConnected && !from.closest("[hidden]") && document.activeElement && (e.contains(document.activeElement) || document.activeElement === document.body)) {
      try { from.focus(focusOpt()); } catch (err) {}
    }
  }
  function close(e) {
    if (e.id === "menu") { e.hidden = true; return; }
    for (const s of CLOSERS) {
      let b = null; try { b = e.querySelector(s); } catch (err) {}
      if (b && visible(b)) { b.click(); return; }
    }
    const scrim = document.getElementById("scrim");
    if (scrim && !scrim.hidden) { scrim.click(); if (e.hidden) return; }
    // a top-level sheet whose head was restyled (no X close button left) still has a history
    // entry: pop it instead of hiding the element, or the next Back press is a no-op.
    if (history.state && history.state.sheet === e.id && window.Theta && Theta.close) { Theta.close(); return; }
    e.hidden = true;
  }

  // watch every overlay, including ones features add later
  const watch = new MutationObserver(list => {
    for (const m of list) {
      if (m.type === "attributes" && m.target.matches && m.target.matches(SEL)) (m.target.hidden ? closed : opened)(m.target);
      for (const n of m.addedNodes || []) if (n.nodeType === 1) {
        if (n.matches(SEL)) { if (!n.hidden) opened(n); }
        if (n.matches(".sheet.bottom")) dragToClose(n); // bottom sheets built later get drag-to-dismiss too
        if (n.querySelectorAll) for (const d of n.querySelectorAll(".sheet.bottom")) dragToClose(d);
      }
    }
    keepFocus();
  });
  // a page change inside a sheet (Settings > Back) can hide the focused button: focus would fall to nowhere, and
  // VoiceOver with it. Put it on the sheet's first control instead.
  function keepFocus() {
    const modal = [...open].reverse().find(o => o.el.id !== "menu");
    if (!modal) return;
    requestAnimationFrame(() => {
      const a = document.activeElement, e = modal.el;
      if (e.hidden) return;
      // On desktop split view, #chat and desktop chrome stay live alongside full sheets: never steal focus from them
      const keepChatLive = DESK_SPLIT.matches && e.classList.contains("sheet") && e.classList.contains("full");
      if (keepChatLive && a && a !== document.body && !a.closest("[hidden]") && a.offsetParent !== null) {
        if (a.closest("#chat, #ds-modular, #ds-rail, #ds-titlebar, #ds-search-modal")) return;
      }
      if (a && a !== document.body && e.contains(a) && !a.closest("[hidden]") && a.offsetParent !== null) return;
      const f = focusables(e)[0];
      if (f) f.focus(focusOpt());
    });
  }
  watch.observe(app, {attributes: true, attributeFilter: ["hidden"], subtree: true, childList: true});
  document.querySelectorAll(SEL).forEach(e => { if (!e.hidden) opened(e); });

  document.addEventListener("keydown", ev => {
    const top = open.length ? open[open.length - 1].el : null;
    if (!top) return;
    if (ev.key === "Escape" && !ev.defaultPrevented) {
      if (document.getElementById("msgbar") && !document.getElementById("msgbar").hidden) return;  // its own handler
      ev.preventDefault(); close(top); return;
    }
    if (ev.key === "Tab" && top.id !== "menu") {  // keep Tab inside the top overlay
      const keepChatLive = DESK_SPLIT.matches && top.classList.contains("sheet") && top.classList.contains("full");
      if (keepChatLive && document.activeElement && document.activeElement.closest("#chat, #ds-modular, #ds-rail")) return;
      const f = focusables(top); if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (ev.shiftKey && (i <= 0)) { ev.preventDefault(); f[f.length - 1].focus(); }
      else if (!ev.shiftKey && (i === f.length - 1 || i < 0)) { ev.preventDefault(); f[0].focus(); }
      return;
    }
    if (top.id === "menu" && ["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) {
      const items = [...top.querySelectorAll("[role=menuitem]")].filter(visible); if (!items.length) return;
      ev.preventDefault();
      const i = items.indexOf(document.activeElement);
      const j = ev.key === "Home" ? 0 : ev.key === "End" ? items.length - 1 : (i + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[j].focus();
    }
  });

  // bottom sheets: drag the grab handle (or the top of the sheet) down to close, with
  // rubber-banding past the top detent (dragging up meets resistance instead of moving the
  // sheet), a spring snap-back on release, and the scrim dimming with the drag. A fast downward
  // fling closes it even short of the 80px line; a slow drag needs past it. The close itself
  // still goes through close() below, so the sheet's own cleanup runs — and a pending fling is
  // cancelled if the sheet re-opens inside the fling window (opened() clears _flingT).
  // The 250ms hide timer in app.js closeSheetEl is already cancelled on re-open (openSheet
  // clears e._closeT), so a sheet re-opened inside that window is not hidden again.
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const SHEET_SPRING = "cubic-bezier(0.22, 1, 0.36, 1)";
  function dragToClose(sheet) {
    if (sheet._drag) return; sheet._drag = true;
    let y0 = null, dy = 0, lastDy = 0, lastT = 0, dragging = false;
    const scrimOf = () => document.getElementById("scrim");
    sheet.addEventListener("pointerdown", e => {
      if (sheet._flingT) { clearTimeout(sheet._flingT); sheet._flingT = null; sheet.style.transition = ""; sheet.style.transform = ""; }
      if (sheet._paintT) { clearTimeout(sheet._paintT); sheet._paintT = null; }
      if (e.button != null && e.button !== 0) return;
      const r = sheet.getBoundingClientRect();
      if (e.clientY - r.top > 56 && !e.target.closest(".grab")) return;  // only from the top strip, so lists still scroll
      y0 = e.clientY; dy = 0; lastDy = 0; lastT = performance.now(); dragging = false;
      try { sheet.setPointerCapture(e.pointerId); } catch (err) {}
    });
    sheet.addEventListener("pointermove", e => {
      if (y0 == null) return;
      const raw = e.clientY - y0;
      if (!dragging) { if (Math.abs(raw) < 4) return; dragging = true; sheet.style.transition = "none"; }
      lastDy = dy; lastT = performance.now();
      dy = raw < 0 ? raw * 0.3 : raw; // rubber-band past the top detent
      if (!RM.matches) {
        sheet.style.transform = `translateY(${dy.toFixed(1)}px)`;
        const s = scrimOf();
        if (s && !s.hidden) s.style.opacity = String(Math.max(0, 1 - Math.max(0, dy) / sheet.getBoundingClientRect().height));
      }
    });
    const end = () => {
      if (y0 == null) return;
      const vel = (dy - lastDy) / Math.max(1, performance.now() - lastT); // px per ms, last segment
      y0 = null;
      const s = scrimOf();
      const clearPaint = () => { sheet.style.transition = ""; sheet.style.transform = ""; if (s) { s.style.transition = ""; s.style.opacity = ""; } };
      if (dy > 80 || vel > 0.5) {
        if (RM.matches) { clearPaint(); close(sheet); return; }
        sheet.style.transition = `transform .26s ${SHEET_SPRING}`;
        sheet.style.transform = "translateY(110%)";
        if (s && !s.hidden) { s.style.transition = "opacity .26s ease"; s.style.opacity = "0"; }
        sheet._flingT = setTimeout(() => {
          sheet._flingT = null;
          if (sheet.hidden || sheet.style.transform !== "translateY(110%)") return; // re-opened meanwhile
          clearPaint(); close(sheet);
        }, 260);
      } else {
        if (!RM.matches) {
          sheet.style.transition = `transform .32s ${SHEET_SPRING}`;
          sheet.style.transform = "";
          if (s && !s.hidden) { s.style.transition = "opacity .32s ease"; s.style.opacity = ""; }
          sheet._paintT = setTimeout(() => { sheet._paintT = null; clearPaint(); }, 340);
        } else clearPaint();
      }
    };
    sheet.addEventListener("pointerup", end); sheet.addEventListener("pointercancel", end);
  }
  document.querySelectorAll(".sheet.bottom").forEach(dragToClose);

  // full-screen sheets: a swipe in from the left edge goes back (the standalone app has no browser back gesture)
  let sx = null, sy = 0, st = 0;
  document.addEventListener("touchstart", e => {
    const t = e.touches[0];
    sx = t.clientX < 24 && open.some(o => o.el.classList.contains("full")) ? t.clientX : null; sy = t.clientY; st = performance.now();
  }, {passive: true});
  document.addEventListener("touchend", e => {
    if (sx == null) return;
    const t = e.changedTouches[0], dx = t.clientX - sx, dyy = Math.abs(t.clientY - sy);
    sx = null;
    if (dx > 80 && dyy < 60 && performance.now() - st < 700) {
      const top = [...open].reverse().find(o => o.el.classList.contains("full"));
      if (top) { const back = top.el.querySelector("#settings-back:not([hidden])"); if (back && visible(back)) back.click(); else close(top.el); }
    }
  }, {passive: true});
})();
