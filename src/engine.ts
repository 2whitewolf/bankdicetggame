// All game rules. Pure state changes: time and dice are passed in, so tests can control both.

export interface Player {
  id: number;
  name: string;
  total: number;
  /** Points banked this round, or null while still in the round. */
  banked: number | null;
  disqualified: boolean;
}

export type Effect = 'seventy' | 'add' | 'double' | 'bust';
export interface LastRoll { by: number; dice: [number, number]; effect: Effect; auto: boolean }
export interface RoundResult { round: number; reason: 'seven' | 'all-banked' | 'stopped'; scores: Record<string, number> }

export interface Game {
  id: string;
  chatId: number;
  adminId: number;
  status: 'lobby' | 'playing' | 'between' | 'finished';
  maxRounds: number;
  round: number;
  rollNo: number;
  pot: number;
  players: Player[];
  order: number[];
  /** Order the admin set during a round; used from the next round. */
  nextOrder: number[] | null;
  turn: number | null;
  starter: number | null;
  lastRoll: LastRoll | null;
  /** No roll is accepted before this time. */
  rollAt: number;
  /** Next automatic step: an auto-roll while playing, the next round while between rounds. */
  deadline: number | null;
  history: RoundResult[];
  winners: number[];
}

/** diceMs is how long the dice roll on the screens. It comes before lockMs, and before betweenMs when a roll ended the round. */
export interface Timing { lockMs: number; turnMs: number; betweenMs: number; diceMs?: number }
export const DEFAULT_TIMING: Timing = { lockMs: 1000, turnMs: 5000, betweenMs: 2000, diceMs: 1000 };
export const ROUND_CHOICES = [10, 15, 20];
export const MAX_PLAYERS = 30;

export class RuleError extends Error {}
function need(ok: unknown, message: string): asserts ok {
  if (!ok) throw new RuleError(message);
}

export function createGame(id: string, chatId: number, adminId: number): Game {
  return {
    id, chatId, adminId, status: 'lobby', maxRounds: 20, round: 0, rollNo: 0, pot: 0,
    players: [], order: [], nextOrder: null, turn: null, starter: null, lastRoll: null,
    rollAt: 0, deadline: null, history: [], winners: [],
  };
}

export const player = (g: Game, id: number) => g.players.find((p) => p.id === id);
const inRound = (p: Player) => !p.disqualified && p.banked === null;

/** First player after `from` in the order who passes the test. */
function nextAfter(g: Game, from: number | null, test: (p: Player) => boolean): number | null {
  const start = from === null ? -1 : g.order.indexOf(from);
  for (let i = 1; i <= g.order.length; i++) {
    const id = g.order[(start + i) % g.order.length]!;
    if (test(player(g, id)!)) return id;
  }
  return null;
}

/** Who rolls after the current roller, or null if nobody else is left. */
export function upNext(g: Game): number | null {
  if (g.status !== 'playing') return null;
  const id = nextAfter(g, g.turn, inRound);
  return id === g.turn ? null : id;
}

export function join(g: Game, id: number, name: string) {
  need(g.status === 'lobby', 'Игра уже началась.');
  need(!player(g, id), 'Вы уже в игре.');
  need(g.players.length < MAX_PLAYERS, 'В игре больше нет мест.');
  g.players.push({ id, name: name.trim().slice(0, 40) || 'Игрок', total: 0, banked: null, disqualified: false });
  g.order.push(id);
}

export function leave(g: Game, id: number) {
  need(g.status === 'lobby', 'Выйти можно только до начала игры.');
  g.players = g.players.filter((p) => p.id !== id);
  g.order = g.order.filter((x) => x !== id);
}

function needAdmin(g: Game, actor: number) {
  need(actor === g.adminId, 'Это может только ведущий.');
}

export function setRounds(g: Game, actor: number, rounds: number) {
  needAdmin(g, actor);
  need(g.status === 'lobby', 'После начала игры число раундов не меняется.');
  need(ROUND_CHOICES.includes(rounds), 'Выберите 10, 15 или 20 раундов.');
  g.maxRounds = rounds;
}

export function setOrder(g: Game, actor: number, order: number[]) {
  needAdmin(g, actor);
  need(g.status !== 'finished', 'Игра окончена.');
  need(order.length === g.order.length && new Set(order).size === order.length && order.every((id) => g.order.includes(id)),
    'Список игроков изменился. Попробуйте ещё раз.');
  if (g.status === 'lobby') g.order = [...order];
  else g.nextOrder = [...order];
}

export function start(g: Game, actor: number, now: number, t: Timing) {
  needAdmin(g, actor);
  need(g.status === 'lobby', 'Игра уже началась.');
  need(g.players.length >= 2, 'Нужно хотя бы 2 игрока.');
  beginRound(g, now, t);
}

