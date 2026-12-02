/* dotglobe: the globe drawn in Home's dots (window.ThetaGlobe), for the Atlas now and Vantage later.
 *
 *   const g = ThetaGlobe.mount(canvas, {tip});      tip: an element for the tapped dot's tooltip (optional)
 *   g.land(points)          [[lat, lon], ...] the grey land dots
 *   g.layer(points)         [{lat, lon, c: "#rrggbb" | null, dim: bool, ref}, ...] colored dots over the land (a lens)
 *   g.lines(rings)          [[[lat, lon], ...], ...] thin outlines (state lines), shown once zoomed in
 *   g.marks(list)           [{lat, lon, c, r?, label?, you?}] marks with a halo (r: radius, default 4); `you` pulses;
 *                           a label is drawn beside a mark once zoomed in
 *   g.fly(lat, lon, zoom)   g.fit(points)   g.onPick = (mark | layer point | null) => {}
 *
 * Speed: the land, the layer and the lines are drawn into a cached picture that is redrawn only when the view moves
 * (after karpathy.ai/usaciv); the marks are drawn over it each frame. Layer dots share a few colors so the canvas
 * changes fill style a few dozen times a frame, not twenty thousand.
 * DOM nodes and a canvas only. */
(() => {
  "use strict";
  const RAD = Math.PI / 180;
  const unit = (lat, lon) => { const p = lat * RAD, l = lon * RAD, c = Math.cos(p); return [c * Math.sin(l), Math.sin(p), c * Math.cos(l)]; };
  const halos = {};
  const halo = c => { if (halos[c]) return halos[c]; const s = 48, h = document.createElement("canvas"); h.width = h.height = s; const x = h.getContext("2d");
    const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); g.addColorStop(0, c + "99"); g.addColorStop(.35, c + "33"); g.addColorStop(1, c + "00");
    x.fillStyle = g; x.fillRect(0, 0, s, s); return halos[c] = h; };

  function mount(cv, opts) {
    opts = opts || {};
    const G = {lat0: 38, lon0: -100, zoom: 1.6, onPick: null, sel: null};
    let landV = [], layerV = [], lineV = [], marks = [], hits = [], cache = null, cacheKey = "", version = 0;
    const proj = (v, R, cx, cy) => {
      const l = -G.lon0 * RAD, p = G.lat0 * RAD, cl = Math.cos(l), sl = Math.sin(l), cp = Math.cos(p), sp = Math.sin(p);
      const x1 = v[0] * cl + v[2] * sl, z1 = -v[0] * sl + v[2] * cl;
      return [cx + x1 * R, cy - (v[1] * cp - z1 * sp) * R, v[1] * sp + z1 * cp];
    };
    const api = {
      land(points) { landV = points.map(([a, b]) => unit(a, b)); version++; },
      layer(points) { layerV = points.map(p => ({v: unit(p.lat, p.lon), c: p.c, dim: p.dim, p})); version++; },
      lines(rings) { lineV = rings.map(r => r.map(([a, b]) => unit(a, b))); version++; },
      marks(list) { marks = (list || []).map(m => ({...m, v: unit(m.lat, m.lon)})); },
      fly(lat, lon, zoom, sel) {
        const a0 = G.lat0, b0 = G.lon0, z0 = G.zoom, t0 = performance.now(), db = ((lon - b0 + 540) % 360) - 180;
        if (sel !== undefined) G.sel = sel;
        (function step(t) { const k = Math.min(1, (t - t0) / 800), e = 1 - Math.pow(1 - k, 3);
          G.lat0 = a0 + (lat - a0) * e; G.lon0 = b0 + db * e; G.zoom = Math.exp(Math.log(z0) + (Math.log(zoom) - Math.log(z0)) * e);
          if (k < 1) requestAnimationFrame(step); })(t0);
      },
      fit(points, minZoom) {
        if (!points.length) return;
        const v = points.map(p => unit(p.lat, p.lon)), s = v.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0]);
        const n = Math.hypot(...s), c = s.map(x => x / n);
        const lat = Math.asin(c[1]) / RAD, lon = Math.atan2(c[0], c[2]) / RAD;
        const span = Math.max(0.9, ...v.map(u => Math.acos(Math.max(-1, Math.min(1, u[0] * c[0] + u[1] * c[1] + u[2] * c[2]))) / RAD));
        api.fly(lat, lon, Math.max(minZoom || 1, Math.min(40, 0.36 / (0.44 * Math.sin(span * RAD)))));
      },
      get view() { return {lat: G.lat0, lon: G.lon0, zoom: G.zoom}; },
      set onPick(f) { G.onPick = f; },
    };

    // drag, pinch, wheel, tap
    const ptr = new Map(); let pinch0 = 0, z0 = 1, moved = 0, last = null;
    cv.style.touchAction = "none";
    cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; last = [e.clientX, e.clientY];
      if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); z0 = G.zoom; } });
    cv.addEventListener("pointermove", e => { if (!ptr.has(e.pointerId)) return; ptr.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptr.size === 2) { const [a, b] = [...ptr.values()]; G.zoom = Math.max(1, Math.min(60, z0 * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch0)); moved = 99; return; }
      const dx = e.clientX - last[0], dy = e.clientY - last[1]; last = [e.clientX, e.clientY]; moved += Math.abs(dx) + Math.abs(dy);
      const k = 0.35 / G.zoom; G.lon0 -= dx * k; G.lat0 = Math.max(-80, Math.min(80, G.lat0 + dy * k)); });
    const up = e => { ptr.delete(e.pointerId); if (moved < 6 && e.type === "pointerup") pick(e); };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", e => { e.preventDefault(); G.zoom = Math.max(1, Math.min(60, G.zoom * Math.exp(-e.deltaY * 0.0015))); }, {passive: false});

    function pick(e) {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      let best = null, bd = 22;
      for (const h of hits) { const d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; best = h.m; } }
      if (!best && layerV.length) {   // the nearest lens dot (its county)
        const w = cv.clientWidth, hh = cv.clientHeight, R = Math.min(w, hh) * 0.44 * G.zoom; let bl = 14;
        for (const d of layerV) { const [px, py, z] = proj(d.v, R, w / 2, hh / 2); if (z <= 0) continue; const dd = Math.hypot(px - x, py - y); if (dd < bl) { bl = dd; best = {layer: d.p, x: px, y: py}; } }
      }
      G.sel = best;
      if (G.onPick) G.onPick(best && best.layer ? best.layer : best);
    }

    function drawStatic(w, h, dpr) {
      if (!cache) cache = document.createElement("canvas");
      if (cache.width !== Math.round(w * dpr) || cache.height !== Math.round(h * dpr)) { cache.width = Math.round(w * dpr); cache.height = Math.round(h * dpr); }
      const x = cache.getContext("2d"); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
      const R = Math.min(w, h) * 0.44 * G.zoom, cx = w / 2, cy = h / 2;
      const g = x.createRadialGradient(cx - R * .3, cy - R * .35, R * .1, cx, cy, R);
      g.addColorStop(0, "rgba(255,255,255,.05)"); g.addColorStop(1, "rgba(255,255,255,.015)");
      x.fillStyle = g; x.beginPath(); x.arc(cx, cy, R, 0, 7); x.fill(); x.strokeStyle = "rgba(255,255,255,.12)"; x.lineWidth = 1; x.stroke();
      const on = (px, py) => px > -4 && py > -4 && px < w + 4 && py < h + 4;
      // land: grey dots, fainter once a lens covers it
      const ds = Math.max(1.1, Math.min(2.6, 1.2 * Math.sqrt(G.zoom)));
      x.fillStyle = layerV.length ? "rgba(210,220,235,.16)" : "rgba(210,220,235,.42)";
      for (const v of landV) { const [px, py, z] = proj(v, R, cx, cy); if (z > 0.02 && on(px, py)) x.fillRect(px - ds / 2, py - ds / 2, ds, ds); }
      // the lens: dots grouped by color so the fill style changes rarely
      if (layerV.length) {
        const ls = Math.max(1.2, Math.min(7, 0.2 * RAD * R * 0.62)), round = ls > 2.6;   // 62% of the 0.2-degree spacing
        const groups = new Map();
        for (const d of layerV) { const [px, py, z] = proj(d.v, R, cx, cy); if (z <= 0 || !on(px, py)) continue;
          const key = d.c ? (d.dim ? d.c + "|d" : d.c) : "none"; let a = groups.get(key); if (!a) groups.set(key, a = []); a.push(px, py); }
        for (const [key, a] of groups) {
          const [c, dim] = key.split("|");
          x.fillStyle = c === "none" ? "rgba(255,255,255,.08)" : c; x.globalAlpha = dim ? 0.12 : 0.95;
          if (round) { x.beginPath(); for (let i = 0; i < a.length; i += 2) { x.moveTo(a[i] + ls / 2, a[i + 1]); x.arc(a[i], a[i + 1], ls / 2, 0, 7); } x.fill(); }
          else for (let i = 0; i < a.length; i += 2) x.fillRect(a[i] - ls / 2, a[i + 1] - ls / 2, ls, ls);
        }
        x.globalAlpha = 1;
      }
      if (lineV.length && G.zoom > 2) {
        x.strokeStyle = `rgba(255,255,255,${Math.min(0.3, 0.05 * G.zoom).toFixed(2)})`; x.lineWidth = 1; x.beginPath();
        for (const ring of lineV) { let pen = false; for (const v of ring) { const [px, py, z] = proj(v, R, cx, cy); if (z <= 0) { pen = false; continue; } if (pen) x.lineTo(px, py); else { x.moveTo(px, py); pen = true; } } }
        x.stroke();
      }
    }

    let lt = 0;
    function frame(t) {
      requestAnimationFrame(frame);
      if (!cv.isConnected || t - lt < 32) return; lt = t;
      const dpr = Math.min(2, devicePixelRatio || 1), w = cv.clientWidth, h = cv.clientHeight;
      if (!w || !h || cv.offsetParent === null) return;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const key = [G.lat0.toFixed(3), G.lon0.toFixed(3), G.zoom.toFixed(3), w, h, version].join();
      if (key !== cacheKey) { drawStatic(w, h, dpr); cacheKey = key; }
      const x = cv.getContext("2d"); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cv.width, cv.height); x.drawImage(cache, 0, 0);
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      const R = Math.min(w, h) * 0.44 * G.zoom, cx = w / 2, cy = h / 2;
      hits = [];
      const youM = marks.find(m => m.you);
      if (youM && G.zoom > 2) { const [yx, yy, yz] = proj(youM.v, R, cx, cy);
        if (yz > 0) for (const m of marks) { if (m.you) continue; const [px, py, z] = proj(m.v, R, cx, cy); if (z <= 0) continue;
          x.strokeStyle = m.c + "55"; x.setLineDash([3, 5]); x.beginPath(); x.moveTo(yx, yy); x.lineTo(px, py); x.stroke(); x.setLineDash([]); } }
      for (const m of marks) {
        const [px, py, z] = proj(m.v, R, cx, cy); if (z <= 0) continue;
        const r = m.you ? 4.2 : (m.r || 4), c = m.you ? "#ffffff" : m.c, hs = r * (m.r ? 5 : 6);
        x.drawImage(halo(c), px - hs / 2, py - hs / 2, hs, hs); x.fillStyle = c; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill();
        if (m.you) { const ph = (t / 1600) % 1; x.globalAlpha = 1 - ph; x.strokeStyle = c; x.lineWidth = 1.2; x.beginPath(); x.arc(px, py, r + ph * 14, 0, 7); x.stroke(); x.globalAlpha = 1; }
        if (G.zoom > 4 && m.label) { x.font = "600 12px -apple-system, system-ui, sans-serif"; x.fillStyle = "rgba(242,242,242,.92)";
          if (m.you) { x.textAlign = "right"; x.fillText(m.label, px - r - 6, py - 6); x.textAlign = "left"; } else x.fillText(m.label, px + r + 6, py + 4); }
        hits.push({x: px, y: py, m});
      }
      // the tooltip follows what was tapped
      const tip = opts.tip, s = G.sel;
      if (tip) {
        let at = null;
        if (s && !s.layer) { const hh = hits.find(q => q.m === s); if (hh) at = [hh.x, hh.y]; }
        else if (s && s.layer) { const [px, py, z] = proj(unit(s.layer.lat, s.layer.lon), R, cx, cy); if (z > 0) at = [px, py]; }
        if (at && tip.dataset.has === "1") { tip.hidden = false; tip.style.left = at[0] + "px"; tip.style.top = at[1] + "px"; tip.dataset.below = at[1] < 70 ? "1" : "0"; }
        else tip.hidden = true;
      }
    }
    requestAnimationFrame(frame);
    return api;
  }
  window.ThetaGlobe = {mount, unit};
})();
