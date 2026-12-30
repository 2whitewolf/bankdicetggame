// Gives this computer a public https address. Cloudflare comes first. Its new addresses sometimes appear in DNS
// only after many minutes (github.com/cloudflare/cloudflared/issues/1835), so localhost.run joins after a short
// wait and the game starts at the first address that opens. localhost.run is slow (4 KB/s when busy), so the game
// changes to the Cloudflare address as soon as that one opens.
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { waitForAddress } from './address.ts';
import { kept, markOpened, stopKeeper } from './keeper.ts';

/** `onMove` tells when the spare address changes. `better` arrives only if the spare address won and Cloudflare, which is much faster, opens later. */
export interface Door { url: string; stop: () => void; lost: Promise<string>; better?: Promise<Door>; onMove?: (fn: (url: string) => void) => void }
interface Options { spareMs: number; limitMs: number; record: (line: string) => void }

/** The address in a line printed by localhost.run, or null. Its greeting also has links, which are not the address. */
export function sshAddress(line: string): string | null {
  const host = /(?:^|[\s"/])((?:[a-z0-9-]+\.)+lhr\.(?:life|rocks))\b/i.exec(line)?.[1];
  return host ? `https://${host.toLowerCase()}` : null;
}

async function opensGame(url: string): Promise<boolean> {
  try {
    const get = async (path: string) => (await fetch(url + path, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(5000) })).text();
    return await get('/health') === 'ok' && (await get('/')).includes('telegram-web-app.js');
  } catch { return false; }
}

async function untilOpen(url: string, stop: AbortSignal) {
  while (!stop.aborted) {
    if (await opensGame(url)) return;
    await sleep(2000, undefined, { signal: stop });
  }
  throw new Error('stopped');
}

async function cloudflare(port: number, stop: AbortSignal, record: Options['record']): Promise<Door> {
  // The tunnel lives in a background process that outlasts this one, see keeper.ts.
  const start = () => spawn(process.execPath, [fileURLToPath(new URL('./keeper.ts', import.meta.url)), String(port)], { detached: true, stdio: 'ignore' }).unref();
  const pause = (ms: number) => sleep(ms, undefined, { signal: stop });
  let k = kept();
  const old = k?.url;
  if (old && k?.opened) {
    record(`trying the kept address ${old}`);
    for (let i = 0; i < 5 && !await opensGame(old); i++) { if (i === 4) k = null; else await pause(2000); }
    if (!k) { record('the kept address is dead'); stopKeeper(); }
  }
  if (!k || k.error) { stopKeeper(); start(); }
  for (let i = 0; !k?.url; i++) {
    await pause(200);
    k = kept();
    if (k?.error) throw new Error(k.error);
    if (!k && i > 50) throw new Error('the background tunnel did not start');
  }
  const url = k!.url!;
  record(`cloudflare address ${url}`);
  if (!k!.opened) {
    if (process.env.DNS_CHECK !== 'off' && !await waitForAddress(new URL(url).hostname, 3600_000, 1000, undefined, stop)) await pause(15000);
    await untilOpen(url, stop);
    markOpened(url);
  }
  const lost = (async () => { while (kept()?.url === url) await sleep(5000); return 'cloudflared stopped'; })();
  return { url, stop: () => {}, lost };
}

async function localhostRun(port: number, stop: AbortSignal, record: Options['record']): Promise<Door> {
  let current: string | null = null, opened = false, ssh: ChildProcess, use: (url: string) => void = () => {};
  let ready: (url: string) => void, gone: (why: string) => void;
  const first = new Promise<string>((done) => { ready = done; }), lost = new Promise<string>((done) => { gone = done; });
  // It changes the address every now and then, and connections drop. The game goes on at the new address.
  const heard = async (url: string) => {
    if (url === current) return;
    current = url;
    await untilOpen(url, stop);
    if (current !== url) return;
    if (opened) { record(`new spare address ${url}`); use(url); } else { opened = true; ready(url); }
  };
  const connect = () => {
    if (stop.aborted) return;
    // Its own known_hosts file keeps the person's SSH settings untouched. The input stays open: closing it could end the session.
    const child = ssh = spawn(process.env.SSH_BIN ?? 'ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'UserKnownHostsFile=data/known_hosts',
      '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=30',
      '-R', `80:127.0.0.1:${port}`, 'nokey@localhost.run', '--', '--output', 'json'], { stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.on('error', () => {});
    child.on('error', (e) => gone(e.message));
    child.on('exit', (code) => {
      record(`localhost.run: ssh stopped (${code})`);
      if (opened) setTimeout(connect, 3000); else gone(`ssh stopped (${code})`);
    });
    for (const out of [child.stdout, child.stderr]) {
      let rest = '';
      out.setEncoding('utf8').on('data', (d: string) => {
        const lines = (rest + d).split('\n');
        rest = lines.pop()!;
        for (const line of lines) {
          if (line.trim()) record(`localhost.run: ${line.trim()}`);
          const url = sshAddress(line);
          if (url) heard(url).catch(() => {});
        }
      });
    }
  };
  connect();
  const close = () => { ssh.kill(); };
  stop.addEventListener('abort', close);
  return Promise.race([
    first.then((url): Door => ({ url, stop: close, lost, onMove: (fn) => { use = fn; } })),
    lost.then((why) => { throw new Error(why); }),
  ]);
}

export async function openDoor(port: number, { spareMs, limitMs, record }: Options): Promise<Door> {
  const stops = [new AbortController(), new AbortController()];
  const kill = () => stops.forEach((s) => s.abort());
  process.on('exit', kill);
  const note = (name: string) => (e: Error) => { record(`${name} failed: ${e.message}`); throw e; };
  const main = cloudflare(port, stops[0].signal, record).catch(note('cloudflare'));
  const spare = Promise.race([sleep(spareMs), main.then(() => new Promise<never>(() => {}), () => {})])
    .then(() => { stops[1].signal.throwIfAborted(); record('starting localhost.run'); return localhostRun(port, stops[1].signal, record); }).catch(note('localhost.run'));
  const limit = new AbortController();
  try {
    const won = await Promise.race([
      Promise.any([main, spare.then((door): Door => ({ ...door, better: main }))]),
      sleep(limitMs, undefined, { signal: limit.signal }).then(() => { throw new Error('time is up'); }),
    ]);
    record(`using ${won.url}`);
    if (won.better) won.better.catch(() => {}); else stops[1].abort();
    return { ...won, stop: kill };
  } catch (e) { kill(); throw e; } finally { limit.abort(); }
}
