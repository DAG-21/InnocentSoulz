const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Destructive test helpers must only ever talk to a local database. Throws unless the URL parses and its
 * hostname (the part after any userinfo) is loopback.
 */
export function assertLoopbackDbUrl(raw: string): string {
  let host: string;
  try {
    host = new URL(raw).hostname.toLowerCase();
  } catch {
    throw new Error('Refusing to run: the test database URL is not a valid URL');
  }
  if (!LOOPBACK.has(host)) {
    throw new Error(`Refusing to run destructive tests against non-local database host "${host}"`);
  }
  return raw;
}
