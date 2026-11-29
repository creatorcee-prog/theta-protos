// Samples 52 frames per size across all three loads and checks every busy count against the drawn workers.
// usage: node docs/orbit-lab/countcheck.js <variant.html>  (needs a variant that publishes window.__orbitFrame; crew-5 does)
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const file = process.argv[2];
  const html = '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"></head><body>' + fs.readFileSync(file, 'utf8') + '</body></html>';
  const b = await chromium.launch();
  let bad = 0, frames = 0;
  for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const p = await b.newPage({ viewport: vp });
    await p.setContent(html);
    await p.waitForTimeout(600);
    const loads = await p.$$('#load button');
    for (const [li, btn] of [[1, null], [0, loads[0]], [2, loads[2]], [1, loads[1]]]) {
      if (btn) await btn.click();
      for (let i = 0; i < 13; i++) {
        await p.waitForTimeout(37 + i * 23);
        const f = await p.evaluate(() => new Promise(r => requestAnimationFrame(() => r(JSON.parse(JSON.stringify(window.__orbitFrame))))));
        frames++;
        const errs = [];
        f.drawn.forEach((ws, ai) => {
          const shown = ws.filter(x => x === 'busy').length;
          if (ws.includes('mixed')) errs.push(`agent ${ai} has a worker drawn half busy`);
          if (shown !== f.labels[ai]) errs.push(`agent ${ai}: label ${f.labels[ai]}, drawn busy ${shown} (${ws.join(',')})`);
        });
        const total = f.drawn.flat().filter(x => x === 'busy').length;
        if (total !== f.theta) errs.push(`theta: label ${f.theta}, drawn busy ${total}`);
        if (errs.length) { bad++; console.log(`${vp.width}px load ${li} t=${f.t.toFixed(2)}: ${errs.join('; ')}`); }
      }
    }
    await p.close();
  }
  await b.close();
  console.log(`${frames} frames sampled, ${bad} mismatched`);
  process.exit(bad ? 1 : 0);
})();
