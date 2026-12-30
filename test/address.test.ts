import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForAddress } from '../src/address.ts';
import { sshAddress } from '../src/door.ts';

const refuse = (code: string) => Promise.reject(Object.assign(new Error(code), { code }));

test('address: keeps waiting while the address does not exist yet', async () => {
  let n = 0;
  assert.equal(await waitForAddress('a.example.com', 5000, 1, () => (++n < 6 ? refuse('ENOTFOUND') : Promise.resolve(['1.2.3.4']))), true);
  assert.equal(n, 6);
});

test('address: gives up quickly when the network blocks lookups, and at the time limit', async () => {
  let n = 0;
  assert.equal(await waitForAddress('a.example.com', 5000, 1, () => { n++; return refuse('ETIMEOUT'); }), false);
  assert.equal(n, 3);
  assert.equal(await waitForAddress('a.example.com', 30, 1, () => refuse('ENOTFOUND')), false);
});

test('address: finds the localhost.run address and ignores its other links', () => {
  assert.equal(sshAddress('{"type":"run.localhost.tunnel.registered","data":{"address":"ab12.app.lhr.life"}}'), 'https://ab12.app.lhr.life');
  assert.equal(sshAddress('ab12.lhr.life tunneled with tls termination, https://ab12.lhr.life'), 'https://ab12.lhr.life');
  assert.equal(sshAddress('To set up custom domains go to https://admin.localhost.run/'), null);
});
