/* desktop_shell: Option 1 desktop layout (>= 1000px) — slim 60px left icon rail, full-bleed Home/Pages center
 * canvas, toggleable Modular Browser & Artifact Pane, and persistent docked Chat panel on the right.
 * Keeps the phone PWA (< 1000px) 100% untouched. Uses window.Theta. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const $ = id => document.getElementById(id);
  const { el } = T;
  const DESK = matchMedia("(min-width: 1000px) and (min-height: 520px)");
  const IS_ELECTRON = /Electron/i.test(navigator.userAgent);

  // ---- state (persisted in localStorage) ------------------------------------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem("ds_" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("ds_" + k, JSON.stringify(v)); } catch {} }
  };
  let chatOpen = LS.get("chatOpen", true);
  let chatW = Math.max(320, Math.min(620, Number(LS.get("chatW", 400)) || 400));
  let modOpen = LS.get("modOpen", false);
  let modW = Math.max(340, Math.min(760, Number(LS.get("modW", 460)) || 460));
  let railExpanded = LS.get("railExpanded", false);
  let modTab = LS.get("modTab", "browser");
  let lastUrl = LS.get("modUrl", "https://example.com");

  // ---- styles (strictly @media (min-width: 1000px) for layout) --------------
  const style = document.createElement("style");
  style.textContent = `
#ds-rail, #ds-modular, #ds-chat-resizer, #ds-mod-resizer, #ds-titlebar { display: none; }
/* Shared Home Widgets Dashboard (Desktop + iPhone PWA) */
#ds-home-widgets {
  display: block;
  container-type: inline-size;
  max-width: 960px; width: 100%; margin: 0 auto;
  padding: 4px 28px 36px;
}
.ds-hw-head {
  display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between;
  gap: 12px; margin-bottom: 16px;
}
.ds-hw-hello { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; color: var(--text); margin: 0; }
.ds-hw-date { font-size: 13px; color: var(--muted); margin-top: 2px; }
.ds-hw-wx {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 6px 13px; border-radius: 999px;
  background: #0a0a0c; border: 1px solid rgba(255,255,255,.10);
  font-size: 12.5px; color: var(--text-2);
}
.ds-hw-wx b { color: var(--text); font-weight: 600; }
.ds-hw-grid {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px; margin-bottom: 20px;
}
.ds-hw-card {
  background: transparent; border: 0; border-top: 1px solid rgba(255,255,255,.09);
  border-radius: 0; padding: 14px 4px 10px; text-align: left; width: 100%;
  display: flex; flex-direction: column; gap: 6px;
  transition: border-color .16s ease, opacity .16s ease;
}
button.ds-hw-card:hover { border-top-color: rgba(79,211,255,.42); background: transparent; }
.ds-hw-kicker {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--muted);
}
.ds-hw-val { font-size: 15px; font-weight: 650; color: var(--text); line-height: 1.3; }
.ds-hw-sub { font-size: 12.5px; color: var(--muted); line-height: 1.4; overflow-wrap: anywhere; }
@container (max-width: 340px) {
  .ds-hw-grid { grid-template-columns: 1fr; }
}
@container (max-width: 580px) {
  .ds-news-grid { grid-template-columns: 1fr; }
}
.ds-hw-list { display: grid; gap: 6px; margin-top: 2px; }
.ds-hw-li { font-size: 12.5px; color: var(--text-2); display: flex; justify-content: space-between; gap: 8px; min-width: 0; }
.ds-hw-li span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.ds-hw-li span:last-child { color: var(--muted); flex: none; font-variant-numeric: tabular-nums; }
.ds-hw-sec-t {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
  color: var(--muted); margin: 18px 0 10px;
  padding-bottom: 8px; border-bottom: 1px solid rgba(255, 255, 255, .08);
}
.ds-news-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 12px;
}
.ds-news-card {
  background: #0a0a0c; border: 1px solid rgba(255,255,255,.09);
  border-radius: 16px; overflow: hidden; text-align: left; width: 100%;
  display: flex; flex-direction: column;
  transition: border-color .16s ease;
}
.ds-news-card:hover { border-color: rgba(79,211,255,.38); }
.ds-news-img { width: 100%; height: 126px; object-fit: cover; background: #111113; display: block; }
.ds-news-body { padding: 12px 13px 13px; display: flex; flex-direction: column; gap: 5px; flex: 1; }
.ds-news-meta { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.ds-news-src { font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--accent); }
.ds-news-tag {
  font-size: 10.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px;
  background: rgba(255,255,255,.07); color: var(--text-2); border: 1px solid rgba(255,255,255,.08);
}
.ds-news-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.ds-news-fbtn {
  padding: 4px 11px; border-radius: 999px; font-size: 11.5px; font-weight: 500;
  background: #0a0a0c; color: var(--muted); border: 1px solid rgba(255,255,255,.09);
  transition: background .14s, color .14s, border-color .14s;
}
.ds-news-fbtn:hover { color: var(--text); border-color: rgba(255,255,255,.18); }
.ds-news-fbtn.on { background: rgba(79,211,255,.15); color: var(--accent); border-color: rgba(79,211,255,.35); }
.ds-news-title { font-size: 13.5px; font-weight: 600; color: var(--text); line-height: 1.32;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ds-news-sum { font-size: 12px; color: var(--muted); line-height: 1.4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ds-ask-btn {
  align-self: flex-start; margin-top: 6px; padding: 4px 10px; border-radius: 999px;
  background: rgba(79,211,255,.12); border: 1px solid rgba(79,211,255,.28);
  color: var(--accent); font-size: 11px; font-weight: 600; cursor: pointer;
}
.ds-ask-btn:hover { background: rgba(79,211,255,.22); }
.ds-found-row { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px; margin-bottom: 16px; }
.ds-pill-good { color: var(--good); }
.ds-pill-warn { color: var(--warn); }
.ds-pill-bad { color: var(--danger); }

/* Mobile / iPhone Home layout: scrollable Matrix hero + full Desktop widgets above pinned composer */
@media (max-width: 999px), (max-height: 519px) {
  #home {
    overflow-y: auto !important; overflow-x: hidden !important;
    -webkit-overflow-scrolling: touch;
  }
  #home .topbar {
    position: sticky !important; top: 0 !important; z-index: 9;
    background: linear-gradient(to bottom, #000 72%, rgba(0,0,0,0));
  }
  #home .home-mid {
    position: relative !important; top: auto !important; bottom: auto !important;
    padding: 4px 16px 6px !important;
    -webkit-mask-image: none !important; mask-image: none !important;
    display: flex !important; flex-direction: column !important; align-items: center !important;
  }
  #home .home-orb-wrap { width: 204px !important; height: 122px !important; }
  #ds-home-widgets {
    padding: 4px 16px calc(156px + var(--sab));
  }
  .ds-hw-hello { font-size: 20px; }
  .ds-hw-grid { gap: 12px; }
  #home .home-bottom {
    position: fixed !important; left: 0; right: 0; bottom: 0; z-index: 8;
    background: linear-gradient(to top, #000 78%, rgba(0,0,0,0));
    padding-top: 22px;
  }
  html.kb #ds-home-widgets { display: none; }
}
/* Frameless titlebar applies at ALL window sizes in Electron so resizing smaller never clips the composer */
html.ds-frameless { --ds-top: 34px; }
html.ds-frameless #ds-titlebar {
  display: flex; align-items: center; justify-content: space-between;
  position: fixed; top: 0; left: 0; right: 0; height: var(--ds-top); z-index: 60;
  background: #000; border-bottom: 1px solid rgba(255,255,255,.07);
  padding: 0 6px 0 14px;
  -webkit-app-region: drag; user-select: none;
}
html.ds-frameless #app {
  top: var(--ds-top) !important;
  bottom: 0 !important;
  height: auto !important;
  will-change: auto !important;
}
.ds-tb-left { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; color: var(--text-2); }
.ds-tb-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--good); box-shadow: 0 0 8px rgba(76,208,125,.65); }
.ds-tb-right { display: flex; align-items: center; gap: 2px; -webkit-app-region: no-drag; }
.ds-tb-btn {
  width: 34px; height: 26px; border-radius: 7px; display: grid; place-items: center;
  color: var(--muted); font-size: 12px; transition: background .14s, color .14s;
}
.ds-tb-btn:hover { background: rgba(255,255,255,.09); color: var(--text); }
.ds-tb-btn.close:hover { background: #e5484d; color: #fff; }
.ds-tb-btn.keys { width: auto; padding: 0 9px; font-size: 11.5px; gap: 5px; display: inline-flex; }
#ds-search-backdrop { position: fixed; inset: 0; z-index: 90; background: rgba(0,0,0,.62);
  -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px);
  display: grid; place-items: start center; padding-top: 10vh; }
