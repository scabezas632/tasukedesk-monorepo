import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';
import type { Page, Route } from '@playwright/test';
import { DEFAULT_APPEARANCE, PRODUCT_NAME, withProductName } from '../dev/fake-api.ts';
import type { FakeAppearance } from '../dev/fake-api.ts';
import { widgetUrl } from './support/ports.ts';

// ADR-0107 point 16: the chat variant changes only the messages and the reply; the attribute, then the product, then `case` (point 19).
const INDIGO = 'rgb(30, 58, 138)';
const WHITE = 'rgb(255, 255, 255)';

async function serveAppearance(page: Page, appearance: FakeAppearance): Promise<void> {
  await page.route('**/v1/widget/appearance', (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: { etag: '"chat"', 'cache-control': 'no-cache' }, body: JSON.stringify(appearance) }),
  );
  await page.route('**/logos/**', (route: Route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#0f766e"/></svg>' }),
  );
}

/** Sends a request, has Support answer twice, and opens it: the thread is left open. */
async function answeredRequest(host: WidgetHost): Promise<{ ticketId: string; number: string }> {
  const { panel } = host;
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await panel.getByLabel(copy('newTicket.subject')).fill('No puedo subir el libro de obra');
  await panel.getByLabel(copy('newTicket.message')).fill('Desde el celular se queda cargando.');
  await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
  await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
  const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
  await host.control(`/tickets/${created.ticketId}/support-reply`, { body: '¿Qué versión de la aplicación tienes?' });
  await host.control(`/tickets/${created.ticketId}/support-reply`, { body: 'La ves en Perfil.' });
  await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
  await panel.getByRole('button', { name: new RegExp(created.number) }).first().click();
  await expect(panel.locator('[part~="case-card"]')).toBeVisible();
  return created;
}

