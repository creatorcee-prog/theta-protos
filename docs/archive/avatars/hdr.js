/* HDR and wide color for the whole app (loaded before orb.js).
 *
 * What a web app can do on an iPhone (Safari 26 / iOS 26) and in Chrome:
 * - Wide color (Display P3): CSS colors and 2D canvases in P3. Every color here is stretched into P3, so the same
 *   hue is more vivid on a P3 screen (every iPhone since the 7). Text and backgrounds can't go brighter than white:
 *   CSS has no HDR colors in any browser yet.
 * - Real HDR (brighter than the screen's white): images, video, and WebGPU canvases set to extended tone mapping.
 *   The globes get a WebGPU glow layer laid over them whose light goes past SDR white on an HDR screen. Only when
 *   the screen reports high dynamic range and WebGPU is there; otherwise nothing is added and the globe is as before.
 * Both can be turned off on this device: Settings > General > HDR ("theta:hdr" = "off").
 *
 *   ThetaHDR.p3, ThetaHDR.hdr                 what this device does
 *   ThetaHDR.hsla(h, s, l, a)                 a color string, in P3 when it can be
 *   ThetaHDR.css(hex)                         a hex color for CSS, in P3 when it can be
 *   ThetaHDR.ctx(canvas)                      a 2D context, P3 when it can be
 *   ThetaHDR.glow(canvas) -> layer | null     the HDR light over a globe: layer.draw({cx, cy, R, hue, level, a}) in
 *                                             canvas pixels; layer.clear(); layer.destroy()
 */
