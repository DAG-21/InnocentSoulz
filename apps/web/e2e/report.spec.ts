import { expect, test, type Page } from '@playwright/test';
import { clearRateLimits, withDb } from './db';

const uniqueType = (base: string) => `${base}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function openModal(page: Page) {
  await page.goto('/');
  const button = page.getByRole('button', { name: 'New report' });
  await expect(button).toHaveAttribute('data-ready', 'true'); // hydrated
  await button.click();
  await expect(page.getByRole('dialog', { name: 'New report' })).toBeVisible();
}

// "Other" plus a unique free-text animal keeps tests from merging into each other at the same spot.
async function fillReport(page: Page, animalType: string) {
  await openModal(page);
  await page.getByRole('button', { name: 'Add photos' }).click();
  await page.getByRole('button', { name: 'Take photo of the animal' }).click();
  await page.getByRole('button', { name: 'Take photo of the surroundings' }).click();
  await expect(page.getByTestId('photo')).toHaveCount(2);
  await page.getByRole('radio', { name: 'Injured' }).check();
  await page.getByRole('radio', { name: 'Other', exact: true }).last().check();
  await page.getByLabel('Which animal? (optional)').fill(animalType);
  await page.getByLabel('Describe what you see').fill('Limping badly near the bus stop');
  await expect(page.getByRole('button', { name: 'Send report' })).toBeEnabled();
}

const trackingLink = (page: Page) => page.getByTestId('tracking-link');

const isCreate = (r: { url(): string; method(): string }) => r.url().endsWith('/create-blip') && r.method() === 'POST';

test.beforeEach(async () => {
  await clearRateLimits();
});

test('reporter submits with camera photos and GPS and gets the tracking link in the modal', async ({ page }) => {
  const type = uniqueType('Dog');
  await fillReport(page, type);
  const responsePromise = page.waitForResponse((r) => isCreate(r.request()));
  await page.getByRole('button', { name: 'Send report' }).click();
  const body = await (await responsePromise).json();
  await expect(trackingLink(page)).toHaveAttribute('href', `/track/${body.trackingToken}`);
  await expect(page.getByTestId('nearest-resources')).toBeVisible();
  const rows = await withDb(
    (sql) => sql`select animal_type, need, st_y(location::geometry) as lat, st_x(location::geometry) as lng,
                 (select count(*)::int from blip_photos p where p.blip_id = b.id) as photos
                 from blips b where id = ${body.blipId}`,
  );
  expect(rows[0]).toMatchObject({ animal_type: type, need: 'injured', photos: 2 });
  expect(rows[0].lat).toBeCloseTo(19.076, 3);
  expect(rows[0].lng).toBeCloseTo(72.8777, 3);
});

test.describe('geolocation denied', () => {
  test.use({ permissions: ['camera'] });
  test('a blocking message explains how to enable location and there is no way to submit', async ({ page }) => {
    await page.goto('/report');
    const alert = page.getByRole('alert').filter({ hasText: 'Location is blocked' });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/browser settings/i);
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send report' })).toHaveCount(0);
  });
});

test.describe('camera denied', () => {
  test('a blocking message explains how to enable the camera and there is no way to submit', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    });
    await page.goto('/report');
    const alert = page.getByRole('alert').filter({ hasText: 'Camera is blocked' });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/browser settings/i);
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send report' })).toHaveCount(0);
  });
});

test('one tap on submit creates the blip with no confirmation step', async ({ page }) => {
  page.on('dialog', () => {
    throw new Error('unexpected confirmation dialog');
  });
  const requests: string[] = [];
  page.on('request', (r) => isCreate(r) && requests.push(r.url()));
  await fillReport(page, uniqueType('Cat'));
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(trackingLink(page)).toBeVisible();
  expect(requests).toHaveLength(1);
});

test('a double tap creates one request', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => isCreate(r) && requests.push(r.url()));
  await fillReport(page, uniqueType('Cow'));
  await page.getByRole('button', { name: 'Send report' }).dblclick();
  await expect(trackingLink(page)).toBeVisible();
  expect(requests).toHaveLength(1);
});

test('reporting the same animal type within the duplicate radius tells the reporter it is already reported and shows the existing blip', async ({
  page,
  context,
}) => {
  const type = uniqueType('Goat');
  await fillReport(page, type);
  const first = page.waitForResponse((r) => isCreate(r.request()));
  await page.getByRole('button', { name: 'Send report' }).click();
  const firstBody = await (await first).json();
  expect(firstBody.merged).toBe(false);
  await expect(trackingLink(page)).toBeVisible();

  const second = await context.newPage();
  await fillReport(second, type);
  const secondResponse = second.waitForResponse((r) => isCreate(r.request()));
  await second.getByRole('button', { name: 'Send report' }).click();
  const secondBody = await (await secondResponse).json();
  expect(secondBody.merged).toBe(true);
  expect(secondBody.blipId).toBe(firstBody.blipId);
  const notice = second.getByRole('status').filter({ hasText: 'already been reported' });
  await expect(notice).toBeVisible();
  await expect(second.getByRole('dialog')).toBeVisible();
  const link = notice.getByRole('link', { name: /view the existing report/i });
  await expect(link).toHaveAttribute('href', `/track/${secondBody.trackingToken}`);
  await link.click();
  await expect(second).toHaveURL(new RegExp(`/track/${secondBody.trackingToken}$`));
});

test('form shows an error and keeps entered data when the network fails, and retry reuses the same idempotencyKey', async ({
  page,
}) => {
  const keys: string[] = [];
  let calls = 0;
  await page.route('**/create-blip', async (route) => {
    const post = route.request().postData() ?? '';
    keys.push(/"idempotencyKey":"([^"]+)"/.exec(post)![1]);
    if (++calls === 1) return route.abort('connectionfailed');
    return route.continue();
  });
  const type = uniqueType('Crow');
  await fillReport(page, type);
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'could not reach the server' })).toBeVisible();
  await expect(page.getByLabel('Which animal? (optional)')).toHaveValue(type);
  await expect(page.getByLabel('Describe what you see')).toHaveValue('Limping badly near the bus stop');
  await expect(page.getByTestId('photo')).toHaveCount(2);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(trackingLink(page)).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

test('the camera is switched off after a merged (already reported) response', async ({ page, context }) => {
  const type = uniqueType('Hen');
  await fillReport(page, type);
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(trackingLink(page)).toBeVisible();

  const second = await context.newPage();
  await second.addInitScript(() => {
    const w = window as unknown as { __tracks: MediaStreamTrack[] };
    w.__tracks = [];
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await original(c);
      w.__tracks.push(...stream.getTracks());
      return stream;
    };
  });
  await fillReport(second, type);
  const states = () =>
    second.evaluate(() => (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.map((t) => t.readyState));
  expect((await states()).filter((s) => s === 'live').length).toBeGreaterThan(0);
  await second.getByRole('button', { name: 'Send report' }).click();
  await expect(second.getByRole('status').filter({ hasText: 'already been reported' })).toBeVisible();
  const after = await states();
  expect(after.length).toBeGreaterThan(0);
  expect(after.every((s) => s === 'ended')).toBe(true);
});

test('when the Turnstile script cannot load, a message and a retry are shown and sending stays disabled until it loads', async ({
  page,
}) => {
  await page.route('**/challenges.cloudflare.com/**', (route) => route.abort('blockedbyclient'));
  await page.goto('/report');
  const alert = page.getByRole('alert').filter({ hasText: 'could not load the human check' });
  await expect(alert).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send report' })).toBeDisabled();
  await page.unroute('**/challenges.cloudflare.com/**');
  await alert.getByRole('button', { name: 'Retry verification' }).click();
  await expect(alert).toBeHidden();
  await expect(page.getByRole('button', { name: 'Send report' })).toBeEnabled();
});

// Real Deno runtime: create-blip must hand the notify call to the edge runtime (waitUntil) so notify-helpers runs
// and, with nobody in range, records an admin alert; the reporter's tracking page must then say so honestly.
test.describe('no helper in range', () => {
  test.use({ geolocation: { latitude: -45.0, longitude: -140.0 } }); // mid South Pacific: no helper anywhere near
  test('a submitted report raises a no_helper_in_range admin alert and the tracking page is honest', async ({ page }) => {
    const type = uniqueType('Cat');
    await fillReport(page, type);
    const responsePromise = page.waitForResponse((r) => isCreate(r.request()));
    await page.getByRole('button', { name: 'Send report' }).click();
    const body = await (await responsePromise).json();
    expect(body.blipId, `create-blip response had no blipId: ${JSON.stringify(body)}`).toBeTruthy();
    try {
      await expect
        .poll(
          async () =>
            (await withDb((sql) => sql`select kind from admin_alerts where blip_id = ${body.blipId}`)).map((r) => r.kind),
          { timeout: 20_000 },
        )
        .toEqual(['no_helper_in_range']);
      await page.goto(`/track/${body.trackingToken}`);
      await expect(page.getByTestId('track-status')).toContainText(/could not reach a nearby helper/i);
      await expect(page.getByTestId('track-status')).toContainText(/staff have been notified/i);
    } finally {
      await withDb((sql) => sql`delete from blips where id = ${body.blipId}`); // admin_alerts cascade
    }
  });
});
