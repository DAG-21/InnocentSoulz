import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { withDb } from './db';

const SUPABASE_URL = 'http://127.0.0.1:55321';
// Local Supabase demo service-role key (public, identical on every local stack).
const SERVICE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';
// 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const uniqueType = (base: string) => `${base}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// Seeded blips sit within ~4 km of Mumbai centre so they are inside the initial viewport, away from the
// exact centre where the reporter tests put theirs.
let offsetCounter = 0;
const nextSpot = () => {
  const n = offsetCounter++ % 8;
  return { lat: 19.076 + (n % 4) * 0.012 - 0.018, lng: 72.8777 + (n < 4 ? 0.02 : -0.02) };
};

interface SeedOpts {
  animalType: string;
  description?: string;
  status?: 'open' | 'responding' | 'attended';
  token?: string;
  photos?: number;
}

async function seedBlip(o: SeedOpts) {
  const id = randomUUID();
  const { lat, lng } = nextSpot();
  await withDb(async (sql) => {
    await sql`insert into blips (id, location, animal_type, need, description, status, tracking_token_hashes, report_count)
              values (${id}, st_setsrid(st_makepoint(${lng}, ${lat}), 4326)::geography, ${o.animalType}, 'injured',
                      ${o.description ?? 'Seeded description'}, ${o.status ?? 'open'},
                      ${o.token ? [sha256(o.token)] : []}, 3)`;
  });
  for (let i = 0; i < (o.photos ?? 0); i++) {
    const path = `e2e/${id}/${i}.png`;
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/blip-photos/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${SERVICE_KEY}`, 'content-type': 'image/png' },
      body: PNG,
    });
    if (!res.ok) throw new Error(`photo upload failed: ${res.status} ${await res.text()}`);
    await withDb((sql) => sql`insert into blip_photos (blip_id, path, kind) values (${id}, ${path}, 'animal')`);
  }
  return { id, lat, lng };
}

const deleteBlip = (id: string) => withDb((sql) => sql`delete from blips where id = ${id}`);
const marker = (page: Page, animalType: string) => page.getByRole('button', { name: new RegExp(`^${animalType},`) });

test.beforeEach(async ({ page }) => {
  // Tiles are irrelevant to these tests and must not be able to break markers: simulate being offline.
  await page.route(/openfreemap\.org/, (route) => route.abort('internetdisconnected'));
});

test.describe('geolocation denied', () => {
  test.use({ permissions: [] });
  test('map initial view is Mumbai when location is denied', async ({ page }) => {
    await page.goto('/');
    const map = page.getByRole('region', { name: 'Map of animals that need help' });
    await expect(map).toBeVisible();
    await page.waitForTimeout(1500); // a late geolocation jump would show up by now
    await expect(map).toHaveAttribute('data-lng', '72.8777');
    await expect(map).toHaveAttribute('data-lat', '19.0760');
  });
});

test('map can zoom out to world view', async ({ page }) => {
  await page.goto('/');
  const map = page.getByTestId('world-map');
  await expect(map).toHaveAttribute('data-zoom', /\d/);
  const zoomOut = page.getByRole('button', { name: 'Zoom out' });
  await expect
    .poll(
      async () => {
        await zoomOut.click();
        await page.waitForTimeout(450); // let the zoom animation settle
        return Number(await map.getAttribute('data-zoom'));
      },
      { timeout: 30_000, intervals: [400] },
    )
    .toBeLessThanOrEqual(1.05);
});

test('clicking a blip shows its description and photos', async ({ page }) => {
  const type = uniqueType('Dog');
  const blip = await seedBlip({ animalType: type, description: 'Limping near the temple gate', photos: 2 });
  try {
    await page.goto('/');
    await marker(page, type).click();
    const details = page.getByTestId('blip-details');
    await expect(details).toContainText('Limping near the temple gate');
    await expect(details).toContainText(type);
    await expect(details).toContainText('Status: open');
    await expect(details).toContainText('3 reports');
    await expect(details).toContainText('just now');
    const photos = details.getByRole('img');
    await expect(photos).toHaveCount(2);
    await expect(photos.first()).toHaveAttribute('alt', /Photo 1 of 2/);
    await expect
      .poll(() => photos.first().evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
  } finally {
    await deleteBlip(blip.id);
  }
});

test('a new blip appears without reload', async ({ page }) => {
  const type = uniqueType('Cat');
  await page.goto('/');
  await expect(page.getByTestId('world-map')).toBeVisible();
  await expect(marker(page, type)).toHaveCount(0);
  const blip = await seedBlip({ animalType: type });
  try {
    await expect(marker(page, type)).toBeVisible({ timeout: 25_000 }); // polled every 10 s
  } finally {
    await deleteBlip(blip.id);
  }
});

test('attended blips disappear from the map', async ({ page }) => {
  const type = uniqueType('Cow');
  const blip = await seedBlip({ animalType: type });
  try {
    await page.goto('/');
    await expect(marker(page, type)).toBeVisible();
    await withDb((sql) => sql`update blips set status = 'attended', attended_at = now() where id = ${blip.id}`);
    await expect(marker(page, type)).toHaveCount(0, { timeout: 25_000 });
  } finally {
    await deleteBlip(blip.id);
  }
});

test('a failing data fetch shows an announced retry note, keeps the last data, and clears on recovery', async ({ page }) => {
  const type = uniqueType('Emu');
  const blip = await seedBlip({ animalType: type });
  try {
    await page.goto('/');
    await expect(marker(page, type)).toBeVisible();
    const note = page.getByRole('status').filter({ hasText: 'Could not refresh animals nearby' });
    await expect(note).toHaveCount(0);
    await page.route('**/rest/v1/public_blips*', (route) => route.abort('connectionfailed'));
    await expect(note).toBeVisible({ timeout: 25_000 });
    await expect(marker(page, type)).toBeVisible(); // last good data stays
    await page.unroute('**/rest/v1/public_blips*');
    await expect(note).toHaveCount(0, { timeout: 25_000 });
  } finally {
    await deleteBlip(blip.id);
  }
});

test('home page HTML contains the page title without running JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(/InnocentSoulz/);
    await expect(page.getByRole('heading', { level: 1, name: 'InnocentSoulz' })).toBeVisible();
    await expect(page.getByText('See animals that need help near you')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Report an animal' })).toHaveAttribute('href', '/report');
  } finally {
    await context.close();
  }
});

test.describe('tracking page', () => {
  test('tracking page shows status and responders', async ({ page }) => {
    const token = `tok-${randomUUID()}`;
    const type = uniqueType('Hen');
    const blip = await seedBlip({ animalType: type, status: 'responding', token });
    const helperId = randomUUID();
    await withDb(async (sql) => {
      await sql`insert into auth.users (id, instance_id, aud, role, email)
                values (${helperId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                        ${`${helperId}@example.com`})`;
      await sql`insert into helpers (id, type, name, phone) values (${helperId}, 'clinic', 'Paws Clinic', '+910000099999')`;
      await sql`insert into blip_responses (blip_id, helper_id) values (${blip.id}, ${helperId})`;
    });
    try {
      const response = await page.goto(`/track/${token}`);
      expect(response?.status()).toBe(200);
      expect(response?.headers()['referrer-policy']).toBe('no-referrer');
      expect(response?.headers()['cache-control']).toContain('no-store');
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      await expect(page.getByTestId('track-status')).toContainText('A helper is responding');
      await expect(page.getByTestId('responders')).toContainText('Paws Clinic (clinic)');
      await expect(page.getByText(type)).toBeVisible();
      await expect(page.getByText('+910000099999')).toHaveCount(0); // helper phone stays private

      await withDb((sql) => sql`update blips set status = 'attended', attended_at = now() where id = ${blip.id}`);
      await page.reload();
      await expect(page.getByTestId('track-status')).toContainText('Attended');
      await expect(page.getByText('Attended', { exact: true })).toBeVisible();
    } finally {
      await deleteBlip(blip.id);
      await withDb((sql) => sql`delete from auth.users where id = ${helperId}`);
    }
  });

  test('an unknown token shows a 404 page', async ({ page }) => {
    const response = await page.goto('/track/not-a-real-token');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Report not found' })).toBeVisible();
  });
});

test('after reporting, nearest resources show even when none are within 3 km', async ({ page }) => {
  const name = uniqueType('Far Clinic');
  // ~55 km north of the reporter, far outside the 3 km alert radius.
  await withDb(async (sql) => {
    await sql`delete from resources`;
    await sql`insert into resources (type, name, phone, address, location)
              values ('clinic', ${name}, '+91 22 5555 0100', '1 Far Road',
                      st_setsrid(st_makepoint(72.8777, 19.576), 4326)::geography)`;
  });
  try {
    await page.goto('/report');
    await page.getByRole('button', { name: 'Take photo of the animal' }).click();
    await page.getByRole('button', { name: 'Take photo of the surroundings' }).click();
    await expect(page.getByTestId('photo')).toHaveCount(2);
    await page.getByLabel('Animal type').fill(uniqueType('Pig'));
    await page.getByLabel('What does it need?').selectOption('injured');
    await expect(page.getByRole('button', { name: 'Send report' })).toBeEnabled();
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page).toHaveURL(/\/track\/.+/);

    const panel = page.getByTestId('nearest-resources');
    await expect(panel).toContainText(name);
    await expect(panel).toContainText(/5[45]\.\d km/);
    await expect(panel.getByRole('link', { name: `Call ${name}` })).toHaveAttribute('href', 'tel:+912255550100');
    await expect(panel.getByRole('link', { name: `Directions to ${name}` })).toHaveAttribute(
      'href',
      'https://www.google.com/maps/dir/?api=1&destination=19.576,72.8777',
    );
  } finally {
    await withDb((sql) => sql`delete from resources where name = ${name}`);
  }
});

test('nearest resources show a friendly message when the directory is empty', async ({ page }) => {
  const token = `tok-${randomUUID()}`;
  const blip = await seedBlip({ animalType: uniqueType('Ox'), token });
  try {
    await withDb((sql) => sql`delete from resources`);
    await page.goto(`/track/${token}`);
    await expect(page.getByTestId('nearest-resources')).toContainText('do not have clinics');
  } finally {
    await deleteBlip(blip.id);
  }
});
