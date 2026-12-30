import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import { verifyInitData } from './auth.ts';
import { RuleError, upNext, type Game } from './engine.ts';
import type { Tables } from './table.ts';

const FILES: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

interface Client { ws: WebSocket; id: number; name: string; game: string; alive: boolean }

/** What a screen needs. Times are sent as time left, so a wrong phone clock does no harm. */
function view(g: Game, me: number, online: Set<number>) {
  const now = Date.now();
  return {
    t: 'state', me, id: g.id, admin: g.adminId, status: g.status, round: g.round, maxRounds: g.maxRounds, rollNo: g.rollNo,
    pot: g.pot, turn: g.turn, next: upNext(g), lastRoll: g.lastRoll, order: g.order, nextOrder: g.nextOrder, winners: g.winners,
    lastRound: g.history.at(-1) ?? null, players: g.players.map((p) => ({ ...p, online: online.has(p.id) })),
    lockMs: Math.max(0, g.rollAt - now), leftMs: g.deadline === null ? null : Math.max(0, g.deadline - now),
  };
}

// The free tunnels can be very slow, so everything is sent compressed.
async function load(name: string) {
  const plain = await readFile(new URL(`../public/${name}`, import.meta.url));
  const [br, gz] = await Promise.all([promisify(brotliCompress)(plain), promisify(gzip)(plain)]);
  return { plain, br, gzip: gz, etag: `W/"${createHash('sha256').update(plain).digest('base64url').slice(0, 16)}"` };
}

/** The photo behind the game: public/background.jpg, .png or .webp. It can be changed while the game runs. */
async function photo() {
  for (const [ext, type] of [['webp', 'image/webp'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png']]) {
    const body = await readFile(new URL(`../public/background.${ext}`, import.meta.url)).catch(() => null);
    if (body) return { body, type, etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 16)}"` };
  }
  return null;
}

export function startServer(tables: Tables, port: number, botToken: string | null, host?: string) {
  const http = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path === '/health') { res.end('ok'); return; }
    if (path === '/background') {
      const p = await photo();
      if (!p) { res.writeHead(404).end(); return; }
      const head = { 'content-type': p.type, 'cache-control': 'no-cache', etag: p.etag, 'x-content-type-options': 'nosniff' };
      if (req.headers['if-none-match'] === p.etag) res.writeHead(304, head).end();
      else res.writeHead(200, { ...head, 'content-length': p.body.length }).end(p.body);
      return;
    }
    const file = FILES[path];
    if (!file) { res.writeHead(404).end(); return; }
    try {
      const page = await load(file[0]), accepts = String(req.headers['accept-encoding'] ?? '');
      const coding = /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : null;
      const head = { 'content-type': file[1], 'cache-control': 'no-cache', etag: page.etag, vary: 'accept-encoding', 'x-content-type-options': 'nosniff' };
      if (req.headers['if-none-match'] === page.etag) { res.writeHead(304, head).end(); return; }
      const body = coding ? page[coding] : page.plain;
      res.writeHead(200, { ...head, 'content-length': body.length, ...(coding && { 'content-encoding': coding }) }).end(body);
    } catch { res.writeHead(500).end(); }
  });
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 8192, perMessageDeflate: { threshold: 128 } });
  let better: string | null = null; // a faster address that open screens should change to
  const clients = new Set<Client>();

  const broadcast = (g: Game) => {
    const here = [...clients].filter((c) => c.game === g.id);
    const online = new Set(here.map((c) => c.id));
    for (const c of here) c.ws.send(JSON.stringify(view(g, c.id, online)));
  };
  tables.onChange(broadcast);

  wss.on('connection', (ws) => {
    let client: Client | null = null;
    const fail = (message: string, fatal = false) => ws.send(JSON.stringify({ t: 'error', message, fatal }));
    const giveUp = setTimeout(() => { if (!client) ws.close(); }, 10000);
    ws.on('error', () => ws.terminate());
    ws.on('pong', () => { if (client) client.alive = true; });
    ws.on('message', (raw) => {
      try {
        const m = JSON.parse(String(raw));
        if (!client) {
          if (m?.t !== 'hello') return;
          // Without a bot token this is a local trial, where screens may name themselves.
          const who = botToken ? verifyInitData(String(m.initData ?? ''), botToken)
            : { id: Number(m.dev?.id), name: String(m.dev?.name), startParam: null };
          if (!who || !Number.isSafeInteger(who.id)) return fail('Откройте игру из Telegram.', true);
          const g = tables.get(who.startParam ?? String(m.game ?? ''));
          if (!g) return fail('Игра не найдена. Попросите новое приглашение.', true);
          client = { ws, id: who.id, name: who.name, game: g.id, alive: true };
          clients.add(client);
          if (better) ws.send(JSON.stringify({ t: 'move', url: better }));
          broadcast(g);
        } else if (m && typeof m === 'object') tables.act(client.game, client.id, client.name, m);
      } catch (e) {
        if (e instanceof RuleError) fail(e.message);
        else if (!(e instanceof SyntaxError)) { console.error(e); fail('Что-то пошло не так. Попробуйте ещё раз.'); }
      }
    });
    ws.on('close', () => {
      clearTimeout(giveUp);
      if (!client) return;
      clients.delete(client);
      const g = tables.get(client.game);
      if (g) broadcast(g);
    });
  });

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }, 20000);
  http.on('close', () => clearInterval(heartbeat));
  http.listen(port, host);
  /** Tells every screen, open now or later, that the game also answers at a faster address. */
  const move = (url: string) => { better = url; for (const c of clients) c.ws.send(JSON.stringify({ t: 'move', url })); };
  return { http, move, close: () => { for (const c of wss.clients) c.terminate(); wss.close(); http.close(); } };
}
