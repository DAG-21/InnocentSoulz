import { describe, expect, it } from 'vitest';
import { authCookieOptions } from './cookies';

describe('authCookieOptions', () => {
  it('is always httpOnly and lax, and keeps the library options', () => {
    expect(authCookieOptions({ path: '/', maxAge: 400, httpOnly: false, sameSite: 'none' }, 'development')).toEqual({
      path: '/',
      maxAge: 400,
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
    });
    expect(authCookieOptions(undefined, undefined).httpOnly).toBe(true);
  });
  it('is Secure in production only', () => {
    expect(authCookieOptions({}, 'production').secure).toBe(true);
    expect(authCookieOptions({ secure: true }, 'test').secure).toBe(false);
  });
});
