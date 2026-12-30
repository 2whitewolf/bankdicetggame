import { randomBytes, randomInt } from 'node:crypto';
import * as E from './engine.ts';
import type { Game, Timing } from './engine.ts';
import type { Store } from './store.ts';

export type Event = 'changed' | 'round-end' | 'finished';
type Listener = (g: Game, event: Event) => void;

/** Holds the live games: applies actions one at a time, saves them, runs the timers, tells listeners. */
export class Tables {
  private games = new Map<string, Game>();
  private timers = new Map<string, NodeJS.Timeout>();
  private listeners: Listener[] = [];
  private store: Store;
  readonly timing: Timing;
  private dice: () => [number, number];

  constructor(store: Store, timing: Timing = E.DEFAULT_TIMING, dice: () => [number, number] = () => [randomInt(1, 7), randomInt(1, 7)]) {
    this.store = store;
    this.timing = timing;
    this.dice = dice;
    for (const g of store.unfinished()) {
      // After a restart, give players a full turn to reconnect.
      if (g.deadline !== null) g.deadline = Date.now() + timing.turnMs;
      this.games.set(g.id, g);
      this.schedule(g);
    }
  }

  onChange(fn: Listener) { this.listeners.push(fn); }
  get(id: string): Game | null { return this.games.get(id) ?? this.store.load(id); }
  activeInChat(chatId: number): Game | undefined { return [...this.games.values()].find((g) => g.chatId === chatId); }

  create(chatId: number, adminId: number): Game {
    const g = E.createGame(randomBytes(9).toString('base64url'), chatId, adminId);
    this.games.set(g.id, g);
    this.commit(g, adminId, { t: 'create' }, 0);
    return g;
  }

  act(id: string, actor: number, name: string, a: any) {
    const g = this.games.get(id);
    if (!g) throw new E.RuleError('Эта игра окончена.');
    const now = Date.now(), t = this.timing, rounds = g.history.length;
    switch (a.t) {
      case 'join': E.join(g, actor, name); break;
      case 'leave': E.leave(g, actor); break;
      case 'rounds': E.setRounds(g, actor, Number(a.rounds)); break;
      case 'order': E.setOrder(g, actor, Array.isArray(a.order) ? a.order : []); break;
      case 'start': E.start(g, actor, now, t); break;
      case 'roll': E.roll(g, actor, this.dice(), now, t); break;
      case 'bank': E.bank(g, actor, Number(a.round), now, t); break;
      case 'disqualify': E.disqualify(g, actor, Number(a.player), now, t); break;
      default: throw new E.RuleError('Неизвестное действие.');
    }
    this.commit(g, actor, a.t === 'roll' ? { t: 'roll', dice: g.lastRoll!.dice } : a, rounds);
  }

  stop(id: string, actor: number) {
    const g = this.games.get(id);
    if (!g) return;
    const rounds = g.history.length;
    E.stop(g);
    this.commit(g, actor, { t: 'stop' }, rounds);
  }

  close() { for (const t of this.timers.values()) clearTimeout(t); this.timers.clear(); }

  private commit(g: Game, actor: number | null, action: object, roundsBefore: number) {
    this.store.save(g, actor, action);
    if (g.status === 'finished') this.games.delete(g.id);
    this.schedule(g);
    const event: Event = g.status === 'finished' ? 'finished' : g.history.length > roundsBefore ? 'round-end' : 'changed';
    for (const fn of this.listeners) fn(g, event);
  }

  private schedule(g: Game) {
    clearTimeout(this.timers.get(g.id));
    this.timers.delete(g.id);
    if (g.deadline === null) return;
    this.timers.set(g.id, setTimeout(() => {
      const rounds = g.history.length;
      if (E.tick(g, this.dice, Date.now(), this.timing)) {
        this.commit(g, null, g.status === 'playing' && g.rollNo === 0 ? { t: 'next-round' } : { t: 'auto-roll', dice: g.lastRoll?.dice }, rounds);
      } else this.schedule(g);
    }, Math.max(0, g.deadline - Date.now())));
  }
}
