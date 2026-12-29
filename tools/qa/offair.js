// The hidden GNN magazine (js/ui/offair.js): both ways in, keys, photo viewer, closing; every photo loads; a shot of every page to OUT.
//   node tools/qa/offair.js [desktop|laptop|phone|landscape]
const { serve, open, sleep } = require('./lib');
(async () => {
  const kind = process.argv[2] || 'desktop', OUT = process.env.OUT || '/tmp', PORT = +process.env.PORT || 8831 + ['desktop', 'laptop', 'phone', 'landscape'].indexOf(kind);
  const srv = await serve(PORT), isPhone = kind === 'phone' || kind === 'landscape';
  const { browser, page, errors } = await open(isPhone ? { phone: kind === 'phone' ? true : 'landscape' } : { viewport: kind === 'laptop' ? { width: 1280, height: 720 } : { width: 1600, height: 1000 } });
  let bad = 0; const ok = (n, v) => { if (!v) bad++; console.log((v ? 'ok   ' : 'FAIL ') + n); };
  const isOpen = () => page.evaluate(() => !!document.querySelector('.oa')), no = () => page.evaluate(() => document.querySelector('.oa-no').textContent);
  await page.goto(`http://localhost:${PORT}/index.html?dev=1&screen=galaxy&race=human&size=small&opp=2&seed=abc&turns=5`);
  await page.waitForFunction(() => window.MOO && MOO.UI && MOO.UI.offAir && MOO.UI.Screens.current && MOO.UI.Screens.current.id === 'galaxy', null, { timeout: 40000 });
  if (!isPhone) {                                                          // way in 1: the globe, on air
    await page.evaluate(() => { window._p = MOO.UI.GNN.show({ type: 'gnn', year: 2400, turn: 50, items: [{ cat: 'flavor', headline: 'A test bulletin', graphic: 'ticker', importance: 0 }] }); });
    await sleep(1200); await page.evaluate(() => MOO.UI.GNN._jump(1, true)); await sleep(300);
    const b = await page.locator('.gnn-lt-logo').boundingBox(), idx = await page.evaluate(() => MOO.UI.GNN._state().idx);
    const tap = async n => { for (let i = 0; i < n; i++) { await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await sleep(80); } };
    await tap(4); ok('four taps do nothing', !(await isOpen())); await sleep(900);
    await tap(5); ok('five taps open it', await isOpen());
    ok('broadcast held, same story', await page.evaluate(i => { const s = MOO.UI.GNN._state(); return s && s.paused && s.idx === i; }, idx));
    await page.keyboard.press('Escape'); await sleep(200);
    ok('Esc closes only the magazine; broadcast resumes', !(await isOpen()) && await page.evaluate(() => { const s = MOO.UI.GNN._state(); return s && !s.paused; }));
    await page.evaluate(() => MOO.UI.GNN.skip()); await page.evaluate(() => window._p);
  }
  await page.evaluate(() => { MOO.UI.GNN.archive(MOO.Game.S); }); await sleep(300);          // way in 2: the archive's search box
  await page.locator('.gnn-arch input').fill('off ai'); await sleep(250); ok('part of the words does nothing', !(await isOpen()));
  await page.locator('.gnn-arch input').fill('Off Air'); await sleep(400); ok('the archive search opens it', await isOpen());
  await page.evaluate(() => document.fonts.ready);
  const n = await page.evaluate(() => document.querySelectorAll('.oa-p').length);
  const photos = await page.locator('.oa-p [data-photo]').count();
  ok('After hours precedes the back cover', await page.locator('.oa-after + .oa-back').count() === 1);
  ok('After hours is unlisted', await page.locator('.oa-toc [data-go="' + (n - 2) + '"]').count() === 0);
  for (let i = 0; i < n; i++) {
    await page.waitForFunction(i => { const r = document.querySelector('.oa-reel'); return Math.abs(r.scrollLeft - i * r.clientWidth) < 2 && [...document.querySelectorAll('.oa-p')[i].querySelectorAll('img')].every(m => m.complete && m.naturalWidth); }, i, { timeout: 8000 }).catch(() => ok('page ' + (i + 1) + ' reached and loaded', false));
    // Lazy images can have dimensions before their pixels are ready for the screenshot.
    await page.locator('.oa-p').nth(i).locator('img').evaluateAll(images => Promise.all(images.map(im => im.decode())));
    const over = await page.evaluate(i => { const p = document.querySelectorAll('.oa-p')[i]; return [p.scrollHeight - p.clientHeight, p.scrollWidth - p.clientWidth]; }, i);
    console.log('page ' + (i + 1) + ' scrolls by ' + over); ok('page ' + (i + 1) + ' no sideways overflow', over[1] <= 0);
    await page.screenshot({ path: `${OUT}/oa-${kind}-${String(i + 1).padStart(2, '0')}.png`, scale: 'css' });
    if (over[0] > 4) { await page.evaluate(i => { const p = document.querySelectorAll('.oa-p')[i]; p.scrollTop = 1e5; }, i); await sleep(350); await page.screenshot({ path: `${OUT}/oa-${kind}-${String(i + 1).padStart(2, '0')}b.png`, scale: 'css' }); }
    await page.keyboard.press('ArrowRight');
  }
  ok('stops at the back cover', await no() === n + ' / ' + n);
  await page.keyboard.press('Home'); await sleep(900); ok('Home returns to the cover', await no() === '1 / ' + n);
  await page.locator('.oa-cover .oa-f').click(); await page.keyboard.press('ArrowRight'); await sleep(300);
  ok('photo viewer steps', await no() === '2 / ' + photos); await page.screenshot({ path: `${OUT}/oa-${kind}-view.png`, scale: 'css' });
  await page.keyboard.press('Escape'); ok('Esc leaves the viewer, not the magazine', await isOpen() && await no() === '1 / ' + n);
  await page.locator('.oa-x').click(); ok('close returns to the archive', !(await isOpen()) && await page.evaluate(() => !!document.querySelector('.gnn-arch') && !document.getElementById('app').inert));
  const errs = [...new Set(errors)].filter(e => !/api\/ping|fonts\.g|ERR_(TUNNEL|CERT|NAME|INTERNET|CONNECTION|PROXY)|GPU stall|GL Driver|WebGL/.test(e)); ok('no console errors', !errs.length); if (errs.length) console.log(errs);
  await browser.close(); srv.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
