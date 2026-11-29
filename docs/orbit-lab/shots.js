// Screenshots + numbers for one orbit-tree variant, so a grader judges what actually renders.
//   node docs/orbit-lab/shots.js docs/orbit-lab/variants/engine-room.html docs/orbit-lab/rounds/r1/shots
// Writes PNGs (desktop 1280x900, phone 390x844, three moments each, then every button in
// #lines / #load / #views if the page has them) and report.json (fps, page errors, file size).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
  const [file, out] = process.argv.slice(2);
  if (!file || !out) { console.error('usage: node shots.js <variant.html> <out-dir>'); process.exit(2); }
  fs.mkdirSync(out, { recursive: true });
  const html = '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"></head><body>' + fs.readFileSync(file, 'utf8') + '</body></html>';
  const b = await chromium.launch();
  const report = { file, bytes: fs.statSync(file).size, sizes: {} };
  for (const [name, vp] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const p = await b.newPage({ viewport: vp, deviceScaleFactor: 2 });
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.setContent(html);
    for (const t of [800, 3000, 6000]) {
      await p.waitForTimeout(t === 800 ? 800 : t - (t === 3000 ? 800 : 3000));
      await p.screenshot({ path: path.join(out, `${name}-t${t}.png`) });
    }
    for (const group of ['lines', 'load', 'views']) {
      const btns = await p.$$(`#${group} button`);
      for (const [i, btn] of btns.entries()) {
        const label = ((await btn.textContent()) || String(i)).trim().replace(/\W+/g, '-').toLowerCase();
        await btn.click();
        await p.waitForTimeout(900);
        await p.screenshot({ path: path.join(out, `${name}-${group}-${label}.png`) });
      }
    }
    const fps = await p.evaluate(() => new Promise(r => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
    report.sizes[name] = { fps, errors: errs };
    await p.close();
  }
  await b.close();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report));
})();
