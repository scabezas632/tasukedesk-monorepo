import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { copy, expect, test } from './support/fixtures.ts';
import type { Page } from '@playwright/test';

/**
 * Pictures for design review, not assertions about behavior: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e
 * --filter=@tasuke/widget` writes them to packages/widget/.impeccable/review/ (git-ignored), or to WIDGET_SHOTS_DIR. They use
 * the demo host page and its seeded demo customer (dev/demo-seed.ts): Tasuke defaults, and the fictional «Ruta Cargo» theme
 * with the brand layer off.
 */
test.skip(process.env['E2E_SCREENSHOTS'] !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = process.env['WIDGET_SHOTS_DIR'] ?? fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

const viewports = { desktop: { width: 1280, height: 860 }, phone: { width: 390, height: 844 } } as const;
const looks = { default: '', themed: '&theme=cargo&brand=off' } as const;

async function openLauncher(page: Page, query: string): Promise<void> {
  await page.goto(`/?customer=demo-customer${query}`);
  await page.locator('tasuke-launcher').getByRole('button', { name: copy('launcher.open') }).click();
  await expect(page.locator('tasuke-launcher [part~="home-card"]')).toBeVisible();
}

/** From the home to the full list, grouped by state. */
async function openAll(page: Page): Promise<void> {
  await page.locator('tasuke-launcher').getByRole('button', { name: copy('myTickets.all') }).click();
  await expect(page.locator('tasuke-launcher [part~="ticket"]')).toHaveCount(6);
}

test.beforeAll(() => mkdirSync(directory, { recursive: true }));

for (const [device, viewport] of Object.entries(viewports)) {
  for (const [look, query] of Object.entries(looks)) {
    test(`${device}, ${look}: the list with every status, a solved request, a request and its reply view`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openLauncher(page, query);
      await page.waitForTimeout(300); // the opening animation; a picture, not an assertion
      await page.screenshot({ path: `${directory}/${device}-${look}-home.png` });
      await openAll(page);
      await page.screenshot({ path: `${directory}/${device}-${look}-list.png` });
      await page.locator('tasuke-launcher').getByRole('button', { name: /Las fotos del avance/ }).click();
      await expect(page.locator('tasuke-launcher [part~="letter-support"]')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${directory}/${device}-${look}-solved.png` });
      await page.locator('tasuke-launcher').getByRole('button', { name: copy('launcher.back'), exact: true }).click();
      await page.locator('tasuke-launcher').getByRole('button', { name: /No puedo subir el libro/ }).click();
      await expect(page.locator('tasuke-launcher [part~="letter"]')).toHaveCount(6); // waits for the customer: it opens on its last letter
      await page.screenshot({ path: `${directory}/${device}-${look}-thread.png` });
      await page.locator('tasuke-launcher').getByRole('button', { name: copy('thread.reply'), exact: true }).click();
      await expect(page.locator('tasuke-launcher').getByLabel(copy('thread.replyLabel'))).toBeFocused();
      await page.screenshot({ path: `${directory}/${device}-${look}-reply.png` });
    });
  }
}

test('320 px, default: the list, the request waiting for the customer, and a new request', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openLauncher(page, '');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${directory}/narrow-default-home.png` });
  await openAll(page);
  await page.screenshot({ path: `${directory}/narrow-default-list.png` });
  const launcher = page.locator('tasuke-launcher');
  await launcher.getByRole('button', { name: /No puedo subir el libro/ }).click();
  await expect(launcher.locator('[part~="letter"]')).toHaveCount(6);
  await page.screenshot({ path: `${directory}/narrow-default-thread.png` });
  await launcher.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
  await launcher.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await launcher.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' }); // the topics have loaded
  await launcher.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' })).selectOption({ label: 'Problema de inicio de sesión' });
  await launcher.getByLabel(copy('newTicket.subject')).fill('No puedo entrar a la app con mi correo');
  await page.screenshot({ path: `${directory}/narrow-default-new.png` });
});

test('desktop and phone, default: a new request with the path of its topic, and its confirmation', async ({ page }) => {
  for (const [device, viewport] of Object.entries(viewports)) {
    await page.setViewportSize(viewport);
    await page.goto(`/?customer=nobody-yet-${device}`); // a customer per device: the first one sends a request
    const launcher = page.locator('tasuke-launcher');
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(launcher.getByText(copy('myTickets.emptyTitle'))).toBeVisible();
    await page.waitForTimeout(300);
    if (device === 'desktop') await page.screenshot({ path: `${directory}/desktop-default-empty.png` });
    await launcher.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await launcher.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    await launcher.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' })).selectOption({ label: 'Problema de inicio de sesión' });
    await launcher.getByLabel(copy('newTicket.subject')).fill('No puedo entrar a la app con mi correo');
    await launcher.getByLabel(copy('newTicket.message')).fill('Desde ayer la app me pide iniciar sesión de nuevo y al poner mi clave dice «Usuario no encontrado».');
    await page.screenshot({ path: `${directory}/${device}-default-new.png` });
    await launcher.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(launcher.locator('[part~="sent"]')).toBeVisible();
    await page.screenshot({ path: `${directory}/${device}-default-sent.png` });
  }
});
