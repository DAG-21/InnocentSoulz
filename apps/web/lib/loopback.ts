const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Destructive test helpers must only ever talk to a local database. Throws unless the URL parses and its
 * hostname (the part after any userinfo) is loopback.
 */
export function assertLoopbackDbUrl(raw: string): string {
  let host: string;
  let url: URL;
  try {
    url = new URL(raw);
    host = url.hostname.toLowerCase();
  } catch {
    throw new Error('Refusing to run: the test database URL is not a valid URL');
  }
  // postgres.js lets ?host= / ?hostaddr= override the URL host, so the hostname alone proves nothing.
  for (const key of url.searchParams.keys()) {
    if (['host', 'hostaddr'].includes(key.toLowerCase())) {
      throw new Error(`Refusing to run: the test database URL carries a "${key}" query parameter that could override the host`);
    }
  }
  if (!LOOPBACK.has(host)) {
    throw new Error(`Refusing to run destructive tests against non-local database host "${host}"`);
  }
  return raw;
}
