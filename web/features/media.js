/* media: shows the images Theta sends (generated ones and browser screenshots, server/media.py) in its replies, and
 * lets you keep them. Uses window.Theta (app.js).
 * The tool's output tells the model to put [image:<id>] in its reply; this finds that marker in the rendered text,
 * replaces it with <img src="/api/media/<id>.png"> and hides the marker. In the chat a tall image (a long screenshot)
 * shows only its top, faded; tapping any image Theta sent (these, and photos in gallery cards) opens it full screen,
 * scrollable, with Save: the share sheet with the file (on iPhone, "Save Image" puts it in Photos), or a download
 * where sharing files isn't there. Long-press works on them again (chat bubbles turn the iOS callout off).
 * DOM nodes only, never innerHTML. */
(() => {
  "use strict";
  const T = window.Theta;
  if (!T) return;
  const MARK = /\[image:([0-9a-f]{32})\]/g;

  const style = document.createElement("style");
  style.textContent = `
.media-img { display: block; max-width: 100%; width: 320px; height: auto; max-height: 420px; object-fit: cover; object-position: top;
  border-radius: var(--r-l); margin: 8px 0; background: var(--sunk); cursor: zoom-in; }
.media-wrap { position: relative; display: block; width: 320px; max-width: 100%; margin: 8px 0; }
.media-wrap .media-img { margin: 0; }
.media-wrap.tall::after { content: "Tap to see all"; position: absolute; left: 0; right: 0; bottom: 0; height: 64px; display: flex;
  align-items: flex-end; justify-content: center; padding-bottom: 10px; border-radius: 0 0 var(--r-l) var(--r-l); pointer-events: none;
  background: linear-gradient(transparent, rgba(0,0,0,.75)); color: #fff; font-size: var(--fs-sm); font-weight: 600; }
.msg .media-img, .msg .cards-grid img, .media-view img { -webkit-touch-callout: default; -webkit-user-select: auto; user-select: auto; }
.cards-grid img { cursor: zoom-in; }
.media-view { position: fixed; inset: 0; z-index: 60; background: #000; display: flex; flex-direction: column; }
.media-view[hidden] { display: none; }
.media-bar { display: flex; justify-content: space-between; align-items: center; gap: 12px;
  padding: calc(var(--sat) + 10px) calc(var(--sar) + 14px) 10px calc(var(--sal) + 14px); }
.media-bar button { min-height: 44px; padding: 0 18px; border-radius: var(--r-pill); border: 1px solid rgba(255,255,255,.14);
  background: rgba(44,44,48,.6); color: #fff; font: inherit; font-weight: 600; }
.media-bar button.save { background: var(--accent); border-color: var(--accent); color: #062430; }
.media-scroll { flex: 1; overflow: auto; -webkit-overflow-scrolling: touch; touch-action: pan-x pan-y pinch-zoom;
  padding: 0 calc(var(--sar)) calc(var(--sab) + 12px) calc(var(--sal)); display: flex; align-items: flex-start; justify-content: center; }
.media-scroll img { display: block; width: 100%; max-width: 900px; height: auto; margin: auto 0; }
.media-note { color: var(--muted); font-size: var(--fs-sm); text-align: center; min-height: 1.2em; padding: 0 16px 6px; }
.media-img.broken { min-height: 48px; }
.media-gone { color: var(--muted); font-size: var(--fs-sm); }
`;
  document.head.append(style);

  function image(id) {
    const wrap = document.createElement("span"); wrap.className = "media-wrap";
    const img = document.createElement("img");
    img.className = "media-img"; img.alt = "Image from Theta"; img.loading = "lazy"; img.decoding = "async";
    img.src = "/api/media/" + id + ".png";
    img.addEventListener("load", () => { if (img.naturalHeight > img.naturalWidth * 1.4) wrap.classList.add("tall"); }, {once: true});
    img.addEventListener("error", () => {
      const s = document.createElement("span"); s.className = "media-gone";
      s.textContent = T.state.demo ? "(an image would show here)" : "(the image isn't available)";
      wrap.replaceWith(s);
    }, {once: true});
    wrap.append(img);
    return wrap;
  }

  // ---- full screen, with Save
  let view = null, shown = null;
  function build() {
    view = document.createElement("div"); view.className = "media-view"; view.hidden = true;
    view.setAttribute("role", "dialog"); view.setAttribute("aria-modal", "true"); view.setAttribute("aria-label", "Image");
    const bar = document.createElement("div"); bar.className = "media-bar";
    const close = document.createElement("button"); close.type = "button"; close.textContent = "Done";
    const save = document.createElement("button"); save.type = "button"; save.className = "save"; save.textContent = "Save";
    bar.append(close, save);
    const scroll = document.createElement("div"); scroll.className = "media-scroll";
    const img = document.createElement("img"); img.alt = "";
    scroll.append(img);
    const note = document.createElement("div"); note.className = "media-note"; note.setAttribute("aria-live", "polite");
    view.append(bar, note, scroll);
    document.body.append(view);
    close.addEventListener("click", hide);
    save.addEventListener("click", () => keep(note));
    addEventListener("keydown", e => { if (e.key === "Escape" && !view.hidden) hide(); });
    view.img = img; view.save = save; view.close = close; view.note = note;
  }
  function open(src, alt) {
    if (!view) build();
    shown = src; view.img.src = src; view.img.alt = alt || "Image from Theta"; view.note.textContent = "";
    view.hidden = false; view.close.focus({preventScroll: true});
    try { if (window.ThetaHaptics) window.ThetaHaptics.haptic("light"); } catch (e) { /* optional */ }
  }
  function hide() { if (view) { view.hidden = true; view.img.removeAttribute("src"); shown = null; } }
  function fileName(src, type) {
    const id = (String(src).match(/([0-9a-f]{8})[0-9a-f]*\.png/) || [, ""])[1] || String(Date.now());
    const ext = /jpe?g/.test(type) ? "jpg" : /webp/.test(type) ? "webp" : /gif/.test(type) ? "gif" : "png";
    return `theta-${id}.${ext}`;
  }
  async function keep(note) {
    const src = shown; if (!src) return;
    note.textContent = "";
    try {
      const blob = await (await fetch(src, {credentials: "same-origin"})).blob();
      const file = new File([blob], fileName(src, blob.type), {type: blob.type || "image/png"});
      if (navigator.canShare && navigator.canShare({files: [file]})) {
        await navigator.share({files: [file]});  // iPhone: "Save Image" puts it in Photos
        return;
      }
      const a = document.createElement("a");  // no file sharing here: download it instead
      a.href = /^\/api\/media\//.test(src) ? src + (src.includes("?") ? "&" : "?") + "dl=1" : URL.createObjectURL(blob);
      a.download = file.name; document.body.append(a); a.click(); a.remove();
      note.textContent = "Saved to your downloads.";
    } catch (e) {
      if (e && e.name === "AbortError") return;  // they closed the share sheet
      note.textContent = "Couldn't save it here. Press and hold the picture instead.";
    }
  }
  // any image Theta sent: the markers' images and the photos in gallery cards (capture: before a card's link opens)
  document.addEventListener("click", e => {
    const img = e.target.closest && e.target.closest(".media-img, .cards-grid img");
    if (!img || !img.currentSrc && !img.src) return;
    e.preventDefault(); e.stopPropagation();
    open(img.currentSrc || img.src, img.alt);
  }, true);

  // split each text node that holds a marker into: text before, the image, text after
  function swap(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const hits = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\[image:[0-9a-f]{32}\]/.test(n.nodeValue)) hits.push(n);
    for (const node of hits) {
      const text = node.nodeValue, frag = document.createDocumentFragment();
      let last = 0;
      for (const m of text.matchAll(MARK)) {
        const before = text.slice(last, m.index);
        if (before.trim()) frag.append(document.createTextNode(before));
        frag.append(image(m[1]));
        last = m.index + m[0].length;
      }
      const after = text.slice(last);
      if (after.trim()) frag.append(document.createTextNode(after));
      node.replaceWith(frag);
    }
    return hits.length;
  }

  T.decorate((m, row, bubble) => {
    if (!m || m.role !== "assistant" || !bubble || !/\[image:[0-9a-f]{32}\]/.test(m.text || "")) return;
    swap(bubble);
  });
})();
