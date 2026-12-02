import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { expect, request as pwRequest, test, type BrowserContext, type Page } from '@playwright/test';
import { withDb } from './db';

const SUPABASE_URL = 'http://127.0.0.1:55321';
const APP_URL = 'http://localhost:3417';
// Local Supabase demo keys (public, identical on every local stack).
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const RUN = Date.now().toString(36);
const PASSWORD = 'e2e-password-123';
const ADMIN_EMAIL = `e2e-admin-${RUN}@example.com`;
const USER_EMAIL = `e2e-user-${RUN}@example.com`;

/** Creates the admin through the documented script (scripts/make-admin.mjs). */
function makeAdminViaScript(email: string, password: string) {
  execFileSync(process.execPath, ['scripts/make-admin.mjs', email, password], {
    env: { ...process.env, SUPABASE_URL: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY },
    stdio: 'pipe',
  });
}

async function createPlainUser(email: string, password: string): Promise<string> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!res.ok) throw new Error(`create user failed: ${res.status} ${await res.text()}`);
  return (await res.json()).id;
}

/** Signs in with the same cookie format the app uses and returns the cookies. */
async function sessionCookies(email: string, password: string) {
  const jar = new Map<string, string>();
  const supabase = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach((c) => jar.set(c.name, c.value)),
    },
  });
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  await new Promise((r) => setTimeout(r, 200));
  return [...jar].map(([name, value]) => ({ name, value }));
}

const addSession = (context: BrowserContext, cookies: { name: string; value: string }[]) =>
  context.addCookies(cookies.map((c) => ({ ...c, url: APP_URL })));

async function loginAsAdmin(page: Page) {
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Admin overview' })).toBeVisible({ timeout: 60_000 }); // first dev compile is slow
}

