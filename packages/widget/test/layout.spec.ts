import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';

const desktop = { width: 1280, height: 860 };
const phone = { width: 390, height: 844 };
const narrow = { width: 320, height: 640 };

/** A request opened through the form, then answered by Support until it holds `letters` letters, left waiting for the customer. Returns its number. */
async function requestWithLetters(host: WidgetHost, letters: number, subject = 'No puedo subir el libro de obra'): Promise<string> {
  const { panel } = host;
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await panel.getByLabel(copy('newTicket.subject')).fill(subject);
  await panel.getByLabel(copy('newTicket.message')).fill('Desde el celular se queda cargando y después dice «No se pudo guardar».');
  await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
  await expect(panel.locator('[part~="letter-customer"]')).toHaveCount(1);
  const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
  for (let index = 1; index < letters; index += 1) {
    await host.control(`/tickets/${created.ticketId}/support-reply`, { body: `Gracias por el detalle. Revisamos el registro ${index} y necesitamos un dato más:\n¿qué versión de la aplicación tienes?` });
  }
  await host.control(`/tickets/${created.ticketId}/category`, { category: 'WAITING_CUSTOMER' });
  await panel.getByRole('button', { name: copy('launcher.back') }).click();
  return created.number;
}

async function openRequest(panel: Locator, number: string, letters: number): Promise<void> {
  await panel.getByRole('button', { name: new RegExp(number) }).click();
  await expect(panel.locator('[part~="letter"]')).toHaveCount(letters);
}

/** Nothing in the panel is wider than the panel: no view scrolls sideways, and neither does the page. */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const launcher = document.querySelector('tasuke-launcher');
    const body = launcher?.shadowRoot?.querySelector<HTMLElement>('[part~="panel-body"]');
    if (!body) return 'no panel body';
    const views = [...body.children].flatMap((view) => [...(view.shadowRoot?.querySelectorAll<HTMLElement>('*') ?? [])]);
    const right = body.getBoundingClientRect().right + 0.5;
    const outside = views.filter((element) => element.getClientRects().length > 0 && element.getBoundingClientRect().right > right).map((element) => element.getAttribute('part') ?? element.className ?? element.tagName);
    return { body: body.scrollWidth - body.clientWidth, page: document.documentElement.scrollWidth - document.documentElement.clientWidth, outside };
  });
  expect(overflow).toEqual({ body: 0, page: 0, outside: [] });
}

