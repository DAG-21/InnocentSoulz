import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { expect, test, type Page } from '@playwright/test';
import { withDb } from './db';

const SUPABASE_URL = 'http://127.0.0.1:55321';
const APP_URL = 'http://localhost:3417';
// Local Supabase demo keys (public, identical on every local stack).
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

const RUN = Date.now().toString(36);
const PASSWORD = 'e2e-password-123';
const ADMIN_EMAIL = `e2e-an-admin-${RUN}@example.com`;
const USER_EMAIL = `e2e-an-user-${RUN}@example.com`;

async function loginAsAdmin(page: Page) {
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Admin overview' })).toBeVisible({ timeout: 60_000 });
}

// Analytics counts every blip and helper, so each test starts from empty tables (this is the disposable local stack).
const clearData = () =>
  withDb(async (sql) => {
    await sql`delete from blips`;
    await sql`delete from helpers`;
    await sql`delete from auth.users where email like ${`e2e-anh-%-${RUN}@example.com`}`;
  });

async function seedFixture() {
  const hid = [randomUUID(), randomUUID(), randomUUID()];
  const bid = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await withDb(async (sql) => {
    const specs: [string, string, string, number, number][] = [
      [hid[0]!, 'volunteer', 'H1', 72.9512, 19.0764],
      [hid[1]!, 'volunteer', 'H2', 72.9588, 19.0791],
      [hid[2]!, 'clinic', 'H3', 77.5946, 12.9716],
    ];
    for (const [id, type, name, lng, lat] of specs) {
      await sql`insert into auth.users (id, instance_id, aud, role, email)
                values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${`e2e-anh-${name}-${RUN}@example.com`})`;
      await sql`insert into helpers (id, type, name, phone, base_location)
                values (${id}, ${type}, ${name}, '+15550009999', st_setsrid(st_makepoint(${lng}, ${lat}), 4326)::geography)`;
    }
    const t = sql`(date_trunc('day', now() at time zone 'utc') at time zone 'utc') - interval '2 days' + interval '1 hour'`;
    // A, B attended after 100 and 200 min (median 150); first responses after 10, 20 and 60 min (median 20).
    await sql`insert into blips (id, location, animal_type, need, status, contact_phone, created_at, attended_by, attended_at) values
      (${bid[0]!}, st_setsrid(st_makepoint(0, 0), 4326)::geography, 'dog', 'injured', 'attended', '+15559990001', ${t}, ${hid[0]!}, ${t} + interval '100 minutes'),
      (${bid[1]!}, st_setsrid(st_makepoint(0, 0), 4326)::geography, 'dog', 'injured', 'attended', '+15559990002', ${t}, ${hid[0]!}, ${t} + interval '200 minutes')`;
    await sql`insert into blips (id, location, animal_type, need, status, contact_phone, created_at) values
      (${bid[2]!}, st_setsrid(st_makepoint(0, 0), 4326)::geography, 'cat', 'sick', 'responding', '+15559990003', ${t}),
      (${bid[3]!}, st_setsrid(st_makepoint(0, 0), 4326)::geography, 'cat', 'sick', 'open', '+15559990004', ${t})`;
    await sql`insert into blip_responses (blip_id, helper_id, created_at) values
      (${bid[0]!}, ${hid[0]!}, ${t} + interval '10 minutes'),
      (${bid[1]!}, ${hid[0]!}, ${t} + interval '20 minutes'),
      (${bid[2]!}, ${hid[0]!}, ${t} + interval '60 minutes')`;
    await sql`insert into admin_alerts (blip_id, kind) values (${bid[3]!}, 'no_helper_in_range')`;
  });
}

test.beforeAll(() => {
  execFileSync(process.execPath, ['scripts/make-admin.mjs', ADMIN_EMAIL, PASSWORD], {
    env: { ...process.env, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY },
    stdio: 'pipe',
  });
});

test.afterAll(async () => {
  await clearData();
  await withDb((sql) => sql`delete from auth.users where email like ${`e2e-an-%-${RUN}@example.com`}`);
});

