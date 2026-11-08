import { deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { oidcProvider, urls } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/**
 * ADR-0102 in the browser, on the real API: the image with its crop, the preferences that follow the agent (and the rail's quick ways to them), the linked accounts, the
 * compact inbox, the one-time move of this browser's older choices, the initial view at `/` and the product's hour next to an SLA due moment.
 */

/** A plain RGB PNG of one colour, made here so the test needs no file: the cropper reads it, the API checks and re-encodes it. */
function png(width: number, height: number, [r, g, b]: readonly [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of bytes) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

const profileAvatar = (page: Page): Locator => page.locator('[data-part="profile-avatar"] img');
const card = (page: Page, part: string): Locator => page.locator(`[data-part="${part}"]`);
/** A select of the preferences card, by its label (the rail's theme select carries `data-part="theme"` too). */
const select = (page: Page, label: string): Locator => card(page, 'preferences').getByLabel(message(`profile.preferences.${label}`), { exact: true });
const rail = (page: Page): Locator => page.locator('.rail');
const rows = (page: Page): Locator => page.locator('tbody tr[data-ticket-id]');

async function openProfile(page: Page): Promise<void> {
  await page.locator('[data-part="profile-link"]').first().click();
  await expect(page.getByRole('heading', { level: 1, name: message('profile.title') })).toBeVisible();
}

async function cropAndSave(page: Page, image: Buffer): Promise<void> {
  await page.locator('[data-part="change-avatar"]').click();
  const dialog = page.getByRole('dialog', { name: message('profile.cropper.title') });
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: image });
  await expect(dialog.locator('[data-part="crop-stage"]')).toBeVisible();
  await dialog.locator('[data-part="zoom-in"]').click();
  await expect(dialog.locator('[data-part="crop-live"]')).toHaveText(/×/); // «Zoom 1,1×»: the zoom is said
  await dialog.locator('[data-part="save-crop"]').click();
  await expect(dialog).toBeHidden();
}

test.describe('the image of the agent (ADR-0102 §2)', () => {
  test('is picked, cropped and saved, then replaced by another, and the rail shows it too', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openProfile(page);
    await expect(profileAvatar(page)).toHaveCount(0); // initials until there is an image

    await cropAndSave(page, png(320, 200, [200, 40, 40]));
    await expect(profileAvatar(page)).toHaveAttribute('src', new RegExp(`^/api/agents/${world.agent.id}/avatar\\?size=256&v=\\d+$`));
    const first = await profileAvatar(page).getAttribute('src');
    expect((await world.asAgent.profileGet()).avatar).not.toBeNull();
    await expect(rail(page).locator('[data-part="profile-link"] img')).toHaveAttribute('src', /\/avatar\?size=64&v=\d+$/);

    await cropAndSave(page, png(256, 256, [30, 90, 200]));
    await expect(profileAvatar(page)).not.toHaveAttribute('src', first ?? '');
    const served = await page.request.get(String(await profileAvatar(page).getAttribute('src')));
    expect(served.status()).toBe(200);
    expect(served.headers()['content-type']).toBe('image/webp');
  });

  test('is cropped and saved with the keyboard alone: the arrows move it, + zooms, Enter saves (§2.8)', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openProfile(page);

    await page.locator('[data-part="change-avatar"]').click();
    const dialog = page.getByRole('dialog', { name: message('profile.cropper.title') });
    await dialog.locator('input[type="file"]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png(400, 240, [40, 160, 90]) });
    const stage = dialog.locator('[data-part="crop-stage"]');
    await expect(stage).toHaveAccessibleName(message('profile.cropper.stage'));
    await stage.focus();
    await expect(stage).toBeFocused();
    await page.keyboard.press('+');
    await expect(dialog.locator('[data-part="crop-live"]')).toHaveText(/×/); // the zoom is said
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(profileAvatar(page)).toHaveAttribute('src', new RegExp(`^/api/agents/${world.agent.id}/avatar\\?size=256&v=\\d+$`));
    expect((await world.asAgent.profileGet()).avatar).not.toBeNull();
  });
});

