import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { publicUrl } from '../src/public-url.ts';

test('hosted: the address is read from the settings and cleaned up', () => {
  assert.equal(publicUrl({ PUBLIC_URL: 'https://game.example.com/' }), 'https://game.example.com');
  assert.equal(publicUrl({ PUBLIC_URL: ' game.example.com ' }), 'https://game.example.com');
  assert.equal(publicUrl({ RENDER_EXTERNAL_URL: 'https://bank.onrender.com' }), 'https://bank.onrender.com');
  assert.equal(publicUrl({ PUBLIC_URL: '' }), null);
  assert.throws(() => publicUrl({ PUBLIC_URL: 'http://game.example.com' }), /https/);
});

test('hosted: the bot\'s button opens the game at PUBLIC_URL', { timeout: 15000 }, async () => {
  const sent: any[] = [];
  let asked = false;
  const api = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      const method = req.url!.split('/').at(-1)!;
      let result: any = true;
      if (method === 'getMe') result = { id: 9, is_bot: true, first_name: 'Bank', username: 'bank_bot' };
      if (method === 'getUpdates') {
        await new Promise((r) => setTimeout(r, 20));
        result = asked ? [] : [{ update_id: 1, message: { message_id: 1, date: 0, chat: { id: 1, type: 'private', first_name: 'A' }, from: { id: 1, is_bot: false, first_name: 'A' }, text: '/newgame', entities: [{ type: 'bot_command', offset: 0, length: 8 }] } }];
        asked = true;
      }
      if (method === 'sendMessage') { sent.push(JSON.parse(body)); result = { message_id: 1, date: 0, chat: { id: 1, type: 'private' } }; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise<void>((r) => api.listen(0, r));
  const child = spawn(process.execPath, [resolve('src/main.ts')], { stdio: 'ignore', cwd: mkdtempSync(join(tmpdir(), 'bank-')), env: { ...process.env,
    BOT_TOKEN: '9:x', NODE_ENV: 'production', PORT: '3462', DB_PATH: 'bank.db', PUBLIC_URL: 'https://game.example.com', TELEGRAM_API_ROOT: `http://127.0.0.1:${(api.address() as AddressInfo).port}` } });
  try {
    while (!sent.length) { assert.equal(child.exitCode, null); await new Promise((r) => setTimeout(r, 20)); }
    assert.match(sent[0].reply_markup.inline_keyboard[0][0].web_app.url, /^https:\/\/game\.example\.com\/\?game=[\w-]+$/);
  } finally { child.kill('SIGKILL'); api.closeAllConnections(); api.close(); }
});
