import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { clearRateLimits, withDb } from './db';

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
  need?: string;
  urgent?: boolean;
  landmark?: string;
}

async function seedBlip(o: SeedOpts) {
  const id = randomUUID();
  const { lat, lng } = nextSpot();
  await withDb(async (sql) => {
    await sql`insert into blips (id, location, animal_type, need, description, status, tracking_token_hashes, report_count,
                                 urgent, landmark)
              values (${id}, st_setsrid(st_makepoint(${lng}, ${lat}), 4326)::geography, ${o.animalType},
                      ${o.need ?? 'injured'}, ${o.description ?? 'Seeded description'}, ${o.status ?? 'open'},
                      ${o.token ? [sha256(o.token)] : []}, 3, ${o.urgent ?? false}, ${o.landmark ?? null})`;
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
  await clearRateLimits();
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

test('the map worker loads (no "Worker failed to load" error)', async ({ page }) => {
  // MapLibre 6 derives its worker URL from import.meta.url; under webpack that is empty unless setWorkerUrl is called.
  // Without the worker no tiles ever render, and tiles are aborted in these tests so only this check can catch it.
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  const workerRequest = page.waitForRequest((r) => /maplibre-gl-worker/.test(r.url()));
  await page.goto('/');
  await workerRequest;
  await page.waitForTimeout(1500); // the load failure is reported asynchronously after the worker starts
  expect(errors.filter((e) => /Worker failed to load/i.test(e))).toEqual([]);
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
    // Reporting needs JavaScript (camera, location): say so in plain text instead of a link that loops back here.
    // getByText skips <noscript> content, so match the element by class and read its text directly.
    const note = page.locator('p.noscript-report');
    await expect(note).toBeVisible();
    expect(await note.evaluate((el) => el.textContent)).toBe('Reporting needs JavaScript, a camera and location access.');
    await expect(page.getByRole('link', { name: 'Report an animal' })).toHaveCount(0);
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
    await page.goto('/report'); // redirects to /?report=1, which opens the modal
    await expect(page.getByRole('dialog', { name: 'New report' })).toBeVisible();
    await page.getByRole('button', { name: 'Add photos' }).click();
    await page.getByRole('button', { name: 'Take photo of the animal' }).click();
    await page.getByRole('button', { name: 'Take photo of the surroundings' }).click();
    await expect(page.getByTestId('photo')).toHaveCount(2);
    await page.getByRole('radio', { name: 'Injured' }).check();
    await page.getByRole('radio', { name: 'Other', exact: true }).last().check();
    await page.getByLabel('Which animal? (optional)').fill(uniqueType('Pig'));
    await expect(page.getByRole('button', { name: 'Send report' })).toBeEnabled();
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.getByTestId('tracking-link')).toBeVisible();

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

// ---------------------------------------------------------------- map-first home page

async function seedResource(name: string, type = 'clinic') {
  const { lat, lng } = nextSpot();
  await withDb(
    (sql) => sql`insert into resources (type, name, phone, address, location)
                 values (${type}, ${name}, '+91 22 5555 0123', '12 Marine Drive',
                         st_setsrid(st_makepoint(${lng}, ${lat}), 4326)::geography)`,
  );
}

async function seedLiveHelper() {
  const helperId = randomUUID();
  const { lat, lng } = nextSpot();
  await withDb(async (sql) => {
    await sql`insert into auth.users (id, instance_id, aud, role, email)
              values (${helperId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                      ${`${helperId}@example.com`})`;
    await sql`insert into helpers (id, type, name, phone) values (${helperId}, 'volunteer', 'Secret Name', '+910000088888')`;
    await sql`insert into helper_live_locations (helper_id, location)
              values (${helperId}, st_setsrid(st_makepoint(${lng}, ${lat}), 4326)::geography)`;
  });
  return helperId;
}

const deleteHelper = (id: string) => withDb((sql) => sql`delete from auth.users where id = ${id}`);

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('resource and live volunteer markers appear with their detail cards', async ({ page }) => {
  const name = uniqueType('Marine Clinic');
  await seedResource(name);
  const helperId = await seedLiveHelper();
  try {
    await page.goto('/');
    const res = page.getByRole('button', { name: new RegExp(`^${name}, Clinic`) });
    await expect(res).toBeVisible();
    await res.click();
    const card = page.getByTestId('resource-details');
    await expect(card).toContainText(name);
    await expect(card).toContainText('12 Marine Drive');
    await expect(card.getByRole('link', { name: `Call ${name}` })).toHaveAttribute('href', 'tel:+912255550123');
    await expect(card.getByRole('link', { name: `Directions to ${name}` })).toHaveAttribute(
      'href',
      /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=19\./,
    );
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);

    const vol = page.getByTestId('helper-marker');
    await expect(vol).toHaveCount(1);
    await vol.click();
    await expect(page.getByTestId('helper-details')).toContainText('Volunteer, sharing location now');
    // Only a type and a position are public: nothing identifying reaches the page.
    await expect(page.getByText('Secret Name')).toHaveCount(0);
    await expect(page.getByText('+910000088888')).toHaveCount(0);
  } finally {
    await withDb((sql) => sql`delete from resources where name = ${name}`);
    await deleteHelper(helperId);
  }
});

test('lost and urgent blips render distinctly and show their details', async ({ page }) => {
  const lost = uniqueType('Rabbit');
  const urgent = uniqueType('Goat');
  const plain = uniqueType('Hen');
  const a = await seedBlip({ animalType: lost, need: 'lost', landmark: 'Opposite the bakery' });
  const b = await seedBlip({ animalType: urgent, urgent: true, landmark: 'Gate 4' });
  const c = await seedBlip({ animalType: plain });
  try {
    await page.goto('/');
    const lostEl = marker(page, lost);
    const urgentEl = marker(page, urgent);
    const plainEl = marker(page, plain);
    await expect(lostEl).toBeVisible();
    await expect(urgentEl).toBeVisible();
    await expect(plainEl).toBeVisible();
    await expect(lostEl).toHaveAttribute('data-need', 'lost');
    await expect(urgentEl).toHaveAttribute('data-urgent', 'true');
    const style = (el: ReturnType<typeof marker>) =>
      el.evaluate((n) => {
        const cs = getComputedStyle(n);
        return `${cs.backgroundColor}|${cs.borderStyle}|${cs.width}`;
      });
    const [sl, su, sp] = [await style(lostEl), await style(urgentEl), await style(plainEl)];
    expect(new Set([sl, su, sp]).size).toBe(3);

    await lostEl.click();
    const details = page.getByTestId('blip-details');
    await expect(details).toContainText('Lost animal');
    await expect(details).toContainText('Near Opposite the bakery');
    await urgentEl.click();
    await expect(details).toContainText('Urgent');
    await expect(details).toContainText('Near Gate 4');
  } finally {
    await Promise.all([deleteBlip(a.id), deleteBlip(b.id), deleteBlip(c.id)]);
  }
});

test('the legend is keyboard operable and hides each layer', async ({ page }) => {
  const name = uniqueType('Legend Clinic');
  const type = uniqueType('Ewe');
  await seedResource(name);
  const blip = await seedBlip({ animalType: type });
  try {
    await page.goto('/');
    await expect(marker(page, type)).toBeVisible();
    const res = page.getByRole('button', { name: new RegExp(`^${name},`) });
    await expect(res).toBeVisible();

    const toggle = page.getByRole('button', { name: 'Legend', exact: true });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const blipsBox = page.getByRole('checkbox', { name: /Animals needing help/ });
    await blipsBox.focus();
    await page.keyboard.press('Space');
    await expect(blipsBox).not.toBeChecked();
    await expect(marker(page, type)).toBeHidden();
    await expect(res).toBeVisible();

    await page.getByRole('checkbox', { name: /Hospitals, clinics/ }).uncheck();
    await expect(res).toBeHidden();
    await blipsBox.check();
    await expect(marker(page, type)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
  } finally {
    await withDb((sql) => sql`delete from resources where name = ${name}`);
    await deleteBlip(blip.id);
  }
});

for (const [width, height] of [
  [390, 844],
  [1280, 800],
] as const) {
  test(`home page has no horizontal scroll at ${width}px and keeps 16px gutters`, async ({ page }) => {
    const name = uniqueType('Shot Clinic');
    const urgent = uniqueType('Dog');
    const lost = uniqueType('Cat');
    await seedResource(name);
    const helperId = await seedLiveHelper();
    const a = await seedBlip({ animalType: urgent, urgent: true, landmark: 'Temple gate', photos: 1 });
    const b = await seedBlip({ animalType: lost, need: 'lost' });
    try {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await expect(marker(page, urgent)).toBeVisible();
      await expect(page.getByRole('button', { name: new RegExp(`^${name},`) })).toBeVisible();
      await expect(page.getByTestId('helper-marker').first()).toBeVisible();
      expect(await noHorizontalScroll(page)).toBe(true);
      const gutters = await page.evaluate(() => {
        const brand = document.querySelector('.map-search')!.getBoundingClientRect();
        const legend = document.querySelector('.legend')!.getBoundingClientRect();
        return { left: brand.left, right: window.innerWidth - legend.right };
      });
      expect(gutters.left).toBeGreaterThanOrEqual(16);
      expect(gutters.right).toBeGreaterThanOrEqual(16);

      await page.getByRole('button', { name: 'Legend', exact: true }).click();
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.getByRole('button', { name: 'Legend', exact: true }).click();
      await marker(page, urgent).click();
      await expect(page.getByTestId('blip-details')).toBeVisible();
      expect(await noHorizontalScroll(page)).toBe(true);
    } finally {
      await withDb((sql) => sql`delete from resources where name = ${name}`);
      await deleteHelper(helperId);
      await Promise.all([deleteBlip(a.id), deleteBlip(b.id)]);
    }
  });
}

test('the new-report slot holds the New report button', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#new-report-slot').getByRole('button', { name: 'New report' })).toBeVisible();
});

test.describe('locate button', () => {
  const mapRegion = (page: Page) => page.getByRole('region', { name: 'Map of animals that need help' });
  const locate = (page: Page) => page.getByRole('button', { name: 'Show my location' });

  test('moves the map to the device location and shows the Your location marker', async ({ page, context }) => {
    await page.goto('/');
    const map = mapRegion(page);
    await expect(map).toHaveAttribute('data-lat', '19.0760');
    await expect.poll(async () => Number(await map.getAttribute('data-zoom'))).toBeCloseTo(11, 0);
    await expect(map).toHaveAttribute('data-lng', '72.8777');
    await context.setGeolocation({ latitude: 28.6139, longitude: 77.209 }); // Delhi
    await expect(locate(page)).toBeEnabled();
    await locate(page).click();
    await expect(map).toHaveAttribute('data-lat', '28.6139');
    await expect(map).toHaveAttribute('data-lng', '77.2090');
    await expect
      .poll(async () => Number(await map.getAttribute('data-zoom')))
      .toBeGreaterThanOrEqual(15);
    await expect(page.getByRole('img', { name: 'Your location' })).toBeVisible();
    await expect(locate(page)).toHaveAttribute('aria-busy', 'false');
  });

  test.describe('permission denied', () => {
    test.use({ permissions: [] });
    test('shows a status message and the map stays put', async ({ page }) => {
      await page.goto('/');
      const map = mapRegion(page);
      await expect(map).toHaveAttribute('data-lat', '19.0760');
      await expect(locate(page)).toBeEnabled();
      await locate(page).click();
      await expect(page.getByRole('status').filter({ hasText: 'Location permission is off' })).toBeVisible();
      await expect(map).toHaveAttribute('data-lat', '19.0760');
      await expect(map).toHaveAttribute('data-lng', '72.8777');
      await expect(page.getByRole('img', { name: 'Your location' })).toHaveCount(0);
      await expect(locate(page)).toHaveAttribute('aria-busy', 'false');
    });
  });

  for (const width of [390, 1280]) {
    test(`sits above New report without overlap at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      await expect(locate(page)).toBeVisible();
      const a = await locate(page).boundingBox();
      const b = await page.getByRole('button', { name: 'New report' }).boundingBox();
      expect(a && b).toBeTruthy();
      if (!a || !b) return;
      expect(a.width).toBe(48);
      expect(a.height).toBe(48);
      const intersects = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(intersects).toBe(false);
      expect(a.y + a.height).toBeLessThanOrEqual(b.y);
      for (const r of [a, b]) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(width);
        expect(r.y + r.height).toBeLessThanOrEqual(800);
      }
      expect(width - (a.x + a.width)).toBe(16); // same right gutter as New report
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  test('is not available while the report modal is open', async ({ page }) => {
    await page.goto('/');
    await expect(locate(page)).toBeVisible();
    await page.getByRole('button', { name: 'New report' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(locate(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Show my location' })).toHaveCount(0); // not in the accessibility tree
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(locate(page)).toBeVisible();
  });

  test.describe('detail cards on a phone', () => {
    test.use({ permissions: [], viewport: { width: 390, height: 640 } });
    const hits = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

    async function expectCardClear(page: Page, cardId: string) {
      await locate(page).click(); // permission is off, so the note shows next to the button
      const note = page.locator('.locate-note');
      await expect(note).toBeVisible();
      const card = page.getByTestId(cardId);
      await expect(card).toBeVisible();
      const boxes = {
        card: await card.boundingBox(),
        locate: await locate(page).boundingBox(),
        report: await page.getByRole('button', { name: 'New report' }).boundingBox(),
        note: await note.boundingBox(),
      };
      for (const [k, v] of Object.entries(boxes)) expect(v, k).toBeTruthy();
      const { card: c, locate: l, report: r, note: n } = boxes as Record<string, NonNullable<typeof boxes.card>>;
      expect(hits(c, l)).toBe(false);
      expect(hits(c, r)).toBe(false);
      expect(hits(c, n)).toBe(false);
      expect(c.y).toBeGreaterThanOrEqual(0);
      return card;
    }

    test('an open report card does not sit under the button stack', async ({ page }) => {
      const type = uniqueType('Card Dog');
      const blip = await seedBlip({ animalType: type });
      try {
        await page.goto('/');
        await marker(page, type).click();
        await expectCardClear(page, 'blip-details');
      } finally {
        await deleteBlip(blip.id);
      }
    });

    test('an open report card opens right below its pin', async ({ page }) => {
      const type = uniqueType('Anchor Dog');
      const blip = await seedBlip({ animalType: type });
      try {
        await page.goto('/');
        const pin = marker(page, type);
        await pin.click();
        const card = page.getByTestId('blip-details');
        await expect(card).toBeVisible();
        await expect.poll(async () => (await card.boundingBox())?.y ?? -1).toBeGreaterThan(0);
        const p = (await pin.boundingBox())!;
        const c = (await card.boundingBox())!;
        // Just under the pin (or just above it when there is no room below), and horizontally over it.
        const below = c.y >= p.y + p.height - 4 && c.y - (p.y + p.height) < 40;
        const above = c.y + c.height <= p.y + 4 && p.y - (c.y + c.height) < 40;
        expect(below || above).toBe(true);
        expect(p.x + p.width / 2).toBeGreaterThanOrEqual(c.x);
        expect(p.x + p.width / 2).toBeLessThanOrEqual(c.x + c.width);
      } finally {
        await deleteBlip(blip.id);
      }
    });

    test('an open place card keeps Call and Directions clickable', async ({ page }) => {
      const name = uniqueType('Card Clinic');
      await seedResource(name);
      try {
        await page.goto('/');
        await page.getByRole('button', { name: new RegExp(`^${name},`) }).click();
        const card = await expectCardClear(page, 'resource-details');
        for (const link of [
          card.getByRole('link', { name: `Call ${name}` }),
          card.getByRole('link', { name: `Directions to ${name}` }),
        ]) {
          await link.scrollIntoViewIfNeeded();
          const b = (await link.boundingBox())!;
          const topIsLink = await link.evaluate((el, p) => {
            const t = document.elementFromPoint(p.x, p.y);
            return !!t && (el === t || el.contains(t));
          }, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
          expect(topIsLink).toBe(true);
        }
      } finally {
        await withDb((sql) => sql`delete from resources where name = ${name}`);
      }
    });
  });
});