test.describe('the chat variant (ADR-0107 point 16)', () => {
  test('variant="chat" draws the customer on the right in the accent and Support on the left, with times and a day pill', async ({ host }) => {
    await host.open({ variant: 'chat' });
    await answeredRequest(host);
    const { panel } = host;
    const customer = panel.locator('[part~="bubble-customer"]');
    const support = panel.locator('[part~="bubble-support"]');
    await expect(customer).toHaveCount(1);
    await expect(support).toHaveCount(2);
    await expect(customer).toHaveCSS('background-color', INDIGO);
    await expect(customer).toHaveCSS('color', WHITE);
    await expect(customer).toHaveCSS('border-radius', '16px 16px 4px');
    await expect(support.first()).toHaveCSS('background-color', WHITE);
    await expect(support.first()).toHaveCSS('border-radius', '16px 16px 16px 4px');
    const body = await panel.locator('[part~="letters"]').boundingBox();
    const [mine, theirs] = [await customer.boundingBox(), await support.first().boundingBox()];
    expect(Math.round((mine?.x ?? 0) + (mine?.width ?? 0))).toBe(Math.round((body?.x ?? 0) + (body?.width ?? 0))); // on the right
    expect(Math.round(theirs?.x ?? 0)).toBe(Math.round(body?.x ?? 0)); // on the left, with no mark beside it
    await expect(panel.locator('[part~="day"]')).toHaveCount(1);
    await expect(panel.locator('[part~="bubble-time"]')).toHaveCount(3);
    await expect(panel.locator('[part~="bubble-time"]').first()).toHaveText(/^\d{2}:\d{2}$/);
    // No mark beside Support's bubbles (it lives in the header): never a person, never a name, never presence.
    await expect(panel.locator('[part~="bubble-mark"], [part~="letters"] svg')).toHaveCount(0);
    await expect(panel.locator('[part~="letters"] img')).toHaveCount(0);
    await expect(panel.locator('[part~="letters"]')).not.toContainText(/escribiendo|en línea/i);
    // The case card stays.
    await expect(panel.locator('[part~="case-status"]')).toBeVisible();
  });

  test('the composer is open at the foot: 16 px, rounded and labelled, with a named send button and no attachments', async ({ host }) => {
    await host.open({ variant: 'chat' });
    await answeredRequest(host);
    const { panel } = host;
    await expect(panel.getByRole('button', { name: copy('thread.reply'), exact: true })).toHaveCount(0);
    const box = panel.getByRole('textbox', { name: copy('thread.replyLabel') });
    await expect(box).toBeVisible();
    await expect(box).toHaveCSS('font-size', '16px');
    expect(Number.parseFloat(await box.evaluate((element) => getComputedStyle(element).borderTopLeftRadius))).toBeGreaterThanOrEqual(16);
    const send = panel.getByRole('button', { name: copy('thread.send') });
    await expect(send).toBeVisible();
    await expect(panel.locator('input[type="file"]')).toHaveCount(0);
    // Docked: the composer stays at the foot of the panel.
    const [composer, panelBox] = [await panel.locator('[part~="composer"]').boundingBox(), await panel.boundingBox()];
    expect(Math.abs((composer?.y ?? 0) + (composer?.height ?? 0) - ((panelBox?.y ?? 0) + (panelBox?.height ?? 0)))).toBeLessThan(2);

    await box.fill('Tengo la 4.12.0');
    await send.click();
    await expect(panel.locator('[part~="bubble-customer"]')).toHaveCount(2);
    await expect(panel.locator('[part~="notice"]')).toHaveText(copy('thread.sent'));
    await expect(box).toHaveValue('');
    await expect(box).toBeFocused();
    expect((await host.events()).filter((event) => event.type === 'tasuke:reply-sent')).toHaveLength(1);
  });

  test('a long thread on a phone scrolls in its body only: the panel keeps its header and nothing overflows it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?customer=demo-customer'); // the seeded demo customer (dev/demo-seed.ts): a long request waiting for the customer
    const launcher = page.locator('tasuke-launcher');
    await launcher.evaluate((element) => element.setAttribute('variant', 'chat'));
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await launcher.getByRole('button', { name: /No puedo subir el libro/ }).click();
    await expect(launcher.locator('[part~="bubble"]')).toHaveCount(6);
    await expect(launcher.locator('[part~="panel-header"]')).toBeInViewport();
    const panel = launcher.locator('[part~="panel"]');
    expect(await panel.evaluate((element) => [element.scrollTop, element.scrollHeight - element.clientHeight])).toEqual([0, 0]);
  });

  test('a product whose variant is chat switches the thread, and variant="case" on the element wins over it', async ({ host }) => {
    await serveAppearance(host.page, { ...DEFAULT_APPEARANCE, variant: 'chat' });
    await host.open();
    await answeredRequest(host);
    await expect(host.panel.locator('[part~="bubble"]')).toHaveCount(3);
    await host.page.locator('tasuke-launcher').evaluate((element) => element.setAttribute('variant', 'case'));
    await expect(host.panel.locator('[part~="letter"]')).toHaveCount(3);
    await expect(host.panel.locator('[part~="bubble"]')).toHaveCount(0);
    await expect(host.panel.getByRole('button', { name: copy('thread.reply'), exact: true })).toBeVisible();
  });

  test('case stays the default: message cards and «Responder»', async ({ host }) => {
    await host.open();
    await answeredRequest(host);
    await expect(host.panel.locator('[part~="letter"]')).toHaveCount(3);
    await expect(host.panel.locator('[part~="bubble"], [part~="composer"]')).toHaveCount(0);
  });

  test('the product logo sits in the header only, named by the product, never beside Support', async ({ host }) => {
    await serveAppearance(host.page, withProductName({ ...DEFAULT_APPEARANCE, variant: 'chat', logo: { light: `${widgetUrl}/v1/widget/logos/p/light`, dark: null } }));
    await host.open();
    await answeredRequest(host);
    await expect(host.panel.locator('[part~="bubble-support"]')).toHaveCount(2);
    await expect(host.panel.locator('[part~="letters"]').getByRole('img')).toHaveCount(0);
    await expect(host.launcher.locator('[part~="panel-header"]').getByRole('img', { name: PRODUCT_NAME })).toBeVisible();
  });
});

test.describe('the product name (ADR-0107 point 21)', () => {
  test('without a logo or the brand layer, the header shows the product name as text; without a name, nothing', async ({ host }) => {
    await serveAppearance(host.page, withProductName(DEFAULT_APPEARANCE));
    await host.open({ brand: 'off' });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.launcher.locator('[part~="panel-header"] [part~="product-name"]')).toHaveText(PRODUCT_NAME);
  });

  test('a product without a name keeps the header mark decorative', async ({ host }) => {
    await host.open({ brand: 'off' });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.launcher.locator('[part~="panel-header"] [part~="brand"]')).toHaveCount(0);
  });
});