async function seedBlip(animalType: string, photos = 0) {
  const id = randomUUID();
  await withDb(
    (sql) => sql`insert into blips (id, location, animal_type, need, description, contact_phone)
                 values (${id}, st_setsrid(st_makepoint(72.95, 19.2), 4326)::geography, ${animalType}, 'injured', 'spam report', '+15550001')`,
  );
  const paths: string[] = [];
  for (let i = 0; i < photos; i++) {
    const path = `e2e-admin/${id}/${i}.png`;
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/blip-photos/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${SERVICE_KEY}`, 'content-type': 'image/png' },
      body: PNG,
    });
    if (!res.ok) throw new Error(`photo upload failed: ${res.status} ${await res.text()}`);
    await withDb((sql) => sql`insert into blip_photos (blip_id, path, kind) values (${id}, ${path}, 'animal')`);
    paths.push(path);
  }
  return { id, paths };
}

function expectAdminHeaders(h: Record<string, string>) {
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['x-robots-tag']).toContain('noindex');
  expect(h['cache-control']).toContain('no-store');
}

const photoUrl = (path: string) => `${SUPABASE_URL}/storage/v1/object/public/blip-photos/${path}`;

test.beforeAll(() => {
  makeAdminViaScript(ADMIN_EMAIL, PASSWORD);
});

test.afterAll(async () => {
  await withDb(async (sql) => {
    await sql`delete from auth.users where email like ${`e2e-%-${RUN}@example.com`}`; // helpers cascade
    await sql`delete from blips where animal_type like 'e2eadmin-%'`;
    await sql`delete from resources where source = 'admin_csv' and name like 'E2E %'`;
    await sql`update settings set value = '3000' where key = 'alert_radius_m'`;
  });
});

test('anonymous is redirected from /admin', async ({ page }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login$/);
  await expect(page.getByRole('heading', { name: 'Admin sign in' })).toBeVisible();
  await page.goto('/admin/blips');
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test('non-admin is redirected from /admin', async ({ page, context }) => {
  await createPlainUser(USER_EMAIL, PASSWORD);
  // A signed-in, non-admin session cookie gets nowhere.
  await addSession(context, await sessionCookies(USER_EMAIL, PASSWORD));
  for (const path of ['/admin', '/admin/settings', '/admin/helpers']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/admin\/login$/);
  }
  // And the login form refuses a valid non-admin account.
  await page.getByLabel('Email').fill(USER_EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('p[role=alert]')).toContainText('not an admin');
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test('admin pages are private: noindex, no-store, not frameable', async ({ page }) => {
  const res = await page.goto('/admin/login');
  expect(res!.headers()['x-frame-options']).toBe('DENY');
  expect(res!.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(res!.headers()['x-robots-tag']).toContain('noindex');
  expect(res!.headers()['cache-control']).toContain('no-store');
});

test('every /admin response carries the privacy headers: redirects, 404 and server action redirects', async ({ page }) => {
  // Anonymous redirect (not followed).
  const anon = await pwRequest.newContext({ baseURL: APP_URL });
  const r1 = await anon.get('/admin', { maxRedirects: 0 });
  expect(r1.status()).toBeGreaterThanOrEqual(300);
  expect(r1.status()).toBeLessThan(400);
  expectAdminHeaders(r1.headers());
  await anon.dispose();
  // Non-admin redirect.
  await createPlainUser(`e2e-hdr-${RUN}@example.com`, PASSWORD);
  const cookies = await sessionCookies(`e2e-hdr-${RUN}@example.com`, PASSWORD);
  const user = await pwRequest.newContext({
    baseURL: APP_URL,
    extraHTTPHeaders: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') },
  });
  const r2 = await user.get('/admin/settings', { maxRedirects: 0 });
  expect(r2.status()).toBeGreaterThanOrEqual(300);
  expect(r2.status()).toBeLessThan(400);
  expectAdminHeaders(r2.headers());
  await user.dispose();
  // Not-found page under /admin (as an admin, since visitors are redirected first).
  await loginAsAdmin(page);
  const r3 = await page.goto('/admin/does-not-exist');
  expect(r3!.status()).toBe(404);
  expectAdminHeaders(r3!.headers());
});

test('admin session cookies are HttpOnly and invisible to page scripts', async ({ page, context }) => {
  const setCookies: string[] = [];
  page.on('response', async (res) => {
    if (res.request().method() === 'POST' && res.url().endsWith('/admin/login')) {
      setCookies.push(...(await res.headersArray()).filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value));
    }
  });
  await loginAsAdmin(page);
  const auth = setCookies.filter((c) => c.startsWith('sb-'));
  expect(auth.length).toBeGreaterThan(0);
  for (const c of auth) {
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Lax/i);
    expect(c).not.toMatch(/;\s*Secure/i); // Secure is production-only (unit tested in lib/admin/cookies.test.ts)
  }
  const jar = (await context.cookies()).filter((c) => c.name.startsWith('sb-'));
  expect(jar.length).toBeGreaterThan(0);
  expect(jar.every((c) => c.httpOnly)).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain('sb-');
  // Signing out clears the cookies; the clearing Set-Cookie headers must be HttpOnly too.
  const clearing: string[] = [];
  page.on('response', async (res) => {
    if (res.request().method() === 'POST') {
      clearing.push(...(await res.headersArray()).filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value));
    }
  });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => clearing.filter((c) => c.startsWith('sb-')).length).toBeGreaterThan(0);
  for (const c of clearing.filter((c) => c.startsWith('sb-'))) {
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Lax/i);
  }
  // The public app still works without any session.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'InnocentSoulz' })).toBeVisible();
});

test('admin changes the alert radius setting and matching uses the new value', async ({ page }) => {
  const blip = await seedBlip('e2eadmin-radius');
  const helperId = randomUUID();
  // About 5 km north of the blip: outside the default 3000 m, inside 8000 m.
  await withDb(async (sql) => {
    await sql`insert into auth.users (id, instance_id, aud, role, email)
              values (${helperId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${`e2e-helper-${RUN}@example.com`})`;
    await sql`insert into helpers (id, type, name, phone, base_location)
              values (${helperId}, 'volunteer', 'Radius helper', '+15550002', st_setsrid(st_makepoint(72.95, 19.245), 4326)::geography)`;
    await sql`update settings set value = '3000' where key = 'alert_radius_m'`;
  });
  const matches = () =>
    withDb(async (sql) => {
      const rows = await sql`select id from helpers_within(${blip.id}) where id = ${helperId}`;
      return rows.length;
    });
  expect(await matches()).toBe(0);

  await loginAsAdmin(page);
  await page.goto('/admin/settings');
  await expect(page.getByLabel('Alert radius (metres)')).toHaveValue('3000');
  await page.getByLabel('Alert radius (metres)').fill('8000');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('status')).toContainText('Settings saved');
  expect(await matches()).toBe(1);

  // Invalid values are refused and change nothing.
  await page.getByLabel('Alert radius (metres)').fill('99');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('status')).toContainText('not saved');
  await expect(page.getByText('must be a whole number from 100 to 50000')).toBeVisible();
  expect(await matches()).toBe(1);
});

test('admin removes a spam blip and it leaves the public map and its photos are gone from storage', async ({ page }) => {
  const spam = await seedBlip('e2eadmin-spam', 2);
  const keep = await seedBlip('e2eadmin-keep');
  const publicIds = async () => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/public_blips?select=id`, { headers: { apikey: ANON_KEY } });
    return ((await res.json()) as { id: string }[]).map((r) => r.id);
  };
  expect(await publicIds()).toContain(spam.id);
  expect((await fetch(photoUrl(spam.paths[0]!))).status).toBe(200);

  await loginAsAdmin(page);
  await page.goto('/admin/blips');
  const row = page.getByRole('row').filter({ hasText: 'e2eadmin-spam' });
  await expect(row).toContainText('+15550001'); // contact phone is visible to admins only
  await row.getByRole('link', { name: /^Remove/ }).click();
  // Explicit confirmation step: nothing is removed yet.
  await expect(page.getByRole('alertdialog')).toContainText('cannot be undone');
  expect(await publicIds()).toContain(spam.id);
  await page.getByRole('button', { name: 'Yes, remove permanently' }).click();
  await expect(page.getByRole('status')).toContainText('removed');

  expect(await publicIds()).not.toContain(spam.id);
  expect(await publicIds()).toContain(keep.id);
  for (const p of spam.paths) expect((await fetch(photoUrl(p))).status).not.toBe(200);
  const left = await withDb((sql) => sql`select count(*)::int as n from blip_photos where blip_id = ${spam.id}`);
  expect(left[0]!.n).toBe(0);
});

