/** Where the hosted game lives. The PUBLIC_URL environment variable, if set, wins. */
export const HOSTED_URL = 'https://bodea.pray-together.org';

/** The https address of the hosted game, for the bot's buttons. */
export function publicUrl(env: Record<string, string | undefined>): string {
  const raw = (env.PUBLIC_URL ?? '').trim() || HOSTED_URL;
  const url = URL.parse(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  if (url?.protocol !== 'https:') throw new Error('PUBLIC_URL must be an https address, for example https://game.example.com');
  return url.origin;
}
