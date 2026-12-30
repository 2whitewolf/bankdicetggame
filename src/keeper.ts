// Runs in the background and keeps one Cloudflare address alive between launches of the game: a new address can
// take many minutes to start working, so a restart should not need a new one. It stops by itself when no game has
// run for half an hour, or at once with `npm run stop`.
import { appendFileSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const FILE = 'data/tunnel.json', BEAT_MS = 5000;
export interface Kept { pid: number; url: string | null; opened: boolean; error?: string }

const read = (): Kept | null => { try { return JSON.parse(readFileSync(FILE, 'utf8')); } catch { return null; } };

/** The address kept from before, or null if its keeper is gone. */
export function kept(): Kept | null {
  const k = read();
  if (!k || k.error) return k;
  try {
    process.kill(k.pid, 0);
    return Date.now() - statSync(FILE).mtimeMs < 4 * BEAT_MS ? k : null;
  } catch { return null; }
}

/** Notes that the address has worked once, so a later failure means it is dead and not just new. */
export function markOpened(url: string) {
  const k = read();
  if (k?.url === url) writeFileSync(FILE, JSON.stringify({ ...k, opened: true }));
}

export function stopKeeper() {
  const k = kept();
  if (k && !k.error) process.kill(k.pid, 'SIGTERM');
  rmSync(FILE, { force: true });
}

async function keep(port: number) {
  const { DEFAULT_CLOUDFLARED_BIN, install, Tunnel, use } = await import('cloudflared');
  const mine = () => read()?.pid === process.pid;
  const save = (k: Partial<Kept>) => writeFileSync(FILE, JSON.stringify({ pid: process.pid, url: null, opened: false, ...k }));
  save({});
  writeFileSync('data/tunnel.log', '');
  const beat = setInterval(async () => {
    // Another keeper has taken over, or `stop` removed the file.
    if (!mine()) return end();
    writeFileSync(FILE, readFileSync(FILE));
    const playing = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);
    if (playing) seen = Date.now();
    else if (Date.now() - seen > 30 * 60_000) end();
  }, BEAT_MS);
  let seen = Date.now(), tunnel: InstanceType<typeof Tunnel> | null = null;
  const end = (error?: string) => {
    clearInterval(beat);
    tunnel?.stop();
    if (mine()) { if (error) save({ error }); else rmSync(FILE, { force: true }); }
    process.exit(0);
  };
  process.on('SIGTERM', () => end());
  try {
    if (!process.env.CLOUDFLARED_BIN && !existsSync(DEFAULT_CLOUDFLARED_BIN)) use(await install(DEFAULT_CLOUDFLARED_BIN));
    tunnel = Tunnel.quick(`http://127.0.0.1:${port}`);
    tunnel.on('stderr', (s) => appendFileSync('data/tunnel.log', s));
    tunnel.once('url', (url) => { if (mine()) save({ url }); });
    tunnel.on('error', (e) => end(e.message));
    tunnel.on('exit', () => end('cloudflared stopped'));
  } catch (e: any) { end(e.message); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'stop') { stopKeeper(); console.log('✓ Фоновый адрес игры остановлен'); }
  else keep(Number(process.argv[2]));
}