test('CSV import adds valid rows and reports invalid rows without importing them', async ({ page }) => {
  const csv = [
    'type,name,phone,address,lat,lng',
    'clinic,E2E Good Clinic,+91 (22) 5550-111 <b>,"1, Main Road",19.1,72.9',
    'zoo,E2E Bad Type,1,x,19.1,72.9',
    'ngo,E2E Bad Lat,1,x,95,72.9',
    'ngo,E2E Second Good,,,19.2,72.95',
    'ngo,E2E Second Good,,,19.2,72.95',
  ].join('\r\n');
  await loginAsAdmin(page);
  await page.goto('/admin/directory');
  await page.getByLabel('CSV file').setInputFiles({ name: 'dir.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Import' }).click();
  const summary = page.getByRole('region', { name: 'Import summary' });
  await expect(summary).toContainText('Imported 2 of 5 rows');
  await expect(summary).toContainText('1 duplicate');
  await expect(summary).toContainText('Line 3:');
  await expect(summary).toContainText('Line 4:');

  const rows = await withDb((sql) => sql`select name, phone from resources where name like 'E2E %' order by name`);
  expect(rows.map((r) => r.name)).toEqual(['E2E Good Clinic', 'E2E Second Good']);
  expect(rows[0]!.phone).toBe('+91 (22) 5550-111');

  // Importing the same file again adds nothing.
  await page.getByLabel('CSV file').setInputFiles({ name: 'dir.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Import' }).click();
  await expect(summary).toContainText('Imported 0 of 5 rows');
  await expect(page.getByRole('row', { name: /E2E Good Clinic/ })).toHaveCount(1);
});

test('admin adds a place, moves its pin, and the approximate note goes away', async ({ page }) => {
  const name = `E2E Place ${RUN}`;
  await loginAsAdmin(page);
  try {
    await page.goto('/admin/directory/new');
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Kind of place').selectOption('adoption');
    await page.getByLabel('Address (optional)').fill('Bandra West (map pin is approximate)');
    await page.getByRole('textbox', { name: 'Coordinates' }).fill('19.0600, 72.8300');
    await page.getByRole('button', { name: 'Add place' }).click();
    await expect(page.getByRole('status')).toContainText('The place was saved');

    const [row] = await withDb((sql) => sql`select id, type, address from resources where name = ${name}`);
    expect(row!.type).toBe('adoption');
    expect(row!.address).toContain('approximate');

    // The list flags it, and moving the pin on the edit page clears the note.
    await page.goto('/admin/directory');
    await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('approximate');
    await page.goto(`/admin/directory/${row!.id}`);
    await page.getByRole('textbox', { name: 'Coordinates' }).fill('19.0700, 72.8400');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('status')).toContainText('The place was saved');
    const [after] = await withDb((sql) => sql`select address, st_y(location::geometry) as lat from resources where id = ${row!.id}`);
    expect(after!.address).toBe('Bandra West');
    expect(Number(after!.lat)).toBeCloseTo(19.07, 4);

    // A bad coordinate is refused and nothing changes.
    await page.goto(`/admin/directory/${row!.id}`);
    await page.getByRole('textbox', { name: 'Coordinates' }).fill('not coordinates');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('alert').first()).toContainText('Fix the highlighted fields');
  } finally {
    await withDb((sql) => sql`delete from resources where name = ${name}`);
  }
});

