// MOO.Game — the main-thread controller. Owns the game state S, applies orders, saves/loads, and drives the turn generator
// (Sim.Turn.run) answering its interrupts: UI handlers if installed, otherwise automatic defaults (so the same pipeline runs headless / in dev).
//   Game.S · Game.newGame(settings) · Game.order(o) · Game.endTurn() · Game.handlers.<interruptType> = async (it, S) => answer
(function (M) {
  'use strict';
  const G = M.Game = { S: null, sel: { star: -1, fleet: -1 }, busy: false, handlers: {}, last: null };
  const Sim = M.Sim;

  G.hasGame = () => !!G.S;
  G.player = () => (G.S ? G.S.empires[G.S.playerId] : null);
  G.displayYear = () => (G.S ? M.Data.Config.displayYear(G.S) : 0);
  G.changed = () => M.Bus.emit('state');

  G.newGame = async function (settings) {
    G.abortTurn();                                                  // a turn still waiting on a scene must not keep running against the new game
    const st = Object.assign({}, settings);
    if (!st.seed) st.seed = String(Date.now());
    await new Promise(r => setTimeout(r, 30));                     // let the loading overlay paint
    G.S = Sim.Setup.create(st);
    const me = G.player();
    G.sel = { star: me.capital, fleet: -1 };
    G.history = [];
    M.Bus.emit('game:new', G.S);
    if (M.Settings && M.Settings.get('autosave')) G.autosave();
    return G.S;
  };

  G.order = function (o) {
    if (!G.S) return { ok: false, msg: 'no game' };
    const r = Sim.Orders.apply(G.S, G.S.playerId, o);
    if (r.ok) { Sim.Econ.refresh(G.S); M.Bus.emit('state', o); }
    return r;
  };

  // ---- persistence --------------------------------------------------------------------------------------------------------------
  G.saveSlot = slot => { if (!G.S || G.busy) return false; const ok = M.Save.save(slot, G.S); M.Bus.emit(ok ? 'saved' : 'save:failed', slot); return ok; };
  G.autosave = () => G.saveSlot('auto');
  G.loadSlot = slot => { const S = M.Save.load(slot); return S ? G.loadState(S) : false; };
  // server slots (MOO.Save.Server): Promises; they reject with a message for the player
  G.saveServer = slot => G.busy ? Promise.reject(new Error('Wait for the turn to finish.')) : (G.S ? M.Save.Server.save(slot, G.S).then(() => { M.Bus.emit('saved', 'server:' + slot); return true; }) : Promise.resolve(false));
  G.loadServer = slot => M.Save.Server.load(slot).then(S => G.loadState(S));
  G.loadState = function (candidate) {
    // Rebuild derived data on an isolated copy. Even a failed refresh leaves an active turn intact.
    const S = M.Save.deserialize(JSON.stringify(candidate));
    Sim.Fleet.updateRange(S); Sim.Vis.update(S); Sim.Econ.refresh(S);
    M.Save.validate(S);
    G.abortTurn();
    G.S = S; G.sel = { star: S.empires[S.playerId].capital, fleet: -1 };
    G.last = null; G.history = [];
    M.Bus.emit('game:loaded', S);
    if (M.UI && M.UI.Screens && M.UI.Screens.has('galaxy')) M.UI.Screens.go('galaxy');
    return true;
  };
  G.quitToMenu = function () { const mid = G.busy; G.abortTurn(); if (G.S && !mid && M.Settings.get('autosave')) G.autosave(); G.S = null; M.Bus.emit('game:quit'); if (M.UI && M.UI.Screens) M.UI.Screens.go('menu'); };

  // ---- parallel helpers -----------------------------------------------------------------------------------------------------------
  // AI planning runs inline or on the worker pool, whichever measures faster on this machine/map (posting the state snapshot costs a few ms, so
  // small early-game maps are cheaper inline, big late-game ones on the pool). Both paths give identical plans (tools/test-hw.html asserts it).
  const planStat = { inl: null, pool: null, n: 0 };          // moving averages of the planning time (ms) per path
  G.planStat = planStat;
  async function planAI(S) {
    const ids = S.empires.filter(e => e.alive && !e.human).map(e => e.id);
    const out = {};
    if (!ids.length || !(M.AI && M.AI.plan)) return out;
    const n = planStat.n++;
    let pool = !!(M.HW && M.HW.workers > 0);
    if (pool) {
      if (planStat.pool === null) pool = true; else if (planStat.inl === null) pool = false;
      else { pool = planStat.pool <= planStat.inl; if (n % 25 === 0) pool = !pool; }          // re-sample the other path every 25th turn
    }
    const t0 = performance.now(), key = pool ? 'pool' : 'inl';
    if (pool) {
      M.Workers.setSnapshot(S);
      const res = await M.Workers.map('aiPlan', ids.map(id => ({ empire: id, seed: M.AI.seedFor(S, id) })), { snap: true });
      ids.forEach((id, i) => { out[id] = res[i]; });
    } else for (const id of ids) out[id] = M.AI.plan(S, id, M.AI.seedFor(S, id));
    const dt = performance.now() - t0; planStat[key] = planStat[key] === null ? dt : planStat[key] * 0.6 + dt * 0.4;
    return out;
  }
  async function resolveBattles(S, battles) {
    // human battles are handled by the UI handler (tactical or auto); everything else is resolved in parallel on the worker pool
    const results = new Array(battles.length);
    const jobs = [];
    for (let i = 0; i < battles.length; i++) {
      const b = battles[i];
      const humanInvolved = b.sides && b.sides.some(s => S.empires[s.empire] && S.empires[s.empire].human);
      if (humanInvolved && G.handlers.battle) results[i] = await G.handlers.battle(b, S);
      else jobs.push(i);
    }
    if (jobs.length) {
      const rs = await M.Workers.map('resolveBattle', jobs.map(i => ({ battle: battles[i], seed: S.seed + ':' + S.turn + ':' + battles[i].star })));
      jobs.forEach((i, k) => { results[i] = rs[k]; });
    }
    return { results };
  }

  // ---- the turn driver --------------------------------------------------------------------------------------------------------------
  const DEFAULTS = {
    aiPlan: (it, S) => planAI(S),
    battles: (it, S) => resolveBattles(S, it.battles),
    colonize: () => true,
    techChoice: it => (it.choices[0] ? it.choices[0].level : 0),
    council: (it, S) => (Sim.Council && Sim.Council.autoVote ? Sim.Council.autoVote(S, it.info) : 0),
  };
  const SKIPPED = { skipped: true }, ABORTED = { aborted: true };
  // What a SKIPPED step answers. The generator's own fallback for `undefined` is not always the harmless choice: an unanswered audience counts as
  // "accept" (which can declare war on a third empire or break an alliance) and an unanswered bombard prompt bombs. A skip must never change the game
  // in a way the player did not choose, so the skip answers are the explicit no-op choices.
  // Skipped battles are auto-resolved (never silently discarded: the fleets would sit together and fight again next turn); skipped spy choices abort the mission;
  // a skipped audience is left unanswered ('skip' — rejecting a call to arms or a demand would itself break an alliance or cost relations).
  const SKIP_ANSWERS = {
    diplomacy: 'skip', bombardPrompt: false, colonize: false, councilResult: true, spyStealChoice: null, spySabotageChoice: null,     // 'skip': the audience is left unanswered (Turn.run does not call its answer), so nothing is signed, broken or declared
    battles: (it, S) => ({ results: it.battles.map(b => Sim.Combat.resolve(b, M.RNG.create(S.seed + ':' + S.turn + ':' + b.star))) }),
  };
  const skipAnswer = (it, S) => { if (!Object.prototype.hasOwnProperty.call(SKIP_ANSWERS, it.type)) return undefined; const v = SKIP_ANSWERS[it.type]; return typeof v === 'function' ? v(it, S) : v; };
  G.skipWait = null;
  G.pending = null;                 // {type, it, answer(v)} while the turn waits on an interrupt (the UI shows what is being waited for)
  let runToken = 0, abortWait = null, checkpoint = null;
  function rollback() {
    G.S = checkpoint.state;
    G.sel = checkpoint.selection;
    checkpoint = null;
  }
  // Abandon the turn in progress (load / quit / new game): the generator is closed and the pre-turn state is restored.
  // Returns true when a turn was running. Synchronous as far as callers are concerned: Game.busy is false on return.
  G.abortTurn = function () {
    if (!G.busy) return false;
    runToken++; rollback(); G.busy = false;
    const w = abortWait; abortWait = null;
    if (w) w(ABORTED);
    G.pending = null; G.skipWait = null;
    M.Bus.emit('turn:processing', false); M.Bus.emit('turn:aborted');
    return true;
  };
  G.answerPending = function (v) { const p = G.pending; if (p) p.answer(v); return !!p; };
  G.endTurn = async function () {
    if (!G.S || G.busy) return null;
    const S = G.S, t0 = performance.now(), seen = [], token = ++runToken;
    const live = () => token === runToken;
    checkpoint = { state: M.Save.deserialize(M.Save.serialize(S)), selection: { ...G.sel } };
    G.busy = true;
    let over = null, failed = null;
    try {
      M.Bus.emit('turn:processing', true);
      if (!live()) return null;
      const gen = Sim.Turn.run(S);
      let r = gen.next();
      while (!r.done) {
        const it = r.value, h = G.handlers[it.type] || DEFAULTS[it.type];
        let ans;
        const wd = setTimeout(() => { if (!live()) return; console.info('[turn] waiting on the "' + it.type + '" interrupt for 10 s', it); M.Bus.emit('turn:waiting', it.type); }, 10000);   // diagnostic: a handler that never answers is what freezes a turn
        const escP = new Promise(res => {
          G.skipWait = () => { res(SKIPPED); };                                                        // the player's way out of a stuck interrupt (busy overlay "Skip" button)
          abortWait = res;                                                                            // load / quit / new game while waiting
          G.pending = { type: it.type, it, answer: v => res(v === undefined ? SKIPPED : v) };          // a scene that lost its UI can still be answered (default = skip)
        });
        try { ans = h ? await Promise.race([h(it, S), escP]) : undefined; } catch (e) { console.error('[interrupt ' + it.type + ']', e); ans = SKIPPED; }      // a broken scene answers like a skip: the harmless choice
        clearTimeout(wd);
        if (ans === ABORTED || !live()) { try { gen.return(); } catch (e) { /* ignore */ } return null; }
        G.skipWait = null; abortWait = null; G.pending = null;
        if (ans === SKIPPED) { ans = skipAnswer(it, S); console.warn('[turn] interrupt "' + it.type + '" skipped by the player'); M.Bus.emit('turn:skipped', it.type); }
        seen.push(it.type);
        try { M.Bus.emit('turn:item', it, ans); } catch (e) { console.warn('[turn:item]', e); }      // the galaxy's "Last turn" log (ui/turnlog.js)
        if (!live()) return null;
        r = gen.next(ans);
      }
      M.Save.validate(S);
      over = r.value || null;
    } catch (e) {
      failed = e || new Error('Turn failed'); console.error('[turn] failed', failed);
    } finally {
      if (live()) {
        if (failed) rollback(); else checkpoint = null;
        G.busy = false; G.pending = null; G.skipWait = null; abortWait = null;
        G.last = { ms: performance.now() - t0, interrupts: seen, over, error: failed };
        if (!failed && M.Settings.get('autosave')) G.autosave();                                       // never overwrite the autosave with a half-processed turn
        M.Bus.emit('turn:processing', false); M.Bus.emit('turn:end', G.S, G.last); M.Bus.emit('state');
      }
    }
    if (failed && live()) {
      M.Bus.emit('game:loaded', G.S);
      throw failed;
    }
    return G.last;
  };

  // development entry: ?dev=1&screen=galaxy&size=medium&opp=3&race=psilon&seed=abc  (&pool=expanded: the expansion tech pool, data/techs-x.js)
  G.devBoot = function (q) {
    if (G.S) return;
    G.S = Sim.Setup.create({ size: q.get('size') || 'medium', difficulty: q.get('diff') || 'average', opponents: +(q.get('opp') || 3), race: q.get('race') || 'human', banner: +(q.get('banner') || 0), seed: q.get('seed') || 'dev', playerAI: q.get('ai') === '1', options: q.get('pool') === 'expanded' ? { techPool: 'expanded' } : {} });
    G.sel = { star: G.player().capital, fleet: -1 };
    const n = +(q.get('turns') || 0);
    if (n > 0) { try { Sim.autoPlay(G.S, n); } catch (e) { console.error('[devBoot autoplay]', e); } }
  };
})(window.MOO);
