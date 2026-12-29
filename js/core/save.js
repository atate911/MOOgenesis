// Save/load. serialize()/deserialize() are pure; slot storage uses localStorage when available.
// Game state is plain JSON (RNG state lives in S.rs), so serialisation is simply JSON.
(function (M) {
  'use strict';
  const PREFIX = 'moo.save.v1.';

  // The state schema is independent of the release number and the local slot container.
  function validate(S) {
    const check = (ok, field) => { if (!ok) throw new Error('Invalid save (' + field + ')'); };
    const uint = n => Number.isSafeInteger(n) && n >= 0;
    const array = (a, n) => Array.isArray(a) && a.length === n;
    check(S && S.v === M.SAVE_VERSION, 'unsupported save version');
    check(uint(S.turn) && S.year === S.turn + 1 && typeof S.seed === 'string', 'calendar or seed');
    check(array(S.rs, 4) && S.rs.every(n => uint(n) && n <= 0xffffffff), 'random generator');
    check(S.settings && S.settings.options && S.galaxy && Number.isFinite(S.galaxy.w) && Number.isFinite(S.galaxy.h) &&
      S.galaxy.w > 0 && S.galaxy.h > 0, 'settings');
    check(Array.isArray(S.empires) && S.empires.length >= 2 && S.empires.length <= 6, 'empires');
    const empire = i => uint(i) && i < S.empires.length;
    check(empire(S.playerId), 'player');
    check(Array.isArray(S.stars) && S.stars.length && array(S.planets, S.stars.length), 'galaxy');
    const star = i => uint(i) && i < S.stars.length;
    S.stars.forEach((st, i) => {
      const p = S.planets[i];
      check(st && st.id === i && Number.isFinite(st.x) && Number.isFinite(st.y), 'star ' + i);
      check(p && p.starId === i && (p.owner === -1 || empire(p.owner)), 'planet ' + i);
      if (p.owner >= 0) {
        check(Number.isFinite(p.pop) && Number.isFinite(p.factories) && p.acc && array(p.lock, 5), 'colony ' + i);
        // Ecology truncation can leave a total above 100 (see colony.js).
        check(array(p.sliders, 5) && p.sliders.every(n => uint(n) && n <= 100), 'spending ' + i);
      }
    });
    S.empires.forEach((e, i) => {
      check(e && e.id === i && M.Data.Races.ORDER.includes(e.race) && Number.isFinite(e.bc), 'empire ' + i);
      check(star(e.capital) || (!e.alive && e.capital === -1), 'capital');
      check(array(e.designs, 6) && array(e.vis, S.stars.length) && array(e.explored, S.stars.length), 'empire data');
      check(e.research && ['slider', 'project', 'invest', 'completed', 'list'].every(k => array(e.research[k], 6)), 'research');
      check(e.research.completed.every(Array.isArray) && e.research.list.every(Array.isArray) &&
        e.research.invest.every(Number.isFinite) && e.research.slider.every(Number.isFinite), 'research data');
    });
    check(S.diplo && S.council && S.events && Array.isArray(S.ev) && Array.isArray(S.news), 'events');
    check(Array.isArray(S.fleets) && Array.isArray(S.trans) && uint(S.nextId), 'movement');
    const ids = new Set();
    for (const f of [...S.fleets, ...S.trans]) {
      check(f && uint(f.id) && f.id < S.nextId && !ids.has(f.id) && empire(f.owner), 'fleet or transport ID');
      ids.add(f.id);
      check(star(f.from) && (star(f.to) || f.to === -1) && Number.isFinite(f.x) && Number.isFinite(f.y), 'route');
    }
    check(S.fleets.every(f => (star(f.star) || f.star === -1) && array(f.ships, 6) && f.ships.every(uint)), 'fleet');
    check(S.trans.every(t => star(t.to) && uint(t.n)), 'transport');
    return S;
  }
  function serialize(S) { return JSON.stringify(validate(S)); }
  function deserialize(text) {
    const S = JSON.parse(text);
    // An unversioned export must still satisfy every v1 invariant.
    if (S && typeof S === 'object' && S.v === undefined) S.v = 1;
    return validate(S);
  }
  const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };

  // calendar year (Config.displayYear), not the S.year turn counter
  function calYear(S) { try { return M.Data.Config.displayYear(S); } catch (e) { return S.year; } }

  // The galaxy as the player knew it when the game was saved, for the save list's thumbnail (saveload.js): three bytes per star — x and y over the
  // galaxy (0..255) and what the player knows of it (0 unexplored, 1 explored and free, 2 + k an empire with banner colour k; +64 the player's
  // capital) — base64 in the slot metadata (~0.6 KB for 160 stars: it rides in the server's X-Save-Meta header, 4 KB at most). Fog of war
  // holds: live stars show their owner, remembered ones the last report, unexplored ones nothing.
  function b64(bytes) {
    let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    if (typeof btoa === 'function') return btoa(s);
    return typeof Buffer !== 'undefined' ? Buffer.from(bytes).toString('base64') : '';
  }
  function sketch(S) {
    try {
      const E = S.empires && S.empires[S.playerId], g = S.galaxy || {}, n = S.stars ? S.stars.length : 0;
      if (!E || !n || !(g.w > 0) || !(g.h > 0)) return null;
      const b = new Uint8Array(n * 3), q = (v, m) => Math.max(0, Math.min(255, Math.round(v / m * 255)));
      for (let i = 0; i < n; i++) {
        const st = S.stars[i], p = S.planets && S.planets[i], vis = E.vis ? E.vis[i] | 0 : 0, ex = (E.explored && E.explored[i]) || vis === 2;
        let own = -1;
        if (vis === 2) own = p ? p.owner : -1; else if (E.seen && E.seen[i]) own = E.seen[i].owner;
        if (p && p.owner === E.id) own = E.id;
        const O = own >= 0 ? S.empires[own] : null;
        b[i * 3] = q(st.x, g.w); b[i * 3 + 1] = q(st.y, g.h);
        b[i * 3 + 2] = (O ? 2 + ((O.color | 0) % 6) : ex ? 1 : 0) | (E.capital === i ? 64 : 0);
      }
      return { w: g.w, h: g.h, d: b64(b) };
    } catch (e) { return null; }
  }
  function meta(S) {
    const me = S.empires && S.empires[S.playerId];
    return {
      turn: S.turn, year: calYear(S), race: me && me.race, leader: me && me.leader, color: me && me.color,
      size: S.settings && S.settings.size, difficulty: S.settings && S.settings.difficulty, stars: S.stars ? S.stars.length : 0,
      planets: S.planets ? S.planets.filter(p => p.owner === S.playerId).length : 0, at: Date.now(), map: sketch(S),
    };
  }

  // A single setItem commits the header and payload. JSON strings escape line breaks.
  // Old slots contain raw JSON and a separate .meta key. Rebuild their preview from the payload.
  const history = ['prev1', 'prev2'];
  function read(st, slot) {
    const key = PREFIX + slot, raw = st.getItem(key);
    if (!raw) return null;
    if (raw.startsWith('MOO1 ')) {
      const split = raw.indexOf('\n');
      if (split < 0) throw new Error('Incomplete save');
      return { info: JSON.parse(raw.slice(5, split)), text: raw.slice(split + 1), raw };
    }
    const info = meta(deserialize(raw));
    info.at = 0;
    try { info.at = JSON.parse(st.getItem(key + '.meta')).at || 0; } catch (_) { /* missing legacy preview */ }
    return { info, text: raw, raw: pack(info, raw) };
  }
  function pack(info, text) { return 'MOO1 ' + JSON.stringify(info) + '\n' + text; }
  function archive(st, prior, S) {
    if (!prior) return;
    const old = deserialize(prior.text);
    if (old.seed === S.seed && old.turn === S.turn) return;
    const recent = st.getItem(PREFIX + history[0]);
    st.setItem(PREFIX + history[0], prior.raw);
    if (recent) st.setItem(PREFIX + history[1], recent);
  }

  M.Save = {
    SLOTS: ['auto', '1', '2', '3', '4', '5', '6', ...history],
    serialize, deserialize, validate, meta,
    available: () => !!store(),
    save(slot, S) {
      const st = store(); if (!st || history.includes(slot)) return false;
      let prior;
      try {
        if (slot === 'auto') prior = read(st, slot);
      } catch (_) { /* a damaged preview must not block recovery */ }
      try {
        const record = pack(meta(S), serialize(S));
        st.setItem(PREFIX + slot, record);
      } catch (e) { console.warn('save failed', e); return false; }
      // Optional work after commit cannot change the reported result.
      try { st.removeItem(PREFIX + slot + '.meta'); } catch (_) { /* legacy key */ }
      try { archive(st, prior, S); } catch (e) { console.warn('autosave history unavailable', e); }
      return true;
    },
    load(slot) {
      const st = store(); if (!st) return null;
      try { const rec = read(st, slot); return rec && deserialize(rec.text); } catch (e) { console.warn('load failed', e); return null; }
    },
    remove(slot) { const st = store(); if (st) { st.removeItem(PREFIX + slot); st.removeItem(PREFIX + slot + '.meta'); } },
    list() {
      const st = store();
      return M.Save.SLOTS.map(slot => {
        let m = null;
        try { const rec = st && read(st, slot); if (rec) m = rec.info; } catch (_) { /* damaged slot */ }
        return { slot, meta: m };
      });
    },
    latest() { const l = M.Save.list().filter(x => x.meta); l.sort((a, b) => b.meta.at - a.meta.at); return l[0] || null; },
    // browser-only helpers (user-initiated file export/import)
    exportFile(S, name) {
      const blob = new Blob([serialize(S)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = (name || 'orion-save') + '.json';
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    },
    importFile(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => { try { res(deserialize(r.result)); } catch (e) { rej(e); } }; r.onerror = rej; r.readAsText(file); }); },
  };

  // Server slots (server/moo-saves.py, when the game is hosted with it). Browser-only and async: every call returns a Promise and
  // rejects with an Error whose message can be shown to the player. Saves travel gzipped when the browser can (CompressionStream).
  //   Server.probe() -> Promise<bool>   Server.list() -> [{slot, meta}]   Server.save(slot, S)   Server.load(slot) -> S   Server.remove(slot)
  const API = 'api/';                                     // relative: works when the game is hosted under a sub-path
  let probed = null, failedAt = 0;
  const hosted = () => typeof fetch === 'function' && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
  async function call(path, opts) {
    let res;
    try { res = await fetch(API + path, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opts)); } catch (e) { throw new Error('The save server could not be reached.'); }
    if (res.status === 401) throw new Error('Your login has expired. Reload the page and enter the password again.');
    if (!res.ok) { let msg = ''; try { msg = (await res.json()).error || ''; } catch (e) { /* not JSON */ } throw new Error('The save server refused (' + res.status + (msg ? ': ' + msg : '') + ').'); }
    return res;
  }
  const streamBytes = (data, tx) => new Response(new Blob([data]).stream().pipeThrough(tx)).arrayBuffer();
  M.Save.Server = {
    SLOTS: ['1', '2', '3', '4', '5', '6'],
    probe() {
      if (!hosted()) return Promise.resolve(false);
      if (probed && !(failedAt && Date.now() - failedAt > 30000)) return probed;      // a failed probe is retried after 30 s
      failedAt = 0;
      probed = fetch(API + 'status', { credentials: 'same-origin', cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null)).then(j => !!(j && j.saves)).catch(() => false)
        .then(ok => { if (!ok) failedAt = Date.now(); return ok; });
      return probed;
    },
    async list() {
      const j = await (await call('saves')).json();
      const by = {};
      (j.saves || []).forEach(s => { by[s.slot] = s.meta || {}; });
      return M.Save.Server.SLOTS.map(slot => ({ slot, meta: by[slot] || null }));
    },
    async save(slot, S) {
      const text = serialize(S), preview = JSON.stringify(meta(S)), gz = typeof CompressionStream === 'function';     // serialise now: S keeps changing while we compress
      const body = gz ? await streamBytes(text, new CompressionStream('gzip')) : text;
      await call('saves/' + encodeURIComponent(slot), {
        method: 'PUT', body,
        headers: { 'Content-Type': 'application/octet-stream', 'X-Requested-With': 'moo', 'X-Save-Encoding': gz ? 'gzip' : 'identity', 'X-Save-Meta': encodeURIComponent(preview) },
      });
      return true;
    },
    async load(slot) {
      const res = await call('saves/' + encodeURIComponent(slot));
      const buf = await res.arrayBuffer();
      let text;
      if (res.headers.get('X-Save-Encoding') === 'gzip') {
        if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot unpack server saves (it is too old).');
        text = new TextDecoder().decode(await streamBytes(buf, new DecompressionStream('gzip')));
      } else text = new TextDecoder().decode(buf);
      return deserialize(text);
    },
    async remove(slot) { await call('saves/' + encodeURIComponent(slot), { method: 'DELETE', headers: { 'X-Requested-With': 'moo' } }); return true; },
  };

  // Presence heartbeat for the host's activity log (server/moo-saves.py, shown at /admin). Invisible to the player: one tiny POST
  // to api/ping a minute while the tab is visible and the player has used the mouse, keys or screen in the last 5 minutes, so the
  // server can add up real play time. While a game is open the body names it (an id hashed from its seed, so a reloaded save is the
  // same game), with the race, turn, galaxy size, difficulty, opponents and, once it has ended, won / lost: the admin page's game
  // stats. Stops for good on a static host without the save server (404) or from file://.
  (function presence() {
    if (!hosted() || typeof document === 'undefined' || typeof addEventListener !== 'function') return;
    const EVERY = 60000, IDLE = 5 * 60000;
    let lastInput = Date.now(), lastPing = 0, dead = false;
    const ended = {};                                     // game id -> 'won' | 'lost' (conquest endings are not kept in the state)
    const gid = S => { let h = 0x811c9dc5; const t = String(S.seed); for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16); };
    const snapshot = () => {
      const S = M.Game && M.Game.S; if (!S || !S.empires) return null;
      const me = S.empires[S.playerId] || {}, st = S.settings || {}, g = gid(S);
      if (S.gameOver && !ended[g]) ended[g] = S.gameOver.winner === S.playerId ? 'won' : 'lost';
      return { g, race: me.race, turn: S.turn, size: st.size, diff: st.difficulty, opp: st.opponents, out: ended[g] };
    };
    const ping = (force) => {
      if (dead || document.visibilityState !== 'visible' || (!force && Date.now() - lastInput > IDLE)) return;
      lastPing = Date.now();
      let body = '';
      try { const snap = snapshot(); if (snap) body = JSON.stringify(snap); } catch (e) { /* the heartbeat goes without it */ }
      fetch(API + 'ping', { method: 'POST', credentials: 'same-origin', cache: 'no-store', keepalive: true, body, headers: { 'X-Requested-With': 'moo', 'Content-Type': 'text/plain' } })
        .then(r => { if (r.status === 404 || r.status === 405) dead = true; }).catch(() => { /* offline: try again next minute */ });
    };
    if (M.Bus && M.Bus.on) {                              // mark a game's start, load and end at once instead of up to a minute later
      M.Bus.on('game:new', () => setTimeout(() => ping(true), 0));
      M.Bus.on('game:loaded', () => setTimeout(() => ping(true), 0));
      M.Bus.on('turn:item', it => {
        if (!it || it.type !== 'gameover') return;
        try { const S = M.Game.S; ended[gid(S)] = (it.playerWon !== undefined ? it.playerWon : it.winner === S.playerId) ? 'won' : 'lost'; } catch (e) { return; }
        ping(true);
      });
    }
    const input = () => { const idle = Date.now() - lastInput > IDLE; lastInput = Date.now(); if (idle && Date.now() - lastPing > EVERY) ping(); };
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(t => addEventListener(t, input, { passive: true, capture: true }));
    addEventListener('pointermove', () => { lastInput = Date.now(); }, { passive: true, capture: true });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - lastPing > EVERY) ping(); });
    setInterval(() => ping(), EVERY);
    setTimeout(() => ping(), 3000);
  })();
})(window.MOO);
