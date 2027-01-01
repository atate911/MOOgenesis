// The score's standard: measure any piece (or the whole score) against the reference main theme (title:reference), the sound the user approved.
//   node tools/concert/standard.js                         every piece the game plays, the report
//   node tools/concert/standard.js galaxy9 race:human      some of them (a trailing * matches: race:*)
//   node tools/concert/standard.js --parts timp,choir,choir4,bass galaxy9     and how far each part sits under the whole, by section
//   node tools/concert/standard.js --fit 1 [ids]          balance: every part of every section against the whole (a window of each section), moved to
//                                                         where the reference has it (AIM); then --trim 1 sets each piece's level and lifts the passages that
//                                                         fall too far under it. Both write js/audio/score/standard.js's FIT table; run --fit twice, --trim last
//   options: --full 1 (a looping cue to its end; by default up to its last new section), --secs 1 (by section), --root DIR (another checkout), --out FILE.json (keep the numbers), --from FILE.json (report again without rendering), --jobs N (4), --sr 24000
// A battle cue (its layers gated by the fight) is measured in the thick of it, at intensity 0.75. Each piece is rendered whole through its own master and reported by section: level, the share of each band, and the faults: a hole (a
// passage more than 12 LU under the 12 s before it), a click, a drop-out. The limits are in SPEC; a line that misses one is marked.
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2), opt = {}, want = [];
for (let i = 0; i < args.length; i++) { const a = args[i]; if (a.startsWith('--')) opt[a.slice(2)] = args[++i]; else want.push(a); }
const SR = +opt.sr || 24000, JOBS = +opt.jobs || 4, BANDS = [[20, 60], [60, 120], [120, 250], [250, 500], [500, 2000], [2000, 8000]];
// loud: the integrated level of a piece; sub, mud: a band's share of the whole (dB), by the reference's own range with a margin
const SPEC = { lufs: [-18.5, -13.5], low: [-11, -3], mud: -4, holes: 0, clicks: 0, drops: 0 };

