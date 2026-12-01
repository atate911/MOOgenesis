// The Commonwealth — a symphony in four movements, about 45 minutes, from the best of the published score (the user: the published
// score is the best; a long piece made of its best parts, well composed, to listen to on its own).
// The pieces play as the game publishes them (its definitions, its mix, its master: rendered with ?symphonic=0), each once through its
// first form, never looped, with the timpani made clearer (no sine or bass drum doubling them, the stick's attack lifted). What is new is
// the joins: a few bars written for each seam that carry the last harmony of one piece into the key of the next on a held common tone
// (the horn, the oboe, the cellos), a wrench into the battle and a written cadence out of it, and the main theme's rise and resolution as
// the coda after the procession, so the work ends where the game begins.
//   node tools/concert/symphony.js [--only 1-title-grand,2-...] [--port 8840]   -> tools/concert/out/symphony/NN-id.wav + .json
//   python3 tools/concert/symphony-assemble.py                                 -> the four movements and the whole (WAV, MP3)
const fs = require('fs'), path = require('path');
const { serve, open } = require('../qa/lib');
const args = process.argv.slice(2), opt = {};
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true;
const OUT = path.join(__dirname, 'out', 'symphony'), SR = 48000;

// the seams, in the published palette (the game's new choir, its old men, the orchestral profile, the recorded hall)
const BASE = { orch: true, holdLow: false, tens: false, rubato: 0, hall: 'musikverein', trim: 1.0, symphonic: false, timpClean: true, timpEq: [[2800, 4, 0.9], [220, -2, 1]],
  inst: { pad: 'strings', pad2: 'cellos', bass: 'deep', lead: 'hornSolo', choir: 'choirMenNew', choir2: 'choirOoh', choir3: 'choirMenOld' }, mix: { lead: 1.6, choir: 1.4 } };