(function () {
  "use strict";
  let off = false, force = false;  // "force": the glow layer without an HDR screen (tests; it looks washed out on SDR)
  try { const v = localStorage.getItem("theta:hdr"); off = v === "off"; force = v === "force"; } catch (e) {}
  const mq = q => { try { return matchMedia(q).matches; } catch (e) { return false; } };
  const canP3 = mq("(color-gamut: p3)") && typeof CSS !== "undefined" && CSS.supports("color", "color(display-p3 1 0 0)");
  const p3 = !off && canP3;
  const hdr = !off && (mq("(dynamic-range: high)") || force) && !!(navigator.gpu);
  if (p3) document.documentElement.classList.add("p3");
  if (off) document.documentElement.classList.add("hdr-off");  // photos and video shown in SDR too

  function hslRgb(h, s, l) {  // h 0-360, s and l 0-100 -> [r, g, b] 0-1
    h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(100, s)) / 100; l = Math.max(0, Math.min(100, l)) / 100;
    const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [f(0), f(8), f(4)];
  }
  const r4 = x => Math.round(x * 10000) / 10000;
  function hsla(h, s, l, a) {
    if (!p3) return `hsla(${((h % 360) + 360) % 360},${Math.max(0, Math.min(100, s))}%,${Math.max(0, Math.min(98, l))}%,${Math.max(0, Math.min(1, a))})`;
    const [r, g, b] = hslRgb(h, s, Math.min(98, l));
    return `color(display-p3 ${r4(r)} ${r4(g)} ${r4(b)} / ${r4(Math.max(0, Math.min(1, a)))})`;
  }
  function css(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!p3 || !m) return hex;
    const n = parseInt(m[1], 16);
    return `color(display-p3 ${r4((n >> 16 & 255) / 255)} ${r4((n >> 8 & 255) / 255)} ${r4((n & 255) / 255)})`;
  }
  function ctx(canvas) {
    if (p3) { try { const c = canvas.getContext("2d", {colorSpace: "display-p3"}); if (c) return c; } catch (e) {} }
    return canvas.getContext("2d");
  }

  // ---- the HDR glow layer (WebGPU, rgba16float, extended tone mapping: values above 1 are brighter than white)
  const SHADER = `
struct U { size: vec2f, c: vec2f, r: f32, level: f32, a: f32, pad: f32, col: vec4f, col2: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array(vec2f(-1, -3), vec2f(-1, 1), vec2f(3, 1));
  return vec4f(p[i], 0, 1);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = distance(pos.xy, u.c) / max(u.r, 1.0);
  // a hot core (past white on an HDR screen), a softer halo in the globe's color, both fading to nothing
  // peak about 1.2x SDR white at rest, about 2x while speaking (4x was glaring on a bright iPhone screen)
  let core = exp(-d * d * 18.0) * (0.8 + 0.5 * u.level);
  let halo = exp(-d * d * 2.2) * (0.18 + 0.35 * u.level);
  let rgb = (u.col.rgb * core * 1.6 + u.col2.rgb * halo) * u.a;
  let alpha = clamp(max(max(rgb.r, rgb.g), rgb.b), 0.0, 1.0);
  return vec4f(rgb, alpha);
}`;
  let devP = null;
  function device() {
    if (!devP) devP = (async () => {
      const ad = await navigator.gpu.requestAdapter(); if (!ad) throw new Error("no adapter");
      return ad.requestDevice();
    })().catch(() => null);
    return devP;
  }
  const lin = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  function glow(canvas) {
    if (!hdr || !canvas || !canvas.parentElement) return null;
    const cv = document.createElement("canvas");
    cv.className = "hdr-glow"; cv.setAttribute("aria-hidden", "true");
    cv.style.cssText = "position:absolute;pointer-events:none;left:0;top:0;width:0;height:0;";
    const host = canvas.parentElement;
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    canvas.after(cv);
    let gpu = null, dead = false, last = null;
    const place = () => {  // over the globe's canvas, same size
      cv.style.left = canvas.offsetLeft + "px"; cv.style.top = canvas.offsetTop + "px";
      cv.style.width = canvas.offsetWidth + "px"; cv.style.height = canvas.offsetHeight + "px";
      if (cv.width !== canvas.width || cv.height !== canvas.height) { cv.width = canvas.width; cv.height = canvas.height; }
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null; if (ro) ro.observe(canvas);
    place();
    device().then(dev => {
      if (!dev || dead) return;
      const context = cv.getContext("webgpu");
      if (!context) return;
      try {
        context.configure({device: dev, format: "rgba16float", alphaMode: "premultiplied", colorSpace: "display-p3",
                           toneMapping: {mode: "extended"}});
      } catch (e) { return; }
      const mod = dev.createShaderModule({code: SHADER});
      const pipe = dev.createRenderPipeline({layout: "auto", vertex: {module: mod, entryPoint: "vs"},
        fragment: {module: mod, entryPoint: "fs", targets: [{format: "rgba16float"}]}, primitive: {topology: "triangle-list"}});
      const buf = dev.createBuffer({size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
      const bind = dev.createBindGroup({layout: pipe.getBindGroupLayout(0), entries: [{binding: 0, resource: {buffer: buf}}]});
      gpu = {dev, context, pipe, buf, bind}; cv.dataset.ready = "1";
      if (last) layer.draw(last);
    });
    const layer = {
      el: cv,
      draw(p) {
        last = p;
        if (!gpu || dead) return;
        if (cv.width !== canvas.width || cv.height !== canvas.height) place();
        const c1 = hslRgb(p.hue, 90, 72).map(lin), c2 = hslRgb(p.hue + 20, 95, 58).map(lin);
        const data = new Float32Array([cv.width, cv.height, p.cx, p.cy, p.R, Math.max(0, Math.min(1, p.level || 0)), Math.max(0, Math.min(1, p.a == null ? 1 : p.a)), 0,
                                       c1[0], c1[1], c1[2], 1, c2[0], c2[1], c2[2], 1]);
        gpu.dev.queue.writeBuffer(gpu.buf, 0, data);
        const enc = gpu.dev.createCommandEncoder();
        const pass = enc.beginRenderPass({colorAttachments: [{view: gpu.context.getCurrentTexture().createView(), loadOp: "clear",
                                                              clearValue: {r: 0, g: 0, b: 0, a: 0}, storeOp: "store"}]});
        pass.setPipeline(gpu.pipe); pass.setBindGroup(0, gpu.bind); pass.draw(3); pass.end();
        gpu.dev.queue.submit([enc.finish()]);
      },
      clear() { if (last) layer.draw(Object.assign({}, last, {a: 0})); },
      destroy() { dead = true; if (ro) ro.disconnect(); cv.remove(); },
    };
    return layer;
  }

  window.ThetaHDR = {p3, hdr, canP3, off, hsla, css, ctx, glow, hslRgb, _shader: SHADER};  // _shader: for tests
})();
