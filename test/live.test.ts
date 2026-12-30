import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { verifyInitData } from '../src/auth.ts';
import { startServer } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { Tables } from '../src/table.ts';

const TOKEN = '1:test';
function sign(user: object, start: string, date = Math.floor(Date.now() / 1000)) {
  const f: Record<string, string> = { auth_date: String(date), start_param: start, user: JSON.stringify(user), signature: 'x' };
  const text = Object.keys(f).sort().map((k) => `${k}=${f[k]}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  return new URLSearchParams({ ...f, hash: createHmac('sha256', key).update(text).digest('hex') }).toString();
}

test('forged, altered and old sign-ins are refused', () => {
  const ok = sign({ id: 5, first_name: 'Ana' }, 'g');
  assert.deepEqual(verifyInitData(ok, TOKEN), { id: 5, name: 'Ana', startParam: 'g' });
  assert.equal(verifyInitData(ok.replace('Ana', 'Bob'), TOKEN), null);
  assert.equal(verifyInitData(ok, '2:other'), null);
  assert.equal(verifyInitData(sign({ id: 5 }, 'g', 1000), TOKEN), null);
  assert.equal(verifyInitData('', TOKEN), null);
});

test('15 players finish a 10-round game over live connections, all seeing the same table', { timeout: 60000 }, async () => {
  const tables = new Tables(new Store(':memory:'), { lockMs: 4, turnMs: 60, betweenMs: 10 });
  const server = startServer(tables, 0, TOKEN);
  await new Promise((r) => server.http.once('listening', r));
  const port = (server.http.address() as AddressInfo).port;
  const g = tables.create(-1, 1);

  const finals = await Promise.all(Array.from({ length: 15 }, (_, i) => new Promise<any>((done, fail) => {
    const id = i + 1, goal = 20 + i * 12, ws = new WebSocket(`ws://localhost:${port}/ws`);
    const send = (m: object) => ws.send(JSON.stringify(m));
    let joined = false, started = false;
    ws.on('error', fail);
    ws.on('open', () => send({ t: 'hello', initData: sign({ id, first_name: `P${id}` }, g.id) }));
    ws.on('message', (raw) => {
      const s = JSON.parse(String(raw));
      if (s.t === 'error') return s.fatal ? fail(new Error(s.message)) : undefined;
      const me = s.players.find((p: any) => p.id === id);
      if (s.status === 'lobby') {
        if (!me && !joined) { joined = true; send({ t: 'join' }); }
        if (id === 1 && s.players.length === 15 && !started) { started = true; send({ t: 'rounds', rounds: 10 }); send({ t: 'start' }); }
      } else if (s.status === 'finished') done(s);
      else if (s.status === 'playing' && me.banked === null) {
        if (s.pot >= goal) send({ t: 'bank', round: s.round });
        else if (s.turn === id && id !== 7) setTimeout(() => send({ t: 'roll' }), s.lockMs + 1); // player 7 never rolls
      }
    });
  })));
  server.close(); tables.close();
  const end = tables.get(g.id)!;
  assert.equal(end.history.length, 10);
  for (const p of end.players) assert.equal(p.total, end.history.reduce((n, r) => n + r.scores[p.id]!, 0));
  for (const f of finals) assert.deepEqual([f.winners, f.players.map((p: any) => p.total)], [end.winners, end.players.map((p) => p.total)]);
});

test('the page is compressed, and screens hear about a faster address, also when they open later', async () => {
  const tables = new Tables(new Store(':memory:')), server = startServer(tables, 0, TOKEN);
  await new Promise((r) => server.http.once('listening', r));
  const at = `localhost:${(server.http.address() as AddressInfo).port}`, g = tables.create(-1, 1);
  const page = await fetch(`http://${at}/app.js`, { headers: { 'accept-encoding': 'gzip' } });
  assert.ok(Number(page.headers.get('content-length')) < 7000);
  assert.match(await page.text(), /function connect/);
  assert.equal((await fetch(`http://${at}/app.js`, { headers: { 'if-none-match': page.headers.get('etag')! } })).status, 304);
  const screen = (id: number) => {
    const ws = new WebSocket(`ws://${at}/ws`), got: any[] = [];
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', initData: sign({ id, first_name: 'P' }, g.id) })));
    ws.on('message', (raw) => got.push(JSON.parse(String(raw))));
    return { ws, got, until: async (t: string) => { while (!got.some((m) => m.t === t)) await new Promise((r) => setTimeout(r, 5)); return got.find((m) => m.t === t); } };
  };
  const early = screen(1);
  await early.until('state');
  assert.match(early.ws.extensions, /permessage-deflate/);
  server.move('https://fast.example');
  assert.equal((await early.until('move')).url, 'https://fast.example');
  assert.equal((await screen(2).until('move')).url, 'https://fast.example');
  server.close(); tables.close();
});

test('a restart keeps the running game', () => {
  const store = new Store(':memory:'), timing = { lockMs: 0, turnMs: 5000, betweenMs: 50 };
  const a = new Tables(store, timing, () => [5, 6]);
  const g = a.create(-1, 1);
  a.act(g.id, 1, 'A', { t: 'join' }); a.act(g.id, 2, 'B', { t: 'join' });
  a.act(g.id, 1, 'A', { t: 'start' }); a.act(g.id, 1, 'A', { t: 'roll' });
  a.close();
  const b = new Tables(store, timing);
  assert.equal(b.activeInChat(-1)!.pot, 11);
  assert.equal(b.activeInChat(-1)!.turn, 2);
  b.close();
});