const SEAMS = {
  // the main theme's close (D) into First Light (D-flat): the horn holds F-sharp, which becomes G-flat, the subdominant of D-flat, and
  // rises to A-flat, the dominant; First Light's violas enter in the dark
  'seam:dawn': { bpm: 56, root: 'D', mode: 'major', ph: { H1: '3:8', H2: '4:8', H3: '5:4' }, sec: [
    { n: 'd', bars: 2, prog: 'I:2', cres: [0.4, 0.34], pad: { p: 'sus', n: 3, reg: [57, 72], vel: 0.42 }, pad2: { p: 'sus', n: 2, reg: [38, 50], vel: 0.4, open: true }, bass: { pat: '1---', inst: { p: 'deep', att: 1.5, rel: 2.5 }, vel: 0.55 }, lead: { ph: 'H1', vel: 0.55, shape: 0.3 }, choir: { n: 2, reg: [45, 57], vel: 0.4, soft: true } },
    { n: 'gb', bars: 2, key: 'Db', bpm: 54, prog: 'IV:2', cres: [0.34, 0.3], pad: { p: 'sus', n: 3, reg: [56, 72], vel: 0.4 }, pad2: { p: 'sus', n: 2, reg: [37, 49], vel: 0.38, open: true }, bass: { pat: '1---', inst: { p: 'deep', att: 1, rel: 2.5 }, vel: 0.5 }, lead: { ph: 'H2', vel: 0.5, shape: 0.3 }, choir: { n: 2, reg: [45, 57], vel: 0.36, soft: true } },
    { n: 'ab', bars: 1, key: 'Db', bpm: 52, prog: 'V7sus4:.5 V:.5', cres: [0.3, 0.22], pad: { p: 'sus', n: 3, reg: [56, 72], vel: 0.36 }, bass: { pat: '1---', inst: { p: 'deep', att: 0.8, rel: 2.5 }, vel: 0.45 }, lead: { ph: 'H3', vel: 0.45, shape: 0.3 } } ] },
  // the survey (D) into the commonwealth (E): the violas' pulse goes on over D and B7, the oboe holding F-sharp
  'seam:lift': { bpm: 74, root: 'E', mode: 'major', ph: { F: '2:8' }, sec: [
    { n: 'p', bars: 2, bpm: 74, bpmTo: 66, prog: 'bVII V7', cres: [0.42, 0.36], pad: { p: 'pulse', inst: 'violas', pat: 'x.x.x.x.', n: 3, reg: [55, 69], vel: 0.42 }, bass: { pat: '1---', inst: { p: 'deep', att: 0.5 }, vel: 0.5 }, lead: { ph: 'F', inst: 'oboe', vel: 0.45, shape: 0.3 } } ] },
  // the commonwealth (E) wrenched into the battle (D minor): B-flat, a tritone away, under a timpani roll and a snare roll, then the
  // dominant struck by the whole brass
  'seam:alarm': { bpm: 66, root: 'D', mode: 'minor', sec: [
    { n: 'w', bars: 2, bpm: 66, bpmTo: 96, prog: 'bVI bVI', cres: [0.45, 0.92], pad: { p: 'sus', inst: 'strTrem', n: 4, reg: [50, 74], vel: 0.6 }, pad2: { p: 'swell', inst: 'lowBrass', n: 3, reg: [38, 55], vel: 0.7 }, bass: { pat: '1---', inst: { p: 'deep', att: 0.3 }, vel: 0.7 },
      timp: { p: 'hits', vel: 0.7, roll: 2 }, drums: { snRoll: ['................', 'x.......x.......'], vel: 0.55 }, choir: { inst: 'choirMenNew', n: 3, reg: [45, 60], vel: 0.5 } },
    { n: 'h', bars: 1, bpm: 108, prog: 'V', cres: [1.0, 0.9], pad2: { p: 'stab', inst: 'brassStab', pat: 'x...............', n: 4, reg: [50, 72], vel: 0.95, gate: 0.6 }, bass: { pat: '1---', inst: 'deep', vel: 0.8 },
      timp: { kick: 'X...............', vel: 0.95 }, drums: { crashS: 'x...............', vel: 0.8 } } ] },
  // the battle's end, written (in the game it loops): the brass hammering B-flat and A, then D minor struck by everything, the tam-tam
  'seam:end': { bpm: 118, root: 'D', mode: 'minor', ph: { T: '1:8' }, sec: [
    { n: 'a', bars: 1, prog: 'bVI:.5 V:.5', cres: [1.0, 1.0], pad: { p: 'sus', inst: 'strTrem', n: 4, reg: [55, 79], vel: 0.7 }, pad2: { p: 'stab', inst: 'brassStab', pat: 'x.x.x.x.x.x.x.x.', n: 4, reg: [50, 72], vel: 0.85, gate: 0.5 }, bass: { pat: '1-1-', inst: 'deep', vel: 0.8 },
      timp: { kick: 'x.x.x.x.x.x.xxxx', vel: 0.8 }, drums: { sn: 'x.x.x.x.x.x.xxxx', vel: 0.6 }, choir: { inst: 'choirMenNew', n: 3, reg: [48, 62], vel: 0.8 } },
    { n: 'b', bars: 2, prog: 'i:2', cres: [1.05, 0.6], pad: { p: 'sus', n: 4, reg: [50, 79], vel: 0.8, rel: 3 }, pad2: { p: 'stab', inst: 'brassStab', pat: 'X...............', n: 4, reg: [50, 72], vel: 1.0, gate: 0.9 }, bass: { pat: '1-------', inst: { p: 'deep', rel: 3 }, vel: 0.9 },
      timp: { kick: ['X...............', '................'], vel: 1.0 }, drums: { tam: ['x...............', '................'], crashS: ['x...............', '................'], bd: ['X...............', '................'], vel: 0.9 },
      choir: { inst: 'choirMenNew', n: 3, reg: [48, 62], vel: 0.9, rel: 3 }, lead: { ph: 'T', inst: 'horn', vel: 0.9 } } ] },
  // the long night (B minor) into the vigil (F minor): the cellos hold F-sharp, which becomes G-flat, the Neapolitan of F minor, and fall
  // to F over the dominant; the men hum under it, and the vigil opens with the men alone
  'seam:vigil': { bpm: 50, root: 'B', mode: 'minor', ph: { C1: '5:8', C2: '2b:8', C3: '1:4' }, sec: [
    { n: 'b', bars: 2, prog: 'i:2', cres: [0.36, 0.32], pad: { p: 'sus', n: 3, reg: [50, 66], vel: 0.38 }, bass: { pat: '1---', inst: { p: 'deep', att: 1.5, rel: 2.5 }, vel: 0.5 }, lead: { ph: 'C1', inst: 'cello', vel: 0.55, shape: 0.3 }, choir: { n: 3, reg: [45, 57], vel: 0.5, soft: true }, choir3: { p: 'sus', n: 3, reg: [38, 52], vel: 0.45, tie: true } },
    { n: 'gb', bars: 2, key: 'F', mode: 'minor', bpm: 48, prog: 'bII:2', cres: [0.32, 0.3], pad: { p: 'sus', n: 3, reg: [50, 66], vel: 0.36 }, bass: { pat: '1---', inst: { p: 'deep', att: 1, rel: 2.5 }, vel: 0.48 }, lead: { ph: 'C2', inst: 'cello', vel: 0.5, shape: 0.3 }, choir: { n: 3, reg: [45, 57], vel: 0.5, soft: true }, choir3: { p: 'sus', n: 3, reg: [38, 52], vel: 0.45, tie: true } },
    { n: 'c', bars: 1, key: 'F', mode: 'minor', bpm: 46, prog: 'V7', cres: [0.3, 0.24], pad: { p: 'sus', n: 3, reg: [50, 66], vel: 0.34 }, bass: { pat: '1---', inst: { p: 'deep', att: 0.8, rel: 2.5 }, vel: 0.45 }, lead: { ph: 'C3', inst: 'cello', vel: 0.45, shape: 0.3 }, choir: { n: 3, reg: [45, 57], vel: 0.45, soft: true } } ] },
  // the embers (C-sharp minor, in three) into noon (C): the horn holds E, the minor's third, over A minor and G, and noon's brass enters on C
  'seam:noon': { bpm: 54, root: 'C#', mode: 'minor', meter: 3, ph: { E1: '3:6', E2: '3:8' }, sec: [
    { n: 'c', bars: 2, prog: 'i i', cres: [0.36, 0.34], pad: { p: 'sus', n: 3, reg: [52, 68], vel: 0.4 }, bass: { pat: '1--', inst: { p: 'deep', att: 1.2, rel: 2.5 }, vel: 0.5 }, lead: { ph: 'E1', vel: 0.5, shape: 0.3 }, choir: { n: 2, reg: [45, 57], vel: 0.38, soft: true } },
    { n: 'g', bars: 2, key: 'C', mode: 'major', meter: 4, bpm: 60, prog: 'vi V', cres: [0.34, 0.46], pad: { p: 'sus', n: 3, reg: [52, 69], vel: 0.42 }, bass: { pat: '1---', inst: { p: 'deep', att: 0.8, rel: 2 }, vel: 0.52 }, lead: { ph: 'E2', inst: 'horn', vel: 0.55, shape: 0.3 }, choir: { n: 3, reg: [45, 60], vel: 0.42, soft: true } } ] },
  // the procession (F) into the main theme's rise (D): the horn holds A over F, then the dominant of D gathers under a timpani roll, the
  // snare and the trembling strings, into the rise
  'seam:home': { bpm: 60, root: 'D', mode: 'major', ph: { A1: '5:8', A2: '5:8' }, sec: [
    { n: 'f', bars: 2, prog: 'bIII:2', cres: [0.45, 0.5], pad: { p: 'sus', n: 4, reg: [53, 72], vel: 0.45 }, pad2: { p: 'sus', n: 2, reg: [41, 53], vel: 0.4, open: true }, bass: { pat: '1---', inst: { p: 'deep', att: 0.8, rel: 2 }, vel: 0.55 }, lead: { ph: 'A1', vel: 0.55, shape: 0.3 }, choir: { n: 3, reg: [45, 60], vel: 0.45, soft: true } },
    { n: 'a', bars: 2, bpm: 60, bpmTo: 64, prog: 'V7sus4 V7', cres: [0.55, 0.95], pad: { p: 'sus', inst: 'strTrem', n: 4, reg: [55, 79], vel: 0.6 }, pad2: { p: 'swell', inst: 'lowBrass', n: 3, reg: [40, 55], vel: 0.7 }, bass: { pat: '1---', inst: { p: 'lowBrass', att: 0.1 }, vel: 0.75 },
      lead: { ph: 'A2', inst: 'horn', vel: 0.7, swell: 0.4 }, choir: { inst: 'choirMenNew', n: 3, reg: [48, 62], vel: 0.6 }, timp: { p: 'hits', vel: 0.65, roll: 2 }, drums: { snRoll: ['................', 'x.......x.......'], vel: 0.5 } } ] },
};
for (const id in SEAMS) SEAMS[id] = Object.assign(JSON.parse(JSON.stringify(BASE)), SEAMS[id]);

