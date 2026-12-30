import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startBot } from '../src/bot.ts';
import { Store } from '../src/store.ts';
import { Tables } from '../src/table.ts';

// A stand-in for Telegram: hands the bot scripted messages and records what it sends.
test('bot: /newgame posts a join link, a second one does not replace it, /endgame is admin only', { timeout: 10000 }, async () => {
  const inbox: object[] = [], sent: any[] = [];
  let n = 0;
  const api = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      const method = req.url!.split('/').at(-1)!, p = body ? JSON.parse(body) : {};
      let result: any = true;
      if (method === 'getMe') result = { id: 9, is_bot: true, first_name: 'Bank', username: 'bank_bot' };
      if (method === 'getUpdates') { await new Promise((r) => setTimeout(r, 10)); result = inbox.splice(0); }
      if (method === 'getChatMember') result = { status: 'member', user: { id: p.user_id } };
      if (method === 'sendMessage') { sent.push(p); result = { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'group' } }; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise<void>((r) => api.listen(0, r));
  const tables = new Tables(new Store(':memory:'));
  const bot = await startBot(tables, '9:x', `http://localhost:${(api.address() as AddressInfo).port}`);
  const say = async (id: number, text: string, type = 'group') => {
    const before = sent.length;
    inbox.push({ update_id: ++n, message: { message_id: n, date: 0, chat: { id: -5, type, title: 'G' }, from: { id, is_bot: false, first_name: `U${id}` }, text, entities: [{ type: 'bot_command', offset: 0, length: text.length }] } });
    while (sent.length === before) await new Promise((r) => setTimeout(r, 5));
    return sent.at(-1);
  };
  const first = await say(1, '/newgame');
  const g = tables.activeInChat(-5)!;
  assert.equal(g.adminId, 1);
  assert.equal(first.reply_markup.inline_keyboard[0][0].url, `https://t.me/bank_bot?startapp=${g.id}`);
  assert.match((await say(2, '/newgame')).text, /уже открыта/);
  assert.match((await say(2, '/endgame')).text, /только ведущий/);
  assert.match((await say(1, '/endgame')).text, /закрыта/);
  assert.equal(tables.activeInChat(-5), undefined);
  // Playing a round posts nothing.
  await say(1, '/newgame');
  const live = tables.activeInChat(-5)!, count = sent.length;
  for (const id of [1, 2]) tables.act(live.id, id, `U${id}`, { t: 'join' });
  tables.act(live.id, 1, 'U1', { t: 'start' }); tables.act(live.id, 1, 'U1', { t: 'roll' });
  for (const id of [1, 2]) tables.act(live.id, id, `U${id}`, { t: 'bank', round: 1 });
  assert.equal(live.history.length, 1);
  tables.act(live.id, 1, 'U1', { t: 'disqualify', player: 2 });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(live.status, 'finished');
  assert.equal(sent.length, count);
  await bot.stop();
  tables.close(); api.closeAllConnections(); api.close();
});