const db = x => 10 * Math.log10(Math.max(x, 1e-12));
function inPage() {   // in the page: render a piece, return its power in 50 ms steps, whole, K-weighted and by band, and its faults
  window.__measure = async (id, only, SR, BANDS, full) => {
    const M = MOO.Audio.Music, c = M._compile(id, 0), all = c.wraps.map(w => ({ n: w.R.n, t: w.t0, lv: [w.R.lv0, w.R.lv1] }));
    let secs = all, len = c.len; if (!full) { const seen = {}, last = all.reduce((m, q, i) => (seen[q.n] ? m : (seen[q.n] = 1, i)), 0); if (last + 1 < all.length) { secs = all.slice(0, last + 1); len = all[last + 1].t; } }   // a loop: up to the last new section
    const b = await M.renderOffline(id, len + 3, { from: 0, loop: false, plain: true, intensity: MOO.Audio.Music._tracks[id].gate ? 0.75 : 0, sampleRate: SR, only: only ? [only] : undefined });
    const L = b.getChannelData(0), R = b.getChannelData(1), n = b.length, h = Math.round(SR * 0.05), m = Math.floor(n / h);
    const bq = (t, f, q, g) => { const w = 2 * Math.PI * f / SR, c = Math.cos(w), a = Math.sin(w) / (2 * q); let B;
      if (t === 'lp') B = [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a]; else if (t === 'hp') B = [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a];
      else { const A = Math.pow(10, g / 40), s = 2 * Math.sqrt(A) * a; B = [A * ((A + 1) + (A - 1) * c + s), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - s), (A + 1) - (A - 1) * c + s, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - s]; }
      return B.map(v => v / B[3]); };
    const run = (x, fs) => { let y = x; for (const k of fs) { const o = new Float32Array(n); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < n; i++) { const v = k[0] * y[i] + k[1] * x1 + k[2] * x2 - k[4] * y1 - k[5] * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v; } y = o; } return y; };
    const pow = (l, r) => { const o = []; for (let j = 0; j < m; j++) { let e = 0; for (let i = j * h; i < (j + 1) * h; i++) e += l[i] * l[i] + r[i] * r[i]; o.push(+(e / h).toExponential(3)); } return o; };
    const out = { id, secs, len, step: 0.05, p: pow(L, R), notes: c.events.length };
    if (only) return out;
    const K = [bq('hs', 1682, 0.707, 4), bq('hp', 38, 0.5)]; out.k = pow(run(L, K), run(R, K));
    out.b = BANDS.map(([a, z]) => { const f = [bq('hp', a, 0.541), bq('hp', a, 1.307), bq('lp', Math.min(z, SR * 0.45), 0.541), bq('lp', Math.min(z, SR * 0.45), 1.307)]; return pow(run(L, f), run(R, f)); });
    // a click: the second difference of the wave far above its surroundings; a drop-out: 5 ms of silence between sound
    let pk = 0, clicks = [], drops = [], lm = 0; const win = Math.round(SR * 0.02); let acc = 0; const d2 = new Float32Array(n);
    for (let i = 2; i < n; i++) { const a = L[i] + R[i]; pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i])); d2[i] = Math.abs(a - 2 * (L[i - 1] + R[i - 1]) + L[i - 2] + R[i - 2]); }
    const ms = SR / 1000, alone = i => { let a = 0, c = 0; const r = Math.round(6 * ms), g = Math.max(3, Math.round(0.4 * ms)); for (let j = g; j < r; j++) { a = Math.max(a, d2[i - j] || 0); c = Math.max(c, d2[i + j] || 0); } return Math.max(a, c) < d2[i] * 0.12; };
    for (let i = 0; i < n; i++) { acc += d2[i] - (i >= win ? d2[i - win] : 0); const mean = acc / win; if (i > SR * 0.1 && d2[i] > 0.1 && d2[i] > 14 * mean && alone(i)) { if (!clicks.length || i / SR - clicks[clicks.length - 1] > 0.1) clicks.push(+(i / SR).toFixed(2)); } }
    const q = Math.round(SR * 0.005), e5 = []; for (let j = 0; (j + 1) * q < n; j++) { let e = 0; for (let i = j * q; i < (j + 1) * q; i++) e += L[i] * L[i] + R[i] * R[i]; e5.push(e / q); }
    for (let j = 20; j < e5.length - 620; j++) { const near = Math.min((e5[j - 4] + e5[j - 5] + e5[j - 6]) / 3, (e5[j + 4] + e5[j + 5] + e5[j + 6]) / 3); if (near > 1e-5 && e5[j] < near * 0.003) { if (!drops.length || j * 0.005 - drops[drops.length - 1] > 0.1) drops.push(+(j * 0.005).toFixed(2)); } }
    out.peak = pk; out.clicks = clicks; out.drops = drops; return out;
  };
}
const mean = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
function lufs(k, step) { const w = Math.round(0.4 / step), b = []; for (let i = 0; i + w <= k.length; i += 2) b.push(mean(k.slice(i, i + w))); const L = x => -0.691 + db(x), a = b.filter(x => L(x) > -70), r = L(mean(a)) - 10; return L(mean(a.filter(x => L(x) > r))); }
function report(R) {
  const s = R.step, N = Math.floor(R.len / s), k = R.k.slice(0, N), out = { id: R.id, lufs: lufs(k, s), peak: 20 * Math.log10(R.peak), secs: [], bad: [] };
  const tot = mean(R.p.slice(0, N)); out.band = R.b.map(b => db(mean(b.slice(0, N)) / tot)); out.low = db((mean(R.b[0].slice(0, N)) + mean(R.b[1].slice(0, N))) / tot);
  R.secs.forEach((q, i) => { const a = Math.round(q.t / s), z = Math.min(N, Math.round((i + 1 < R.secs.length ? R.secs[i + 1].t : R.len) / s)), p = mean(R.p.slice(a, z)); out.secs.push({ n: q.n, t: q.t, lv: q.lv, lufs: -0.691 + db(mean(k.slice(a, z))), band: R.b.map(b => db(mean(b.slice(a, z)) / p)) }); });
  const w = Math.round(3 / s), st = []; for (let i = 0; i + w <= N; i += 10) st.push(-0.691 + db(mean(k.slice(i, i + w)))); out.holes = [];
  for (let i = 30; i < st.length - 8; i++) { const before = st.slice(i - 30, i - 5), d = Math.max.apply(0, before) - st[i]; if (mean(before) - st[i] > 12 && (!out.holes.length || i * 0.5 - out.holes[out.holes.length - 1] > 6)) out.holes.push(+(i * 0.5).toFixed(0)); }
  const S = SPEC; if (out.lufs < S.lufs[0] || out.lufs > S.lufs[1]) out.bad.push('level'); if (out.low < S.low[0]) out.bad.push('thin low'); if (out.low > S.low[1]) out.bad.push('boomy'); if (out.band[3] > S.mud) out.bad.push('mud');
  if (out.holes.length) out.bad.push('hole@' + out.holes); if (R.clicks.length) out.bad.push('click@' + R.clicks); if (R.drops.length) out.bad.push('drop@' + R.drops); return out;
}
// where each part sits under the whole (dB): [least, most], in a section near full strength and in a quieter one; measured on the reference.
// The tune, the brass answers and the figures in the climaxes; the men and the choir a presence; the beds under the tune.
const AIM = {
  full: { lead: [-4, 0], bass: [-6, -2.5], timp: [-8, -4.5], drums: [-10, -5], choir: [-9, -4.5], choir4: [-12.5, -9], lead5: [-8, -5], lead6: [-7, -4], bell2: [-8, -4.5], arp: [-11, -6.5], arp3: [-11, -7.5], pad: [-20, -7] },
  quiet: { lead: [-5, 0], bass: [-12, -5], timp: [-16, -6], drums: [-15, -5], choir: [-13, -5], choir4: [-16, -11.5], arp: [-16, -7], arp3: [-15, -8], lead5: [-12, -6], pad: [-16, -5] },
};
// what a piece features comes nearer: the drums of a war piece, the figure of a quick one; a piece kept as written is only ever raised
const aimOf = (q, t, id) => { const a = Object.assign({}, AIM[q.lv >= 0.9 ? 'full' : 'quiet']); if (q.lv < 0.9 && (t.war || 0) >= 0.5) a.drums = [-11, -5]; if (q.lv < 0.9 && (t.energy || 0) >= 0.5) a.arp = [-11.5, -6.5]; if (id === 'procession') { a.drums = [-6, 0]; if (q.lv > 0.8) a.timp = [-6, 0]; a.lead = [-3.5, 0]; } if (VOICES[id]) { a.choir4 = [-9, -5.5]; a.bass = [-12, -5]; } return a; };   // (the procession's drums drive it: the user)
const ASIS = { procession: 1 };
const VOICES = { galaxy10: 1, 'galaxy10:war': 1, galaxy12: 1, galaxy22: 1 };   // the low men are the piece (the user, of The Long Night)
const BUS = { pad: 'pad', pad2: 'pad', pad3: 'pad', pad4: 'pad', pad5: 'pad', bass: 'bass', arp: 'arp', arp2: 'arp', arp3: 'arp', drums: 'drums', perc: 'drums', timp: 'drums', lead: 'lead', lead2: 'lead', lead3: 'lead', lead4: 'lead', lead5: 'lead', lead6: 'lead', bell: 'bell', bell2: 'bell', choir: 'choir', choir2: 'choir', choir3: 'choir', choir4: 'choir' };
const FILE = path.join(__dirname, '../../js/audio/score/standard.js');
const readFit = () => { const s = fs.readFileSync(FILE, 'utf8'); return JSON.parse(s.slice(s.indexOf('/*FIT*/') + 7, s.indexOf('/*END*/'))); };
const writeFit = F => { const s = fs.readFileSync(FILE, 'utf8'), body = '{\n' + Object.keys(F).sort().map(k => '    ' + JSON.stringify(k) + ': ' + JSON.stringify(F[k])).join(',\n') + '\n  }'; fs.writeFileSync(FILE, s.slice(0, s.indexOf('/*FIT*/') + 7) + body + s.slice(s.indexOf('/*END*/'))); };
// a piece's level from its character: the grand pieces at the reference's, the solitary ones about 2.5 dB under it
const level = t => -18 + 2.2 * (t.grandeur || 0) + 1.0 * (t.energy || 0);
async function fit(pages, ids) {
  // every part alone through the whole piece (a held note may have begun long before a section does), against the whole
  const jobs = [], got = {}, failed = {};
  for (const id of ids) { got[id] = await pages[0].page.evaluate(id => { const c = MOO.Audio.Music._compile(id, 0), seen = {}; return c.wraps.map((w, i) => ({ n: w.R.n, t: w.t0, e: i + 1 < c.wraps.length ? c.wraps[i + 1].t0 : c.len, lv: Math.max(w.R.lv0, w.R.lv1), keys: Object.keys(w.R.L), mk: w.R.raw.mixK || {}, r: {} })).filter(x => !seen[x.n] && (seen[x.n] = 1)); }, id);
    const ks = {}; for (const q of got[id]) for (const k of q.keys) if (AIM.full[k] || AIM.quiet[k]) ks[k] = 1; for (const k of [null, ...Object.keys(ks)]) jobs.push({ id, k }); }
  const total = jobs.length; let n = 0;
  await Promise.all(pages.map(async p => { while (jobs.length) { const j = jobs.shift(), Q = got[j.id]; try {
    const v = await p.page.evaluate(async ([id, k, end, W, SR]) => { const b = await MOO.Audio.Music.renderOffline(id, end, { from: 0, loop: false, plain: true, intensity: MOO.Audio.Music._tracks[id].gate ? 0.75 : 0, sampleRate: SR, onlyK: k || undefined }), L = b.getChannelData(0), R = b.getChannelData(1); const h = Math.round(SR / 10); return W.map(([a, z]) => { const o = []; for (let f = Math.round(a * 10); f < Math.round(z * 10) && (f + 1) * h <= L.length; f++) { let e = 0; for (let i = f * h; i < (f + 1) * h; i++) e += L[i] * L[i] + R[i] * R[i]; o.push(+(e / h).toPrecision(3)); } return o; }); }, [j.id, j.k, Math.max(...Q.map(q => q.e)), Q.map(q => [q.t, q.e]), 9600]); v.forEach((x, i) => { Q[i].r[j.k || 'ALL'] = x; }); }
    catch (e) { console.error(j.id, j.k, e.message.split('\n')[0]); await p.again(); if (j.tried) failed[j.id] = 1; else jobs.push({ id: j.id, k: j.k, tried: 1 }); } if (++n % 50 === 0) console.error(n + '/' + total); } }));
  for (const id in failed) { console.error('not fitted (a render failed): ' + id); ids = ids.filter(x => x !== id); }
  const tags = await pages[0].page.evaluate(ids => { const o = {}; for (const id of ids) o[id] = MOO.Audio.Music._tracks[id].tags || {}; return o; }, ids), data = {};
  for (const id of ids) data[id] = { tags: tags[id], secs: got[id] };
  if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(data));
  solve(data);
}
// The balance from the measurements: every part's power in 0.1 s steps, alone, and the whole. A part is judged by its share of the section; one that
// plays only now and then is raised no further than 3 dB over the top of its range while it sounds (averaged over the section it would read as
// missing, and be thrown forward: a stray sound). The whole moves as the parts do, so it is settled by repetition here, not by rendering again.
function solve(data) {
  const F = readFit();
  for (const id in data) for (const q of data[id].secs) { const aim = aimOf(q, data[id].tags, id), W = q.r.ALL; if (!W || !(mean(W) > 1e-10)) continue;
    const ks = Object.keys(q.r).filter(k => k !== 'ALL'), n = W.length, rest = W.map((w, i) => Math.max(w * 0.05, w - ks.reduce((a, k) => a + (q.r[k][i] || 0), 0))), g = {}, now = k => (q.mk[k] !== undefined ? q.mk[k] : q.mk[BUS[k]] !== undefined ? q.mk[BUS[k]] : 1), own = {};
    for (const k of ks) { g[k] = 1; const pk = Math.max(...q.r[k]), on = []; q.r[k].forEach((v, i) => { if (v > pk * 0.01) on.push(i); }); own[k] = { m: mean(q.r[k]), on, pm: mean(on.map(i => q.r[k][i])) }; }
    // (the parts alone add up to more than the whole, whose master evens it: c)
    const sum = () => W.map((w, i) => rest[i] + ks.reduce((a, k) => a + g[k] * g[k] * (q.r[k][i] || 0), 0)), c = mean(W) / mean(sum()), whole = () => sum().map(x => x * c), play = ks.filter(k => aim[k] && q.keys.includes(k) && own[k].m > 1e-9 && own[k].on.length > n * 0.04 && own[k].on.length >= 10);
    for (let t = 0; t < 40; t++) { const A = whole(), m = mean(A); for (const k of play) { const o = own[k], l = db(g[k] * g[k] * o.m / m), act = db(g[k] * g[k] * o.pm / mean(o.on.map(i => A[i])));
      let d = l < aim[k][0] ? Math.max(0, Math.min(aim[k][0] - l, aim[k][1] + 3 - act)) : l > aim[k][1] && q.keys.includes('lead') && !ASIS[id] ? aim[k][1] - l : 0;
      g[k] = Math.max(0.03 / now(k), Math.min(8 / now(k), 8, g[k] * Math.pow(10, d * 0.5 / 20))); }
      const b = play.reduce((a, k) => a + g[k] * g[k] * own[k].m, 0), b0 = play.reduce((a, k) => a + own[k].m, 0), z = Math.sqrt(b0 / Math.max(b, 1e-12)); for (const k of play) g[k] *= z; }   // the section keeps its strength: only the balance inside it moves
    const set = {}, buses = {}; for (const k of play) if (Math.abs(20 * Math.log10(g[k])) >= 0.7) { set[k] = now(k) * g[k]; buses[BUS[k]] = 1; }
    if (set.choir4 !== undefined && q.keys.includes('choir3')) set.choir3 = Math.min(8, now('choir3') * g.choir4);   // the root voice moves with the men above it
    for (const k of q.keys) if (buses[BUS[k]] && set[k] === undefined) set[k] = now(k);   // (a part named like its bus moves no other part)
    if (opt.secs) { const A = whole(), m = mean(A); console.log(id.padEnd(20) + q.n.padEnd(9) + play.map(k => `${k} ${db(own[k].m / mean(W)).toFixed(0)}>${db(g[k] * g[k] * own[k].m / m).toFixed(0)}`).join('  ')); }
    for (const k in set) set[k] = +set[k].toFixed(3);
    if (Object.keys(set).length) { const f = F[id] = F[id] || {}; f.sec = f.sec || {}; f.sec[q.n] = Object.assign({}, f.sec[q.n], set); } }
  writeFit(F);
}
async function trims(pages, res) {
  const F = readFit();
  for (const id in res) { const r = report(res[id]), d = await pages[0].page.evaluate(id => { const d = MOO.Audio.Music._tracks[id]; return { trim: d.trim === undefined ? 1 : d.trim, tags: d.tags || {}, std: d.std, sec: d.sec.map(s => ({ n: s.n, mk: s.mixK || {}, keys: Object.keys(s) })) }; }, id); if (d.std === false) continue;
    const f = F[id] = F[id] || {}, want = level(d.tags); let g = want - r.lufs;
    for (const q of r.secs) { const under = r.lufs - 8 - q.lufs; if (under < 1 || (f.sec && f.sec[q.n] && f.sec[q.n]._l)) continue; const k = Math.pow(10, Math.min(18, under * 0.8) / 20), s = d.sec.find(x => x.n === q.n), m = {}; for (const b of ['pad', 'bass', 'arp', 'lead', 'bell', 'choir', 'drums']) m[b] = +((s.mk[b] === undefined ? 1 : s.mk[b]) * k).toFixed(3); for (const p in s.mk) m[p] = +(s.mk[p] * k).toFixed(3); f.sec = f.sec || {}; f.sec[q.n] = m; }
    f.trim = +(d.trim * Math.pow(10, Math.max(-12, Math.min(14, g)) / 20)).toFixed(3); console.log(id.padEnd(20), 'level', r.lufs.toFixed(1), '->', want.toFixed(1), 'trim', d.trim, '->', f.trim); }
  writeFit(F);
}
module.exports = { report, lufs };
if (require.main === module) (async () => {
  if (opt.fit && opt.from) { solve(JSON.parse(fs.readFileSync(opt.from, 'utf8'))); return; }   // settle the balance again from kept measurements (after a change to AIM)
  let res;
  if (opt.from) res = JSON.parse(fs.readFileSync(opt.from, 'utf8')); else {
    const { serve, open } = require(path.join(path.resolve(opt.root || path.join(__dirname, '../..')), 'tools/qa/lib')), port = 8100 + process.pid % 800, srv = await serve(port), parts = opt.parts ? opt.parts.split(',') : []; res = {};
    const boot = async () => { const { browser, page } = await open(); await page.goto(`http://localhost:${port}/tools/test-audio.html`); await page.waitForFunction(() => window.MOO && MOO.Audio && MOO.Audio.Music); await page.evaluate(() => MOO.Audio.Samples.preload()); await page.evaluate(inPage); return { browser, page }; };
    const pages = []; for (let i = 0; i < JOBS; i++) pages.push(await boot());
    for (const p of pages) p.again = async () => { try { await p.browser.close(); } catch (e) { /* gone */ } Object.assign(p, await boot()); };
    const all = await pages[0].page.evaluate(() => Object.keys(MOO.Audio.Music._tracks).map(id => [id, !!MOO.Audio.Music._tracks[id].hidden]));
    const ids = want.length ? all.map(x => x[0]).filter(id => want.some(w => w.endsWith('*') ? id.startsWith(w.slice(0, -1)) : w === id)) : all.filter(x => !x[1] || x[0] === 'title:grand' || x[0] === 'title:reference' || /^drift\d?$|^bridge:|^galaxy\d+:war$/.test(x[0])).map(x => x[0]);
    if (opt.fit) { await fit(pages, ids.filter(id => id.indexOf('title:') !== 0)); for (const p of pages) await p.browser.close(); srv.close(); return; }
    const jobs = []; for (const id of ids) for (const k of [null, ...parts]) jobs.push([id, k]); const total = jobs.length; let done = 0;
    await Promise.all(pages.map(async p => { while (jobs.length) { const [id, k, tried] = jobs.shift();
      try { const r = await p.page.evaluate(([id, k, SR, B, F]) => __measure(id, k, SR, B, F), [id, k, SR, BANDS, opt.full === '1']); if (k) ((res[id] = res[id] || {}).parts = res[id].parts || {})[k] = r.p; else res[id] = Object.assign(res[id] || {}, r); }
      catch (e) { console.error(id, k || '', e.message.split('\n')[0]); await p.again(); if (!tried) jobs.push([id, k, 1]); }
      if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(res)); if (opt.progress) console.error(++done + '/' + total, id, k || ''); } }));
    if (opt.trim) await trims(pages, res);
    for (const p of pages) await p.browser.close(); srv.close();
  }
  const f = (x, n) => (x === undefined ? '' : x.toFixed(1)).padStart(n || 6); let bad = 0;
  console.log('piece'.padEnd(22) + '  LUFS   peak |   <60  60-120 -250   -500  -2k    -8k  <120 | faults');
  for (const id in res) { if (!res[id].k) continue; const r = report(res[id]); if (r.bad.length) bad++; console.log(id.padEnd(22) + f(r.lufs) + f(r.peak, 7) + ' |' + r.band.map(x => f(x)).join(' ') + f(r.low) + ' | ' + (r.bad.join(' ') || 'ok'));
    if (opt.secs || res[id].parts) for (let i = 0; i < r.secs.length; i++) { const q = r.secs[i], s = res[id].step, a = Math.round(q.t / s), z = Math.round((i + 1 < r.secs.length ? r.secs[i + 1].t : res[id].len) / s), P = res[id].parts || {}, w = mean(res[id].p.slice(a, z));
      console.log('   ' + q.n.padEnd(19) + f(q.lufs) + '        |' + q.band.map(x => f(x)).join(' ') + '  | ' + Object.keys(P).map(k => k + ' ' + db(mean(P[k].slice(a, z)) / w).toFixed(0)).join('  ')); } }
  console.log(Object.keys(res).length + ' pieces, ' + bad + ' off the standard');
})().catch(e => { console.error(e); process.exit(1); });
