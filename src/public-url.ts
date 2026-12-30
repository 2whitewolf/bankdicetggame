/** The https address of the hosted game, for the bot's buttons. Set PUBLIC_URL; Render and Railway give theirs by themselves. */
export function publicUrl(env: Record<string, string | undefined>): string | null {
  const raw = (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || env.RAILWAY_PUBLIC_DOMAIN || '').trim();
  if (!raw) return null;
  const url = URL.parse(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  if (url?.protocol !== 'https:') throw new Error('PUBLIC_URL must be an https address, for example https://game.example.com');
  return url.origin;
}
