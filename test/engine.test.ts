import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../src/engine.ts';

const T: E.Timing = { lockMs: 0, turnMs: 20, betweenMs: 5 };
function game(n = 3, rounds = 20) {
  const g = E.createGame('g', 1, 1);
  for (let i = 1; i <= n; i++) E.join(g, i, `P${i}`);
  E.start(g, 1, 0, T);
  g.maxRounds = rounds;
  return g;
}
const rolls = (g: E.Game, ...d: [number, number][]) => d.forEach((x) => E.roll(g, g.turn!, x, g.rollAt, T));
const next = (g: E.Game) => E.tick(g, () => [1, 2], g.deadline!, T);

test('safe rolls: 7 adds 70, doubles add their sum; then doubles double (plan example)', () => {
  const g = game();
  rolls(g, [3, 4], [5, 5], [3, 1]);
  assert.equal(g.pot, 84);
  rolls(g, [2, 2]);
  assert.equal(g.pot, 168);
  rolls(g, [6, 5]);
  assert.equal(g.pot, 179);
});
test('a 7 on roll 3 is safe, on roll 4 ends the round and unbanked players score 0', () => {
  const g = game();
  rolls(g, [1, 2], [1, 2], [3, 4]);
  assert.equal(g.pot, 76);
  E.bank(g, 2, 1, 0, T);
  rolls(g, [3, 4]);
  assert.equal(g.status, 'between');
  assert.deepEqual(g.history[0]!.scores, { 1: 0, 2: 76, 3: 0 });
  assert.throws(() => E.bank(g, 1, 1, 0, T), /раунд уже закончился/);
});
test('banking: not before the first roll, not twice, not with a stale round, and the pot stays', () => {
  const g = game();
  assert.throws(() => E.bank(g, 1, 1, 0, T), /пока нечего/);
  rolls(g, [5, 6]);
  E.bank(g, 3, 1, 0, T);
  assert.equal(g.pot, 11);
  assert.throws(() => E.bank(g, 3, 1, 0, T), /уже забрали/);
  assert.throws(() => E.bank(g, 1, 2, 0, T), /раунд уже закончился/);
  assert.throws(() => E.bank(g, 99, 1, 0, T), /не участвуете/);
});
test('banked players are skipped, the last player rolls alone, all banked ends the round', () => {
  const g = game();
  rolls(g, [1, 2]);
  assert.equal(g.turn, 2);
  E.bank(g, 2, 1, 0, T);
  assert.equal(g.turn, 3);
  E.bank(g, 3, 1, 0, T);
  rolls(g, [1, 2]);
  assert.equal(g.turn, 1);
  assert.equal(E.upNext(g), null);
  E.bank(g, 1, 1, 0, T);
  assert.equal(g.status, 'between');
  assert.equal(g.history[0]!.reason, 'all-banked');
});
test('only the current player rolls, and not during the lock', () => {
  const g = game();
  assert.throws(() => E.roll(g, 2, [1, 2], 0, T), /не ваш ход/);
  E.roll(g, 1, [1, 2], 0, { ...T, lockMs: 3000 });
  assert.throws(() => E.roll(g, 2, [1, 2], 2999, T), /Подождите/);
  E.roll(g, 2, [1, 2], 3000, T);
});
test('the starter moves down each round, and a new order waits for the next round', () => {
  const g = game();
  const finishRound = () => { rolls(g, [1, 2], [1, 2], [1, 2], [3, 4]); next(g); };
  finishRound();
  assert.equal(g.starter, 2);
  E.setOrder(g, 1, [2, 1, 3]);
  assert.deepEqual(g.order, [1, 2, 3]);
  finishRound();
  assert.deepEqual(g.order, [2, 1, 3]);
  assert.equal(g.starter, 1);
  assert.throws(() => E.setOrder(g, 1, [2, 1]), /изменился/);
  assert.throws(() => E.setOrder(g, 1, [2, 2, 1]), /изменился/);
  assert.throws(() => E.setOrder(g, 2, [1, 2, 3]), /ведущий/);
});
test('disqualifying the roller moves play on; the player keeps no chance to win', () => {
  const g = game(3, 1);
  rolls(g, [1, 2]);
  E.bank(g, 2, 1, 0, T);
  rolls(g, [5, 6]);
  assert.equal(g.turn, 1);
  E.disqualify(g, 1, 1, 0, T);
  assert.equal(g.turn, 3);
  E.bank(g, 3, 1, 0, T);
  assert.equal(g.status, 'finished');
  assert.deepEqual(g.winners, [3]);
});
test('disqualifying down to one player ends the game', () => {
  const g = game(2);
  rolls(g, [1, 2]);
  E.disqualify(g, 1, 2, 0, T);
  assert.equal(g.status, 'finished');
  assert.deepEqual(g.winners, [1]);
});
test('ties share the win after the last round', () => {
  const g = game(2, 1);
  rolls(g, [1, 2]);
  E.bank(g, 1, 1, 0, T);
  E.bank(g, 2, 1, 0, T);
  assert.deepEqual(g.winners, [1, 2]);
});
test('an away player is rolled for after the time limit', () => {
  const g = game();
  assert.equal(E.tick(g, () => [1, 2], 19, T), false);
  assert.equal(E.tick(g, () => [1, 2], 20, T), true);
  assert.equal(g.lastRoll!.auto, true);
  assert.equal(g.turn, 2);
});
test('lobby: no late joining, admin only, at least 2 players', () => {
  const g = E.createGame('g', 1, 1);
  E.join(g, 1, 'A');
  assert.throws(() => E.start(g, 1, 0, T), /хотя бы 2/);
  E.join(g, 2, 'B');
  assert.throws(() => E.setRounds(g, 2, 10), /ведущий/);
  assert.throws(() => E.start(g, 2, 0, T), /ведущий/);
  E.start(g, 1, 0, T);
  assert.throws(() => E.join(g, 3, 'C'), /уже началась/);
});

test('default waits: 1 second before a roll, 5 to roll, 2 of standings; the dice animation comes on top', () => {
  const D = E.DEFAULT_TIMING, dice = (): [number, number] => [1, 2];
  const g = E.createGame('g', -1, 1);
  E.join(g, 1, 'A'); E.join(g, 2, 'B'); E.start(g, 1, 0, D);
  assert.equal(E.tick(g, dice, 4999, D), false);
  assert.equal(E.tick(g, dice, 5000, D), true); // rolled for the player
  assert.deepEqual([g.rollAt, g.deadline], [7000, 12000]);
  E.bank(g, 1, 1, 8000, D); E.bank(g, 2, 1, 8000, D);
  assert.deepEqual([g.status, g.deadline], ['between', 10000]);
  E.tick(g, dice, 10000, D);
  let now = 10000;
  for (let i = 0; i < 3; i++) { E.roll(g, g.turn!, [1, 2], now, D); now = g.rollAt; }
  E.roll(g, g.turn!, [3, 4], now, D);
  assert.deepEqual([g.status, g.deadline], ['between', now + 3000]);
});
