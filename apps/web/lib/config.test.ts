import { describe, expect, it } from 'vitest';
import { resolveTurnstileSiteKey } from './config';

describe('resolveTurnstileSiteKey', () => {
  it('uses the configured key', () => expect(resolveTurnstileSiteKey('real', 'production')).toBe('real'));
  it('falls back to the Cloudflare test key outside production', () =>
    expect(resolveTurnstileSiteKey(undefined, 'development')).toBe('1x00000000000000000000AA'));
  it('throws a clear error in production without a key', () =>
    expect(() => resolveTurnstileSiteKey(undefined, 'production')).toThrow(/NEXT_PUBLIC_TURNSTILE_SITEKEY/));
});
