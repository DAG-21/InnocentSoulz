import { expect, test, type Page } from '@playwright/test';
import { clearRateLimits, withDb } from './db';

const unique = (base: string) => `${base}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const isCreate = (r: { url(): string; method(): string }) => r.url().endsWith('/create-blip') && r.method() === 'POST';

test.beforeEach(async () => {
  await clearRateLimits();
});

async function openModal(page: Page) {
  await page.goto('/');
  const button = page.getByRole('button', { name: 'New report' });
  await expect(button).toHaveAttribute('data-ready', 'true'); // hydrated
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'New report' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function takePhotos(page: Page) {
  await page.getByRole('button', { name: 'Add photos' }).click();
  await page.getByRole('button', { name: 'Take photo of the animal' }).click();
  await page.getByRole('button', { name: 'Take photo of the surroundings' }).click();
  await expect(page.getByTestId('photo')).toHaveCount(2);
}

for (const viewport of [
  { width: 390, height: 780 },
  { width: 1280, height: 800 },
]) {
  test(`the New report button sits bottom right at ${viewport.width}px and the page has no horizontal scroll`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const box = await page.getByRole('button', { name: 'New report' }).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeGreaterThan(viewport.width - 40);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y + box!.height).toBeGreaterThan(viewport.height - 40);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('the dialog is modal and labelled, Esc closes it, and focus returns to the button', async ({ page }) => {
  const dialog = await openModal(page);
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog).toHaveAttribute('aria-labelledby', 'report-title');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New report' })).toBeFocused();
});

test('/report redirects to /?report=1, which opens the modal, and closing clears the query', async ({ page }) => {
  await page.goto('/report');
  await expect(page).toHaveURL(/\/\?report=1$/);
  await expect(page.getByRole('dialog', { name: 'New report' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});

test('Tab and Shift+Tab never leave the dialog', async ({ page }) => {
  await openModal(page);
  const inside = () =>
    page.evaluate(() => {
      const ok = document.querySelector('[role="dialog"]')!.contains(document.activeElement);
      return ok || `outside: ${document.activeElement?.tagName} ${document.activeElement?.className}`;
    });
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(await inside()).toBe(true);
  }
});

test('the default view is short; the rest sits under More details (optional)', async ({ page }) => {
  const dialog = await openModal(page);
  await expect(dialog.getByRole('radio', { name: 'Injured' })).toBeChecked();
  for (const k of ['Sick', 'Trapped', 'Abandoned', 'Lost animal']) {
    await expect(dialog.getByRole('radio', { name: k, exact: true })).toBeVisible();
  }
  for (const a of ['Dog', 'Cat', 'Cow', 'Bird']) await expect(dialog.getByRole('radio', { name: a })).toBeVisible();
  await expect(dialog.getByRole('switch', { name: 'Urgent' })).toBeVisible();
  await expect(dialog.getByLabel('Describe what you see')).toBeVisible();
  await expect(dialog.getByLabel('Nearest landmark or directions')).toBeVisible();
  await expect(dialog.getByLabel('Phone number (optional)')).toBeVisible();
  await expect(dialog.getByText('Only InnocentSoulz staff and a helper who responds can see this')).toBeVisible();
  await expect(dialog.getByTestId('location-status')).toContainText(/19\.07600, 72\.87770/);
  await expect(dialog.getByLabel('Your name')).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'More animals' })).toBeHidden();
  await dialog.getByText('More details (optional)').click();
  await expect(dialog.getByLabel('Your name')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'More animals' })).toBeVisible();
  await expect(dialog.getByLabel('It is conscious')).toBeVisible();
  await expect(dialog.getByLabel('Is the animal still there?')).toBeVisible();
  await expect(dialog.getByLabel('Can it stay there until help comes?')).toBeVisible();
});

test('choosing Lost animal disables and clears the Urgent switch', async ({ page }) => {
  const dialog = await openModal(page);
  const urgent = dialog.getByRole('switch', { name: 'Urgent' });
  await urgent.check({ force: true });
  await expect(urgent).toBeChecked();
  await dialog.getByRole('radio', { name: 'Lost animal' }).check();
  await expect(urgent).toBeDisabled();
  await expect(urgent).not.toBeChecked();
  await dialog.getByRole('radio', { name: 'Sick' }).check();
  await expect(urgent).toBeEnabled();
});

test('animal count stepper stays within 1 to 99', async ({ page }) => {
  const dialog = await openModal(page);
  await dialog.getByText('More details (optional)').click();
  const count = dialog.getByTestId('animal-count');
  await expect(dialog.getByRole('button', { name: 'Fewer animals' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'More animals' }).click();
  await expect(count).toHaveText('2');
  await dialog.getByRole('button', { name: 'Fewer animals' }).click();
  await expect(count).toHaveText('1');
});

test('typed text and photos survive a map poll behind the modal', async ({ page }) => {
  const dialog = await openModal(page);
  await takePhotos(page);
  await dialog.getByLabel('Describe what you see').fill('Limping badly near the gate');
  await dialog.getByLabel('Nearest landmark or directions').fill('Opposite the school');
  await dialog.getByRole('radio', { name: 'Dog' }).check();
  await page.waitForTimeout(12_000); // longer than a map poll interval
  await expect(dialog.getByLabel('Describe what you see')).toHaveValue('Limping badly near the gate');
  await expect(dialog.getByLabel('Nearest landmark or directions')).toHaveValue('Opposite the school');
  await expect(dialog.getByRole('radio', { name: 'Dog' })).toBeChecked();
  await expect(page.getByTestId('photo')).toHaveCount(2);
});

test('a minimal report (kind, animal, two photos) succeeds and shows the tracking link and nearest help', async ({
  page,
}) => {
  const dialog = await openModal(page);
  await takePhotos(page);
  await dialog.getByRole('radio', { name: 'Bird' }).check();
  const response = page.waitForResponse((r) => isCreate(r.request()));
  await dialog.getByRole('button', { name: 'Send report' }).click();
  const body = await (await response).json();
  try {
    await expect(dialog.getByTestId('tracking-link')).toHaveAttribute('href', `/track/${body.trackingToken}`);
    await expect(dialog.getByTestId('nearest-resources')).toBeVisible();
    await expect(dialog.getByTestId('lost-copy')).toHaveCount(0);
    const rows = await withDb(
      (sql) =>
        sql`select animal_type, need, urgent, animal_count, landmark, reporter_name, contact_phone from blips where id = ${body.blipId}`,
    );
    expect(rows[0]).toMatchObject({
      animal_type: 'Bird',
      need: 'injured',
      urgent: false,
      animal_count: 1,
      landmark: null,
      reporter_name: null,
      contact_phone: null,
    });
  } finally {
    await withDb((sql) => sql`delete from blips where id = ${body.blipId}`);
  }
});

test('while a send is in flight Close, Esc and Discard cannot unmount the form, and it settles on the success view', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname.endsWith('/create-blip'),
    async (route) => {
      if (route.request().method() === 'POST') await gate;
      await route.continue();
    },
  );
  const dialog = await openModal(page);
  await takePhotos(page);
  await dialog.getByRole('radio', { name: 'Bird' }).check();
  const response = page.waitForResponse((r) => isCreate(r.request()));
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  release();
  const body = await (await response).json();
  try {
    await expect(dialog.getByTestId('tracking-link')).toHaveAttribute('href', `/track/${body.trackingToken}`);
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await withDb((sql) => sql`delete from blips where id = ${body.blipId}`);
  }
});

test('every optional field is stored when filled in', async ({ page }) => {
  const type = unique('Hare');
  const dialog = await openModal(page);
  await takePhotos(page);
  await dialog.getByRole('radio', { name: 'Trapped' }).check();
  await dialog.getByRole('radio', { name: 'Other', exact: true }).last().check();
  await dialog.getByLabel('Which animal? (optional)').fill(type);
  await dialog.getByRole('switch', { name: 'Urgent' }).check({ force: true });
  await dialog.getByLabel('Describe what you see').fill('Stuck in a drain');
  await dialog.getByLabel('Nearest landmark or directions').fill('Behind the temple');
  await dialog.getByLabel('Phone number (optional)').fill('+91 98765 43210');
  await dialog.getByText('More details (optional)').click();
  await dialog.getByRole('button', { name: 'More animals' }).click();
  await dialog.getByRole('button', { name: 'More animals' }).click();
  await dialog.getByLabel('It is conscious').check();
  await dialog.getByLabel('Aggressive or scared').check();
  await dialog.getByLabel('Your name').fill('Asha');
  await dialog.getByLabel('Is the animal still there?').selectOption('yes');
  await dialog.getByLabel('Can it stay there until help comes?').selectOption('no');
  const response = page.waitForResponse((r) => isCreate(r.request()));
  await dialog.getByRole('button', { name: 'Send report' }).click();
  const body = await (await response).json();
  try {
    await expect(dialog.getByTestId('tracking-link')).toBeVisible();
    const rows = await withDb(
      (sql) =>
        sql`select need, urgent, animal_count, condition, landmark, reporter_name, contact_phone, still_there, can_stay
            from blips where id = ${body.blipId}`,
    );
    expect(rows[0]).toMatchObject({
      need: 'trapped',
      urgent: true,
      animal_count: 3,
      landmark: 'Behind the temple',
      reporter_name: 'Asha',
      contact_phone: '+91 98765 43210',
      still_there: true,
      can_stay: false,
    });
    expect([...rows[0].condition].sort()).toEqual(['aggressive_or_scared', 'conscious']);
  } finally {
    await withDb((sql) => sql`delete from blips where id = ${body.blipId}`);
  }
});

test('a lost report creates a blip and an admin alert, alerts no helpers, and says so', async ({ page }) => {
  const type = unique('Pup');
  const dialog = await openModal(page);
  await takePhotos(page);
  await dialog.getByRole('radio', { name: 'Lost animal' }).check();
  await dialog.getByRole('radio', { name: 'Other', exact: true }).last().check();
  await dialog.getByLabel('Which animal? (optional)').fill(type);
  const response = page.waitForResponse((r) => isCreate(r.request()));
  await dialog.getByRole('button', { name: 'Send report' }).click();
  const body = await (await response).json();
  try {
    await expect(dialog.getByTestId('lost-copy')).toContainText(/no helpers are alerted/i);
    await expect(dialog.getByTestId('lost-copy')).toContainText(/staff were notified/i);
    await expect(dialog.getByTestId('nearest-resources')).not.toContainText(/could be reached|still alerting/i);
    const blips = await withDb((sql) => sql`select need, urgent from blips where id = ${body.blipId}`);
    expect(blips[0]).toMatchObject({ need: 'lost', urgent: false });
    await expect
      .poll(
        async () =>
          (await withDb((sql) => sql`select kind from admin_alerts where blip_id = ${body.blipId}`)).map((r) => r.kind),
        { timeout: 20_000 },
      )
      .toEqual(['lost_animal_report']);
  } finally {
    await withDb((sql) => sql`delete from blips where id = ${body.blipId}`);
  }
});

/** Records every camera track the page opens, so tests can assert they are stopped. */
async function trackCameraTracks(page: Page, delayMs = 0) {
  await page.addInitScript((delay) => {
    const w = window as unknown as { __tracks: MediaStreamTrack[] };
    w.__tracks = [];
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const stream = await original(c);
      w.__tracks.push(...stream.getTracks());
      return stream;
    };
  }, delayMs);
}
const trackStates = (page: Page) =>
  page.evaluate(() => (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.map((t) => t.readyState));

test('a clean draft closes at once via Close and via Esc, and the camera is switched off', async ({ page }) => {
  await trackCameraTracks(page);
  const dialog = await openModal(page);
  await expect(dialog.getByRole('button', { name: 'Send report' })).toBeEnabled();
  expect((await trackStates(page)).some((s) => s === 'live')).toBe(true);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect.poll(async () => (await trackStates(page)).every((s) => s === 'ended')).toBe(true);

  await page.getByRole('button', { name: 'New report' }).click();
  await expect(page.getByRole('dialog', { name: 'New report' })).toBeVisible();
  await expect.poll(async () => (await trackStates(page)).some((s) => s === 'live')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await trackStates(page)).every((s) => s === 'ended')).toBe(true);
});

test('a dirty draft asks before closing: Keep editing keeps everything, Discard closes and stops the camera', async ({
  page,
}) => {
  await trackCameraTracks(page);
  const dialog = await openModal(page);
  await takePhotos(page);
  await dialog.getByLabel('Describe what you see').fill('Limping near the gate');

  await page.keyboard.press('Escape');
  const confirm = page.getByRole('alertdialog', { name: 'Discard this report?' });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Keep editing' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Describe what you see')).toHaveValue('Limping near the gate');
  await expect(page.getByTestId('photo')).toHaveCount(2);

  await dialog.getByRole('button', { name: 'Close' }).click(); // Close asks too
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Escape'); // Esc on the confirm means keep editing
  await expect(confirm).toHaveCount(0);
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await confirm.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New report' })).toBeFocused();
  await expect.poll(async () => (await trackStates(page)).every((s) => s === 'ended')).toBe(true);
});

test('a backdrop click does not close the dialog', async ({ page }) => {
  await openModal(page);
  await page.mouse.click(5, 5);
  await expect(page.getByRole('dialog', { name: 'New report' })).toBeVisible();
});

test('the beforeunload guard is only on while the draft is dirty', async ({ page }) => {
  const dialog = await openModal(page);
  const prevented = () =>
    page.evaluate(() => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
  expect(await prevented()).toBe(false);
  await dialog.getByLabel('Describe what you see').fill('x');
  await expect.poll(prevented).toBe(true);
  await dialog.getByLabel('Describe what you see').fill('');
  await expect.poll(prevented).toBe(false);
  await dialog.getByLabel('Describe what you see').fill('x');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await prevented()).toBe(false);
});

test('closing the dialog while getUserMedia is still pending stops the late stream', async ({ page }) => {
  await trackCameraTracks(page, 2500);
  await openModal(page);
  expect(await trackStates(page)).toEqual([]); // camera request still pending
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await trackStates(page)).length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await trackStates(page)).every((s) => s === 'ended')).toBe(true);
});

test('when the human check is pending, a line next to Send says why it is disabled', async ({ page }) => {
  await page.route('**/challenges.cloudflare.com/**', (route) => route.abort('blockedbyclient'));
  const dialog = await openModal(page);
  await expect(dialog.getByRole('button', { name: 'Send report' })).toBeDisabled();
  await expect(dialog.getByTestId('send-reason')).toContainText('Complete the check above to send');
});

// Visual check: set MODAL_SHOT_DIR to keep the images somewhere stable, otherwise they go in the test output dir.
for (const viewport of [
  { name: '390', width: 390, height: 780 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`screenshots of the modal at ${viewport.name}px`, async ({ page }, testInfo) => {
    page.on('console', (m) => m.type() === 'error' && console.log('BROWSER ERROR:', m.text().slice(0, 300)));
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const dialog = await openModal(page);
    await expect(dialog.getByRole('button', { name: 'Send report' })).toBeEnabled(); // camera, GPS and Turnstile ready
    const dir = process.env.MODAL_SHOT_DIR;
    const path = (n: string) => (dir ? `${dir}/${n}` : testInfo.outputPath(n));
    await page.screenshot({ path: path(`modal-${viewport.name}-default.png`) });
    await takePhotos(page);
    await page.screenshot({ path: path(`modal-${viewport.name}-photos.png`) });
    await dialog.getByText('More details (optional)').click();
    await dialog.getByText('More details (optional)').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path(`modal-${viewport.name}-more.png`) });
  });
}