function beginRound(g: Game, now: number, t: Timing) {
  if (g.nextOrder) { g.order = g.nextOrder; g.nextOrder = null; }
  g.status = 'playing';
  g.round++;
  g.rollNo = 0;
  g.pot = 0;
  g.lastRoll = null;
  for (const p of g.players) p.banked = null;
  g.starter = nextAfter(g, g.starter, inRound);
  g.turn = g.starter;
  g.rollAt = now;
  g.deadline = now + t.turnMs;
}

export function roll(g: Game, actor: number, dice: [number, number], now: number, t: Timing, auto = false) {
  need(g.status === 'playing', 'Раунд сейчас не идёт.');
  need(g.turn === actor, 'Сейчас не ваш ход.');
  need(now >= g.rollAt, 'Подождите немного, чтобы все успели забрать банк.');
  const sum = dice[0] + dice[1];
  g.rollNo++;
  const safe = g.rollNo <= 3;
  let effect: Effect = 'add';
  if (sum === 7) effect = safe ? 'seventy' : 'bust';
  else if (dice[0] === dice[1] && !safe) effect = 'double';
  g.lastRoll = { by: actor, dice, effect, auto };

  if (effect === 'bust') return endRound(g, 'seven', now, t);
  g.pot = effect === 'seventy' ? g.pot + 70 : effect === 'double' ? g.pot * 2 : g.pot + sum;
  g.turn = nextAfter(g, actor, inRound);
  g.rollAt = now + (t.diceMs ?? 0) + t.lockMs;
  g.deadline = g.rollAt + t.turnMs;
}

export function bank(g: Game, actor: number, round: number, now: number, t: Timing) {
  need(g.status === 'playing' && round === g.round, 'Поздно, раунд уже закончился.');
  const p = player(g, actor);
  need(p && !p.disqualified, 'Вы не участвуете в этой игре.');
  need(p.banked === null, 'Вы уже забрали банк.');
  need(g.rollNo > 0, 'Забирать пока нечего.');
  p.banked = g.pot;
  p.total += g.pot;
  leaveRound(g, actor, now, t);
}

export function disqualify(g: Game, actor: number, target: number, now: number, t: Timing) {
  needAdmin(g, actor);
  const p = player(g, target);
  need(p && !p.disqualified, 'Этого игрока нет в игре.');
  need(g.status !== 'finished', 'Игра окончена.');
  if (g.status === 'lobby') return leave(g, target);
  p.disqualified = true;
  if (g.players.filter((x) => !x.disqualified).length < 2) {
    if (g.status === 'playing') endRound(g, 'stopped', now, t);
    return finish(g);
  }
  if (g.status === 'playing') leaveRound(g, target, now, t);
}

/** Moves play on after someone banked or was disqualified. */
function leaveRound(g: Game, id: number, now: number, t: Timing) {
  if (!g.players.some(inRound)) return endRound(g, 'all-banked', now, t);
  if (g.turn !== id) return;
  g.turn = nextAfter(g, id, inRound);
  g.deadline = Math.max(now, g.rollAt) + t.turnMs;
}

function endRound(g: Game, reason: RoundResult['reason'], now: number, t: Timing) {
  g.history.push({ round: g.round, reason, scores: Object.fromEntries(g.players.map((p) => [p.id, p.banked ?? 0])) });
  g.turn = null;
  g.pot = 0;
  if (g.round >= g.maxRounds) return finish(g);
  g.status = 'between';
  g.deadline = now + (reason === 'seven' ? t.diceMs ?? 0 : 0) + t.betweenMs;
}

function finish(g: Game) {
  g.status = 'finished';
  g.turn = null;
  g.deadline = null;
  const active = g.players.filter((p) => !p.disqualified);
  const best = Math.max(...active.map((p) => p.total));
  g.winners = active.filter((p) => p.total === best).map((p) => p.id);
}

/** Stops a game early. Whoever leads wins if a round has been completed. */
export function stop(g: Game) {
  need(g.status !== 'finished', 'Игра уже окончена.');
  const played = g.history.length > 0;
  finish(g);
  if (!played) g.winners = [];
}

/** Runs the automatic step whose time has come. Returns false if nothing was due. */
export function tick(g: Game, dice: () => [number, number], now: number, t: Timing): boolean {
  if (g.deadline === null || now < g.deadline) return false;
  if (g.status === 'between') beginRound(g, now, t);
  else if (g.status === 'playing') roll(g, g.turn!, dice(), now, t, true);
  else return false;
  return true;
}

export function standings(g: Game): Player[] {
  return [...g.players].sort((a, b) => Number(a.disqualified) - Number(b.disqualified) || b.total - a.total);
}
