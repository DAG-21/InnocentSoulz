#!/usr/bin/env node
// Creates an admin user, or promotes an existing user, by setting app_metadata.role = 'admin'
// through the Supabase Auth admin API.
//
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<service key> \
//     node apps/web/scripts/make-admin.mjs <email> [password]
//
// SUPABASE_URL falls back to NEXT_PUBLIC_SUPABASE_URL. The service-role key comes from the environment only
// (never commit it). With a password the account is created (or its password reset); without one, an existing
// user is promoted unchanged, and a new user gets a random password that is printed once.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export async function makeAdmin({ url, serviceKey, email, password }) {
  const base = url.replace(/\/$/, '');
  const headers = { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' };
  const call = async (method, path, body) => {
    const res = await fetch(`${base}/auth/v1/admin${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.msg ?? json.message ?? `HTTP ${res.status}`), { status: res.status });
    return json;
  };

  let existing;
  for (let page = 1; !existing; page++) {
    const { users = [] } = await call('GET', `/users?page=${page}&per_page=200`);
    existing = users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (users.length < 200) break;
  }
  if (existing) {
    const body = { app_metadata: { ...existing.app_metadata, role: 'admin' }, email_confirm: true };
    if (password) body.password = password;
    await call('PUT', `/users/${existing.id}`, body);
    return { id: existing.id, created: false, password: null };
  }
  const finalPassword = password ?? randomBytes(18).toString('base64url');
  const user = await call('POST', '/users', {
    email,
    password: finalPassword,
    email_confirm: true,
    app_metadata: { role: 'admin' },
  });
  return { id: user.id, created: true, password: password ? null : finalPassword };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [email, password] = process.argv.slice(2);
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!email || !url || !serviceKey) {
    console.error('Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node make-admin.mjs <email> [password]');
    process.exit(1);
  }
  if (password && password.length < 8) {
    console.error('Password must be at least 8 characters.');
    process.exit(1);
  }
  makeAdmin({ url, serviceKey, email, password })
    .then((r) => {
      console.log(`${r.created ? 'Created' : 'Promoted'} admin ${email} (${r.id}).`);
      if (r.password) console.log(`Generated password (shown once): ${r.password}`);
    })
    .catch((e) => {
      console.error(`Failed: ${e.message}`);
      process.exit(1);
    });
}
