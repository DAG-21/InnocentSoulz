const CLOUDFLARE_TEST_SITEKEY = '1x00000000000000000000AA'; // always passes; never for production

export function resolveTurnstileSiteKey(value: string | undefined, nodeEnv: string | undefined): string {
  if (value) return value;
  if (nodeEnv !== 'production') return CLOUDFLARE_TEST_SITEKEY;
  throw new Error('NEXT_PUBLIC_TURNSTILE_SITEKEY is not set. Production builds require a real Turnstile site key.');
}