// the programme: [movement, title, [ { id, from?: section, to?: { sec, nth } (cut where that section begins), seam?: true, intensity? } ... ]]
const PROGRAMME = [
  [1, 'Overture: the commonwealth', [{ id: 'title:grand' }, { id: 'seam:dawn', seam: true }, { id: 'galaxy14' }]],
  [2, 'Exploration and conflict', [{ id: 'galaxy16' }, { id: 'seam:lift', seam: true }, { id: 'galaxy17' }, { id: 'seam:alarm', seam: true }, { id: 'combat3', to: { sec: 'B2', nth: 0 }, intensity: 0.75 }, { id: 'seam:end', seam: true }]],
  [3, 'The long night', [{ id: 'galaxy12' }, { id: 'seam:vigil', seam: true }, { id: 'galaxy22' }]],
  [4, 'In state', [{ id: 'galaxy21' }, { id: 'seam:noon', seam: true }, { id: 'galaxy19' }, { id: 'procession', dyn: true }, { id: 'seam:home', seam: true }, { id: 'title:grand', from: 'M' }]],
];
module.exports = { PROGRAMME, SEAMS };

if (require.main === module) (async () => {
  const PORT = +opt.port || 8840, srv = await serve(PORT), { browser, page, errors } = await open();
  await page.goto(`http://localhost:${PORT}/tools/test-audio.html?symphonic=0`);
  await page.addScriptTag({ url: `http://localhost:${PORT}/tools/lib/audio-metrics.js` });
  await page.waitForFunction(() => window.MOO && MOO.Audio && MOO.Audio.Music && window.AudioMetrics, null, { timeout: 60000 });
  await page.evaluate(async seams => { for (const id in seams) MOO.Audio.Music._define(id, seams[id]); await MOO.Audio.Samples.preload(); }, SEAMS);
  fs.mkdirSync(OUT, { recursive: true });
  const only = opt.only ? String(opt.only).split(',') : null;
  let n = 0;
  for (const [mv, , parts] of PROGRAMME) for (const part of parts) {
    const name = `${mv}-${String(++n).padStart(2, '0')}-${part.id.replace(/[^a-z0-9]+/gi, '-')}`;
    if (only && !only.includes(name)) continue;
    const r = await page.evaluate(async ([part, SR]) => {
      const M = MOO.Audio.Music, d = M._tracks[part.id]; if (!d) return { err: 'no such piece ' + part.id };
      if (d.forms && d.forms.length > 1) d.forms = [d.forms[0]];
      d.timpClean = true; d.timpEq = [[2800, 4, 0.9], [220, -2, 1]]; if (part.dyn) d.dyn = { ratio: 1.6, thresh: -20 }; d._p = null;   // the clearer timpani, everywhere
      const c = M._compile(part.id, 0);
      const at = (n, nth) => { let k = 0; for (const w of c.wraps) if (w.R.n === n && k++ === (nth || 0)) return w.t0; return null; };
      const from = part.from ? at(part.from) : 0, to = part.to ? at(part.to.sec, part.to.nth) : c.len;
      if (from === null || to === null) return { err: 'section not found' };
      const cut = !!part.to, secs = to - from + (cut ? 0.05 : 7);
      const b = await M.renderOffline(part.id, secs, { from, loop: false, sampleRate: SR, intensity: part.intensity || 0 });   // a battle's layers enter with the fight's intensity (in the game it escalates)
      if (cut) { const n = b.length, f = Math.round(0.04 * SR); for (let ch = 0; ch < b.numberOfChannels; ch++) { const x = b.getChannelData(ch); for (let k = 0; k < f; k++) x[n - f + k] *= 1 - k / f; } }
      const a = AudioMetrics.analyze(b);
      return { wav: AudioMetrics.wavBase64(b), music: to - from, lufs: a.lufs, peak: a.peakDb, desc: d.desc || '', sections: c.wraps.filter(w => w.t0 >= from - 0.01 && w.t0 < to - 0.01).map(w => ({ n: w.R.n, t: +(w.t0 - from).toFixed(3) })) };
    }, [part, SR]);
    if (r.err) { console.log(name + ': ' + r.err); process.exitCode = 1; continue; }
    fs.writeFileSync(path.join(OUT, name + '.wav'), Buffer.from(r.wav, 'base64')); delete r.wav;
    fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify(Object.assign({ id: part.id, movement: mv, seam: !!part.seam, cut: !!part.to }, r)));
    console.log(`${name}: ${r.music.toFixed(1)} s of music, ${r.lufs.toFixed(1)} LUFS, peak ${r.peak.toFixed(1)} dB`);
  }
  if (errors.some(e => /pageerror/.test(e))) { console.log('page errors:\n  ' + errors.filter(e => /pageerror/.test(e)).join('\n  ')); process.exitCode = 1; }
  await browser.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });
