import { Resolver, resolve4, resolveNs } from 'node:dns/promises';

export type Lookup = (host: string) => Promise<unknown>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks the name servers that own the domain directly, so the system never sees a "no such address" answer. */
async function ownerLookup(host: string): Promise<Lookup> {
  const names = await resolveNs(host.split('.').slice(-2).join('.'));
  const ips = (await Promise.all(names.slice(0, 2).map((n) => resolve4(n)))).flat();
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  resolver.setServers(ips);
  return (h) => resolver.resolve4(h);
}

/**
 * Waits until a brand-new address exists in DNS. Opening it earlier makes the computer remember
 * "no such address" for a while, and Telegram on that computer then shows an error page.
 * Returns false if the address did not appear in time or this network blocks such lookups.
 */
export async function waitForAddress(host: string, limitMs = 60000, pauseMs = 1000, lookup?: Lookup, stop?: AbortSignal): Promise<boolean> {
  const end = Date.now() + limitMs;
  let blocked = 0;
  while (Date.now() < end && blocked < 3 && !stop?.aborted) {
    try {
      lookup ??= await ownerLookup(host);
      await lookup(host);
      return true;
    } catch (e: any) {
      blocked = lookup && ['ENOTFOUND', 'ENODATA'].includes(e?.code) ? 0 : blocked + 1;
    }
    await sleep(pauseMs);
  }
  return false;
}
