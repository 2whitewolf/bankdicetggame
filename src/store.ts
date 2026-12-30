import { DatabaseSync } from 'node:sqlite';
import type { Game } from './engine.ts';

export class Store {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, finished INTEGER NOT NULL, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS actions (id INTEGER PRIMARY KEY, game_id TEXT NOT NULL, at INTEGER NOT NULL, actor INTEGER, action TEXT NOT NULL);`);
  }
  /** Saves the action and the resulting state together. */
  save(g: Game, actor: number | null, action: object) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT INTO actions (game_id, at, actor, action) VALUES (?, ?, ?, ?)').run(g.id, Date.now(), actor, JSON.stringify(action));
      this.db.prepare('INSERT INTO games VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET finished = excluded.finished, state = excluded.state')
        .run(g.id, Number(g.status === 'finished'), JSON.stringify(g));
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  unfinished(): Game[] {
    return this.db.prepare('SELECT state FROM games WHERE finished = 0').all().map((r) => JSON.parse(r.state as string));
  }
  load(id: string): Game | null {
    const r = this.db.prepare('SELECT state FROM games WHERE id = ?').get(id);
    return r ? JSON.parse(r.state as string) : null;
  }
  close() { this.db.close(); }
}