test('a server action called by a non-admin session is refused', async ({ page }) => {
  const blip = await seedBlip('e2eadmin-alert');
  const alertId = randomUUID();
  await withDb((sql) => sql`insert into admin_alerts (id, blip_id, kind) values (${alertId}, ${blip.id}, 'no_helper_in_range')`);

  // Learn the resolve action's id from the admin page (React renders it as a hidden "$ACTION_ID_<id>" input).
  await loginAsAdmin(page);
  await page.goto('/admin/alerts');
  const fieldName = await page
    .locator('form', { has: page.locator(`input[name="alertId"][value="${alertId}"]`) })
    .locator('input[name^="$ACTION_ID_"]')
    .getAttribute('name');
  const actionId = fieldName!.replace('$ACTION_ID_', '');
  const state = async () => (await withDb((sql) => sql`select resolved from admin_alerts where id = ${alertId}`))[0]!.resolved;

  const replay = async (cookies: { name: string; value: string }[]) => {
    const api = await pwRequest.newContext({
      baseURL: APP_URL,
      extraHTTPHeaders: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') },
    });
    const res = await api.post('/admin/alerts', {
      // The progressive-enhancement form post a browser without JavaScript would send.
      multipart: { [`$ACTION_ID_${actionId}`]: '', alertId },
      maxRedirects: 0,
    });
    const out = { status: res.status(), headers: res.headers() };
    await api.dispose();
    return out;
  };

  // Non-admin session, and no session at all: refused (redirected to the login page), alert untouched.
  await createPlainUser(`e2e-action-${RUN}@example.com`, PASSWORD);
  const nonAdmin = await replay(await sessionCookies(`e2e-action-${RUN}@example.com`, PASSWORD));
  expect(nonAdmin.headers.location ?? '').toContain('/admin/login');
  expectAdminHeaders(nonAdmin.headers);
  expect(await state()).toBe(false);
  const anon = await replay([]);
  expect(anon.headers.location ?? '').toContain('/admin/login');
  expect(await state()).toBe(false);

  // Control: the same replayed request with the admin session works, so the refusals above are real.
  const adminCookies = (await page.context().cookies()).map((c) => ({ name: c.name, value: c.value }));
  const ok = await replay(adminCookies);
  expect(JSON.stringify(ok.headers)).not.toContain('/admin/login');
  expect(await state()).toBe(true);
});

test('admin lists lost blips with the new fields and labels the new alert kinds', async ({ page }) => {
  const id = randomUUID();
  await withDb(
    (sql) => sql`insert into blips (id, location, animal_type, need, description, contact_phone, reporter_name, urgent, animal_count, condition, landmark, still_there)
                 values (${id}, st_setsrid(st_makepoint(72.95, 19.2), 4326)::geography, 'e2eadmin-lost', 'lost', 'brown collar', '+15550777',
                         'Asha Reporter', true, 2, ${['can_move', 'aggressive_or_scared']}, 'Opposite the blue gate', true)`,
  );
  const lostAlert = randomUUID();
  const missedAlert = randomUUID();
  await withDb(
    (sql) => sql`insert into admin_alerts (id, blip_id, kind) values (${lostAlert}, ${id}, 'lost_animal_report'), (${missedAlert}, ${id}, 'no_helper_reached')`,
  );

  await loginAsAdmin(page);
  await page.goto('/admin/blips');
  const row = page.getByRole('row', { name: /e2eadmin-lost/ });
  await expect(row).toContainText('Lost animal');
  await expect(row).toContainText('urgent');
  await expect(row).toContainText('2 animals');
  await expect(row).toContainText('Can move, Aggressive or scared');
  await expect(row).toContainText('Landmark: Opposite the blue gate');
  await expect(row).toContainText('Still there: yes');
  await expect(row).toContainText('Can stay until help comes: unknown');
  await expect(row).toContainText('Asha Reporter');
  await expect(row).toContainText('+15550777');

  await page.goto('/admin/alerts');
  await expect(page.getByRole('row', { name: /Lost animal reported/ })).toContainText('e2eadmin-lost, Lost animal');
  await expect(page.getByRole('row', { name: /Helpers matched but none reached/ })).toBeVisible();
  await withDb((sql) => sql`delete from admin_alerts where id in (${lostAlert}, ${missedAlert})`);
});
