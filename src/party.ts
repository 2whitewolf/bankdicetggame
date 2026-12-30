// One command for a single evening: runs the server on this computer, opens a free
// tunnel so phones can reach it, and starts the bot.
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { startBot } from './bot.ts';
import { openDoor } from './door.ts';
import { startServer } from './server.ts';
import { Store } from './store.ts';
import { Tables } from './table.ts';

const API = process.env.TELEGRAM_API_ROOT ?? 'https://api.telegram.org';
const PORT = Number(process.env.PORT ?? 3000);
const TRIES = Number(process.env.TELEGRAM_TRIES ?? 6);
const fail = (text: string): never => { console.error(`\n✗ ${text}`); process.exit(1); };

/** Keeps trying through short network drops, then says what is wrong. Never prints the address: it holds the token. */
async function reachTelegram(url: string): Promise<Response> {
  let why = '';
  for (let i = 0; i < TRIES; i++) {
    if (i === 1) console.log('… Telegram пока не отвечает, пробую ещё (до минуты)');
    if (i) await sleep(Math.min(1000 * 2 ** (i - 1), 10000));
    try { return await fetch(url, { signal: AbortSignal.timeout(8000) }); } catch (e: any) { why = e?.cause?.code ?? e?.name ?? ''; }
  }
  const online = await fetch('https://www.google.com/generate_204', { signal: AbortSignal.timeout(8000) }).then(() => true, () => false);
  return fail(online
    ? `Интернет работает, но сервер Telegram (api.telegram.org) не отвечает (${why}). Игра исправна.\n  Включите или выключите VPN либо смените сеть и запустите снова.`
    : `Нет интернета (${why}). Игра исправна. Проверьте Wi-Fi или VPN и запустите снова.`);
}

/** Returns the bot's username, or null if Telegram rejects the token. */
async function checkToken(token: string): Promise<string | null> {
  if (!/^\d+:[\w-]+$/.test(token)) return null;
  const res = await reachTelegram(`${API}/bot${token}/getMe`);
  const body: any = await res.json().catch(() => null);
  return body?.ok ? body.result.username : null;
}

async function askToken(): Promise<string> {
  if (!process.stdin.isTTY) return fail('Токен не найден. Запустите команду в обычном окне терминала.');
  console.log('Вставьте токен бота от @BotFather и нажмите Enter (символы не будут видны):');
  const silent = new Writable({ write: (_c, _e, done) => done() });
  const rl = createInterface({ input: process.stdin, output: silent, terminal: true });
  rl.on('SIGINT', () => process.exit(130));
  const token = (await rl.question('')).trim();
  rl.close();
  return token;
}

let token = process.env.BOT_TOKEN ?? (existsSync('.env') ? /^BOT_TOKEN=(.+)$/m.exec(readFileSync('.env', 'utf8'))?.[1]?.trim() : undefined) ?? '';
let username = token ? await checkToken(token) : null;
while (!username) {
  if (token) console.log('Telegram не принял этот токен.');
  token = await askToken();
  username = await checkToken(token);
  if (username) { writeFileSync('.env', `BOT_TOKEN=${token}\n`, { mode: 0o600 }); chmodSync('.env', 0o600); }
}
console.log(`✓ Бот @${username} найден`);

mkdirSync('data', { recursive: true });
const tables = new Tables(new Store('data/bank.db'));
const server = startServer(tables, PORT, token, '127.0.0.1');
await new Promise<void>((ready) => {
  server.http.once('listening', ready);
  server.http.once('error', (e: NodeJS.ErrnoException) =>
    fail(e.code === 'EADDRINUSE' ? 'Игра уже запущена в другом окне. Закройте его и попробуйте снова.' : e.message));
});
console.log('✓ Сервер игры работает');

console.log('… Получаю адрес игры в интернете (до 3 минут)');
let closing = false;
const record = (line: string) => appendFileSync('data/launch.log', `${new Date().toISOString()} ${line}\n`);
writeFileSync('data/launch.log', '');
const door = await openDoor(PORT, {
  spareMs: Number(process.env.SPARE_MS ?? 8000), limitMs: Number(process.env.TUNNEL_WAIT_MS ?? 180000), record,
}).catch(() => fail('Не удалось получить рабочий адрес. Проверьте интернет или VPN и запустите снова.\n  Подробности: data/launch.log'));
const close = () => { if (closing) return; closing = true; door.stop(); process.exit(0); };
process.on('SIGINT', close);
process.on('SIGTERM', close);
process.on('exit', () => { door.stop(); });
let url = door.url, current = door.lost;
const watch = (lost: Promise<string>) => lost.then((why) => { if (!closing && lost === current) { record(`lost: ${why}`); fail('Связь с адресом игры прервалась. Запустите команду снова: игра сохранена.'); } });
watch(door.lost);
let onFast = false;
door.onMove?.((next) => {
  if (onFast) return;
  url = next;
  server.move(url);
  console.log('… Запасной адрес сменился, игра продолжается. Если экран завис, отправьте боту /newgame и откройте игру новой кнопкой.');
});
door.better?.then((fast) => {
  onFast = true;
  url = fast.url; current = fast.lost;
  watch(fast.lost);
  record(`moving to ${url}`);
  server.move(url);
  console.log('✓ Заработал быстрый адрес, игра переходит на него сама');
}, () => {});
console.log(`✓ Игра доступна с телефонов: ${url}`);
if (door.better) console.log('  Пока это запасной медленный адрес. Когда заработает быстрый, игра перейдёт на него сама.');

if (process.platform === 'darwin') spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {});
await startBot(tables, token, API, () => url);
console.log(`
🎲 Готово! Откройте https://t.me/${username} и отправьте боту /newgame
Если старая кнопка «Открыть игру» не открывается, нужна новая.

Не закрывайте это окно и крышку ноутбука до конца игры.
Остановить: Ctrl+C. Адрес игры останется готовым ещё 30 минут, чтобы перезапуск был быстрым.
Отключить и его: npm run stop`);
