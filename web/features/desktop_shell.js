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
  let chatOpen = false;  // Chat is a page in the drawer/rail, never open by default on Home
  let chatPage = false;  // True when viewing Chat as the active full center page on Desktop
  let chatW = Math.max(320, Math.min(620, Number(LS.get("chatW", 400)) || 400));
  let modOpen = LS.get("modOpen", false);
  let modW = Math.max(340, Math.min(760, Number(LS.get("modW", 460)) || 460));
  let railExpanded = LS.get("railExpanded", true);  // expanded desktop sidebar by default
  let modTab = LS.get("modTab", "browser");
  let lastUrl = LS.get("modUrl", "https://example.com");

  // ---- styles (strictly @media (min-width: 1000px) for layout) --------------
  const style = document.createElement("style");
  style.textContent = `
#ds-rail, #ds-modular, #ds-chat-resizer, #ds-mod-resizer, #ds-titlebar { display: none; }
/* Cinematic camera-pan transition: Home pans up while the clicked widget's page fades & slides in from below */
#home {
  transition: opacity 280ms ease, transform 340ms cubic-bezier(.22, 1, .36, 1);
}
html.ds-home-fading #home {
  opacity: 0.08 !important;
  transform: translateY(-56px) !important;
  pointer-events: none !important;
}
@keyframes dsCameraPanIn {
  from { opacity: 0; transform: translateY(56px); }
  to   { opacity: 1; transform: translateY(0); }
}
html.ds-camera-pan .sheet.full:not([hidden]) {
  animation: dsCameraPanIn 360ms cubic-bezier(.22, 1, .36, 1) both !important;
}
/* Chat-send transition: Home widgets smoothly fade out in place and lead directly into the main Chat */
#ds-home-widgets .ds-hm-stage {
  transition: opacity 240ms ease, transform 240ms ease;
}
html.ds-chat-fadeout #ds-home-widgets .ds-hm-stage {
  opacity: 0 !important;
  transform: scale(0.985) !important;
  pointer-events: none !important;
}
@keyframes dsChatFadeIn {
  from { opacity: 0; }
  to   { opacity: 1; }
}
html.ds-chat-fadein #chat {
  animation: dsChatFadeIn 260ms ease both !important;
}
@media (prefers-reduced-motion: reduce) {
  #home, html.ds-home-fading #home,
  #ds-home-widgets .ds-hm-stage, html.ds-chat-fadeout #ds-home-widgets .ds-hm-stage {
    transition: none !important; transform: none !important;
  }
  html.ds-camera-pan .sheet.full:not([hidden]),
  html.ds-chat-fadein #chat { animation: none !important; }
}
#ds-home-widgets {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  container-type: inline-size;
  max-width: 1080px;
  width: 100%;
  min-height: 100%;
  margin: 0 auto;
  padding: 24px 28px 8px;
  gap: 16px;
}
.ds-hm-stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 26px;
  min-height: 0;
}
.ds-hm-hero {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 0 2px;
}
.ds-hm-hello {
  font-size: clamp(32px, 4.4vw, 50px);
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.12;
  margin: 0;
  background: linear-gradient(95deg, #4fd3ff 0%, #8b7bff 48%, #e86f7c 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  width: fit-content;
}
html.qm-greet-solid .ds-hm-hello {
  background: none !important;
  -webkit-background-clip: initial !important;
  background-clip: initial !important;
  color: var(--qm-greet, #4fd3ff) !important;
}
/* Ambient gradient background everywhere when no photo wallpaper is active (composers stay solid dark) */
html:not(.qm-home-has-bg) body,
html:not(.qm-home-has-bg) #app,
html:not(.qm-home-has-bg) #home,
html:not(.qm-home-has-bg) #chat,
html:not(.qm-home-has-bg) .sheet.full {
  background-color: var(--qm-bg, #000000) !important;
  background-image:
    radial-gradient(ellipse 85% 58% at 50% -12%, color-mix(in srgb, var(--qm-btn, #4fd3ff) 12%, var(--qm-bg, #000000)), transparent 68%),
    linear-gradient(180deg, color-mix(in srgb, var(--qm-bg, #000000) 88%, #141926) 0%, var(--qm-bg, #000000) 100%) !important;
  background-attachment: fixed !important;
}
html.qm-home-has-bg body,
html.qm-home-has-bg #app,
html.qm-home-has-bg #home,
html.qm-home-has-bg #chat,
html.qm-home-has-bg .sheet.full {
  background-image: linear-gradient(180deg, rgba(0, 0, 0, .54) 0%, rgba(0, 0, 0, .74) 100%), var(--qm-home-bg-img) !important;
  background-size: cover !important;
  background-position: center !important;
  background-attachment: fixed !important;
  background-color: var(--qm-bg, #000000) !important;
}
html.qm-home-has-bg #ds-rail,
html.qm-home-has-bg #drawer {
  background: rgba(8, 8, 11, .76) !important;
  -webkit-backdrop-filter: blur(18px) !important;
  backdrop-filter: blur(18px) !important;
}
html.qm-home-has-bg .ds-hm-card {
  background: rgba(20, 20, 24, .76) !important;
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
}
html.qm-home-has-bg .ds-hm-card:hover {
  background: rgba(28, 28, 35, .86) !important;
}
.ds-hm-sub {
  font-size: clamp(26px, 3.6vw, 42px);
  font-weight: 500;
  letter-spacing: -0.025em;
  line-height: 1.15;
  color: rgba(255, 255, 255, .28);
  margin: 0;
}
.ds-hm-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  font-size: 13px;
  color: rgba(255, 255, 255, .48);
}
.ds-hm-wx {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 3px 10px; border-radius: 999px;
  background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.09);
  font-size: 12px; color: var(--text-2);
}
.ds-hm-wx b { color: var(--text); font-weight: 600; }
.ds-hm-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.ds-hm-card {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 10px;
  min-height: 220px;
  padding: 16px 16px 14px;
  border-radius: 18px;
  background: #141418;
  border: 1px solid rgba(255, 255, 255, .07);
  text-align: left;
  width: 100%;
  overflow: hidden;
  cursor: pointer;
  transition: background .16s ease, border-color .16s ease, transform .16s ease;
}
.ds-hm-card:hover {
  background: #1a1a20;
  border-color: rgba(79, 211, 255, .34);
  transform: translateY(-2px);
}
.ds-hm-vis-row {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  flex: 1;
}
.ds-hm-vis-box {
  flex: none;
  display: grid;
  place-items: center;
}
.ds-hm-vis-box svg,
.ds-hm-vis-box canvas {
  flex: none;
  display: block;
}
.ds-hm-poster {
  width: 96px; height: 140px;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, .14);
  background: linear-gradient(160deg, #1b1b22, #0d0d11);
  display: flex; align-items: center; justify-content: center; text-align: center;
  padding: 8px;
  font-size: 11px; line-height: 1.35; color: rgba(255, 255, 255, .48);
  flex: none;
}
.ds-hm-poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
.ds-hm-news-roll {
  display: flex; align-items: center; gap: 14px; flex: 1; min-width: 0;
  transition: opacity .26s ease, transform .26s cubic-bezier(.22, 1, .36, 1);
}
.ds-hm-news-roll.fading { opacity: 0; transform: translateY(-10px); }
.ds-hm-news-roll.entering { opacity: 0; transform: translateY(10px); transition: none; }
.ds-hm-news-thumb {
  width: 124px; height: 124px; border-radius: 14px; flex: none; overflow: hidden;
  background: linear-gradient(145deg, #1d1e26, #0d0e13);
  border: 1px solid rgba(255, 255, 255, .12);
  display: grid; place-items: center; font-size: 12px; font-weight: 700;
  letter-spacing: .04em; text-transform: uppercase; color: var(--accent, #4fd3ff);
}
.ds-hm-news-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.ds-hm-news-dots { display: flex; gap: 4px; margin-top: 4px; }
.ds-hm-news-dots span { width: 5px; height: 5px; border-radius: 50%; background: rgba(255,255,255,.18); transition: background .2s ease; }
.ds-hm-news-dots span.on { background: var(--accent, #4fd3ff); }
.ds-hm-atlas-btn {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: 999px;
  background: rgba(79, 211, 255, .12); border: 1px solid rgba(79, 211, 255, .28);
  color: var(--accent, #4fd3ff); font-size: 10.5px; font-weight: 600;
  cursor: pointer;
}
.ds-hm-atlas-btn:hover { background: rgba(79, 211, 255, .22); }
.ds-hm-pc-foot {
  display: inline-flex; align-items: center; gap: 7px;
  background: transparent; border: 0; padding: 4px 10px; border-radius: 999px;
  font-size: 11.5px; color: rgba(255, 255, 255, .52); cursor: pointer;
  transition: color .14s ease, background .14s ease;
}
.ds-hm-pc-foot:hover { color: #fff; background: rgba(255, 255, 255, .06); }
.ds-hm-pc-dot { width: 6px; height: 6px; border-radius: 50%; background: #34c759; flex: none; }
/* Inline Workspace Dropdown Popover (Home + Chat) */
.ds-ws-pop {
  position: fixed; z-index: 96; width: min(280px, 88vw); max-height: 55vh; overflow-y: auto;
  background: #0d0d10; border: 1px solid rgba(255, 255, 255, .14); border-radius: 14px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, .78); padding: 6px;
}
.ds-ws-pop[hidden] { display: none; }
.ds-ws-sec { font-size: 10.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); padding: 6px 9px 4px; }
.ds-ws-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  width: 100%; text-align: left; padding: 8px 10px; border-radius: 10px;
  background: transparent; border: 0; color: var(--text); font-size: 13px; cursor: pointer;
}
.ds-ws-item:hover { background: rgba(255, 255, 255, .07); }
.ds-ws-item.on { background: rgba(79, 211, 255, .14); color: var(--accent, #4fd3ff); font-weight: 600; }
.ds-ws-item small { color: var(--muted); font-size: 11px; flex: none; }
.ds-ws-row { display: flex; align-items: center; gap: 4px; width: 100%; }
.ds-ws-row .ds-ws-item { flex: 1; min-width: 0; }
.ds-ws-del {
  width: 26px; height: 26px; min-width: 26px; border-radius: 7px; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 0; color: rgba(255, 255, 255, .38);
  font-size: 14px; line-height: 1; cursor: pointer;
}
.ds-ws-del:hover { background: rgba(255, 69, 58, .18); color: #ff6961; }
@media (max-width: 999px), (pointer: coarse) {
  .ds-ws-item { min-height: 44px; padding: 10px 12px; }
}
.ds-hm-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.ds-hm-card-t {
  font-size: 14.5px;
  font-weight: 550;
  color: #f2f2f7;
  line-height: 1.3;
}
.ds-hm-card-badge {
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: .04em;
  text-transform: uppercase;
  color: var(--muted);
  flex: none;
}
.ds-hm-card-body {
  font-size: 12px;
  line-height: 1.48;
  color: rgba(255, 255, 255, .52);
  display: flex;
  flex-direction: column;
  gap: 5px;
  -webkit-mask-image: linear-gradient(180deg, #000 58%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 58%, transparent 100%);
  flex: 1;
}
.ds-hm-card-li {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.ds-hm-card-li span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-hm-card-li span:last-child { color: rgba(255,255,255,.36); flex: none; font-variant-numeric: tabular-nums; }
.ds-hm-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.ds-hm-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, .04);
  border: 1px solid rgba(255, 255, 255, .08);
  color: rgba(255, 255, 255, .74);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background .14s ease, border-color .14s ease, color .14s ease;
}
.ds-hm-pill:hover {
  background: rgba(255, 255, 255, .08);
  border-color: rgba(79, 211, 255, .32);
  color: #fff;
}
.ds-hm-pill-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; }
/* Bottom centered Antigravity nested composer shell (matches Chat composer at Home width) */
.ds-hm-dock {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding-top: 0;
  padding-bottom: 2px;
}
.ds-hm-comp-shell {
  width: 100%;
  max-width: 780px;
  background: #0b0b0e;
  border: 1px solid rgba(255, 255, 255, .08);
  border-radius: 20px;
  padding: 0 5px 5px 5px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, .55);
}
.ds-hm-space-bar {
  display: flex;
  align-items: center;
  padding: 9px 11px 8px;
}
.ds-hm-space-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: transparent;
  border: 0;
  color: rgba(255, 255, 255, .54);
  font-size: 13px;
  font-weight: 500;
  padding: 1px 4px;
  cursor: pointer;
}
.ds-hm-space-btn:hover { color: rgba(255, 255, 255, .86); }
.ds-hm-comp {
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: #141418;
  border: 1px solid rgba(255, 255, 255, .09);
  border-radius: 16px;
  padding: 12px 14px 10px 14px;
  transition: border-color .16s ease, box-shadow .16s ease;
}
.ds-hm-comp:focus-within {
  border-color: rgba(79, 211, 255, .42);
  box-shadow: 0 0 0 1px rgba(79, 211, 255, .18);
}
.ds-hm-ta {
  width: 100%;
  min-height: 22px;
  max-height: 160px;
  resize: none;
  background: transparent;
  border: 0;
  outline: none !important;
  padding: 0;
  margin: 0;
  color: #f5f5f7;
  font: 400 14px/1.42 inherit;
}
.ds-hm-ta::placeholder { color: rgba(255, 255, 255, .44); }
.ds-hm-tbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 0 0;
}
.ds-hm-left, .ds-hm-right {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ds-hm-ibtn {
  width: 30px; height: 30px; min-width: 30px; min-height: 30px;
  border-radius: 8px;
  display: inline-flex; align-items: center; justify-content: center; line-height: 0;
  background: transparent; border: 0; padding: 0;
  color: rgba(255, 255, 255, .68);
  cursor: pointer;
}
.ds-hm-ibtn:hover { background: rgba(255, 255, 255, .07); color: #fff; }
.ds-hm-ibtn svg { width: 16px; height: 16px; }
.ds-hm-mt {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  border: 0;
  padding: 4px 6px;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  color: rgba(255, 255, 255, .82);
  cursor: pointer;
}
.ds-hm-mt:hover { background: rgba(255, 255, 255, .06); color: #fff; }
.ds-hm-mt-eff { color: rgba(255, 255, 255, .42); font-weight: 400; }
.ds-hm-send {
  width: 34px; height: 34px; min-width: 34px; min-height: 34px;
  border-radius: 50%;
  display: grid; place-items: center;
  background: var(--qm-btn, #4fd3ff);
  color: var(--qm-btn-fg, #06080b);
  border: 0;
  cursor: pointer;
  transition: opacity .14s ease, transform .14s ease;
}
.ds-hm-send:hover { opacity: .92; transform: scale(1.03); }
.ds-hm-send svg { width: 17px; height: 17px; }
.ds-hm-foot {
  font-size: 11.5px;
  color: rgba(255, 255, 255, .34);
  text-align: center;
}
@container (max-width: 680px) {
  .ds-hm-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 999px) {
  #ds-home-widgets { padding: 72px 16px calc(var(--sab, 0px) + 18px); min-height: 100%; }
  #home .home-mid, #home .home-composer, #home .home-modes, #home .home-bottom { display: none !important; }
  .ds-hm-ibtn, .ds-hm-send { width: 44px; height: 44px; min-width: 44px; min-height: 44px; }
  .ds-hm-mt, .ds-hm-space-btn { min-height: 44px; }
  .ds-hm-pill { min-height: 40px; }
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
  /* Desktop Home: Gemini-style minimal centered stage + 4 widget cards + bottom prompt pill */
  #home .home-composer, #home .home-modes, #home .topbar, #home .home-mid, #home .home-bottom { display: none !important; }
  #home { overflow-y: auto !important; overflow-x: hidden !important; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.15) transparent; }

  /* Center Main Canvas: Native Desktop Feature Pages (replace narrow phone-column styling) */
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
  .sheet.full .sheet-head {
    max-width: none !important;
    padding: 16px 32px !important;
    min-height: 62px !important;
    border-bottom: 1px solid rgba(255,255,255,.08) !important;
    background: rgba(8, 8, 12, .52) !important;
    -webkit-backdrop-filter: blur(18px);
    backdrop-filter: blur(18px);
  }
  .sheet.full .sheet-head h2,
  .sheet.full .sheet-head .st-title {
    font-size: 20px !important;
    font-weight: 650 !important;
    letter-spacing: -0.02em !important;
  }
  .sheet.full .sheet-body {
    max-width: 1120px !important;
    width: 100% !important;
    margin: 0 auto !important;
    padding: 24px 36px 56px !important;
  }
  .sheet.full .group {
    background: rgba(20, 20, 24, .78) !important;
    border: 1px solid rgba(255, 255, 255, .08) !important;
    border-radius: 16px !important;
  }
  /* Calendar: Desktop 2-column split (Dial left, Agenda/Month right) */
  #calendar .sheet-body {
    display: grid !important;
    grid-template-columns: 360px minmax(0, 1fr) !important;
    gap: 16px 28px !important;
    align-items: start !important;
  }
  #calendar .cal-nav, #calendar .cal-seg, #calendar .cal-strip { grid-column: 1 / -1 !important; }
  #calendar .cal-dial { grid-column: 1 !important; margin: 4px 0 !important; }
  #calendar .cal-agenda, #calendar .cal-month, #calendar .cal-form { grid-column: 2 !important; }
  /* Workspaces, Library, Shop, Vantage, Health, Workers, Habits: Native multi-column grids */
  #projects .ws-list,
  #projects .proj-grid {
    display: grid !important;
    grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)) !important;
    gap: 14px !important;
  }
  #health .sheet-body,
  #workers .sheet-body,
  #habits .sheet-body,
  #shop .sheet-body,
  #library .sheet-body {
    max-width: 1040px !important;
  }
  #vantage .vt-globe {
    max-width: 520px !important;
    margin: 12px auto !important;
  }
  #settings .sheet-body,
  #settings-top .sheet-body {
    max-width: 820px !important;
  }

  /* Chat Panel (closed by default on Home; fades smoothly in/out as a full canvas page) */
  #chat, html.wide #chat, html.wide.sb-open #chat {
    position: absolute !important;
    top: 0 !important; bottom: 0 !important;
    right: 0 !important; left: auto !important;
    height: auto !important;
    width: var(--ds-chat-w) !important;
    border-left: 1px solid rgba(255,255,255,.08) !important;
    z-index: 12 !important;
    display: flex !important;
    transition: opacity 280ms cubic-bezier(.22, 1, .36, 1), transform 280ms cubic-bezier(.22, 1, .36, 1), visibility 280ms !important;
  }
  html.ds-chat-closed:not(.ds-chat-page) #chat {
    left: 0 !important;
    right: var(--ds-mod-w) !important;
    width: auto !important;
    border-left: 0 !important;
    z-index: 15 !important;
    opacity: 0 !important;
    visibility: hidden !important;
    pointer-events: none !important;
    transform: translateY(12px) !important;
  }
  html.ds-chat-page #chat, html.ds-chat-page.wide #chat, html.ds-chat-page.wide.sb-open #chat {
    display: flex !important;
    left: 0 !important;
    right: var(--ds-mod-w) !important;
    width: auto !important;
    border-left: 0 !important;
    z-index: 15 !important;
    opacity: 1 !important;
    visibility: visible !important;
    pointer-events: auto !important;
    transform: translateY(0) !important;
  }
  @media (prefers-reduced-motion: reduce) {
    #chat, html.wide #chat, html.wide.sb-open #chat { transition: none !important; transform: none !important; }
  }
  html.ds-chat-page #chat .thread,
  html.ds-chat-page #chat .composer-wrap > * {
    max-width: 780px !important;
    margin-left: auto !important;
    margin-right: auto !important;
    width: 100% !important;
  }
  html.ds-chat-page #ds-chat-resizer { display: none !important; }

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
    root.classList.toggle("ds-chat-page", chatPage);
    root.classList.toggle("ds-mod-open", modOpen);
    root.classList.toggle("ds-rail-wide", railExpanded);
    const cw = (chatOpen && !chatPage) ? chatW : 0;
    const mw = modOpen ? modW : 0;
    root.style.setProperty("--ds-chat-w", cw + "px");
    root.style.setProperty("--ds-mod-w", mw + "px");
    root.style.setProperty("--ds-right", (cw + mw) + "px");
    if (chatRailBtn) { chatRailBtn.classList.toggle("on", chatPage || chatOpen); chatRailBtn.setAttribute("aria-expanded", String(chatPage || chatOpen)); }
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

  // ---- Navigation helper (cleanly switches center canvas; Chat fades smoothly in & out)
  function _enterChatNow() {
    const openSheets = document.querySelectorAll(".sheet.full:not([hidden])");
    if (openSheets.length) {
      if (history.state && history.state.sheet) history.replaceState({ v: "chat" }, "", location.href);
      openSheets.forEach(s => { s.hidden = true; });
    }
    chatPage = true;
    applyLayout();
    if (T.go) T.go("chat");
    markRail("chat");
  }

  function goCenter(page, opts) {
    closeDrawerPop();
    if (page === "chat") {
      const fromHome = !chatPage && !document.querySelector(".sheet.full:not([hidden])");
      if (fromHome && !(opts && opts.immediate) && typeof fadeWidgetsToChat === "function") {
        fadeWidgetsToChat(() => _enterChatNow());
        return;
      }
      _enterChatNow();
      return;
    }
    chatPage = false;
    applyLayout();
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
    ["home", "Home", "Home · Dashboard & Widgets", ["M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"]],
    ["workspaces", "Workspaces", "Workspaces · Projects & files", ["M4 8.5h16v10a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z", "M6 5.5h12", "M8 3h8"]],
    ["health", "Health", "Health · Vitals & Garage Gym", ["M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z", "M8 12h2l1-2 2 4 1-2h2"]],
    ["vantage", "Vantage", "Vantage · World, Atlas & alerts", ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z", "M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"]],
    ["today", "Today", "Today · Calendar & reminders", ["M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1z", "M4 10.5h16", "M8.5 4v4", "M15.5 4v4"]],
    ["workers", "Workers", "Workers · Background routines", ["M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M5 20c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5"]],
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
  chatRailBtn.dataset.tip = "Chat (Ctrl+\\)";
  chatRailBtn.setAttribute("aria-label", "Chat");
  chatRailBtn.append(mkIcon(["M12 4c4.4 0 8 2.9 8 6.6s-3.6 6.6-8 6.6c-.9 0-1.8-.1-2.6-.3L5 19l1.1-3.4C4.8 14.4 4 12.6 4 10.6 4 6.9 7.6 4 12 4z"]), el("span", "ds-rail-lbl", "Chat"));
  chatRailBtn.addEventListener("click", () => {
    if (chatPage) goCenter("home");
    else goCenter("chat");
  });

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
    { id: "home", label: "Home", hint: "Main dashboard & widgets" },
    { id: "chat", label: "Chat", hint: "Talk with Theta" },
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

  // Close drawer popover when clicking scrim or any drawer item on desktop; sync Chat page state
  document.addEventListener("click", e => {
    if (!DESK.matches) return;
    if (e.target.classList && e.target.classList.contains("drawer-scrim")) closeDrawerPop();
    const dBtn = e.target.closest("#drawer button");
    if (dBtn) {
      const pg = dBtn.dataset && dBtn.dataset.page;
      if (pg === "chat" || dBtn.classList.contains("drawer-chat")) {
        chatPage = true;
        applyLayout();
      } else if (pg) {
        chatPage = false;
        applyLayout();
      }
      setTimeout(closeDrawerPop, 40);
    }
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

  function fadeFromHome(afterFn) {
    const rm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (rm) {
      if (afterFn) afterFn();
      return;
    }
    const root = document.documentElement;
    root.classList.add("ds-home-fading");
    setTimeout(() => {
      root.classList.add("ds-camera-pan");
      if (afterFn) afterFn();
      setTimeout(() => {
        root.classList.remove("ds-home-fading");
        root.classList.remove("ds-camera-pan");
      }, 400);
    }, 170);
  }

  function fadeWidgetsToChat(afterFn) {
    const rm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (rm) {
      if (afterFn) afterFn();
      return;
    }
    const root = document.documentElement;
    root.classList.add("ds-chat-fadeout");
    setTimeout(() => {
      root.classList.add("ds-chat-fadein");
      if (afterFn) afterFn();
      setTimeout(() => {
        root.classList.remove("ds-chat-fadeout");
        root.classList.remove("ds-chat-fadein");
      }, 300);
    }, 230);
  }

  // ---- Shared Inline Workspace Dropdown (used by Home + Chat "No Workspace" button)
  const wsPop = el("div", "ds-ws-pop");
  wsPop.setAttribute("role", "menu");
  wsPop.setAttribute("aria-label", "Select workspace");
  wsPop.hidden = true;
  document.body.append(wsPop);
  let wsAnchor = null;
  let activeWsId = LS.get("activeWsId", "");
  let activeWsName = LS.get("activeWsName", "No Workspace");

  function syncWorkspaceLabels() {
    const lbl = activeWsName || "No Workspace";
    const chatLbl = $("c-space-name");
    if (chatLbl) chatLbl.textContent = lbl;
    const hmLbl = $("ds-hm-space-lbl");
    if (hmLbl) hmLbl.textContent = lbl;
  }

  function closeWsPop(restore = false) {
    if (wsPop.hidden) return;
    wsPop.hidden = true;
    if (wsAnchor) {
      wsAnchor.setAttribute("aria-expanded", "false");
      if (restore) wsAnchor.focus();
    }
  }

  async function openWorkspacePicker(anchorBtn) {
    if (!anchorBtn) return;
    if (!wsPop.hidden && wsAnchor === anchorBtn) { closeWsPop(false); return; }
    wsAnchor = anchorBtn;
    const r = anchorBtn.getBoundingClientRect();
    wsPop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 288)) + "px";
    wsPop.style.bottom = Math.max(12, window.innerHeight - r.top + 8) + "px";
    wsPop.style.top = "auto";
    wsPop.replaceChildren(el("div", "ds-ws-sec", "Loading workspaces…"));
    wsPop.hidden = false;
    anchorBtn.setAttribute("aria-haspopup", "menu");
    anchorBtn.setAttribute("aria-expanded", "true");

    const wsData = await T.api("/api/workspaces").catch(() => null);
    const list = (wsData && wsData.workspaces) || [];
    wsPop.replaceChildren();
    wsPop.append(el("div", "ds-ws-sec", "Workspaces & Artifacts"));

    const addRow = (id, name, sub, onPick, deletable = false) => {
      const wrap = el("div", "ds-ws-row");
      const b = el("button", "ds-ws-item" + (id === activeWsId ? " on" : ""));
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(id === activeWsId));
      b.append(el("span", null, name), el("small", null, id === activeWsId ? "✓" : (sub || "")));
      b.addEventListener("click", () => {
        closeWsPop(true);
        onPick();
      });
      wrap.append(b);
      if (deletable && id) {
        const del = el("button", "ds-ws-del", "×");
        del.type = "button";
        del.title = `Delete ${name}`;
        del.setAttribute("aria-label", `Delete workspace ${name}`);
        del.addEventListener("click", async ev => {
          ev.stopPropagation();
          try {
            const resp = await T.http("/api/workspaces/" + encodeURIComponent(id), { method: "DELETE" });
            if (!resp.ok) throw new Error("delete failed");
            if (activeWsId === id) {
              activeWsId = "";
              activeWsName = "No Workspace";
              LS.set("activeWsId", "");
              LS.set("activeWsName", "No Workspace");
              syncWorkspaceLabels();
            }
            wrap.remove();
            if (T.toast) T.toast(`Deleted "${name}"`);
          } catch {
            if (T.toast) T.toast("Couldn't delete workspace.");
          }
        });
        wrap.append(del);
      }
      wsPop.append(wrap);
    };

    addRow("", "No Workspace", "General", () => {
      activeWsId = "";
      activeWsName = "No Workspace";
      LS.set("activeWsId", "");
      LS.set("activeWsName", "No Workspace");
      syncWorkspaceLabels();
    }, false);

    for (const w of list) {
      const c = w.counts || {};
      const sub = `${c.files || 0}f · ${c.artifacts || 0}a`;
      addRow(String(w.id || w.name), w.name || "Untitled", sub, () => {
        activeWsId = String(w.id || w.name);
        activeWsName = w.name || "Untitled";
        LS.set("activeWsId", activeWsId);
        LS.set("activeWsName", activeWsName);
        syncWorkspaceLabels();
        if (T.toast) T.toast("Workspace: " + activeWsName);
      }, true);
    }

    const mgr = el("button", "ds-ws-item");
    mgr.type = "button";
    mgr.setAttribute("role", "menuitem");
    mgr.style.borderTop = "1px solid rgba(255,255,255,.08)";
    mgr.style.marginTop = "4px";
    mgr.append(el("span", null, "Open Workspaces & Artifacts…"), el("small", null, "↗"));
    mgr.addEventListener("click", () => {
      closeWsPop(false);
      fadeFromHome(() => goCenter("workspaces"));
    });
    wsPop.append(mgr);
  }
  T.openWorkspacePicker = openWorkspacePicker;
  document.addEventListener("click", e => {
    if (!wsPop.hidden && !wsPop.contains(e.target) && (!wsAnchor || (e.target !== wsAnchor && !wsAnchor.contains(e.target)))) closeWsPop(false);
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !wsPop.hidden) closeWsPop(true); });

  // ---- Visual Builders for Home Widgets (130% scale + real Calendar dial & Vantage globe)
  function svgEl(tag, attrs) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    return n;
  }

  // Real 24-hour Solar Dot-Dial (same algorithm & palette as web/features/calendar.js)
  function mkCalendarDialCanvas(evs) {
    const cv = document.createElement("canvas");
    cv.style.cssText = "width:132px;height:132px;display:block;";
    cv.setAttribute("aria-hidden", "true");
    // Parse event minutes on today's 24h dial
    const spans = [];
    for (const e of (evs || [])) {
      let sm = null, em = null;
      if (e.start) {
        const d = new Date(e.start);
        if (!isNaN(d.getTime())) sm = d.getHours() * 60 + d.getMinutes();
      } else if (e.when) {
        const m = String(e.when).match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
        if (m) {
          let h = parseInt(m[1], 10);
          const mm = parseInt(m[2], 10);
          const ap = (m[3] || "").toUpperCase();
          if (ap === "PM" && h < 12) h += 12;
          if (ap === "AM" && h === 12) h = 0;
          sm = h * 60 + mm;
        }
      }
      if (sm != null) {
        if (e.end) {
          const d2 = new Date(e.end);
          if (!isNaN(d2.getTime())) em = d2.getHours() * 60 + d2.getMinutes();
        }
        if (em == null || em <= sm) em = Math.min(1440, sm + 60);
        spans.push([sm, em, e.color || "#4fd3ff"]);
      }
    }
    const draw = (g, t, W, H) => {
      const D = window.ThetaDots;
      const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 12;
      const N = 48;
      const ang = mins => (mins / 1440) * Math.PI * 2 - Math.PI / 2;
      const sr = 420, ss = 1050; // ~7:00 AM / 5:30 PM solar arc
      g.lineWidth = 2;
      g.beginPath(); g.arc(cx, cy, R - 6, ang(sr), ang(ss)); g.strokeStyle = "rgba(255,213,128,.22)"; g.stroke();
      g.beginPath(); g.arc(cx, cy, R - 6, ang(ss), ang(sr) + Math.PI * 2); g.strokeStyle = "rgba(79,211,255,.12)"; g.stroke();
      for (let i = 0; i < N; i++) {
        const mins = i * (1440 / N), a = ang(mins), x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R, major = i % 6 === 0;
        let col = null;
        for (const [sm, em, c] of spans) { if (mins >= sm && mins < em) { col = c; break; } }
        if (col) {
          const br = D && D.breath ? D.breath(t - (mins / 1440) * 4) : 1;
          const rr = (major ? 3.2 : 2.8) * (1 + .12 * br);
          if (D && D.glowDot) D.glowDot(g, x, y, rr, col, .85 + .15 * br);
          else { g.fillStyle = col; g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill(); }
        } else {
          const isDay = mins >= sr && mins < ss;
          g.fillStyle = isDay ? "rgba(255,236,196,.72)" : "rgba(154,184,230,.52)";
          g.globalAlpha = major ? 0.8 : 0.38;
          g.beginPath(); g.arc(x, y, major ? 2.2 : 1.35, 0, Math.PI * 2); g.fill();
          g.globalAlpha = 1;
        }
      }
      // Sunrise / sunset horizon dots
      for (const [m, c] of [[sr, "#ffb86c"], [ss, "#a78bfa"]]) {
        const a = ang(m), x = cx + Math.cos(a) * (R - 6), y = cy + Math.sin(a) * (R - 6);
        g.fillStyle = c; g.beginPath(); g.arc(x, y, 2.3, 0, Math.PI * 2); g.fill();
      }
      // Live "now" dot with calm radar ring
      const n = new Date(), na = ang(n.getHours() * 60 + n.getMinutes());
      const nx = cx + Math.cos(na) * R, ny = cy + Math.sin(na) * R;
      const ph = (((t % 2.4) + 2.4) % 2.4) / 2.4;
      g.strokeStyle = `rgba(255,255,255,${((1 - ph) * .38).toFixed(3)})`; g.lineWidth = 1;
      g.beginPath(); g.arc(nx, ny, 3.5 + ph * 8, 0, Math.PI * 2); g.stroke();
      if (D && D.glowDot) D.glowDot(g, nx, ny, 3.5, "#ffffff", 1);
      g.fillStyle = "#fff"; g.beginPath(); g.arc(nx, ny, 2.2, 0, Math.PI * 2); g.fill();
      // Center time readout
      const hh = n.getHours() % 12 || 12, mm = String(n.getMinutes()).padStart(2, "0");
      g.fillStyle = "rgba(255,255,255,.90)";
      g.font = "600 14px -apple-system, system-ui, sans-serif";
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(`${hh}:${mm}`, cx, cy);
    };
    const mount = () => {
      const D = window.ThetaDots;
      if (D && D.widget) { D.widget(cv, draw).kick(); }
      else {
        cv.width = 264; cv.height = 264;
        const g = cv.getContext("2d");
        if (g) { g.scale(2, 2); draw(g, 0, 132, 132); }
      }
    };
    requestAnimationFrame(mount);
    return cv;
  }

  // Real Vantage Dot-Globe (mounts window.ThetaGlobe from web/features/dotglobe.js)
  let _worldJsonCache = null;
  function mkVantageGlobeCanvas(vantagePage, levelColor) {
    const wrap = el("div", null);
    wrap.style.cssText = "width:136px;height:136px;position:relative;flex:none;";
    const cv = document.createElement("canvas");
    cv.style.cssText = "width:136px;height:136px;display:block;";
    cv.setAttribute("aria-hidden", "true");
    wrap.append(cv);
    const mountGlobe = () => {
      const TG = window.ThetaGlobe;
      if (!TG || !TG.mount) return;
      const g = TG.mount(cv, {});
      g.fly(32, -98, 1.08);
      const applyLand = w => { if (w && g.land) g.land(w); };
      if (_worldJsonCache) applyLand(_worldJsonCache);
      else fetch("/static/atlas/world.json").then(r => r.json()).then(w => { _worldJsonCache = w; applyLand(w); }).catch(() => {});
      const marks = [];
      if (vantagePage && Array.isArray(vantagePage.quakes)) {
        for (const q of vantagePage.quakes.slice(0, 8)) {
          if (q.lat != null && q.lon != null) marks.push({ lat: q.lat, lon: q.lon, c: "#ffd54a", name: q.title || "Quake" });
        }
      }
      if (vantagePage && Array.isArray(vantagePage.brief)) {
        for (const b of vantagePage.brief.slice(0, 6)) {
          if (b.lat != null && b.lon != null) marks.push({ lat: b.lat, lon: b.lon, c: levelColor || "#4fd3ff", name: b.title || "Signal" });
        }
      }
      if (marks.length && g.marks) g.marks(marks);
    };
    requestAnimationFrame(mountGlobe);
    return wrap;
  }

  function mkHealthRingsSvg(pct1, pct2) {
    const s = svgEl("svg", { viewBox: "0 0 64 64", width: "124", height: "124", "aria-hidden": "true" });
    s.style.cssText = "width:124px;height:124px;display:block;flex:none;";
    const ring = (r, pct, col) => {
      const c = 2 * Math.PI * r;
      const fill = Math.max(0.08, Math.min(1, pct)) * c;
      s.append(
        svgEl("circle", { cx: 32, cy: 32, r, fill: "none", stroke: "rgba(255,255,255,.10)", "stroke-width": 5 }),
        svgEl("circle", { cx: 32, cy: 32, r, fill: "none", stroke: col, "stroke-width": 5, "stroke-dasharray": `${fill.toFixed(1)} ${c.toFixed(1)}`, "stroke-linecap": "round", transform: "rotate(-90 32 32)" })
      );
    };
    ring(25, pct1, "#ff375f");
    ring(17.5, pct2, "#34c759");
    ring(10, Math.min(1, (pct1 + pct2) / 2), "#4fd3ff");
    return s;
  }

  // Real user spending chart from /api/habits {spending: {connected, months, top}}
  function mkRealSpendSvg(spendObj) {
    const months = (spendObj && Array.isArray(spendObj.months) ? spendObj.months : []).slice(0, 6).reverse();
    const s = svgEl("svg", { viewBox: "0 0 84 64", width: "136", height: "108", "aria-hidden": "true" });
    s.style.cssText = "width:136px;height:108px;display:block;flex:none;";
    if (!months.length) {
      // Honest empty-state baseline bars when no bank/spending data is connected yet
      [12, 18, 14, 22, 16, 20].forEach((h, i) => {
        s.append(svgEl("rect", { x: 6 + i * 12.5, y: 52 - h, width: 8, height: h, rx: 3, fill: "rgba(255,255,255,.12)" }));
      });
      return s;
    }
    const vals = months.map(m => Number(m.total || 0));
    const mx = Math.max(1, ...vals);
    const barW = Math.min(11, Math.floor(68 / Math.max(1, vals.length)) - 3);
    const step = 72 / Math.max(1, vals.length);
    months.forEach((m, i) => {
      const v = Number(m.total || 0);
      const h = Math.max(6, Math.round((v / mx) * 42));
      const x = 6 + i * step;
      const isLast = i === months.length - 1;
      s.append(svgEl("rect", {
        x: x.toFixed(1), y: 48 - h, width: barW, height: h, rx: 3,
        fill: isLast ? "#4fd3ff" : "rgba(255,255,255,.28)"
      }));
      const ml = String(m.month || "").slice(5, 7);
      if (ml) {
        const txt = svgEl("text", { x: (x + barW / 2).toFixed(1), y: 60, fill: "rgba(255,255,255,.42)", "font-size": "8", "text-anchor": "middle" });
        txt.textContent = ml;
        s.append(txt);
      }
    });
    return s;
  }

  function mkMiniMatrixCanvas() {
    const cv = document.createElement("canvas");
    cv.width = 248; cv.height = 248;
    cv.style.cssText = "width:124px;height:124px;display:block;border-radius:14px;";
    cv.setAttribute("aria-hidden", "true");
    const g = cv.getContext("2d");
    if (g && window.ThetaMatrix) {
      const hue = (window.ThetaOrb && window.ThetaOrb.look && window.ThetaOrb.look.hue) || 195;
      window.ThetaMatrix.mini(g, 124, 124, 104, 2.0, { state: "idle", hue, alpha: 1 });
    } else if (g) {
      for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
        g.fillStyle = (r === 2 && c === 2) ? "#fff" : "rgba(79,211,255,.55)";
        g.beginPath(); g.arc(40 + c * 42, 40 + r * 42, (r === 2 && c === 2) ? 10 : 6, 0, Math.PI * 2); g.fill();
      }
    }
    return cv;
  }

  let _newsRollTimer = null;
  let _syncHomeModelFn = null;

  async function renderHomeWidgets(force = false) {
    if (!hwWrap) return;
    const prevTa = hwWrap.querySelector(".ds-hm-ta");
    const savedDraft = prevTa ? prevTa.value : "";
    if (!force && prevTa && document.activeElement === prevTa && savedDraft.trim()) return;
    const sendFromHome = prompt => {
      const text = String(prompt || "").trim();
      if (!text) return;
      fadeWidgetsToChat(() => {
        if (DESK.matches) goCenter("chat", { immediate: true });
        else if (T.go) T.go("chat");
        setTimeout(() => {
          const inp = $("c-text"), form = $("composer");
          if (inp && form) {
            inp.value = text;
            inp.dispatchEvent(new Event("input", { bubbles: true }));
            if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event("submit", { cancelable: true }));
          }
        }, 40);
      });
    };
    const openWidget = target => {
      fadeFromHome(() => {
        if (target === "live" || target === "approvals" || target === "agent-edit") {
          if (T.open) T.open(target);
        } else {
          goCenter(target);
        }
      });
    };
    if (T.state && !T.state.authed) return;
    try {
      const [homeData, vantagePage, vitalsData, gymData, pcData, libData, habData, botsData] = await Promise.all([
        T.api("/api/home").catch(() => null),
        T.api("/api/vantage/page").catch(() => null),
        T.api("/api/vitals?days=1").catch(() => null),
        T.api("/api/gym").catch(() => null),
        T.api("/api/desktop/status").catch(() => null),
        T.api("/api/library").catch(() => null),
        T.api("/api/habits").catch(() => null),
        T.api("/api/bots").catch(() => null),
      ]);
      if (!homeData) return;
      hwWrap.replaceChildren();
      syncWorkspaceLabels();

      const stage = el("div", "ds-hm-stage");

      // 1. Big Gemini-style 2-line greeting hero
      const hero = el("div", "ds-hm-hero");
      const rawHello = (homeData.hello || "Hello").trim();
      hero.append(
        el("h1", "ds-hm-hello", rawHello),
        el("p", "ds-hm-sub", "How can Theta help today?")
      );
      const meta = el("div", "ds-hm-meta");
      if (homeData.date) meta.append(el("span", null, homeData.date));
      if (homeData.weather && homeData.weather.temp != null) {
        const w = homeData.weather;
        const wx = el("span", "ds-hm-wx");
        const b = el("b", null, `${Math.round(w.temp)}°${w.unit || "F"}`);
        const hiLo = (w.hi != null && w.lo != null) ? ` · H ${Math.round(w.hi)}° L ${Math.round(w.lo)}°` : "";
        wx.append(b, document.createTextNode(`${w.condition || ""}${hiLo}`));
        meta.append(wx);
      }
      if (homeData.approvals && homeData.approvals > 0) {
        const apPill = el("button", "ds-hm-pill");
        apPill.type = "button";
        const d = el("span", "ds-hm-pill-dot"); d.style.background = "#ff9f0a";
        apPill.append(d, document.createTextNode(`${homeData.approvals} waiting for you`));
        apPill.addEventListener("click", () => openWidget("approvals"));
        meta.append(apPill);
      }
      if (meta.childNodes.length) hero.append(meta);
      stage.append(hero);

      // 2. All 9 curated Home widgets (6 visual Redos + 3 Keeps)
      const cards = el("div", "ds-hm-cards");
      const mkWidgetCard = (title, badgeText, badgeCls, contentNode, target, extraHeaderNode) => {
        const c = el("button", "ds-hm-card");
        c.type = "button";
        const top = el("div", "ds-hm-card-top");
        top.append(el("div", "ds-hm-card-t", title));
        const rightTop = el("div", null);
        rightTop.style.cssText = "display:inline-flex;align-items:center;gap:6px;flex:none;";
        if (extraHeaderNode) rightTop.append(extraHeaderNode);
        if (badgeText) rightTop.append(el("span", "ds-hm-card-badge" + (badgeCls ? " " + badgeCls : ""), badgeText));
        top.append(rightTop);
        c.append(top, contentNode);
        c.addEventListener("click", () => openWidget(target));
        return c;
      };

      // (1) REDO: Today (Calendar) — real 24-hour Solar Dot-Dial from calendar.js
      const evs = (homeData.today && homeData.today.events) || [];
      const rems = (homeData.today && homeData.today.reminders) || [];
      const totalToday = evs.length + rems.length;
      const todayRow = el("div", "ds-hm-vis-row");
      const dialBox = el("div", "ds-hm-vis-box"); dialBox.append(mkCalendarDialCanvas(evs));
      const todayTxt = el("div", "ds-hm-card-body");
      if (evs.length || rems.length) {
        for (const e of evs.slice(0, 3)) {
          const li = el("div", "ds-hm-card-li");
          li.append(el("span", null, e.title || "Event"), el("span", null, e.when || ""));
          todayTxt.append(li);
        }
        for (const r of rems.slice(0, Math.max(0, 3 - evs.slice(0, 3).length))) {
          const li = el("div", "ds-hm-card-li");
          li.append(el("span", null, (r.text || "Reminder").slice(0, 30)), el("span", null, r.when || ""));
          todayTxt.append(li);
        }
      } else {
        todayTxt.append(el("span", null, "Clear schedule today."));
      }
      todayRow.append(dialBox, todayTxt);
      cards.append(mkWidgetCard("Today", totalToday ? `${totalToday}` : "Clear", "", todayRow, "today"));

      // (2) REDO: Health & Gym — 130% larger concentric activity rings visual
      const ready = vitalsData && vitalsData.readiness;
      const wkDone = (gymData && Number(gymData.week || 0)) || 0;
      const wkTarget = (gymData && Number(gymData.target || 4)) || 4;
      const healthRow = el("div", "ds-hm-vis-row");
      const ringBox = el("div", "ds-hm-vis-box");
      ringBox.append(mkHealthRingsSvg(ready ? ready / 100 : 0.72, Math.min(1, wkDone / Math.max(1, wkTarget))));
      const hTxt = el("div", "ds-hm-card-body");
      const hTitle = (gymData && gymData.today) ? gymData.today : (vitalsData && vitalsData.line) ? vitalsData.line : "Apple Health & Gym";
      const hSub = (gymData && gymData.linked) ? (gymData.plan || `Week: ${wkDone}/${wkTarget} sessions`) : "Connect Apple Health or Garage Gym.";
      hTxt.append(el("strong", null, hTitle), el("span", null, hSub));
      healthRow.append(ringBox, hTxt);
      cards.append(mkWidgetCard("Health & Gym", ready ? `${ready}%` : (gymData && gymData.linked ? "Gym" : "Setup"), ready ? "ds-pill-good" : "", healthRow, "health"));

      // (3) REDO + CONDENSE ATLAS: Vantage — real ThetaGlobe + top 3 Briefing items + Atlas pill
      const vLvl = (vantagePage && vantagePage.level) || "green";
      const vColor = vLvl === "red" ? "#ff453a" : vLvl === "orange" ? "#ff9f0a" : "#34c759";
      const vCls = vLvl === "red" ? "ds-pill-bad" : vLvl === "orange" ? "ds-pill-warn" : "ds-pill-good";
      const atlasPill = el("span", "ds-hm-atlas-btn", "Atlas ↗");
      atlasPill.setAttribute("role", "button");
      atlasPill.addEventListener("click", ev => { ev.stopPropagation(); openWidget("atlas"); });
      const vWrap = el("div", null);
      vWrap.style.cssText = "display:flex;flex-direction:column;gap:8px;flex:1;min-width:0;";
      const vTopRow = el("div", "ds-hm-vis-row");
      const gBox = el("div", "ds-hm-vis-box"); gBox.append(mkVantageGlobeCanvas(vantagePage, vColor));
      const vSum = el("div", "ds-hm-card-body");
      const briefItems = (vantagePage && Array.isArray(vantagePage.brief) ? vantagePage.brief : []).slice(0, 3);
      if (briefItems.length) {
        for (const bi of briefItems) {
          vSum.append(el("span", null, "• " + String(bi.title || bi.detail || bi.kind || "Update").slice(0, 44)));
        }
      } else {
        vSum.append(
          el("strong", null, vLvl === "red" ? "High alert active" : vLvl === "orange" ? "Elevated watch" : "All clear near you"),
          el("span", null, "No major briefing changes right now.")
        );
      }
      vTopRow.append(gBox, vSum);
      vWrap.append(vTopRow);
      cards.append(mkWidgetCard("Vantage", vantagePage && vantagePage.configured ? `● ${vLvl.toUpperCase()}` : "● GREEN", vCls, vWrap, "vantage", atlasPill));

      // (4) REDO: Spending & Travel — real user spending chart from /api/habits
      const habRow = el("div", "ds-hm-vis-row");
      const spendObj = (habData && habData.spending) || {};
      const monthsArr = Array.isArray(spendObj.months) ? spendObj.months : [];
      const curM = monthsArr[0] || null;
      const barBox = el("div", "ds-hm-vis-box");
      barBox.append(mkRealSpendSvg(spendObj));
      const habTxt = el("div", "ds-hm-card-body");
      if (curM && curM.total != null) {
        const topCats = Object.entries(curM.cats || {}).slice(0, 2).map(([k, v]) => `${k} $${Math.round(v)}`).join(" · ");
        habTxt.append(
          el("strong", null, `$${Number(curM.total).toLocaleString(undefined, { maximumFractionDigits: 0 })} this month`),
          el("span", null, topCats || `${monthsArr.length} months tracked`)
        );
      } else {
        habTxt.append(
          el("strong", null, spendObj.connected ? "$0 this month" : "Connect Bank"),
          el("span", null, "Link your bank in Apps to visualize real monthly spend & trips.")
        );
      }
      habRow.append(barBox, habTxt);
      cards.append(mkWidgetCard("Spending & Travel", curM ? curM.month : (spendObj.connected ? "Live" : "Setup"), curM ? "ds-pill-good" : "", habRow, "money"));

      // (5) REDO: Library & Lookup — poster of currently watching, else blank poster
      const libItems = (libData && Array.isArray(libData.items) ? libData.items : []);
      const watching = libItems.find(x => /^(watching|reading|playing|in[ _-]?progress)$/i.test(String(x.status || ""))) || null;
      const libRow = el("div", "ds-hm-vis-row");
      const poster = el("div", "ds-hm-poster");
      if (watching && (watching.poster || watching.image)) {
        const img = document.createElement("img");
        img.src = watching.poster || watching.image;
        img.alt = watching.title || "Poster";
        img.onerror = () => { poster.replaceChildren(document.createTextNode("Nothing Being Watched Currently")); };
        poster.append(img);
      } else {
        poster.append(document.createTextNode("Nothing Being Watched Currently"));
      }
      const libTxt = el("div", "ds-hm-card-body");
      if (watching) {
        libTxt.append(
          el("strong", null, watching.title || "Currently watching"),
          el("span", null, `${watching.kind || "Media"} · ${watching.progress || watching.status || "Watching"}`)
        );
      } else {
        libTxt.append(
          el("strong", null, "Nothing Being Watched Currently"),
          el("span", null, libItems.length ? `${libItems.length} saved in your Library.` : "Movies, TV, anime, books & games.")
        );
      }
      libRow.append(poster, libTxt);
      cards.append(mkWidgetCard("Library", watching ? "Watching" : `${libItems.length}`, "", libRow, "library"));

      // (6) REDO: Custom Agents — with live mini Quiet Matrix canvas
      const botsArr = Array.isArray(botsData) ? botsData : ((botsData && (botsData.bots || botsData.agents)) || []);
      const agRow = el("div", "ds-hm-vis-row");
      const matBox = el("div", "ds-hm-vis-box"); matBox.append(mkMiniMatrixCanvas());
      const agTxt = el("div", "ds-hm-card-body");
      agTxt.append(
        el("strong", null, botsArr.length > 1 ? `Theta + ${botsArr.length - 1} agents` : "Theta Matrix"),
        el("span", null, "Customize personas, models & scoped tool permissions.")
      );
      agRow.append(matBox, agTxt);
      cards.append(mkWidgetCard("Custom Agents", `${Math.max(1, botsArr.length)}`, "", agRow, "agent-edit"));

      // (7) KEEP: Workers, Routines & Calls
      const wkBody = el("div", "ds-hm-card-body");
      wkBody.append(
        el("strong", null, "Background Runner"),
        el("span", null, "Scheduled routines, autonomous loops & phone call history.")
      );
      cards.append(mkWidgetCard("Workers & Calls", "Active", "ds-pill-good", wkBody, "workers"));

      // (8) KEEP: Shop & Found For You
      const found = homeData.found || [];
      const shBody = el("div", "ds-hm-card-body");
      if (found.length) {
        shBody.append(el("strong", null, found[0].title || "Saved find"), el("span", null, found[0].summary || found[0].price || "Tap to view saved finds & cart."));
      } else {
        shBody.append(el("strong", null, "Storefront & Saved Finds"), el("span", null, "Shopping list, cart & deals Theta finds for you."));
      }
      cards.append(mkWidgetCard("Shop & Found", found.length ? `${found.length} saved` : "Shop", "", shBody, "shop"));

      // (9) KEEP + ROLLING STORIES: Top Stories (News) — rolling story titles & images
      if (_newsRollTimer) { clearInterval(_newsRollTimer); _newsRollTimer = null; }
      const news = (homeData.news || []).slice(0, 8);
      let newsIdx = 0, newsPaused = false;
      const nwWrap = el("div", null);
      nwWrap.style.cssText = "display:flex;flex-direction:column;justify-content:space-between;gap:8px;flex:1;min-width:0;";
      const nwRoll = el("div", "ds-hm-news-roll");
      const nwDots = el("div", "ds-hm-news-dots");
      const paintStory = () => {
        nwRoll.replaceChildren();
        nwDots.replaceChildren();
        if (!news.length) {
          nwRoll.append(el("div", "ds-hm-card-body", "Today's tagged headlines & Modular Pane reader."));
          return;
        }
        const st = news[newsIdx % news.length];
        const thumb = el("div", "ds-hm-news-thumb");
        if (st.image) {
          const im = document.createElement("img");
          im.src = st.image; im.alt = ""; im.loading = "lazy";
          im.onerror = () => thumb.replaceChildren(document.createTextNode((st.source || "NEWS").slice(0, 6)));
          thumb.append(im);
        } else {
          thumb.append(document.createTextNode((st.source || "NEWS").slice(0, 6)));
        }
        const txt = el("div", "ds-hm-card-body");
        txt.append(
          el("strong", null, String(st.title || "Top Story").slice(0, 74)),
          el("span", null, [st.source || "News", st.tag || st.category].filter(Boolean).join(" · "))
        );
        nwRoll.append(thumb, txt);
        for (let i = 0; i < Math.min(6, news.length); i++) {
          nwDots.append(el("span", i === (newsIdx % Math.min(6, news.length)) ? "on" : ""));
        }
      };
      paintStory();
      nwWrap.append(nwRoll, nwDots);
      const stepNews = () => {
        if (news.length <= 1 || !nwRoll.isConnected) return;
        nwRoll.classList.add("fading");
        setTimeout(() => {
          newsIdx = (newsIdx + 1) % news.length;
          paintStory();
          nwRoll.classList.remove("fading");
          nwRoll.classList.add("entering");
          requestAnimationFrame(() => {
            requestAnimationFrame(() => nwRoll.classList.remove("entering"));
          });
        }, 240);
      };
      const nextNewsBtn = news.length > 1 ? el("span", "ds-hm-atlas-btn", "Next ›") : null;
      if (nextNewsBtn) {
        nextNewsBtn.setAttribute("role", "button");
        nextNewsBtn.addEventListener("click", ev => { ev.stopPropagation(); stepNews(); });
      }
      const nwCard = mkWidgetCard("Top Stories", news.length ? `${news.length}` : "News", "", nwWrap, "home", nextNewsBtn);
      nwCard.addEventListener("mouseenter", () => { newsPaused = true; });
      nwCard.addEventListener("mouseleave", () => { newsPaused = false; });
      nwCard.addEventListener("click", ev => {
        ev.stopPropagation();
        const curSt = news.length ? news[newsIdx % news.length] : null;
        if (curSt && curSt.url && DESK.matches && T.openModular) {
          T.openModular({ url: curSt.url });
        } else {
          sendFromHome(curSt ? `Summarize this story: "${curSt.title}"` : "Give me a quick brief of today's top stories.");
        }
      }, true);
      if (news.length > 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        _newsRollTimer = setInterval(() => {
          if (!newsPaused) stepNews();
        }, 3500);
      }
      cards.append(nwCard);

      stage.append(cards);
      hwWrap.append(stage);

      // 3. Bottom centered nested composer shell (matches Chat's composer at Home width)
      const dock = el("div", "ds-hm-dock");
      const shell = el("div", "ds-hm-comp-shell");

      const spBar = el("div", "ds-hm-space-bar");
      const spBtn = el("button", "ds-hm-space-btn");
      spBtn.type = "button";
      const spLbl = el("span", null, activeWsName || "No Workspace");
      spLbl.id = "ds-hm-space-lbl";
      spBtn.append(spLbl, document.createTextNode(" ⌄"));
      spBtn.addEventListener("click", e => { e.stopPropagation(); openWorkspacePicker(spBtn); });
      spBar.append(spBtn);

      const form = el("form", "ds-hm-comp");
      const ta = el("textarea", "ds-hm-ta");
      ta.rows = 1;
      ta.placeholder = "Ask Theta";
      ta.setAttribute("aria-label", "Ask Theta");
      if (savedDraft) ta.value = savedDraft;
      ta.addEventListener("input", () => {
        ta.style.height = "auto";
        ta.style.height = Math.min(160, ta.scrollHeight) + "px";
      });
      ta.addEventListener("keydown", e => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit", { cancelable: true }));
        }
      });

      const tbar = el("div", "ds-hm-tbar");
      const left = el("div", "ds-hm-left");
      const plusBtn = el("button", "ds-hm-ibtn");
      plusBtn.type = "button";
      plusBtn.setAttribute("aria-label", "Attach a photo or file");
      plusBtn.append(mkIcon(["M12 5v14", "M5 12h14"]));
      plusBtn.addEventListener("click", () => {
        fadeWidgetsToChat(() => {
          if (DESK.matches) goCenter("chat", { immediate: true });
          else if (T.go) T.go("chat");
          setTimeout(() => { const a = $("c-add"); if (a) a.click(); }, 60);
        });
      });

      const mtBtn = el("button", "ds-hm-mt");
      mtBtn.type = "button";
      mtBtn.setAttribute("aria-label", "Switch model and thinking effort");
      const syncHomeModel = () => {
        mtBtn.replaceChildren();
        const srcIco = $("c-mt-ico");
        if (srcIco && srcIco.firstChild) {
          const icWrap = el("span", null);
          icWrap.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;line-height:0;";
          icWrap.append(srcIco.firstChild.cloneNode(true));
          mtBtn.append(icWrap);
        }
        const mTxt = ($("c-mt-mod") && $("c-mt-mod").textContent) || "Auto";
        const eTxt = ($("c-mt-eff") && $("c-mt-eff").textContent) || "Auto";
        mtBtn.append(el("span", null, mTxt), el("span", "ds-hm-mt-eff", eTxt + " ⌃"));
      };
      syncHomeModel();
      _syncHomeModelFn = syncHomeModel;
      mtBtn.addEventListener("click", e => {
        e.stopPropagation();
        const realMt = $("c-model-think");
        if (realMt) {
          realMt.click();
          setTimeout(() => {
            const pop = document.querySelector(".ms-pop:not([hidden])");
            if (pop) {
              const r = mtBtn.getBoundingClientRect();
              pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 292)) + "px";
              pop.style.bottom = Math.max(12, window.innerHeight - r.top + 8) + "px";
            }
          }, 20);
        }
      });
      left.append(plusBtn, mtBtn);

      const right = el("div", "ds-hm-right");
      const voiceBtn = el("button", "ds-hm-ibtn");
      voiceBtn.type = "button";
      voiceBtn.setAttribute("aria-label", "Dictate");
      voiceBtn.append(mkIcon(["M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z", "M5 11a7 7 0 0 0 14 0", "M12 18v3"]));
      voiceBtn.addEventListener("click", () => {
        fadeWidgetsToChat(() => {
          if (DESK.matches) goCenter("chat", { immediate: true });
          else if (T.go) T.go("chat");
          setTimeout(() => { const m = $("c-mic"); if (m) m.click(); }, 60);
        });
      });

      const sendBtn = el("button", "ds-hm-send");
      sendBtn.type = "submit";
      sendBtn.setAttribute("aria-label", "Send to Theta");
      sendBtn.append(mkIcon(["M5 12h14", "M13 6l6 6-6 6"]));
      right.append(voiceBtn, sendBtn);

      tbar.append(left, right);
      form.append(ta, tbar);
      form.addEventListener("submit", e => {
        e.preventDefault();
        const val = ta.value.trim();
        if (!val) return;
        ta.value = "";
        ta.style.height = "auto";
        sendFromHome(val);
      });
      shell.append(spBar, form);

      // 4. CONDENSED PC · Brain status line directly underneath the text box
      const pcFoot = el("button", "ds-hm-pc-foot");
      pcFoot.type = "button";
      const pcDot = el("span", "ds-hm-pc-dot");
      let pcLine = "PC · Brain: Standby · Watch PC ↗";
      if (pcData && pcData.enabled) {
        const gpu = pcData.gpu || {};
        const vram = (gpu.vram_used_gb != null && gpu.vram_total_gb != null)
          ? ` · ${gpu.vram_used_gb}/${Math.round(gpu.vram_total_gb)} GB` + (gpu.temp_c != null ? ` · ${gpu.temp_c}°C` : "")
          : "";
        const loaded = (pcData.loaded_models && pcData.loaded_models[0]) || null;
        const stTxt = loaded ? loaded.name.split("/").pop() : (pcData.ollama_running ? "Ollama ready (idle)" : "PC online");
        pcLine = `PC · Brain: ${stTxt}${vram} · Watch PC ↗`;
      } else {
        pcDot.style.background = "#8e8e93";
      }
      pcFoot.append(pcDot, document.createTextNode(pcLine));
      pcFoot.addEventListener("click", () => openWidget("live"));

      dock.append(shell, pcFoot);
      hwWrap.append(dock);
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
  T.on("sync", ev => {
    // Model / thinking swaps broadcast reason="bots": update only the model label in-place without rebuilding Home or Vantage
    if (ev && (ev.reason === "bots" || ev.reason === "model")) {
      if (_syncHomeModelFn) _syncHomeModelFn();
      return;
    }
    renderHomeWidgets(false);
  });
  // Keep Home's model/effort label synced live when #c-mt-mod or #c-mt-eff changes (0 DOM rebuilds)
  const mtObs = new MutationObserver(() => { if (_syncHomeModelFn) _syncHomeModelFn(); });
  for (const id of ["c-mt-mod", "c-mt-eff", "c-mt-ico"]) {
    const n = $(id);
    if (n) mtObs.observe(n, { childList: true, characterData: true, subtree: true });
  }
  T.on("authed", () => { refreshVantageDot(); renderHomeWidgets(true); });
  setInterval(refreshVantageDot, 240000);
  setInterval(() => renderHomeWidgets(false), 300000);
})();