const contrast = (foreground: string, background: string): number => {
  const luminance = (rgb: string): number => {
    // `rgb(r, g, b)` in 0-255, or `color(srgb r g b)` in 0-1, as browsers serialize a color-mix().
    const scale = rgb.startsWith('color(srgb') ? 1 : 255;
    const [r, g, b] = (rgb.replace('color(srgb', '').match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map((channel) => channel / scale).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  };
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
};

test.describe('the panel at every size', () => {
  for (const [device, viewport] of Object.entries({ desktop, phone })) {
    test(`${device}: a long correspondence keeps the reply box and its button on screen`, async ({ host }) => {
      await host.page.setViewportSize(viewport);
      await host.open();
      const number = await requestWithLetters(host, 6);
      await openRequest(host.panel, number, 6);
      await expect(host.panel.getByRole('button', { name: copy('thread.send') })).toBeInViewport({ ratio: 1 });
      await expect(host.panel.getByLabel(copy('thread.replyLabel'))).toBeInViewport();
    });
  }

  test('a request waiting for the customer opens on its last letter, and focus stays where the panel put it', async ({ host }) => {
    await host.page.setViewportSize(desktop);
    await host.open();
    const number = await requestWithLetters(host, 6);
    await host.panel.getByRole('button', { name: new RegExp(number) }).click();
    await expect(host.panel.locator('[part~="letter"]')).toHaveCount(6);
    await expect(host.panel.locator('[part~="letter"]').last()).toBeInViewport();
    await expect(host.panel.locator('[part~="letter"]').first()).not.toBeInViewport();
    await expect(host.panel.getByRole('button', { name: copy('launcher.back') })).toBeFocused();
  });

  test('the reply box starts at two lines and grows with what is written', async ({ host }) => {
    await host.open();
    const number = await requestWithLetters(host, 2);
    await openRequest(host.panel, number, 2);
    const box = host.panel.getByLabel(copy('thread.replyLabel'));
    await expect(box).toHaveAttribute('rows', '2');
    const before = (await box.boundingBox())?.height ?? 0;
    await box.fill('Línea uno\nLínea dos\nLínea tres\nLínea cuatro\nLínea cinco');
    await expect.poll(async () => (await box.boundingBox())?.height ?? 0).toBeGreaterThan(before + 20);
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: the list, a request and a new request reflow without scrolling sideways`, async ({ host }) => {
      await host.page.setViewportSize(narrow);
      await host.open();
      await host.page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      const number = await requestWithLetters(host, 3, 'La cubicación de hormigón de la losa del piso tres no coincide con la del plano estructural');
      await expect(host.panel.locator('tasuke-my-tickets [part~="status-waiting-customer"]')).toBeVisible();
      await expectNoSidewaysScroll(host.page);
      await openRequest(host.panel, number, 3);
      await expectNoSidewaysScroll(host.page);
      await host.panel.getByRole('button', { name: copy('launcher.back') }).click();
      await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
      await expect(host.panel.getByLabel(copy('newTicket.subject'))).toBeVisible();
      await expectNoSidewaysScroll(host.page);
    });
  }

  test('without --tasuke-font the widget writes in the font of the host page, titles included', async ({ host }) => {
    await host.open(); // the test host sets `font-family: 'Courier New', monospace` on its body and no --tasuke-* variable
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.getByRole('button', { name: copy('myTickets.newTicket') })).toHaveCSS('font-family', '"Courier New", monospace');
    await expect(host.panel.getByRole('heading', { name: copy('launcher.title') })).toHaveCSS('font-family', '"Courier New", monospace');
    await expect(host.panel.getByRole('heading', { name: copy('myTickets.title') })).toHaveCSS('font-family', '"Courier New", monospace');
  });

  for (const themed of [false, true]) {
    test(`${themed ? 'a themed host' : 'the default look'}: «waiting for you» is the one inverted label, in the list and in the request, and it reads at AA`, async ({ host }) => {
      await host.open({ theme: themed });
      const number = await requestWithLetters(host, 2);
      const ink = themed ? 'rgb(28, 25, 23)' : 'rgb(17, 24, 39)';
      const surface = themed ? 'rgb(255, 253, 248)' : 'rgb(255, 255, 255)';
      const inListOrThread = async (): Promise<void> => {
        const label = host.panel.locator('[part~="status-waiting-customer"]').first();
        await expect(label).toHaveCSS('background-color', ink);
        await expect(label).toHaveCSS('color', surface);
        const [color, background] = await label.evaluate((element) => [getComputedStyle(element).color, getComputedStyle(element).backgroundColor]);
        expect(contrast(color ?? '', background ?? '')).toBeGreaterThanOrEqual(4.5);
      };
      await inListOrThread();
      await openRequest(host.panel, number, 2);
      await inListOrThread();
    });
  }

  /** The edges of the new-request fields, then of the request's status label and reply box, as computed colours. */
  async function edgesOf(host: WidgetHost): Promise<Record<string, string>> {
    // Unfocused: a focused field's edge turns accent (the form focuses its first field on opening).
    const edge = (locator: Locator): Promise<string> =>
      locator.evaluate((element) => {
        (element as HTMLElement).blur();
        return getComputedStyle(element).borderTopColor;
      });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    const fields = {
      topic: await edge(host.panel.getByLabel(copy('newTicket.topic'))),
      subject: await edge(host.panel.getByLabel(copy('newTicket.subject'))),
      message: await edge(host.panel.getByLabel(copy('newTicket.message'))),
    };
    await host.panel.getByLabel(copy('newTicket.subject')).fill('Cambio de administrador');
    await host.panel.getByLabel(copy('newTicket.message')).fill('Quiero cambiar el administrador de la cuenta.');
    await host.panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    return { ...fields, status: await edge(host.panel.locator('[part~="header"] [part~="status"]')), reply: await edge(host.panel.getByLabel(copy('thread.replyLabel'))) };
  }

  test('the default look: the edges of fields, selects and status labels read at 3:1 against the surface (WCAG 1.4.11)', async ({ host }) => {
    await host.open();
    for (const [name, color] of Object.entries(await edgesOf(host))) expect(contrast(color, 'rgb(255, 255, 255)'), name).toBeGreaterThanOrEqual(3);
  });

  test('a themed host sets the edge with --tasuke-edge, and every field, select and status label takes it', async ({ host }) => {
    await host.open({ theme: true }); // the test host sets --tasuke-edge: rgb(120, 113, 108)
    for (const [name, color] of Object.entries(await edgesOf(host))) expect(color, name).toBe('rgb(120, 113, 108)');
  });

  test('every other status stays an outlined neutral tag', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await host.panel.getByLabel(copy('newTicket.subject')).fill('Cambio de administrador');
    await host.panel.getByLabel(copy('newTicket.message')).fill('Quiero cambiar el administrador de la cuenta.');
    await host.panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    const label = host.panel.locator('[part~="header"] [part~="status"]');
    await expect(label).toBeVisible();
    await expect(label).not.toHaveCSS('background-color', 'rgb(17, 24, 39)');
    await expect(label).toHaveCSS('border-top-style', 'solid');
    await expect(label).toHaveCSS('color', 'rgb(17, 24, 39)');
  });
});
