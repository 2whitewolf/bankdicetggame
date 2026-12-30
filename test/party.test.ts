import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Runs the launcher with stand-ins for Telegram and for the tunnel program.
for (const slow of [false, true]) test(`party: starts everything and leads a player from the group to the game${slow ? ', when Cloudflare is slow' : ''}`, { timeout: 50000, skip: process.platform === 'win32' }, async () => {
  const inbox: object[] = [], sent: any[] = [];
  let drops = 1; // the first connection to Telegram breaks: the launcher must try again
  const api = createServer((req, res) => {
    if (drops-- > 0) return void req.socket.destroy();
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      const method = req.url!.split('/').at(-1)!, p = body ? JSON.parse(body) : {};
      let result: any = true;
      if (method === 'getMe') result = { id: 9, is_bot: true, first_name: 'Bank', username: 'bank_bot' };
      if (method === 'getUpdates') { await new Promise((r) => setTimeout(r, 20)); result = inbox.splice(0); }
      if (method === 'sendMessage') { sent.push(p); result = { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'group' } }; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise<void>((r) => api.listen(0, r));
  const dir = mkdtempSync(join(tmpdir(), 'bank-')), fake = join(dir, 'cloudflared'), fakeSsh = join(dir, 'ssh');
  const address = slow ? 'https://ab12.app.lhr.life' : 'https://fake-test.trycloudflare.com';
  writeFileSync(fake, `#!/bin/sh\necho run >> ${dir}/runs\necho "|  https://${slow ? 'fake-slow' : 'fake-test'}.trycloudflare.com  |" >&2\nexec sleep 100\n`);
  writeFileSync(fakeSsh, `#!/bin/sh
echo 'manage custom domains at https://admin.localhost.run/'
echo '{"type":"run.localhost.tunnel.registered","data":{"address":"ab12.app.lhr.life"}}'
sleep 1
echo '{"type":"run.localhost.tunnel.registered","data":{"address":"cd34.app.lhr.life"}}'
exec sleep 100
`);
  chmodSync(fake, 0o755); chmodSync(fakeSsh, 0o755);
  // The made-up address is answered locally by replacing fetch for it.
  const hook = join(dir, 'hook.mjs');
  writeFileSync(hook, `const f = globalThis.fetch; const t0 = Date.now(); globalThis.fetch = (u, o) => f(String(u).replace(Date.now() - t0 > 5000 ? 'https://fake-slow.trycloudflare.com' : 'none', 'http://127.0.0.1:3461').replace('${address}', 'http://127.0.0.1:3461').replace('https://cd34.app.lhr.life', 'http://127.0.0.1:3461'), o);`);
  const launch = () => spawn(process.execPath, ['--import', hook, resolve('src/party.ts')], {
    cwd: dir, env: { ...process.env, BOT_TOKEN: '9:x', PORT: '3461', TUNNEL_WAIT_MS: '20000', SPARE_MS: slow ? '100' : '15000', DNS_CHECK: 'off', SSH_BIN: fakeSsh, CLOUDFLARED_BIN: fake, TELEGRAM_API_ROOT: `http://127.0.0.1:${(api.address() as AddressInfo).port}` },
  });
  const child = launch();
  let out = '';
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d));
  try {
    const until = async (ok: () => unknown) => { while (!ok()) { assert.equal(child.exitCode, null, out); await new Promise((r) => setTimeout(r, 20)); } };
    await until(() => out.includes('Готово'));
    assert.match(out, /Игра доступна/);
    const say = (id: number, text: string, chat: object, len: number) => inbox.push({ update_id: ++n, message: { message_id: n, date: 0, chat, from: { id: 1, is_bot: false, first_name: 'A' }, text, entities: [{ type: 'bot_command', offset: 0, length: len }] } });
    let n = 0;
    say(1, '/newgame', { id: -5, type: 'group', title: 'G' }, 8);
    await until(() => sent.length === 1);
    const game = /^https:\/\/t\.me\/bank_bot\?start=([\w-]+)$/.exec(sent[0].reply_markup.inline_keyboard[0][0].url)![1];
    say(2, `/start ${game}`, { id: 1, type: 'private', first_name: 'A' }, 6);
    await until(() => sent.length === 2);
    assert.equal(sent[1].reply_markup.inline_keyboard[0][0].web_app.url, `${address}/?game=${game}`);
    say(3, '/newgame', { id: 1, type: 'private', first_name: 'A' }, 8);
    await until(() => sent.length === 3);
    const [[openKey], [share]] = sent[2].reply_markup.inline_keyboard;
    const own = /game=([\w-]+)$/.exec(openKey.web_app.url)![1];
    assert.notEqual(own, game);
    assert.equal(new URL(share.url).searchParams.get('url'), `https://t.me/bank_bot?start=${own}`);
    assert.ok(existsSync(join(dir, 'data/bank.db')));
    await new Promise((r) => setTimeout(r, 1500)); // past the wait limit: the game must keep running
    assert.equal(child.exitCode, null, out);
    if (slow) {
      await until(() => out.includes('Запасной адрес сменился'));
      assert.doesNotMatch(out, /быстрый адрес, игра переходит/);
      await until(() => out.includes('быстрый адрес, игра переходит'));
      say(4, `/start ${game}`, { id: 1, type: 'private', first_name: 'A' }, 6);
      await until(() => sent.length === 4);
      assert.equal(sent[3].reply_markup.inline_keyboard[0][0].web_app.url, `https://fake-slow.trycloudflare.com/?game=${game}`);
    }
    child.kill('SIGINT');
    assert.equal(await new Promise((r) => child.once('exit', r)), 0);
    if (!slow) {
      // A restart uses the same address at once, without a second tunnel.
      const again = launch();
      let text = '';
      again.stdout.on('data', (d) => (text += d));
      while (!text.includes('Готово')) { assert.equal(again.exitCode, null, text); await new Promise((r) => setTimeout(r, 20)); }
      assert.ok(text.includes(address));
      assert.equal(readFileSync(join(dir, 'runs'), 'utf8'), 'run\n');
      again.kill('SIGINT');
      await new Promise((r) => again.once('exit', r));
    }
    const keeper = JSON.parse(readFileSync(join(dir, 'data/tunnel.json'), 'utf8')).pid;
    await new Promise((r) => spawn(process.execPath, [resolve('src/keeper.ts'), 'stop'], { cwd: dir }).once('exit', r));
    await new Promise((r) => setTimeout(r, 300));
    assert.match(spawnSync('ps', ['-o', 'stat=', '-p', String(keeper)]).stdout.toString().trim(), /^(Z.*)?$/);
  } finally { child.kill('SIGKILL'); api.closeAllConnections(); api.close(); }
});

test('party: explains when Telegram cannot be reached, without showing the token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bank-'));
  const child = spawn(process.execPath, [resolve('src/party.ts')], { cwd: dir, env: { ...process.env, BOT_TOKEN: '9:secret', TELEGRAM_TRIES: '2', TELEGRAM_API_ROOT: 'http://127.0.0.1:1' } });
  let out = '';
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d));
  assert.equal(await new Promise((r) => child.once('close', r)), 1);
  assert.match(out, /Игра исправна/);
  assert.doesNotMatch(out, /secret/);
});
