import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { startBot } from './bot.ts';
import { publicUrl } from './public-url.ts';
import { startServer } from './server.ts';
import { Store } from './store.ts';
import { Tables } from './table.ts';

const token = process.env.BOT_TOKEN || null;
const port = Number(process.env.PORT ?? 3000);
const db = process.env.DB_PATH ?? 'data/bank.db';
if (!token && process.env.NODE_ENV === 'production') throw new Error('BOT_TOKEN is required in production.');

const url = publicUrl(process.env);

mkdirSync(dirname(db), { recursive: true });
const tables = new Tables(new Store(db));
startServer(tables, port, token);
if (token) {
  await startBot(tables, token, process.env.TELEGRAM_API_ROOT, url ? () => url : null);
  console.log(url ? `The bot opens the game at ${url}`
    : 'PUBLIC_URL is not set, so the bot\'s buttons work only if @BotFather has a Main Mini App for this bot. Set PUBLIC_URL to the https address of the game.');
  console.log(`Bank is running on port ${port}.`);
} else {
  const g = tables.activeInChat(0) ?? tables.create(0, 1);
  console.log(`Local trial without Telegram. Open one tab per player:`);
  for (const [i, n] of ['Admin', 'Ana', 'Ben'].entries()) console.log(`  http://localhost:${port}/?game=${g.id}&id=${i + 1}&name=${n}`);
}
