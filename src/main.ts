import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { startBot } from './bot.ts';
import { startServer } from './server.ts';
import { Store } from './store.ts';
import { Tables } from './table.ts';

const token = process.env.BOT_TOKEN || null;
const port = Number(process.env.PORT ?? 3000);
const db = process.env.DB_PATH ?? 'data/bank.db';
if (!token && process.env.NODE_ENV === 'production') throw new Error('BOT_TOKEN is required in production.');

mkdirSync(dirname(db), { recursive: true });
const tables = new Tables(new Store(db));
startServer(tables, port, token);
if (token) {
  await startBot(tables, token);
  console.log(`Bank is running on port ${port}.`);
} else {
  const g = tables.activeInChat(0) ?? tables.create(0, 1);
  console.log(`Local trial without Telegram. Open one tab per player:`);
  for (const [i, n] of ['Admin', 'Ana', 'Ben'].entries()) console.log(`  http://localhost:${port}/?game=${g.id}&id=${i + 1}&name=${n}`);
}