#ds-search-modal { width: min(560px, 92vw); max-height: 74vh; display: flex; flex-direction: column;
  background: #111113; border: 1px solid rgba(255,255,255,.14); border-radius: 18px;
  box-shadow: 0 24px 70px rgba(0,0,0,.75); overflow: hidden; }
.ds-search-top { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid rgba(255,255,255,.08); }
.ds-search-top input { flex: 1; background: transparent; border: 0; outline: none; font-size: 15px; color: var(--text); }
.ds-search-top kbd { font-size: 11px; color: var(--muted); background: rgba(255,255,255,.08); padding: 2px 7px; border-radius: 6px; }
.ds-search-list { overflow-y: auto; padding: 8px; display: grid; gap: 4px; }
.ds-search-sec { font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); padding: 8px 10px 4px; }
.ds-search-item { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 9px 11px;
  border-radius: 10px; color: var(--text); font-size: 13.5px; }
.ds-search-item:hover, .ds-search-item:focus-visible { background: rgba(255,255,255,.08); outline: none; }
.ds-search-item small { margin-left: auto; color: var(--muted); font-size: 12px; max-width: 55%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

@media (min-width: 1000px) and (min-height: 520px) {
  :root {
    --ds-top: 0px;
    --ds-rail-w: 60px;
    --ds-chat-w: 400px;
    --ds-mod-w: 0px;
    --ds-right: calc(var(--ds-chat-w) + var(--ds-mod-w));
  }
  html.ds-frameless { --ds-top: 34px; }

  /* Override phone-column & old 3-column wide rules */
  #app, html.wide #app, html.sb-open #app, html.wide.sb-open #app {
    position: fixed !important;
    top: var(--ds-top) !important; bottom: 0 !important;
    left: var(--ds-rail-w) !important;
    right: 0 !important;
    width: auto !important;
    height: auto !important;
    max-width: none !important;
    transform: none !important;
    will-change: auto !important;
    border: 0 !important;
  }
  /* Hide the redundant = button inside Home & Chat headers on desktop (rail handles nav) */
  #home .topbar .drawer-btn-group,
  #chat .chat-head .drawer-btn-group { display: none !important; }

  /* Center Main Canvas: Home */
  #home, html.wide #home, html.wide.sb-open #home {
    position: absolute !important;
    top: 0 !important; bottom: 0 !important;
    left: 0 !important;
    right: var(--ds-right) !important;
    width: auto !important;
    border-right: 1px solid rgba(255,255,255,.08) !important;
  }
  #home .home-bottom { max-width: 680px; margin-left: auto; margin-right: auto; left: 0; right: 0; }
  /* Desktop Home: clean scrollable bento dashboard with Matrix hero + live widgets (no duplicate composer) */
  #home .home-composer, #home .home-modes, #home .topbar { display: none !important; }
  #home { overflow-y: auto !important; overflow-x: hidden !important; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.15) transparent; }
  #home .home-mid {
    position: relative !important; top: auto !important; bottom: auto !important;
    padding: 20px 28px 10px !important;
    -webkit-mask-image: none !important; mask-image: none !important;
    display: flex !important; flex-direction: column !important; align-items: center !important;
  }
  #home .home-orb-wrap { width: 260px !important; height: 156px !important; }

  /* Center Main Canvas: All Feature Sheets open INSIDE center canvas, leaving Chat + Rail visible */
  .sheet.full {
    position: fixed !important;
    top: var(--ds-top) !important; bottom: 0 !important;
    left: var(--ds-rail-w) !important;
    right: var(--ds-right) !important;
    width: auto !important;
    max-width: none !important;
    border-right: 1px solid rgba(255,255,255,.08);
    z-index: 16 !important;
  }
  .sheet.full .sheet-head .drawer-btn { display: none !important; }

  /* Docked Right Chat Panel (positioned inside #app so bottom: 0 is always flush with window bottom) */
  #chat, html.wide #chat, html.wide.sb-open #chat {
    position: absolute !important;
    top: 0 !important; bottom: 0 !important;
    right: 0 !important; left: auto !important;
    height: auto !important;
    width: var(--ds-chat-w) !important;
    border-left: 1px solid rgba(255,255,255,.08) !important;
    z-index: 12 !important;
    background: var(--bg) !important;
  }
  html.ds-chat-closed #chat { display: none !important; }

  /* Drawer becomes a clean overlay panel right next to the 60px rail when toggled via More */
  #drawer {
    top: var(--ds-top) !important;
    left: var(--ds-rail-w) !important;
    width: 280px !important;
    z-index: 40 !important;
    box-shadow: 12px 0 40px rgba(0,0,0,.65);
  }
  html.ds-drawer-pop #drawer { transform: none !important; visibility: visible !important; }
  html.ds-drawer-pop .drawer-scrim { display: block !important; opacity: 1 !important; pointer-events: auto !important; z-index: 39 !important; }
  html.sb-open:not(.ds-drawer-pop) #drawer { transform: translateX(-110%) !important; visibility: hidden !important; }

  /* ---- 60px Left Icon Rail (expandable to 184px with labels) ---- */
  html.ds-rail-wide { --ds-rail-w: 184px; }
  #ds-rail {
    display: flex; flex-direction: column; align-items: center; justify-content: space-between;
    position: fixed; left: 0; top: var(--ds-top); bottom: 0; width: var(--ds-rail-w); z-index: 45;
    background: #000; border-right: 1px solid rgba(255,255,255,.08);
    padding: 12px 8px 14px;
    user-select: none;
    transition: width .18s ease;
  }
  .ds-rail-group { display: flex; flex-direction: column; align-items: center; gap: 5px; width: 100%; }
  html.ds-rail-wide .ds-rail-group { align-items: stretch; }
  .ds-rail-orb {
    width: 38px; height: 38px; border-radius: 12px; margin-bottom: 6px;
    display: inline-flex; align-items: center; justify-content: center; gap: 10px; position: relative;
    background: rgba(44, 44, 48, .45); border: 1px solid rgba(255, 255, 255, .1);
    transition: transform .15s var(--ease), background .2s, border-color .2s;
  }
  html.ds-rail-wide .ds-rail-orb { width: 100%; justify-content: flex-start; padding: 0 10px; }
  .ds-rail-orb:hover { transform: scale(1.03); background: rgba(79, 211, 255, .14); border-color: rgba(79, 211, 255, .35); }
  .ds-rail-orb canvas { width: 24px; height: 24px; display: block; flex: none; }
  .ds-rail-brand { display: none; font-size: 14px; font-weight: 700; color: var(--text); letter-spacing: -.01em; }
  html.ds-rail-wide .ds-rail-brand { display: inline; }
  .ds-rail-btn {
    width: 40px; height: 40px; border-radius: 999px;
    display: inline-flex; align-items: center; justify-content: center; gap: 10px; position: relative;
    color: var(--muted); background: transparent;
    border: 1px solid transparent;
    transition: background .16s ease, color .16s ease, border-color .16s ease, transform .12s ease;
  }
  html.ds-rail-wide .ds-rail-btn {
    width: 100%; height: 38px; border-radius: 12px; justify-content: flex-start; padding: 0 11px;
  }
  .ds-rail-btn svg { width: 19px; height: 19px; flex: none; }
  .ds-rail-lbl { display: none; font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  html.ds-rail-wide .ds-rail-lbl { display: inline; }
  .ds-rail-btn:hover { background: rgba(255,255,255,.08); color: var(--text); }
  .ds-rail-btn.on {
    background: rgba(79, 211, 255, .14);
    color: var(--accent);
    border-color: rgba(79, 211, 255, .34);
  }
  /* Instant clean hover flyout tooltip when rail is collapsed (hidden while drawer popover is open) */
  html:not(.ds-rail-wide):not(.ds-drawer-pop) .ds-rail-btn[data-tip]:hover::after {
    content: attr(data-tip);
    position: absolute; left: calc(100% + 10px); top: 50%; transform: translateY(-50%);
    background: #1c1c1e; color: var(--text); border: 1px solid rgba(255,255,255,.14);
    padding: 5px 10px; border-radius: 9px; font-size: 12px; font-weight: 500;
    white-space: nowrap; pointer-events: none; z-index: 80;
    box-shadow: 0 8px 24px rgba(0,0,0,.55);
  }
  /* Hide desktop chrome completely on the login screen */
  html.ds-unauthed #ds-rail,
  html.ds-unauthed #ds-modular,
  html.ds-unauthed #ds-chat-resizer,
  html.ds-unauthed #ds-mod-resizer { display: none !important; }
  html.ds-unauthed #login { left: 0 !important; right: 0 !important; }
  .ds-rail-btn .ds-vdot {
    position: absolute; top: 7px; right: 7px; width: 7px; height: 7px; border-radius: 50%;
    background: var(--good); box-shadow: 0 0 8px var(--good);
  }
  html.ds-rail-wide .ds-rail-btn .ds-vdot { position: static; margin-left: auto; }
  .ds-rail-btn .ds-vdot.warn { background: var(--warn); box-shadow: 0 0 8px var(--warn); }
  .ds-rail-btn .ds-vdot.bad { background: var(--danger); box-shadow: 0 0 8px var(--danger); }
  .ds-rail-div { width: 24px; height: 1px; background: rgba(255,255,255,.09); margin: 4px auto; }
  html.ds-rail-wide .ds-rail-div { width: calc(100% - 12px); }

  /* ---- Modular Browser & Artifact Side Pane ---- */
  #ds-modular {
    display: flex; flex-direction: column;
    position: fixed; top: var(--ds-top); bottom: 0;
    right: var(--ds-chat-w);
    width: var(--ds-mod-w);
    z-index: 18;
    background: #050507;
    border-left: 1px solid rgba(255,255,255,.1);
    overflow: hidden;
  }
  html:not(.ds-mod-open) #ds-modular { display: none !important; }
  .ds-mod-head {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,.08);
    background: #08080a; flex: none;
  }
  .ds-mod-tabs { display: inline-flex; gap: 4px; padding: 3px; border-radius: 999px;
    background: rgba(44,44,48,.5); border: 1px solid rgba(255,255,255,.1); }
  .ds-mod-tab { padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--muted); }
  .ds-mod-tab.on { background: rgba(79,211,255,.16); color: var(--accent); }
  .ds-mod-bar {
    display: flex; align-items: center; gap: 6px; padding: 8px 10px;
    border-bottom: 1px solid rgba(255,255,255,.08); background: #0b0b0e; flex: none;
  }
  .ds-mod-bar button { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center;
    background: rgba(255,255,255,.06); color: var(--text-2); font-size: 13px; }
  .ds-mod-bar button:hover { background: rgba(255,255,255,.14); color: #fff; }
  .ds-mod-bar input {
    flex: 1; min-width: 0; height: 30px; padding: 0 12px; border-radius: 999px;
    background: #16161a; border: 1px solid rgba(255,255,255,.1); color: var(--text);
    font-size: 12.5px; outline: none;
  }
  .ds-mod-bar input:focus { border-color: rgba(79,211,255,.5); }
  .ds-mod-body { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column; }
  .ds-mod-body webview, .ds-mod-body iframe { flex: 1; width: 100%; height: 100%; border: 0; background: #0a0a0c; }
  .ds-art-wrap { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  .ds-art-card { background: var(--card); border: 1px solid rgba(255,255,255,.08); border-radius: 14px;
    padding: 12px 14px; text-align: left; width: 100%; }
  .ds-art-card:hover { border-color: rgba(79,211,255,.35); }
  .ds-art-card b { display: block; font-size: 13.5px; color: var(--text); }
  .ds-art-card small { color: var(--muted); font-size: 12px; }
  .ds-art-view { flex: 1; overflow: auto; padding: 14px; font-size: 13.5px; line-height: 1.5; }
  .ds-art-view pre { background: #111113; padding: 12px; border-radius: 10px; overflow-x: auto; font-size: 12px; }

  /* ---- Drag Resizers ---- */
  #ds-chat-resizer, #ds-mod-resizer {
    display: block; position: fixed; top: var(--ds-top); bottom: 0; width: 6px; z-index: 25;
    cursor: col-resize; background: transparent;
  }
  #ds-chat-resizer:hover, #ds-mod-resizer:hover { background: rgba(79,211,255,.28); }
  #ds-chat-resizer { right: calc(var(--ds-chat-w) - 3px); }
  html.ds-chat-closed #ds-chat-resizer { display: none; }
  #ds-mod-resizer { right: calc(var(--ds-chat-w) + var(--ds-mod-w) - 3px); }
  html:not(.ds-mod-open) #ds-mod-resizer { display: none; }
}
`;
  document.head.append(style);

  // ---- SVG helper -----------------------------------------------------------
  const NS = "http://www.w3.org/2000/svg";
  function mkIcon(paths) {
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    for (const d of [].concat(paths)) {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", "currentColor");
      p.setAttribute("stroke-width", "1.8");
      p.setAttribute("stroke-linecap", "round");
      p.setAttribute("stroke-linejoin", "round");
      s.append(p);
    }
    return s;
  }

  // ---- Apply layout variables -----------------------------------------------
  function applyLayout() {
    const root = document.documentElement;
    root.classList.toggle("ds-chat-closed", !chatOpen);
    root.classList.toggle("ds-mod-open", modOpen);
    root.classList.toggle("ds-rail-wide", railExpanded);
    const cw = chatOpen ? chatW : 0;
    const mw = modOpen ? modW : 0;
    root.style.setProperty("--ds-chat-w", cw + "px");
    root.style.setProperty("--ds-mod-w", mw + "px");
    root.style.setProperty("--ds-right", (cw + mw) + "px");
    if (chatRailBtn) { chatRailBtn.classList.toggle("on", chatOpen); chatRailBtn.setAttribute("aria-expanded", String(chatOpen)); }
    if (modRailBtn) { modRailBtn.classList.toggle("on", modOpen); modRailBtn.setAttribute("aria-expanded", String(modOpen)); }
    if (expandRailBtn) {
      const lbl = expandRailBtn.querySelector(".ds-rail-lbl");
      if (lbl) lbl.textContent = railExpanded ? "Collapse" : "Labels";
      expandRailBtn.dataset.tip = railExpanded ? "Collapse sidebar" : "Show sidebar labels";
      expandRailBtn.setAttribute("aria-expanded", String(railExpanded));
    }
    LS.set("chatOpen", chatOpen);
    LS.set("chatW", chatW);
    LS.set("modOpen", modOpen);
    LS.set("modW", modW);
    LS.set("railExpanded", railExpanded);
  }

  // ---- Navigation helper (cleanly switches center canvas without touching Chat)
  function goCenter(page) {
    closeDrawerPop();
    if (page === "home") {
      // Close any open full sheet so Home is revealed cleanly in the center canvas
      const openSheets = document.querySelectorAll(".sheet.full:not([hidden])");
      if (openSheets.length) {
        if (history.state && history.state.sheet) history.replaceState({ v: "home" }, "", location.href);
        openSheets.forEach(s => { s.hidden = true; });
      }
      if (T.go) T.go("home");
      markRail("home");
      return;
    }
    if (T.go) T.go(page);
    setTimeout(() => markRail(), 80);
  }

  function closeDrawerPop() {
    document.documentElement.classList.remove("ds-drawer-pop");
    const d = $("drawer");
    if (d && DESK.matches) d.inert = true;
    if (typeof moreBtn !== "undefined" && moreBtn) moreBtn.setAttribute("aria-expanded", "false");
  }

  function toggleDrawerPop() {
    const on = document.documentElement.classList.toggle("ds-drawer-pop");
    const d = $("drawer");
    if (d) d.inert = !on;
    if (typeof moreBtn !== "undefined" && moreBtn) moreBtn.setAttribute("aria-expanded", String(on));
    if (on && T.drawer && T.drawer.refresh) T.drawer.refresh();
  }

  // ---- Build 60px Icon Rail -------------------------------------------------
  const rail = el("nav", null);
  rail.id = "ds-rail";
  rail.setAttribute("aria-label", "Desktop Navigation");

  const topGroup = el("div", "ds-rail-group");
  const orbBtn = el("button", "ds-rail-orb");
  orbBtn.type = "button";
  orbBtn.title = "Theta Overview";
  orbBtn.setAttribute("aria-label", "Theta Overview");
  const railMatrix = document.createElement("canvas");
  railMatrix.width = 52; railMatrix.height = 52;
  railMatrix.setAttribute("aria-hidden", "true");
  orbBtn.append(railMatrix, el("span", "ds-rail-brand", "Theta"));
  (function drawRailMatrix(ms) {
    const g = railMatrix.getContext("2d");
    if (g && window.ThetaMatrix) {
      g.clearRect(0, 0, 52, 52);
      const railHue = (window.ThetaOrb && window.ThetaOrb.look && window.ThetaOrb.look.hue) || 195;
      window.ThetaMatrix.mini(g, 26, 26, 22, (ms || 0) / 1000, { state: "idle", hue: railHue, alpha: 1 });
    }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) requestAnimationFrame(drawRailMatrix);
  })(2000);
  orbBtn.addEventListener("click", () => goCenter("home"));
  topGroup.append(orbBtn);

  const RAIL_ITEMS = [
    ["home", "Home", "Home · Dashboard & News", ["M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"]],
    ["workspaces", "Workspaces", "Workspaces · Projects & files", ["M4 8.5h16v10a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z", "M6 5.5h12", "M8 3h8"]],
    ["health", "Health", "Health · Vitals & Garage Gym", ["M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z", "M8 12h2l1-2 2 4 1-2h2"]],
    ["vantage", "Vantage", "Vantage · World & local alerts", ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z", "M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"]],
    ["today", "Today", "Today · Calendar & reminders", ["M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1z", "M4 10.5h16", "M8.5 4v4", "M15.5 4v4"]],
    ["workers", "Workers", "Workers · Background routines", ["M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M5 20c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5"]],
    ["apps", "Apps", "Apps · Connected accounts", ["M7 4.5l2.5 2.5L7 9.5 4.5 7z", "M17 4l3 5h-6z", "M7 14a2.8 2.8 0 1 1 0 5.6A2.8 2.8 0 0 1 7 14z", "M14.2 14.2h5.6v5.6h-5.6z"]],
  ];
  const railBtns = {};
  let vantageDot = null;
  for (const [id, label, tip, paths] of RAIL_ITEMS) {
    const b = el("button", "ds-rail-btn");
    b.type = "button";
    b.dataset.tip = tip;
    b.setAttribute("aria-label", label);
    b.append(mkIcon(paths), el("span", "ds-rail-lbl", label));
    if (id === "vantage") {
      vantageDot = el("span", "ds-vdot");
      vantageDot.hidden = true;
      b.append(vantageDot);
    }
    b.addEventListener("click", () => goCenter(id));
    topGroup.append(b);
    railBtns[id] = b;
  }

  const moreBtn = el("button", "ds-rail-btn");
  moreBtn.type = "button";
  moreBtn.dataset.tip = "More · Agents, Shop, Atlas, Library";
  moreBtn.setAttribute("aria-label", "More menu");
  moreBtn.setAttribute("aria-expanded", "false");
  moreBtn.setAttribute("aria-haspopup", "menu");
  moreBtn.append(mkIcon(["M5 9h14", "M5 15h14"]), el("span", "ds-rail-lbl", "More"));
  moreBtn.addEventListener("click", toggleDrawerPop);
  topGroup.append(moreBtn);

  const botGroup = el("div", "ds-rail-group");
  const searchRailBtn = el("button", "ds-rail-btn");
  searchRailBtn.type = "button";
  searchRailBtn.dataset.tip = "Search (Ctrl+K)";
  searchRailBtn.setAttribute("aria-label", "Search");
  searchRailBtn.append(mkIcon(["M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z", "M15.5 15.5L20 20"]), el("span", "ds-rail-lbl", "Search"));
  searchRailBtn.addEventListener("click", openSearch);

  const modRailBtn = el("button", "ds-rail-btn");
  modRailBtn.type = "button";
  modRailBtn.dataset.tip = "Side Browser & Artifacts (Ctrl+B)";
  modRailBtn.setAttribute("aria-label", "Toggle Modular Pane");
  modRailBtn.append(mkIcon(["M3.5 5.5h17v13h-17z", "M14 5.5v13"]), el("span", "ds-rail-lbl", "Browser Pane"));
  modRailBtn.addEventListener("click", () => { modOpen = !modOpen; applyLayout(); if (modOpen) renderModBody(); });

  const chatRailBtn = el("button", "ds-rail-btn");
  chatRailBtn.type = "button";
  chatRailBtn.dataset.tip = "Toggle Chat Panel (Ctrl+\\)";
  chatRailBtn.setAttribute("aria-label", "Toggle Chat Panel");
  chatRailBtn.append(mkIcon(["M12 4c4.4 0 8 2.9 8 6.6s-3.6 6.6-8 6.6c-.9 0-1.8-.1-2.6-.3L5 19l1.1-3.4C4.8 14.4 4 12.6 4 10.6 4 6.9 7.6 4 12 4z"]), el("span", "ds-rail-lbl", "Chat"));
  chatRailBtn.addEventListener("click", () => { chatOpen = !chatOpen; applyLayout(); });

  const expandRailBtn = el("button", "ds-rail-btn");
  expandRailBtn.type = "button";
  expandRailBtn.dataset.tip = "Show sidebar labels";
  expandRailBtn.setAttribute("aria-label", "Toggle sidebar labels");
  expandRailBtn.append(mkIcon(["M9 6l6 6-6 6"]), el("span", "ds-rail-lbl", "Labels"));
  expandRailBtn.addEventListener("click", () => { railExpanded = !railExpanded; applyLayout(); });

  const settingsRailBtn = el("button", "ds-rail-btn");
  settingsRailBtn.type = "button";
  settingsRailBtn.dataset.tip = "Settings";
  settingsRailBtn.setAttribute("aria-label", "Settings");
  settingsRailBtn.append(mkIcon(["M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M12 3.5l1.6 2.3 2.7-.6.6 2.7 2.3 1.6-1.4 2.5 1.4 2.5-2.3 1.6-.6 2.7-2.7-.6L12 20.5l-1.6-2.3-2.7.6-.6-2.7-2.3-1.6L6.2 12 4.8 9.5l2.3-1.6.6-2.7 2.7.6z"]), el("span", "ds-rail-lbl", "Settings"));
  settingsRailBtn.addEventListener("click", () => goCenter("settings"));
  railBtns.settings = settingsRailBtn;

  botGroup.append(searchRailBtn, modRailBtn, chatRailBtn, expandRailBtn, el("div", "ds-rail-div"), settingsRailBtn);
  rail.append(topGroup, botGroup);

  // ---- Modular Browser & Artifact Pane --------------------------------------
  const modPane = el("section", null);
  modPane.id = "ds-modular";
  modPane.setAttribute("aria-label", "Modular Browser and Artifact Pane");

  const modHead = el("div", "ds-mod-head");
  const modTabs = el("div", "ds-mod-tabs");
  const tabBrowser = el("button", "ds-mod-tab", "Browser"); tabBrowser.type = "button";
  const tabArtifacts = el("button", "ds-mod-tab", "Artifacts"); tabArtifacts.type = "button";
  modTabs.append(tabBrowser, tabArtifacts);

  const modClose = el("button", "ds-rail-btn");
  modClose.type = "button"; modClose.style.width = "30px"; modClose.style.height = "30px";
  modClose.title = "Close Modular Pane";
  modClose.append(mkIcon(["M6 6l12 12", "M18 6L6 18"]));
  modClose.addEventListener("click", () => { modOpen = false; applyLayout(); });
  modHead.append(modTabs, modClose);

  const modBar = el("div", "ds-mod-bar");
  const bBack = el("button", null, "←"); bBack.type = "button"; bBack.title = "Back";
  const bFwd = el("button", null, "→"); bFwd.type = "button"; bFwd.title = "Forward";
  const bRel = el("button", null, "↻"); bRel.type = "button"; bRel.title = "Reload";
  const bUrl = el("input"); bUrl.type = "text"; bUrl.placeholder = "Enter URL or search..."; bUrl.value = lastUrl;
  const bExt = el("button", null, "↗"); bExt.type = "button"; bExt.title = "Open in default browser";
  modBar.append(bBack, bFwd, bRel, bUrl, bExt);

  const modBody = el("div", "ds-mod-body");
  modPane.append(modHead, modBar, modBody);

  let browserEl = null;
  function normalizeUrl(raw) {
    const s = (raw || "").trim();
    if (!s) return "https://example.com";
    if (/^https?:\/\//i.test(s)) return s;
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(s)) return "https://" + s;
    return "https://duckduckgo.com/?q=" + encodeURIComponent(s);
  }

  function loadBrowserUrl(url) {
    const target = normalizeUrl(url);
    lastUrl = target;
    LS.set("modUrl", target);
    bUrl.value = target;
    if (!browserEl) {
      if (IS_ELECTRON) {
        browserEl = document.createElement("webview");
        browserEl.setAttribute("allowpopups", "");
        browserEl.addEventListener("did-navigate", e => { bUrl.value = e.url; lastUrl = e.url; LS.set("modUrl", e.url); });
        browserEl.addEventListener("did-navigate-in-page", e => { if (e.isMainFrame) { bUrl.value = e.url; } });
      } else {
        browserEl = document.createElement("iframe");
        browserEl.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups");
      }
    }
    if (browserEl.src !== target) browserEl.src = target;
  }

  bUrl.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); loadBrowserUrl(bUrl.value); }
  });
  bBack.addEventListener("click", () => { try { if (browserEl && browserEl.canGoBack && browserEl.canGoBack()) browserEl.goBack(); } catch {} });
  bFwd.addEventListener("click", () => { try { if (browserEl && browserEl.canGoForward && browserEl.canGoForward()) browserEl.goForward(); } catch {} });
  bRel.addEventListener("click", () => { try { if (browserEl && browserEl.reload) browserEl.reload(); else if (browserEl) browserEl.src = browserEl.src; } catch {} });
  bExt.addEventListener("click", () => { window.open(normalizeUrl(bUrl.value), "_blank", "noopener"); });

  let customArtifact = null;
  async function renderArtifactsTab() {
    modBody.replaceChildren();
    if (customArtifact) {
      const top = el("div", "ds-mod-bar");
      const back = el("button", null, "←"); back.type = "button"; back.title = "All artifacts";
      back.addEventListener("click", () => { customArtifact = null; renderArtifactsTab(); });
      const title = el("span", null, customArtifact.title || "Artifact");
      title.style.fontSize = "13px"; title.style.fontWeight = "600"; title.style.marginLeft = "4px";
      top.append(back, title);
      modBody.append(top);
      if (customArtifact.html) {
        const fr = document.createElement("iframe");
        fr.setAttribute("sandbox", "allow-scripts");
        fr.srcdoc = customArtifact.html;
        modBody.append(fr);
      } else {
        const v = el("div", "ds-art-view");
        const pre = el("pre", null, customArtifact.content || "");
        v.append(pre);
        modBody.append(v);
      }
      return;
    }
    const wrap = el("div", "ds-art-wrap");
    wrap.append(el("p", "fine", "Loading workspace artifacts..."));
    modBody.replaceChildren(wrap);
    try {
      const wsRes = await T.api("/api/workspaces");
      const workspaces = wsRes.workspaces || [];
      wrap.replaceChildren();
      let count = 0;
      for (const w of workspaces.slice(0, 8)) {
        try {
          const detail = await T.api("/api/workspaces/" + encodeURIComponent(w.id));
          for (const a of (detail.artifacts || [])) {
            count++;
            const card = el("button", "ds-art-card");
            card.type = "button";
            card.append(el("b", null, a.title || a.name || "Untitled Artifact"), el("small", null, `${w.name || "Workspace"} · ${a.kind || "note"}`));
            card.addEventListener("click", async () => {
              const kind = (a.kind || "").toLowerCase();
              const body = a.content || a.body || "";
              customArtifact = {
                title: a.title || a.name || "Artifact",
                html: kind === "html" ? body : null,
                content: body || "(Empty artifact)"
              };
              renderArtifactsTab();
            });
            wrap.append(card);
          }
        } catch {}
      }
      if (!count) {
        wrap.append(el("p", "fine", "No workspace artifacts yet. Ask Theta to create one in a workspace, or switch to the Browser tab to browse live pages side-by-side."));
      }
    } catch {
      wrap.replaceChildren(el("p", "fine", "Could not load artifacts right now."));
    }
  }

  function renderModBody() {
    tabBrowser.classList.toggle("on", modTab === "browser");
    tabArtifacts.classList.toggle("on", modTab === "artifacts");
    modBar.hidden = modTab !== "browser";
    LS.set("modTab", modTab);
    if (modTab === "browser") {
      loadBrowserUrl(lastUrl);
      modBody.replaceChildren(browserEl);
    } else {
      renderArtifactsTab();
    }
  }

  tabBrowser.addEventListener("click", () => { modTab = "browser"; renderModBody(); });
  tabArtifacts.addEventListener("click", () => { modTab = "artifacts"; renderModBody(); });

  // Public API so chat links or features can open the Modular Pane (or new tab on mobile)
  T.openModular = (opts = {}) => {
    if (!DESK.matches) {
      if (opts.url) window.open(opts.url, "_blank", "noopener");
      return;
    }
    modOpen = true;
    if (opts.url) {
      modTab = "browser";
      lastUrl = opts.url;
    } else if (opts.html || opts.content) {
      modTab = "artifacts";
      customArtifact = { title: opts.title || "Preview", html: opts.html || null, content: opts.content || "" };
    } else if (opts.tab) {
      modTab = opts.tab;
    }
    applyLayout();
    renderModBody();
  };

  // Shift+Click any external link in Chat opens it directly in the Modular Browser Pane
  document.addEventListener("click", e => {
    if (!DESK.matches || !e.shiftKey) return;
    const a = e.target.closest("a[href]");
    if (!a) return;
    const href = a.getAttribute("href") || "";
    if (/^https?:\/\//i.test(href)) {
      e.preventDefault();
      e.stopPropagation();
      T.openModular({ url: href });
    }
  }, true);

  // ---- Resizers -------------------------------------------------------------
  const chatResizer = el("div", null); chatResizer.id = "ds-chat-resizer";
  const modResizer = el("div", null); modResizer.id = "ds-mod-resizer";
  function wireResizer(handle, onDrag) {
    handle.addEventListener("pointerdown", e => {
      e.preventDefault();
      const move = ev => onDrag(ev.clientX);
      const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
    });
  }
  wireResizer(chatResizer, x => {
    chatW = Math.max(320, Math.min(620, Math.round(window.innerWidth - x)));
    applyLayout();
  });
  wireResizer(modResizer, x => {
    modW = Math.max(340, Math.min(780, Math.round(window.innerWidth - chatW - x)));
    applyLayout();
  });

  // ---- Real Search Modal (Ctrl+K) -------------------------------------------
  const PAGES = [
    { id: "home", label: "Home", hint: "Main dashboard & Orb" },
    { id: "workspaces", label: "Workspaces", hint: "Projects, files & artifacts" },
    { id: "health", label: "Health", hint: "Apple Health & Garage Gym" },
    { id: "vantage", label: "Vantage", hint: "Global & local situation picture" },
    { id: "today", label: "Today", hint: "Calendar & schedule" },
    { id: "workers", label: "Workers", hint: "Background routines & calls" },
    { id: "apps", label: "Apps", hint: "Connected services" },
    { id: "shop", label: "Shop", hint: "Shopping list" },
    { id: "money", label: "Spending & travel", hint: "Habits & expenses" },
    { id: "atlas", label: "Atlas", hint: "World atlas" },
    { id: "library", label: "Library", hint: "Watch, play & read" },
    { id: "settings", label: "Settings", hint: "Profile, memory, backup" },
  ];

  let searchBackdrop = null;
  function closeSearch() {
    if (searchBackdrop) { searchBackdrop.remove(); searchBackdrop = null; }
  }
  function openSearch() {
    closeDrawerPop();
    if (searchBackdrop) { closeSearch(); return; }
    searchBackdrop = el("div", null); searchBackdrop.id = "ds-search-backdrop";
    const modal = el("div", null); modal.id = "ds-search-modal";
    const top = el("div", "ds-search-top");
    const inp = el("input"); inp.type = "search"; inp.placeholder = "Jump to page, open URL, or search messages...";
    const esc = el("kbd", null, "Esc");
    top.append(mkIcon(["M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z", "M15.5 15.5L20 20"]), inp, esc);
    const list = el("div", "ds-search-list");
    modal.append(top, list);
    searchBackdrop.append(modal);
    searchBackdrop.addEventListener("click", e => { if (e.target === searchBackdrop) closeSearch(); });
    document.body.append(searchBackdrop);

    let seq = 0;
    async function update() {
      const q = inp.value.trim();
      const ql = q.toLowerCase();
      list.replaceChildren();

      const matchedPages = PAGES.filter(p => !ql || p.label.toLowerCase().includes(ql) || p.hint.toLowerCase().includes(ql));
      if (matchedPages.length) {
        list.append(el("div", "ds-search-sec", "Pages"));
        for (const p of matchedPages.slice(0, 7)) {
          const btn = el("button", "ds-search-item"); btn.type = "button";
          btn.append(document.createTextNode(p.label), el("small", null, p.hint));
          btn.addEventListener("click", () => { closeSearch(); goCenter(p.id); });
          list.append(btn);
        }
      }
      if (q) {
        const openBrowser = el("button", "ds-search-item"); openBrowser.type = "button";
        openBrowser.append(document.createTextNode(`Open "${q}" in Modular Browser`), el("small", null, "Side Pane"));
        openBrowser.addEventListener("click", () => { closeSearch(); T.openModular({ url: q }); });
        list.append(openBrowser);
      }
      if (q.length >= 2) {
        const my = ++seq;
        try {
          const res = await T.api("/api/search?q=" + encodeURIComponent(q) + "&limit=8");
          if (my !== seq) return;
          const hits = res.messages || res.results || [];
          if (hits.length) {
            list.append(el("div", "ds-search-sec", "Messages"));
            for (const m of hits.slice(0, 6)) {
              const btn = el("button", "ds-search-item"); btn.type = "button";
              const txt = (m.text || m.content || "").replace(/\s+/g, " ").slice(0, 90);
              btn.append(document.createTextNode(txt || "(message)"), el("small", null, m.role === "user" ? "You" : "Theta"));
              btn.addEventListener("click", () => { closeSearch(); chatOpen = true; applyLayout(); });
              list.append(btn);
            }
          }
        } catch {}
      }
    }
    inp.addEventListener("input", update);
    inp.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
      else if (e.key === "Enter") { const first = list.querySelector(".ds-search-item"); if (first) first.click(); }
    });
    update();
    requestAnimationFrame(() => inp.focus());
  }
  T.openSearch = openSearch;

  // ---- Active state sync & Vantage live dot ---------------------------------
  function detectActive() {
    const vis = id => {
      const e = $(id);
      return !!e && !e.hidden && getComputedStyle(e).display !== "none";
    };
    if (vis("workspace") || vis("projects")) return "workspaces";
    if (vis("health")) return "health";
    if (vis("vantage")) return "vantage";
    if (vis("calendar")) return "today";
    if (vis("workers")) return "workers";
    if (vis("apps")) return "apps";
    if (vis("settings") || vis("settings-top")) return "settings";
    return "home";
  }
  function markRail(override) {
    const cur = override || detectActive();
    for (const [id, b] of Object.entries(railBtns)) {
      const on = id === cur;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
  }
  async function refreshVantageDot() {
    if (!vantageDot || (T.state && !T.state.authed)) return;
    try {
      const r = await T.api("/api/vantage/level");
      if (r && r.configured) {
        vantageDot.hidden = false;
        vantageDot.className = "ds-vdot" + (r.level === "red" ? " bad" : r.level === "orange" ? " warn" : "");
      }
    } catch {}
  }

  // ---- Keyboard shortcuts ---------------------------------------------------
  document.addEventListener("keydown", e => {
    if (!DESK.matches) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); openSearch(); }
    else if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); modOpen = !modOpen; applyLayout(); if (modOpen) renderModBody(); }
    else if (mod && e.key === "\\") { e.preventDefault(); chatOpen = !chatOpen; applyLayout(); }
    else if (e.key === "Escape" && document.documentElement.classList.contains("ds-drawer-pop")) {
      e.preventDefault(); closeDrawerPop();
    }
  });

  // Close drawer popover when clicking scrim or any drawer item on desktop
  document.addEventListener("click", e => {
    if (!DESK.matches) return;
    if (e.target.classList && e.target.classList.contains("drawer-scrim")) closeDrawerPop();
    if (e.target.closest("#drawer button")) setTimeout(closeDrawerPop, 40);
  });

  // Keep active icon synced on navigation
  addEventListener("popstate", () => setTimeout(() => markRail(), 60));
  const mo = new MutationObserver(() => markRail());
  mo.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["hidden"] });

  // ---- Integrated Frameless Titlebar (Electron desktop only) ---------------
  const desk = window.thetaDesktop;
  let titlebar = null;
  if (desk) {
    document.documentElement.classList.add("ds-frameless");
    titlebar = el("header", null);
    titlebar.id = "ds-titlebar";
    const left = el("div", "ds-tb-left");
    left.append(el("span", "ds-tb-dot"), el("span", null, "Theta"));
    const right = el("div", "ds-tb-right");

    const petBtn = el("button", "ds-tb-btn keys", "Dot Pet: On");
    petBtn.type = "button"; petBtn.title = "Toggle floating Matrix Dot Companion";
    if (desk.isCompanionOn) {
      desk.isCompanionOn().then(on => { petBtn.textContent = on ? "Dot Pet: On" : "Dot Pet: Off"; }).catch(() => {});
    }
    petBtn.addEventListener("click", async () => {
      if (!desk.toggleCompanion) return;
      const on = await desk.toggleCompanion();
      petBtn.textContent = on ? "Dot Pet: On" : "Dot Pet: Off";
    });

    const keysBtn = el("button", "ds-tb-btn keys", "API Keys");
    keysBtn.type = "button"; keysBtn.title = "API Keys & Local Config (Ctrl+,)";
    keysBtn.addEventListener("click", () => desk.openApiConfig());

    const minBtn = el("button", "ds-tb-btn", "─");
    minBtn.type = "button"; minBtn.title = "Minimize";
    minBtn.addEventListener("click", () => desk.minimize());

    const maxBtn = el("button", "ds-tb-btn", "□");
    maxBtn.type = "button"; maxBtn.title = "Maximize / Restore";
    maxBtn.addEventListener("click", () => desk.maximize());
    desk.onMaxChange(isMax => { maxBtn.textContent = isMax ? "❐" : "□"; });

    const closeBtn = el("button", "ds-tb-btn close", "✕");
    closeBtn.type = "button"; closeBtn.title = "Close";
    closeBtn.addEventListener("click", () => desk.close());

    right.append(petBtn, keysBtn, minBtn, maxBtn, closeBtn);
    titlebar.append(left, right);
  }

  // ---- Desktop Home Widgets Dashboard (News, Today, Health, Vantage, Found, Workspaces)
  const homeSec = $("home");
  let hwWrap = null;
  if (homeSec) {
    hwWrap = el("div", null);
    hwWrap.id = "ds-home-widgets";
    homeSec.append(hwWrap);
  }

  async function renderHomeWidgets() {
    if (!hwWrap) return;
    const askAbout = (title, url) => {
      const prompt = url ? `Summarize this and give me the real takeaway: "${title}" (${url})` : `Tell me more about: ${title}`;
      if (!DESK.matches && T.go) T.go("chat");
      else if (!chatOpen) { chatOpen = true; applyLayout(); }
      setTimeout(() => {
        const inp = $("c-text"), form = $("composer");
        if (inp && form) {
          inp.value = prompt;
          inp.dispatchEvent(new Event("input", { bubbles: true }));
          if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event("submit", { cancelable: true }));
        }
      }, 80);
    };
    if (T.state && !T.state.authed) return;
    try {
      const [homeData, vantageData, vitalsData, gymData, wsData, pcData] = await Promise.all([
        T.api("/api/home").catch(() => null),
        T.api("/api/vantage/level").catch(() => null),
        T.api("/api/vitals?days=1").catch(() => null),
        T.api("/api/gym").catch(() => null),
        T.api("/api/workspaces").catch(() => null),
        T.api("/api/desktop/status").catch(() => null),
      ]);
      if (!homeData) return;
      hwWrap.replaceChildren();

      // Header: Greeting + Date + Weather pill
      const head = el("div", "ds-hw-head");
      const hLeft = el("div", null);
      hLeft.append(
        el("h1", "ds-hw-hello", homeData.hello || "Theta"),
        el("div", "ds-hw-date", homeData.date || "")
      );
      head.append(hLeft);
      if (homeData.weather && homeData.weather.temp != null) {
        const w = homeData.weather;
        const wx = el("div", "ds-hw-wx");
        const b = el("b", null, `${Math.round(w.temp)}°${w.unit || "F"}`);
        const hiLo = (w.hi != null && w.lo != null) ? ` · H ${Math.round(w.hi)}° L ${Math.round(w.lo)}°` : "";
        wx.append(b, document.createTextNode(`${w.condition || ""}${hiLo}`));
        head.append(wx);
      }
      hwWrap.append(head);

      // Unified Morning Brief strip (Today + Health + Vantage + Approvals)
      const brief = el("div");
      brief.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin:2px 0 12px;";
      const mkBriefPill = (dotColor, label, onClick) => {
        const b = el("button"); b.type = "button";
        b.style.cssText = "display:inline-flex;align-items:center;gap:7px;padding:7px 12px;border-radius:999px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);color:var(--text);font:500 12.5px/1.2 inherit;cursor:pointer;";
        const d = el("span"); d.style.cssText = `width:7px;height:7px;border-radius:50%;background:${dotColor};flex:none;`;
        b.append(d, document.createTextNode(label));
        b.addEventListener("click", onClick);
        return b;
      };
      const evCount = ((homeData.today && homeData.today.events) || []).length + ((homeData.today && homeData.today.reminders) || []).length;
      const vLvl0 = (vantageData && vantageData.level) || "green";
      const vColor = vLvl0 === "red" ? "#ff453a" : vLvl0 === "orange" ? "#ff9f0a" : "#34c759";
      const ready0 = vitalsData && vitalsData.readiness;
      brief.append(
        mkBriefPill("#4fd3ff", evCount ? `${evCount} on today's schedule` : "Clear schedule today", () => goCenter("today")),
        mkBriefPill(vColor, vantageData && vantageData.configured ? `Vantage: ${vLvl0.toUpperCase()}` : "Vantage: Off", () => goCenter("vantage")),
        mkBriefPill(ready0 ? "#34c759" : "#8e8e93", ready0 ? `Readiness ${ready0}%` : "Health & Gym", () => goCenter("health"))
      );
      if (pcData && pcData.enabled) {
        const loaded0 = (pcData.loaded_models && pcData.loaded_models[0]) || null;
        const pcLbl = loaded0 ? `Watch PC · ${loaded0.name.split("/").pop().slice(0, 18)}` : "Watch PC";
        brief.append(mkBriefPill("#4fd3ff", pcLbl, () => T.open("live")));
      }
      if (homeData.approvals && homeData.approvals > 0) {
        brief.append(mkBriefPill("#ff9f0a", `${homeData.approvals} pending approval${homeData.approvals === 1 ? "" : "s"}`, () => T.open("approvals")));
      }
      hwWrap.append(brief);

      // Core Bento Grid: Today, Vantage, Health, Workspaces
      const grid = el("div", "ds-hw-grid");

      // 1. Today (events + reminders)
      const todayCard = el("button", "ds-hw-card"); todayCard.type = "button";
      const evs = (homeData.today && homeData.today.events) || [];
      const rems = (homeData.today && homeData.today.reminders) || [];
      const tKick = el("div", "ds-hw-kicker");
      const totalToday = evs.length + rems.length;
      tKick.append(el("span", null, "Today"), el("span", null, `${totalToday} ${totalToday === 1 ? "item" : "items"}`));
      todayCard.append(tKick);
      if (evs.length || rems.length) {
        const list = el("div", "ds-hw-list");
        for (const e of evs.slice(0, 2)) {
          const li = el("div", "ds-hw-li");
          li.append(el("span", null, e.title || "Event"), el("span", null, e.when || ""));
          list.append(li);
        }
        for (const r of rems.slice(0, 2)) {
          const li = el("div", "ds-hw-li");
          li.append(el("span", null, (r.text || "Reminder").slice(0, 48)), el("span", null, r.when || ""));
          list.append(li);
        }
        todayCard.append(list);
      } else {
        todayCard.append(el("div", "ds-hw-val", "Clear schedule"), el("div", "ds-hw-sub", "No upcoming events or reminders today."));
      }
      todayCard.addEventListener("click", () => goCenter("today"));
      grid.append(todayCard);

      // 2. Vantage
      const vCard = el("button", "ds-hw-card"); vCard.type = "button";
      const vLvl = (vantageData && vantageData.level) || "green";
      const vCls = vLvl === "red" ? "ds-pill-bad" : vLvl === "orange" ? "ds-pill-warn" : "ds-pill-good";
      const vKick = el("div", "ds-hw-kicker");
      vKick.append(el("span", null, "Vantage"), el("span", vCls, vantageData && vantageData.configured ? `● ${vLvl.toUpperCase()}` : "Off"));
      vCard.append(
        vKick,
        el("div", "ds-hw-val", vLvl === "red" ? "High alert active" : vLvl === "orange" ? "Elevated watch" : "All clear near you"),
        el("div", "ds-hw-sub", "Local bundled world picture, quakes, weather & markets.")
      );
      vCard.addEventListener("click", () => goCenter("vantage"));
      grid.append(vCard);

      // 3. Health (Vitals + Garage Gym)
      const hCard = el("button", "ds-hw-card"); hCard.type = "button";
      const hKick = el("div", "ds-hw-kicker");
      const ready = vitalsData && vitalsData.readiness;
      hKick.append(el("span", null, "Health"), el("span", ready ? "ds-pill-good" : "", ready ? `${ready}% ready` : (gymData && gymData.linked ? "Gym linked" : "Setup")));
      const hTitle = (gymData && gymData.today) ? gymData.today : (vitalsData && vitalsData.line) ? vitalsData.line : "Apple Health & Garage Gym";
      const hSub = (gymData && gymData.linked)
        ? (gymData.plan || `Week: ${gymData.week || 0}/${gymData.target || 4} sessions`)
        : "Connect Apple Health or Garage Gym to track sleep, steps & lifts.";
      hCard.append(hKick, el("div", "ds-hw-val", hTitle), el("div", "ds-hw-sub", hSub));
      hCard.addEventListener("click", () => goCenter("health"));
      grid.append(hCard);

      // 4. Workspaces
      const wList = (wsData && wsData.workspaces) || [];
      const wCard = el("button", "ds-hw-card"); wCard.type = "button";
      const wKick = el("div", "ds-hw-kicker");
      wKick.append(el("span", null, "Workspaces"), el("span", null, `${wList.length} total`));
      wCard.append(wKick);
      if (wList.length) {
        const list = el("div", "ds-hw-list");
        for (const w of wList.slice(0, 3)) {
          const li = el("div", "ds-hw-li");
          const c = w.counts || {};
          li.append(el("span", null, w.name || "Untitled"), el("span", null, `${c.files || 0}f · ${c.artifacts || 0}a`));
          list.append(li);
        }
        wCard.append(list);
      } else {
        wCard.append(el("div", "ds-hw-val", "Start a workspace"), el("div", "ds-hw-sub", "Organize files, threads & artifacts."));
      }
      wCard.addEventListener("click", () => goCenter("workspaces"));
      grid.append(wCard);

      // 5. PC / Brain (live GPU VRAM, active Ollama model, one-tap Watch PC)
      if (pcData && pcData.enabled) {
        const pcCard = el("button", "ds-hw-card"); pcCard.type = "button";
        const pcKick = el("div", "ds-hw-kicker");
        const gpu = pcData.gpu || {};
        const vramTxt = (gpu.vram_used_gb != null && gpu.vram_total_gb != null)
          ? `${gpu.vram_used_gb}/${Math.round(gpu.vram_total_gb)} GB` + (gpu.temp_c != null ? ` · ${gpu.temp_c}°C` : "")
          : (pcData.ollama_running ? "Online" : "Standby");
        pcKick.append(el("span", null, "PC · Brain"), el("span", pcData.ollama_running ? "ds-pill-good" : "", vramTxt));
        const loaded = (pcData.loaded_models && pcData.loaded_models[0]) || null;
        const pcVal = loaded ? loaded.name.split("/").pop() : (pcData.ollama_running ? "Ollama ready (idle)" : "PC online");
        const pcSub = (pcData.companion && pcData.companion.state === "working" && pcData.companion.label)
          ? `Active: ${pcData.companion.label}`
          : "Tap to watch or control your PC live.";
        pcCard.append(pcKick, el("div", "ds-hw-val", pcVal), el("div", "ds-hw-sub", pcSub));
        pcCard.addEventListener("click", () => T.open("live"));
        grid.append(pcCard);
      }

      hwWrap.append(grid);

      // Found for you (if any)
      const found = homeData.found || [];
      if (found.length) {
        const fHead = el("div", "ds-hw-sec-t");
        fHead.append(el("span", null, "Found for you"), el("span", null, `${found.length} saved`));
        hwWrap.append(fHead);
        const fRow = el("div", "ds-found-row");
        for (const item of found.slice(0, 4)) {
          const fc = el("button", "ds-hw-card"); fc.type = "button";
          const fk = el("div", "ds-hw-kicker");
          fk.append(el("span", null, item.kind || "find"), el("span", null, item.price || item.source || ""));
          fc.append(fk, el("div", "ds-hw-val", item.title || ""), el("div", "ds-hw-sub", item.summary || ""));
          const fAsk = el("span", "ds-ask-btn", "✦ Ask Theta");
          fAsk.setAttribute("role", "button");
          fAsk.addEventListener("click", ev => { ev.stopPropagation(); askAbout(item.title || "this find", item.url || ""); });
          fc.append(fAsk);
          if (item.url) fc.addEventListener("click", () => T.openModular({ url: item.url }));
          fRow.append(fc);
        }
        hwWrap.append(fRow);
      }

      // Top Stories / News with automatic topic tags + clickable filter pills
      const news = homeData.news || [];
      if (news.length) {
        const TAG_RULES = [
          ["Science", /\b(science|space|nasa|planet|asteroid|quantum|physics|biology|fossil|climate|species|telescope|study finds|researchers?)\b/i],
          ["Tech", /\b(ai\b|artificial intelligence|tech|software|apple|google|microsoft|nvidia|openai|meta|cyber|chip|robot|app\b|internet|startup)\b/i],
          ["Health", /\b(health|medical|hospital|fda|vaccine|disease|cancer|drug|doctor|mental health|flu|virus|fitness)\b/i],
          ["Business", /\b(economy|market|stock|fed\b|inflation|tariff|bank|ceo|company|billion|million|trade|jobs|oil|crypto|wall street|prices?)\b/i],
          ["Politics", /\b(congress|senate|white house|president|trump|biden|election|vote|supreme court|bill\b|lawmakers?|governor|democrat|republican|policy|pentagon)\b/i],
          ["World", /\b(war|strike|gaza|israel|iran|ukraine|russia|china|europe|nato|un\b|saudi|yemen|houthi|hamas|minister|foreign|global|international|border)\b/i],
          ["Sports", /\b(nfl|nba|mlb|nhl|olympic|soccer|football|basketball|baseball|championship|coach|player|team|tournament)\b/i],
          ["Culture", /\b(movie|film|music|album|book|art|museum|tv|oscar|grammy|celebrity|theater|festival)\b/i],
        ];
        const tagOf = s => {
          if (s.tag || s.category) return s.tag || s.category;
          const hay = `${s.title || ""} ${s.summary || ""} ${s.url || ""}`;
          for (const [label, rx] of TAG_RULES) if (rx.test(hay)) return label;
          return "General";
        };
        const tagged = news.slice(0, 12).map(s => Object.assign({}, s, { _tag: tagOf(s) }));
        const tags = ["All", ...Array.from(new Set(tagged.map(s => s._tag)))];
        let activeTag = "All";

        const nHead = el("div", "ds-hw-sec-t");
        nHead.append(el("span", null, "Top Stories"), el("span", null, DESK.matches ? "Click to read in Modular Pane" : "Tap to read"));
        hwWrap.append(nHead);

        const fBar = el("div", "ds-news-filters");
        const nGrid = el("div", "ds-news-grid");
        function drawNews() {
          fBar.replaceChildren();
          for (const t of tags) {
            const fb = el("button", "ds-news-fbtn" + (t === activeTag ? " on" : ""), t);
            fb.type = "button";
            fb.addEventListener("click", () => { activeTag = t; drawNews(); });
            fBar.append(fb);
          }
          nGrid.replaceChildren();
          const shown = activeTag === "All" ? tagged.slice(0, 9) : tagged.filter(s => s._tag === activeTag);
          for (const story of shown) {
            const nc = el("button", "ds-news-card"); nc.type = "button";
            if (story.image) {
              const img = document.createElement("img");
              img.className = "ds-news-img";
              img.loading = "lazy";
              img.alt = "";
              img.src = story.image;
              img.onerror = () => img.remove();
              nc.append(img);
            }
            const nb = el("div", "ds-news-body");
            const meta = el("div", "ds-news-meta");
            meta.append(el("span", "ds-news-src", story.source || "News"), el("span", "ds-news-tag", story._tag));
            nb.append(
              meta,
              el("div", "ds-news-title", story.title || ""),
              el("div", "ds-news-sum", story.summary || "")
            );
            const nAsk = el("span", "ds-ask-btn", "✦ Ask Theta");
            nAsk.setAttribute("role", "button");
            nAsk.addEventListener("click", ev => { ev.stopPropagation(); askAbout(story.title || "this story", story.url || ""); });
            nb.append(nAsk);
            nc.append(nb);
            if (story.url) nc.addEventListener("click", () => T.openModular({ url: story.url }));
            nGrid.append(nc);
          }
        }
        drawNews();
        hwWrap.append(fBar, nGrid);
      }
    } catch {}
  }

  // Mount elements
  if (titlebar) document.body.append(titlebar);
  document.body.append(rail, modPane, chatResizer, modResizer);
  applyLayout();
  if (modOpen) renderModBody();
  markRail();
  refreshVantageDot();
  renderHomeWidgets();
  T.on("sync", () => renderHomeWidgets());
  T.on("authed", () => { refreshVantageDot(); renderHomeWidgets(); });
  setInterval(refreshVantageDot, 240000);
  setInterval(renderHomeWidgets, 300000);
})();