test.describe('the preferences of the agent (ADR-0102 §5)', () => {
  test('a change of theme, density, layout and time zone is kept by the API, survives a reload, and the rail agrees with the profile', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openProfile(page);

    await select(page, 'theme').selectOption('dark');
    await card(page, 'density').getByRole('radio', { name: message('profile.preferences.density.compact') }).check();
    await card(page, 'layout').getByRole('radio', { name: message('profile.preferences.layout.kanban') }).check();
    await select(page, 'timeZone').selectOption('Asia/Tokyo');
    await expect
      .poll(async () => (await world.asAgent.profileGet()).preferences, { message: 'the API keeps every change' })
      .toMatchObject({ theme: 'dark', inboxDensity: 'compact', inboxLayout: 'kanban', timeZone: 'Asia/Tokyo' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(rail(page).getByRole('combobox', { name: message('shell.theme.label') })).toHaveValue('dark');

    await page.reload();
    await expect(select(page, 'theme')).toHaveValue('dark');
    await expect(select(page, 'timeZone')).toHaveValue('Asia/Tokyo');
    await expect(card(page, 'density').getByRole('radio', { name: message('profile.preferences.density.compact') })).toBeChecked();
    await expect(card(page, 'layout').getByRole('radio', { name: message('profile.preferences.layout.kanban') })).toBeChecked();

    // The rail is a quick way to the same preference: the profile follows it at once, and so does the API.
    await rail(page).getByRole('combobox', { name: message('shell.theme.label') }).selectOption('light');
    await expect(select(page, 'theme')).toHaveValue('light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect.poll(async () => (await world.asAgent.profileGet()).preferences.theme).toBe('light');
  });

  test('the inbox opens in the agent’s layout, and a switch on the inbox sticks across a reload', async ({ page }) => {
    const world = await seedWorkspace();
    await world.openTicket({ body: 'No puedo entrar', subject: 'Sin acceso' });
    await world.asAgent.profileUpdatePreferences({ inboxLayout: 'kanban' });
    await signIn(page, world.agent);
    const toggle = page.getByRole('group', { name: message('inbox.layout.label') });
    await expect(toggle.getByRole('button', { name: message('inbox.layout.kanban') })).toHaveAttribute('aria-pressed', 'true');
    await toggle.getByRole('button', { name: message('inbox.layout.table') }).click();
    await expect(toggle.getByRole('button', { name: message('inbox.layout.table') })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await world.asAgent.profileGet()).preferences.inboxLayout).toBe('table');
    await page.goto('/inbox');
    await expect(toggle.getByRole('button', { name: message('inbox.layout.table') })).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('the linked accounts (ADR-0102 §4)', () => {
  test('an account other than the current one is unlinked after a confirmation; the current one offers no unlink', async ({ page }) => {
    const world = await seedWorkspace();
    const admin = await platformAdminClient();
    await admin.agentsLinkIdentity(world.agent.id, { provider: oidcProvider.name, subject: `second-${world.agent.subject}` });
    await signIn(page, world.agent);
    await openProfile(page);

    const other = page.locator(`[data-part="identity"][data-provider="${oidcProvider.name}"]`);
    const current = page.locator('[data-part="identity"][data-provider="dev-idp"]');
    await expect(current.locator('[data-part="current"]')).toBeVisible();
    await expect(current.locator('[data-part="unlink"]')).toHaveCount(0);

    await other.locator('[data-part="unlink"]').click();
    const confirm = page.getByRole('dialog', { name: message('profile.access.unlink.title', { provider: oidcProvider.label }) });
    await expect(confirm).toContainText(message('profile.access.unlink.text'));
    await confirm.getByRole('button', { name: message('common.cancel') }).click();
    await expect(other).toBeVisible(); // a cancel keeps it

    await other.locator('[data-part="unlink"]').click();
    await confirm.getByRole('button', { name: message('profile.access.unlink.submit') }).click();
    await expect(confirm).toBeHidden();
    await expect(other).toHaveCount(0);
    await expect(card(page, 'access').locator('[data-part="saved"]')).toHaveText(message('profile.access.unlink.done', { provider: oidcProvider.label }));
    expect((await world.asAgent.profileGet()).identities.map((identity) => identity.provider)).toEqual(['dev-idp']);
  });
});

test.describe('the compact inbox (ADR-0102 §5, DESIGN.md «Rows»)', () => {
  test('has rows of 36 px on a desktop and keeps the phone’s block of at least 44 px', async ({ page }) => {
    const world = await seedWorkspace();
    await world.openTicket({ body: 'No puedo entrar desde ayer, aparece un error al iniciar sesión', subject: 'Sin acceso' });
    await world.asAgent.profileUpdatePreferences({ inboxDensity: 'compact' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world.agent);
    await expect(page.locator('.inbox-table')).toHaveAttribute('data-density', 'compact');
    // 36 px of row, and the 1 px line under it that every row has.
    const line = await rows(page).first().evaluate((row) => Number.parseFloat(getComputedStyle(row).borderBottomWidth));
    await expect.poll(async () => Math.round(((await rows(page).first().boundingBox())?.height ?? 0) - line)).toBe(36);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => (await rows(page).first().boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  });
});

test.describe('the one-time move of this browser’s older choices (ADR-0102 §5.1)', () => {
  test('hands the theme, the layout and the language of this browser to the API at the first sign-in, once', async ({ page, context }) => {
    const world = await seedWorkspace();
    await page.goto('/login');
    await page.evaluate(() => {
      localStorage.setItem('tasuke.theme', 'dark');
      localStorage.setItem('tasuke.inbox.layout', 'kanban');
    });
    await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
    await page.getByLabel('Subject').fill(world.agent.subject);
    await page.getByLabel('Email').fill(world.agent.email);
    await context.addCookies([{ name: 'tasuke_locale', value: 'en', url: urls.admin }]); // the language this browser chose, as the i18n module keeps it
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/inbox(\?.*)?$/);

    await expect.poll(async () => (await world.asAgent.profileGet()).preferences, { message: 'the older choices reach the API' }).toMatchObject({ theme: 'dark', inboxLayout: 'kanban', locale: 'en' });
    await expect.poll(() => page.evaluate((id) => localStorage.getItem(`tasuke.preferences.migrated.${id}`), world.agent.id)).toBe('1');

    // Chosen elsewhere afterwards: this browser's older copy is never moved again.
    await world.asAgent.profileUpdatePreferences({ theme: 'light' });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect((await world.asAgent.profileGet()).preferences.theme).toBe('light');
  });
});

test.describe('the root of the panel (ADR-0102 §5.2)', () => {
  test('lands on the agent’s initial view after signing in', async ({ page }) => {
    const world = await seedWorkspace();
    await world.asAgent.profileUpdatePreferences({ initialView: 'unassigned' });
    await page.goto('/login');
    await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
    await page.getByLabel('Subject').fill(world.agent.subject);
    await page.getByLabel('Email').fill(world.agent.email);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/unassigned$/);
    await page.goto('/');
    await page.waitForURL(/\/unassigned$/);
  });
});

test.describe('the SLA in the agent’s time zone (ADR-0102 §5.4)', () => {
  test('says the due moment in the product’s zone too when the agent’s zone reads it differently', async ({ page }) => {
    const world = await seedWorkspace(); // the product's calendar is America/Santiago
    const sla = await world.asAgent.productsSla(world.productId);
    const allDay = [{ start: '00:00', end: '24:00' }];
    await world.asAgent.productsConfigureSla(world.productId, {
      ...sla,
      enabled: true,
      calendar: { ...sla.calendar, weeklySchedule: { MONDAY: allDay, TUESDAY: allDay, WEDNESDAY: allDay, THURSDAY: allDay, FRIDAY: allDay, SATURDAY: allDay, SUNDAY: allDay }, holidays: [] },
      customerTargets: { ...sla.customerTargets, NORMAL: { ...sla.customerTargets.NORMAL, firstResponseMinutes: 600 } },
    });
    const opened = await world.openTicket({ body: 'Quisiera cambiar el logo de mi cuenta', subject: 'Cambiar el logo' });
    await expect.poll(async () => (await world.asAgent.ticketsList({ productId: world.productId })).items.find((item) => item.id === opened.id)?.sla?.firstResponse.dueAt ?? null, { message: 'the clock runs', timeout: 30_000 }).not.toBeNull();
    await world.asAgent.profileUpdatePreferences({ timeZone: 'Asia/Tokyo' });
    await signIn(page, world.agent);
    await page.goto(`/inbox/${opened.id}`);
    const detail = page.getByRole('region', { name: message('tickets.detail.label') });
    await expect(detail.locator('[data-part="sla-badge"]')).toBeVisible();
    await expect(detail.locator('[data-part="sla-product-time"]')).toHaveText(/\d{1,2}:\d{2}.*Santiago/);
  });

  // The side pane of a 1440 × 900 screen leaves the line of the number about 330 px: the number, the tape and the badge fill its first row, so the hint is the piece that wraps.
  for (const [form, text] of [
    ['with its date, when the agent’s zone is on another day', /^\d{1,2} \S+ \d{4}, \d{2}:\d{2} UTC$/],
    ['alone, when the agent’s zone is on the same day', /^\d{2}:\d{2} UTC$/],
  ] as const) {
    test(`at 1440 × 900, a product in UTC: the hour of the due moment ${form} sits beside the badge, on one line, inside the header`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const world = await seedWorkspace();
      const sla = await world.asAgent.productsSla(world.productId);
      const allDay = [{ start: '00:00', end: '24:00' }];
      await world.asAgent.productsConfigureSla(world.productId, {
        ...sla,
        enabled: true,
        calendar: { ...sla.calendar, timeZone: 'UTC', weeklySchedule: { MONDAY: allDay, TUESDAY: allDay, WEDNESDAY: allDay, THURSDAY: allDay, FRIDAY: allDay, SATURDAY: allDay, SUNDAY: allDay }, holidays: [] },
        customerTargets: { ...sla.customerTargets, NORMAL: { ...sla.customerTargets.NORMAL, firstResponseMinutes: 600 } },
      });
      const opened = await world.openTicket({ body: 'Quisiera cambiar el logo de mi cuenta', subject: 'Cambiar el logo' });
      let dueAt = '';
      await expect.poll(async () => (dueAt = (await world.asAgent.ticketsList({ productId: world.productId })).items.find((item) => item.id === opened.id)?.sla?.firstResponse.dueAt ?? ''), { message: 'the clock runs', timeout: 30_000 }).not.toBe('');
      // The API's clock is real, so the agent's zone is picked from the due moment: 14 hours ahead or 11 behind of UTC changes its day, 3 behind or 1 ahead keeps it.
      const hour = new Date(dueAt).getUTCHours();
      const otherDay = hour >= 11 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
      const sameDay = hour >= 3 ? 'America/Santiago' : 'Europe/Madrid';
      await world.asAgent.profileUpdatePreferences({ timeZone: form.startsWith('with') ? otherDay : sameDay });
      await signIn(page, world.agent);
      await page.goto(`/inbox/${opened.id}`);
      const detail = page.getByRole('region', { name: message('tickets.detail.label') });
      const hint = detail.locator('[data-part="sla-product-time"]');
      await expect(hint).toHaveText(text);

      const boxOf = async (locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> => {
        const box = await locator.boundingBox();
        expect(box, 'the element is laid out').not.toBeNull();
        return box!;
      };
      const [time, badge, line, seal] = await Promise.all([boxOf(hint), boxOf(detail.locator('[data-part="sla-badge"]')), boxOf(detail.locator('.head__line')), boxOf(detail.locator('.head__seal'))]);
      // beside the badge it reads: on the badge's row and right after it, never at the start of a row of its own
      expect(Math.abs(time.y + time.height / 2 - (badge.y + badge.height / 2))).toBeLessThanOrEqual(2);
      expect(time.x).toBeGreaterThan(badge.x + badge.width);
      expect(time.x - (badge.x + badge.width)).toBeLessThanOrEqual(16);
      // one line (its line height is 1.25rem), whole, inside the line of the number and clear of the hanko
      expect(time.height).toBeLessThanOrEqual(21);
      expect(await hint.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(time.x + time.width).toBeLessThanOrEqual(line.x + line.width);
      expect(time.x + time.width).toBeLessThanOrEqual(seal.x);
    });
  }
});