const section = (page: Page, name: string) => page.getByRole('region', { name });

test('page renders each section with fixture data', async ({ page }) => {
  await clearData();
  await seedFixture();
  await loginAsAdmin(page);
  const res = await page.goto('/admin/analytics');
  expect(res!.status()).toBe(200);
  expect(res!.headers()['cache-control']).toContain('no-store');
  expect(res!.headers()['x-robots-tag']).toContain('noindex');
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  await expect(page.getByText('Days are UTC')).toBeVisible();

  const perDay = section(page, 'Blips per day');
  await expect(perDay).toContainText('4 blips in the last 30 days');
  await expect(perDay.getByRole('img')).toHaveAttribute('aria-label', /4 in total over 30 days/);
  await expect(perDay.locator('tbody tr')).toHaveCount(1); // table alternative lists only days with blips
  await expect(perDay.locator('tbody tr')).toContainText('4');

  const response = section(page, 'Response time (medians)');
  await expect(response.getByRole('row', { name: /Creation to first response/ })).toContainText('20 min');
  await expect(response.getByRole('row', { name: /Creation to attended/ })).toContainText('2 h 30 min');

  const rate = section(page, 'Attended rate');
  await expect(rate).toContainText('50%');
  await expect(rate).toContainText('2 of 4 blips attended');

  const noHelper = section(page, 'Blips with no helper in range');
  await expect(noHelper).toContainText('1 blips raised a no-helper alert');

  const helpers = section(page, 'Helpers by type and area');
  await expect(helpers.getByRole('row', { name: /volunteer/ })).toContainText('19.1, 73.0');
  await expect(helpers.getByRole('row', { name: /volunteer/ })).toContainText('2');
  await expect(helpers.getByRole('row', { name: /clinic/ })).toContainText('13.0, 77.6');

  // Privacy: no phone numbers, exact coordinates or names anywhere on the page.
  const body = await page.locator('body').innerText();
  const html = await page.content();
  expect(body + html).not.toContain('+1555');
  expect(html).not.toContain('72.9512');
  expect(html).not.toContain('19.0764');

  // The window selector works and is reflected on the page.
  await page.getByRole('link', { name: '7 days' }).click();
  await expect(page).toHaveURL(/window=7$/);
  await expect(page.getByText('Window: the last 7 days')).toBeVisible();
  await expect(section(page, 'Blips per day')).toContainText('4 blips in the last 7 days');
});

test('page shows an empty state in every section with no data', async ({ page }) => {
  await clearData();
  await loginAsAdmin(page);
  await page.goto('/admin/analytics');
  for (const name of [
    'Blips per day',
    'Response time (medians)',
    'Attended rate',
    'Blips with no helper in range',
    'Helpers by type and area',
  ]) {
    await expect(section(page, name).locator('.empty')).toBeVisible();
  }
  await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveCount(0);
});

test('non-admin is redirected from /admin/analytics', async ({ page, context }) => {
  const created = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email: USER_EMAIL, password: PASSWORD, email_confirm: true }),
  });
  expect(created.ok).toBe(true);
  const jar = new Map<string, string>();
  const supabase = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach((c) => jar.set(c.name, c.value)),
    },
  });
  const { error } = await supabase.auth.signInWithPassword({ email: USER_EMAIL, password: PASSWORD });
  expect(error).toBeNull();
  await new Promise((r) => setTimeout(r, 200));
  await context.addCookies([...jar].map(([name, value]) => ({ name, value, url: APP_URL })));
  await page.goto('/admin/analytics');
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test('invalid window param falls back safely (no 500)', async ({ page }) => {
  await clearData();
  await loginAsAdmin(page);
  for (const q of ['window=abc', 'window=0', 'window=366', 'window=-1', 'window=7&window=90', 'window=1e1', 'window=%27%3Bdrop']) {
    const res = await page.goto(`/admin/analytics?${q}`);
    expect(res!.status(), q).toBe(200);
    await expect(page.getByText('Window: the last 30 days')).toBeVisible();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveCount(0);
  }
});
