import { describe, expect, it } from 'vitest';
import { clientIp, sha256 } from './http.ts';

const req = (headers: Record<string, string>) => new Request('http://x/', { headers });

describe('shared http helpers', () => {
  it('sha256 is deterministic lowercase hex', async () => {
    const h = await sha256('abc');
    expect(h).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256('abc')).toBe(h);
  });
  it('clientIp prefers cf-connecting-ip', () => {
    expect(clientIp(req({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2, 3.3.3.3' }))).toBe('1.1.1.1');
  });
  it('clientIp falls back to the last x-forwarded-for entry, then unknown', () => {
    expect(clientIp(req({ 'x-forwarded-for': '9.9.9.9, 2.2.2.2, 3.3.3.3' }))).toBe('3.3.3.3');
    expect(clientIp(req({}))).toBe('unknown');
  });
});
