import { createHmac, timingSafeEqual } from 'node:crypto';

export interface Identity { id: number; name: string; startParam: string | null }

/** Checks the signed sign-in data Telegram gives a Mini App. Returns null if it is forged or too old. */
export function verifyInitData(initData: string, botToken: string, now = Date.now(), maxAgeSec = 86400): Identity | null {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') ?? '';
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const text = [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', key).update(text).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;
  const age = now / 1000 - Number(params.get('auth_date'));
  if (!(age < maxAgeSec)) return null;
  try {
    const u = JSON.parse(params.get('user') ?? '');
    if (!Number.isSafeInteger(u.id)) return null;
    return { id: u.id, name: [u.first_name, u.last_name].filter(Boolean).join(' '), startParam: params.get('start_param') };
  } catch { return null; }
}
