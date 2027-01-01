// Master of Orion — Reborn · the score · the standard (loaded last)
// The sound of the reference main theme (title:reference, the one the user approved), given to every other piece, so the whole score is one
// orchestra in one room. Applied once, when a piece is first prepared for the symphonic stage (js/audio/music.js: symphonize):
//  - the room: the scoring stage of the reference, its low mids held back; the same tone;
//  - the low end: the sine an octave under the basses, and the old men as true basses (choirMenDeep: open fifths, and one voice on the
//    root), where a piece has voices or reaches full strength;
//  - registers: a held low bed (cellos, low brass, dark strings) is two voices on an open fifth, so the men, the cellos and the horns
//    do not share an octave and a half in close chords; the held strings keep above them;
//  - the climaxes (sections near full strength, the tune in the brass): moving parts, not held chords. The cellos and the trombones sing a
//    countermelody that moves where the tune holds, the violas pulse, the violins double the tune an octave up, one held bed gives way;
//  - swells: a section leans into the next instead of standing at one level;
//  - balance and level: measured against the reference by tools/concert/standard.js --fit, and kept in FIT below (the parts the standard
//    adds, the timpani, the choir, the bass), with the piece's trim.
// A piece opts out with std: false (the reference itself, the readings kept for comparison). PIECE: what one piece needs changed.
(function (M) {
  'use strict';
  const A = M.Audio, Music = A.Music, T = Music._tracks;
  if (!A.symphonic) return;
  const J = x => JSON.parse(JSON.stringify(x)), num = (v, d) => (v === undefined || v === null ? d : v);
  const ROOM = { hall: 0.2, er: 0.6, spread: 1.05, width: 0.65, hallCut: [330, -9, 0.6], deepMen: true };
  const TONE = { lo: 1.5, body: -1.5, mud: 2.5, pres: 3.4, presHz: 2500, presQ: 0.6, hi: 3.5 };
  const LOWBED = /^(cellos?|lowBrass|trombones|dark|drone|tremLo|strings|warm|airPad|horn|organ|organSoft|analog)$/, STRBED = /^(strings|warm|dark|drone|airPad|strTrem|violas)$/, BRASS = /^(horn|hornSolo|hornIowa|brass|tpts?|trombones|synth|lowBrass)$/, PLUCK = /^(moog|pulse|pulseSyn|moogSyn)$/;

  // what one piece needs beyond the standard. deep: the men's level (0: none), sub: the sine, tutti: false keeps its climaxes as written,
  // hall: the room's size, tone: over TONE, sec: patches by section
  // add: parts laid beside what is written, by section ('*' every section); asis: the arrangement untouched (the room, the tone, the low
  // end and the balance only)
  const DBL = (inst, oct, vel) => ({ ph: '@', inst, oct, vel, shape: 0.35, swell: 0.3 });
  const PIECE = {
    procession: { asis: true, sub: 0.9, deep: 0.55 },   // the published march as written: nearly perfect as it is (the user)
    // the quick cues in a drier room, so the strings' bite and the drums stay sharp
    combat1: { hall: 0.14, deep: 0.6, sub: 0.9 }, combat2: { hall: 0.14, deep: 0.6, sub: 0.9 }, combat3: { hall: 0.15, sub: 0.9 }, ground: { hall: 0.17 }, gnn: { hall: 0.14, sub: 0.8 },
    lab1: { hall: 0.14, sub: 0.7, deep: 0 }, lab2: { hall: 0.14, sub: 0.7, deep: 0 }, lab3: { hall: 0.14, sub: 0.7, deep: 0 },
    galaxy11: { sub: 0.5 }, galaxy6: { sub: 1 },   // (their bass is a deep swell already)
    // the machine races keep their machines, with the orchestra's players on the same notes
    'race:klackon': { hall: 0.14, add: { '*': { lead5: DBL('marimba', 0, 0.6), arp3: { inst: 'strOstLow', pat: '0...2...1...2...', res: 4, vel: 0.6, reg: [55, 69], gate: 0.8 } } } },
    'race:meklar': { hall: 0.14, add: { '*': { lead5: DBL('horn', -1, 0.7), arp3: { inst: 'strOstLow', pat: '0...2...1...2...', res: 4, vel: 0.6, reg: [55, 69], gate: 0.8 } } } },
  };
  // measured (tools/concert/standard.js --fit --write): { id: { trim, sec: { section: { part: gain } } } }
  const FIT = /*FIT*/{
    "combat1": {"sec":{"intro":{"arp":5},"A1":{"bass":2.157,"arp":4.63,"timp":2.471,"choir4":3.761,"drums":2.015,"lead":4.198,"choir3":3.761},"B1":{"pad":2.221,"bass":4.39,"arp":5,"timp":3.178,"choir4":4.837,"drums":3.66,"arp3":5,"lead":5,"lead5":5,"lead6":5,"bell2":5,"choir3":4.837},"A2":{"pad":2.082,"bass":3.697,"arp":5,"timp":4.231,"choir4":4.272,"drums":3.034,"arp3":5,"lead":5,"lead5":5,"lead6":5,"bell2":5,"choir3":4.272,"lead2":1},"C":{"arp":3.343,"drums":1.817,"timp":1},"B2":{"pad":2.275,"bass":4.444,"arp":5,"timp":3.243,"choir4":5,"drums":3.699,"arp3":5,"lead":5,"lead5":5,"lead6":5,"bell2":5,"choir3":5,"lead2":1},"A3":{"pad":2.099,"bass":3.899,"arp":5,"timp":2.197,"choir4":4.372,"drums":3.133,"arp3":5,"lead":5,"lead5":5,"lead6":5,"bell2":5,"choir3":4.372,"lead2":1}}},
    "galaxy14": {"sec":{"night":{"bass":0.785,"lead":3.528,"choir4":0.852,"choir3":0.852,"choir2":1},"grey":{"bass":0.443,"lead":1.43},"glow":{"bass":0.599,"lead":1.161,"arp":1.669,"choir":1.524,"lead2":1,"choir3":1,"choir4":1},"cloud":{"bass":0.753,"choir4":0.899,"timp":1.805,"choir3":0.899,"choir2":1},"rise":{"bass":2.719,"lead":3.146,"choir4":2.301,"choir":2.886,"timp":5,"arp3":5,"bell2":5,"choir3":2.301,"lead2":1.3,"lead3":1.3,"lead4":1.3,"choir2":1},"sunrise":{"bass":5,"lead":7,"choir4":5,"arp":5,"choir":4.196,"timp":5,"arp3":5,"bell2":5,"drums":5,"lead5":7,"lead6":6.044,"choir3":5,"lead2":1.4,"choir2":1},"zenith":{"bass":2.975,"lead":7,"choir4":5,"arp":5,"timp":5,"arp3":5,"bell2":5,"lead6":3.465,"choir3":5,"drums":1,"lead2":1.4,"lead3":1.4,"lead4":1.4,"choir2":1},"day":{"pad":1.318,"bass":0.566,"lead":1.641,"arp":1.453,"choir":2.199,"pad2":1,"lead2":1,"choir3":1,"choir4":1},"dusk":{"bass":0.887,"lead":1.701,"lead2":1}}}
  }/*END*/;

  const nameOf = (def, sec, k) => { const c = sec[k], v = (c && typeof c === 'object' && !Array.isArray(c) && c.inst !== undefined) ? c.inst : def.inst && def.inst[k]; return typeof v === 'string' ? v : (v && v.p) || ''; };
  const cfg = (sec, k) => { const c = sec[k]; if (c && typeof c === 'object' && !Array.isArray(c)) return c; return (sec[k] = typeof c === 'string' ? { p: c } : {}); };
  const held = (sec, k) => { const c = sec[k]; if (!c) return false; const p = typeof c === 'string' ? c : c.style || c.p || 'sus'; return p === 'sus' || p === 'swell'; };
  const bed = (def, sec, k) => (sec[k] === undefined && def.base && def.base[k] ? (sec[k] = J(def.base[k])) : sec[k]);

  function standard(def) {
    if (def.std === false || def.keepLow || def._std) return;
    def._std = true;
    const id = (def.id || '').replace(/:war$/, ''), P = Object.assign({}, PIECE[id], PIECE[def.id]), tags = def.tags || {};
    if (def.seating) def.seating = Object.assign({}, ROOM, P.hall !== undefined ? { hall: P.hall } : {});
    def.symTone = Object.assign({}, TONE, P.tone);
    if (!def.orch) { def.ensemble = num(def.ensemble, 0.4); def.behind = num(def.behind, 0.004); }   // the quick cues play together as tightly as the map's orchestra
    const S = def.sec || [], top = s => (s.cres ? Math.max(s.cres[0], s.cres[1]) : num(s.lv, 1));
    const meter = def.meter || 4, voices = S.some(s => s.choir || s.choir2 || s.choir3), dark = Math.max(num(tags.dark, 0), num(tags.grandeur, 0));
    const deep = P.deep !== undefined ? P.deep : voices ? 0.4 + 0.25 * dark : dark >= 0.7 ? 0.45 : 0;
    def.subBass = P.sub !== undefined ? P.sub : 1.2;
    S.forEach((s, i) => {
      if (P.add) for (const a of [P.add['*'], P.add[s.n]]) if (a && s.lead) for (const k in a) if (s[k] === undefined) s[k] = J(a[k]);
      for (const k of ['pad', 'pad2', 'pad3', 'bass', 'choir', 'choir2', 'choir3', 'lead', 'lead2', 'arp']) if (s[k] === true || s[k] === undefined) bed(def, s, k);
      const lv = top(s), full = !P.asis && P.tutti !== false && lv >= num(P.tutti, 0.9) && !!s.lead && BRASS.test(nameOf(def, s, 'lead'));
      if (s.subBass !== undefined) s.subBass = Math.max(s.subBass, def.subBass);
      // the swell: toward a louder section, or easing out of this one
      if (!P.asis && !s.cres && s.bars >= 4) { const nx = S[(i + 1) % S.length], up = nx && top(nx) > lv * 1.04; s.cres = up ? [lv * 0.92, Math.min(lv * 1.12, top(nx))] : full ? [lv * 0.94, lv * 1.06] : [lv * 1.02, lv * 0.95]; }
      // the beds: a low one is an open fifth of two, a high one starts above the men and the cellos
      let low = false;
      for (const k of ['pad', 'pad2', 'pad3']) {
        if (P.asis || !held(s, k)) continue;
        const nm = nameOf(def, s, k) || (k === 'pad' ? 'warm' : 'warm'), c = cfg(s, k); if (!LOWBED.test(nm) && nm !== 'violas' && nm !== 'strTrem') continue;
        const reg = c.reg || (k === 'pad' ? [50, 72] : [50, 72]); if (c.root) continue;
        if (/^(cellos?|lowBrass|trombones|tremLo)$/.test(nm) && reg[0] < 52) { if (low) { delete s[k]; continue; } c.open = true; c.n = 2; c.reg = [Math.max(43, reg[0]), Math.max(57, Math.min(reg[1], 62))]; low = true; }
        else if (reg[0] < 55 && STRBED.test(nm)) { c.reg = [voices || s.lead ? 57 : 55, Math.max(reg[1], 74)]; c.n = Math.min(num(c.n, 4), 3); }
        else if (reg[0] < 52) { c.reg = [52, Math.max(reg[1], 69)]; c.n = Math.min(num(c.n, 4), 3); }
      }
      // the men: their old bed in close chords becomes the deep men, an open fifth and one voice on the root
      if (deep && s.bass !== false && (s.choir || s.choir2 || s.choir3 || lv >= 0.8 || dark >= 0.7)) {
        const organ = s.choir3 && nameOf(def, s, 'choir3') === 'organ', v = deep * (full ? 1.25 : 1);
        if (!organ && (!s.choir3 || /^choirMen/.test(nameOf(def, s, 'choir3')))) s.choir3 = { p: 'sus', inst: 'choirMenDeep', root: true, n: 1, reg: [38, 49], vel: v * 1.1, tie: true };
        if (!s.choir4) s.choir4 = { p: 'sus', inst: 'choirMenDeep', n: 2, reg: [38, 52], open: true, vel: v, tie: true };
      }
      if (!full) return;
      // the climax (nothing at random over it: a sparkle strewn by chance read as stray notes)
      if (s.bell && typeof s.bell === 'object' && !s.bell.ph) delete s.bell;
      const has = re => ['lead2', 'lead3', 'lead4', 'lead5', 'lead6', 'bell', 'bell2'].some(k => s[k] && re.test(nameOf(def, s, k))), fast = num(s.bpm, def.bpm) > 112;
      const beds = ['pad', 'pad2'].filter(k => held(s, k) && !/^organ/.test(nameOf(def, s, k))); if (beds.length > 1) delete s[beds.find(k => STRBED.test(nameOf(def, s, k))) || beds[1]];
      else if (beds.length === 1) { const c = cfg(s, beds[0]); c.vel = num(c.vel, 1) * 0.75; c.n = Math.min(num(c.n, 4), 3); }
      const ctr = (inst, vel) => ({ ph: '@counter', inst, reg: [47, 64], vel, fwd: 1.35 });
      if (!has(/^(cellos?|vcSolo)$/)) s.lead6 = ctr('cellos', 0.85);
      if (!has(/^trombones$/) && !s.bell2) s.bell2 = ctr('trombones', 0.7);
      if (!has(/^strings$/) && !(s.lead.ph && String(s.lead.ph)[0] === '@')) s.lead5 = { ph: '@', inst: { p: 'strings', lvl: 0.32 }, oct: 1, vel: 0.7, shape: 0.4, swell: 0.3 };
      if (!s.arp3 && meter === 4) s.arp3 = { inst: 'strOstLow', pat: fast ? '0...2...1...2...' : '0.2.1.2.0.2.1.2.', res: 4, vel: 0.6, reg: [55, 69], gate: 0.8 };
    });
    const F = FIT[def.id]; if (!F) return;
    if (F.trim) def.trim = F.trim;
    for (const s of S) if (F.sec && F.sec[s.n]) s.mixK = Object.assign({}, s.mixK, F.sec[s.n]);
  }
  Music.standard = standard;

  // the procession as published (the remaster's copy of it, kept by js/audio/score/refresh.js), in the standard's room; the rewrite kept beside it
  if (T['procession:clear'] && T.procession) {
    const r = T.procession, d = J(T['procession:clear']); for (const k of ['symphonic', 'dyn', 'hidden', 'variantOf', 'id', '_p', '_sym', 'tone', 'lowBand', 'timpEq']) delete d[k];
    for (const k of ['tags', 'motif', 'motifInst', 'eraWin', 'gentle']) if (r[k] !== undefined) d[k] = J(r[k]);
    const old = J(r); delete old._p; delete old._sym; delete old.id; old.hidden = true; old.variantOf = 'procession'; old.std = false; Music._define('procession:rewrite', old); Music._define('procession', d);
  }
  // the approved main theme is the one the menu and the opening play
  for (const id of ['title:original', 'title:grand:original', 'title:reference', 'title:overture', 'title:classic', 'title:reed', 'title:cello', 'title:symphony', 'title:chamber']) if (T[id]) T[id].std = false;
  if (T['title:reference'] && T['title:grand']) {
    const g = T['title:grand'], d = J(T['title:reference']); delete d._p; delete d._sym; d.hidden = g.hidden; d.std = false; for (const k of ['tags', 'variantOf', 'accept']) if (g[k] !== undefined) d[k] = J(g[k]); delete d.id; Music._define('title:grand', d);
  }
})(window.MOO);
