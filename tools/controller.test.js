'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./headless');

async function fixture() {
  const data = new Map();
  const storage = {
    getItem: k => data.get(k) ?? null,
    setItem(k, v) { if (this.reject === k) throw new Error('quota'); data.set(k, v); },
    removeItem: k => data.delete(k),
  };
  const M = load({ storage, quiet: true, console: { ...console, warn() {}, error() {} } });
  await M.Game.newGame({ seed: 'phase-one', size: 'small', opponents: 2 });
  return { M, G: M.Game, save: M.Save, storage };
}

test('normal controller turns, rolling history, same-turn quit and reload', async () => {
  const { G, save } = await fixture();
  for (let i = 0; i < 4; i++) await G.endTurn();
  G.quitToMenu();
  assert.equal(G.busy, false);
  assert.deepEqual(['auto', 'prev1', 'prev2'].map(k => save.load(k).turn), [4, 3, 2]);
  assert.equal(G.loadSlot('prev1'), true);
  assert.equal(G.S.turn, 3);
  assert.equal(G.saveSlot('prev1'), false);
  await G.endTurn();
  assert.equal(G.S.turn, 4);
});

test('throwing or invalid turn restores orders and RNG even after quitting', async () => {
  for (const throws of [true, false]) {
    const { M, G, save } = await fixture();
    G.S.empires[0].bc = 77;
    const before = save.serialize(G.S);
    M.Sim.Turn.run = function* (s) {
      s.empires[0].bc = 0;
      s.rs[1] = -1;
      if (throws) throw Error('turn interrupted');
    };
    await assert.rejects(G.endTurn());
    assert.equal(G.busy, false);
    assert.equal(save.serialize(G.S), before);
    assert.equal(save.load('auto').empires[0].bc, 0);
    G.quitToMenu();
    assert.equal(save.serialize(save.load('auto')), before);
  }
});

test('malformed, incompatible and failed refresh leave game and selection intact', async () => {
  const { G, M, save } = await fixture();
  const active = G.S, selection = G.sel;
  assert.throws(() => save.deserialize('{"turn":1,"stars":[]}'));
  for (const change of [{ v: 999 }, { planets: [] }, { rs: [0] }, { playerId: -1 }, { fleets: [{}] }]) {
    assert.throws(() => G.loadState({ ...active, ...change }));
  }
  M.Sim.Econ.refresh = s => { s.turn = 99; throw Error('failed refresh'); };
  assert.throws(() => G.loadState(active), /failed refresh/);
  assert.equal(G.S, active);
  assert.equal(active.turn, 0);
  assert.equal(G.sel, selection);
});

test('a cancelled handler cannot clear the next turn decision', async () => {
  const { M, G } = await fixture();
  G.handlers.wait = () => new Promise(() => {});
  M.Sim.Turn.run = function* (s) { s.empires[0].bc++; yield { type: 'wait' }; };
  const first = G.endTurn();
  assert.equal(G.saveSlot('1'), false);
  await assert.rejects(G.saveServer('1'));
  assert.throws(() => G.loadState({}));
  assert.equal(G.busy, true);
  assert.equal(G.abortTurn(), true);
  assert.equal(G.S.empires[0].bc, 0);
  const second = G.endTurn();
  await first;
  assert.equal(G.answerPending(true), true);
  await second;
  assert.equal(G.busy, false);
  assert.equal(G.S.empires[0].bc, 1);
});

test('quota preserves committed payload and preview, optional archive failure permits progress', async () => {
  const { storage, save, G } = await fixture();
  assert.ok(G.saveSlot('1'));
  storage.reject = 'moo.save.v1.1';
  await G.endTurn();
  assert.equal(G.saveSlot('1'), false);
  assert.equal(save.load('1').turn, 0);
  assert.equal(save.list().find(r => r.slot === '1').meta.turn, 0);
  storage.reject = 'moo.save.v1.prev1';
  await G.endTurn();
  assert.equal(save.load('auto').turn, 2);
});

test('legacy preview is rebuilt and unversioned state upgraded on write', async () => {
  const { storage, save, G } = await fixture();
  const key = 'moo.save.v1.2';
  storage.setItem(key, JSON.stringify({ ...G.S, v: undefined }));
  storage.setItem(key + '.meta', '{"turn":55,"at":100}');
  assert.equal(save.list().find(r => r.slot === '2').meta.turn, 0);
  assert.equal(save.load('2').v, 1);
  assert.ok(G.loadSlot('2'));
  assert.ok(G.saveSlot('2'));
  assert.equal(storage.getItem(key + '.meta'), null);
});

test('campaign state remains loadable across economy rounding, movement and research', () => {
  const M = load({ quiet: true });
  const s = M.Sim.Setup.create({ size: 'small', seed: 'p0', playerAI: true, opponents: 2 });
  for (let i = 0; i < 75 && !M.Sim.isOver(s).over; i++) {
    M.Sim.autoTurn(s);
    const text = M.Save.serialize(s);
    assert.equal(M.Save.serialize(M.Save.deserialize(text)), text);
  }
});
