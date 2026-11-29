import { describe, expect, it } from 'vitest';
import { assertLoopbackDbUrl } from './loopback';

describe('assertLoopbackDbUrl', () => {
  it('accepts loopback hosts', () => {
    for (const u of [
      'postgresql://postgres:postgres@127.0.0.1:55322/postgres',
      'postgres://postgres@localhost/db',
      'postgres://u:p@[::1]:5432/db',
      'postgres://u:p@LOCALHOST:5432/db',
    ]) {
      expect(assertLoopbackDbUrl(u)).toBe(u);
    }
  });
  it('rejects remote hosts and addresses', () => {
    for (const u of [
      'postgres://u:p@db.example.com:5432/postgres',
      'postgres://u:p@10.0.0.5/db',
      'postgres://u:p@192.168.1.2/db',
      'postgres://u:p@127.0.0.1.evil.com/db',
      'postgres://u:p@localhost.evil.com/db',
    ]) {
      expect(() => assertLoopbackDbUrl(u), u).toThrow(/non-local/);
    }
  });
  it('rejects userinfo tricks', () => {
    expect(() => assertLoopbackDbUrl('postgres://localhost@evil.com/db')).toThrow(/non-local/);
    expect(() => assertLoopbackDbUrl('postgres://127.0.0.1:x@evil.com/db')).toThrow();
  });
  it('rejects host overrides in the query string', () => {
    for (const u of [
      'postgres://u:p@127.0.0.1/db?host=evil.com',
      'postgres://u:p@localhost/db?hostaddr=10.0.0.5',
      'postgres://u:p@localhost/db?hostAddr=10.0.0.5',
      'postgres://u:p@localhost/db?sslmode=require&HOST=evil.com',
    ]) {
      expect(() => assertLoopbackDbUrl(u), u).toThrow(/host/);
    }
    expect(assertLoopbackDbUrl('postgres://u:p@localhost/db?sslmode=disable')).toContain('sslmode');
  });
  it('rejects malformed or empty URLs', () => {
    for (const u of ['', 'not a url', '//localhost/db', 'localhost:5432']) {
      expect(() => assertLoopbackDbUrl(u), u).toThrow();
    }
  });
});
