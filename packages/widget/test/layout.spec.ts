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
  await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
  await expect(panel.locator('[part~="letter-customer"]')).toHaveCount(1);
  const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
  for (let index = 1; index < letters; index += 1) {
    await host.control(`/tickets/${created.ticketId}/support-reply`, { body: `Gracias por el detalle. Revisamos el registro ${index} y necesitamos un dato más:\n¿qué versión de la aplicación tienes?` });
  }
  await host.control(`/tickets/${created.ticketId}/category`, { category: 'WAITING_CUSTOMER' });
  await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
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
    test(`${device}: a long history keeps «Responder» on screen, and the reply view its box and its send button`, async ({ host }) => {
      await host.page.setViewportSize(viewport);
      await host.open();
      const number = await requestWithLetters(host, 6);
      await openRequest(host.panel, number, 6);
      await expect(host.panel.getByRole('button', { name: copy('thread.reply'), exact: true })).toBeInViewport({ ratio: 1 });
      await host.panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
      await expect(host.panel.getByLabel(copy('thread.replyLabel'))).toBeInViewport();
      await expect(host.panel.getByLabel(copy('thread.replyLabel'))).toBeFocused();
      await expect(host.panel.getByRole('button', { name: copy('thread.send') })).toBeVisible();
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
    await expect(host.panel.getByRole('button', { name: copy('launcher.back'), exact: true })).toBeFocused();
  });

  test('the reply box is wide, writes at 16 px and grows with what is written', async ({ host }) => {
    await host.open();
    const number = await requestWithLetters(host, 2);
    await openRequest(host.panel, number, 2);
    await host.panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    const box = host.panel.getByLabel(copy('thread.replyLabel'));
    await expect(box).toHaveAttribute('rows', '6');
    await expect(box).toHaveCSS('font-size', '16px'); // ADR-0107 point 13: no zoom on iOS
    const before = (await box.boundingBox())?.height ?? 0;
    await box.fill(Array.from({ length: 12 }, (_, index) => `Línea ${index + 1}`).join('\n'));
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
      await host.panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
      await expect(host.panel.getByLabel(copy('thread.replyLabel'))).toBeVisible();
      await expectNoSidewaysScroll(host.page);
      await host.panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click(); // back from the reply view to the request
      await host.panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
      await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
      await expect(host.panel.getByLabel(copy('newTicket.subject'))).toBeVisible();
      await expectNoSidewaysScroll(host.page);
    });
  }

  // ADR-0107 point 1: the bundled face is the default (test/appearance.spec.ts); font="host" keeps the inherit-the-page behaviour of the Borrowed Voice Rule.
  test('with font="host" and no --tasuke-font the widget writes in the font of the host page, titles included', async ({ host }) => {
    await host.open({ font: 'host' }); // the test host sets `font-family: 'Courier New', monospace` on its body and no --tasuke-* variable
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.getByRole('button', { name: copy('myTickets.newTicket') })).toHaveCSS('font-family', '"Courier New", monospace');
    await expect(host.panel.getByRole('heading', { name: copy('launcher.title') })).toHaveCSS('font-family', '"Courier New", monospace');
    await expect(host.panel.getByRole('heading', { name: copy('myTickets.howItWorks') })).toHaveCSS('font-family', '"Courier New", monospace');
  });

  // ADR-0107 point 3 supersedes the inverted label: «waiting for you» sits on a tint of the accent (10% into the surface), with a clock and its words, never colour alone.
  for (const themed of [false, true]) {
    test(`${themed ? 'a themed host' : 'the default look'}: «waiting for you» is the one tinted label, with a clock, in the home, the list and the request, and it reads at AA`, async ({ host }) => {
      await host.open({ theme: themed });
      const number = await requestWithLetters(host, 2);
      const ink = themed ? 'rgb(28, 25, 23)' : 'rgb(17, 24, 39)';
      // The accent 10% into the surface, per channel: Tasuke indigo on white, or the themed host's orange on its cream.
      const [accent, paper] = themed ? [[194, 65, 12], [255, 253, 248]] : [[30, 58, 138], [255, 255, 255]];
      const tint = accent.map((channel, index) => (channel * 0.1 + (paper[index] ?? 0) * 0.9) / 255);
      const tinted = async (): Promise<void> => {
        const label = host.panel.locator('[part~="status-waiting-customer"]').first();
        await expect(label).toHaveCSS('color', ink);
        const [color, background] = await label.evaluate((element) => [getComputedStyle(element).color, getComputedStyle(element).backgroundColor]);
        const scale = background?.startsWith('color(srgb') ? 1 : 255;
        const channels = (background ?? '').replace('color(srgb', '').match(/[\d.]+/g)?.slice(0, 3).map((channel) => Number(channel) / scale) ?? [];
        channels.forEach((channel, index) => expect(Math.abs(channel - (tint[index] ?? 0)), `channel ${index} of ${background}`).toBeLessThan(0.01));
        expect(contrast(color ?? '', background ?? '')).toBeGreaterThanOrEqual(4.5);
        await expect(label.locator('svg')).toBeVisible();
      };
      await tinted(); // the home's highlight
      await host.panel.getByRole('button', { name: copy('myTickets.all') }).click();
      await expect(host.panel.getByRole('heading', { name: copy('myTickets.groups.waiting') })).toBeVisible();
      await tinted(); // the full list
      await openRequest(host.panel, number, 2);
      await tinted();
    });
  }

  // ADR-0107 points 2 and 7: an accent header; below it, a raised card overlapping it on a ground mixed from ink and surface; cards 16 and controls 12.
  test('the home: an accent header, and a raised card that overlaps it on the ground of the panel', async ({ host }) => {
    await host.page.setViewportSize(desktop);
    await host.open();
    await requestWithLetters(host, 2);
    const header = host.panel.locator('[part~="panel-header"]');
    await expect(header).toHaveCSS('background-color', 'rgb(30, 58, 138)');
    await expect(header.getByText(copy('launcher.greeting'))).toHaveCSS('color', 'rgb(255, 255, 255)');
    const card = host.panel.locator('tasuke-my-tickets [part~="home-card"]');
    await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(card).toHaveCSS('border-top-left-radius', '16px');
    await expect(card).not.toHaveCSS('box-shadow', 'none');
    await expect(card.getByRole('button', { name: copy('myTickets.newTicket') })).toHaveCSS('border-top-left-radius', '12px');
    const [headerBox, cardBox] = await Promise.all([header.boundingBox(), card.boundingBox()]);
    expect(cardBox?.y ?? 0).toBeLessThan((headerBox?.y ?? 0) + (headerBox?.height ?? 0)); // it overlaps the header
    const ground = await host.panel.locator('[part~="panel-body"]').evaluate((body) => getComputedStyle(body).backgroundColor);
    expect(ground).not.toBe('rgb(255, 255, 255)');
    expect(contrast('rgb(17, 24, 39)', ground)).toBeGreaterThanOrEqual(4.5);
  });

  // The body climbs --_overlap into the header's fill: a failure on the home sits in the raised card, which covers that band, never across the two colours.
  test('the home: a connection error sits in the raised card that overlaps the header', async ({ host }) => {
    await host.page.setViewportSize(desktop);
    await host.page.route('**/v1/me/tickets*', (route) =>
      route.fulfill({ status: 503, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'x', status: 503, code: 'CUSTOMER_IDENTITY_UNAVAILABLE' }) }),
    );
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    const card = host.panel.locator('tasuke-my-tickets [part~="home-card"]');
    await expect(card.getByRole('alert')).toBeVisible();
    await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    const [headerBox, cardBox, alertBox] = await Promise.all([host.panel.locator('[part~="panel-header"]').boundingBox(), card.boundingBox(), card.getByRole('alert').boundingBox()]);
    const headerBottom = (headerBox?.y ?? 0) + (headerBox?.height ?? 0);
    expect(cardBox?.y ?? 0).toBeLessThan(headerBottom); // the card covers the band the body climbs into
    expect(alertBox?.y ?? 0).toBeGreaterThanOrEqual(cardBox?.y ?? 0);
    expect((alertBox?.y ?? 0) + (alertBox?.height ?? 0)).toBeLessThanOrEqual((cardBox?.y ?? 0) + (cardBox?.height ?? 0));
  });

  // The skeleton is the home's outline, visible on the ground (also with reduced motion), and the home lands on it without a jump.
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`the home (${reducedMotion} motion): the skeleton shows where the home's card and requests land, visible on the ground`, async ({ host }) => {
      await host.page.setViewportSize(desktop);
      await host.page.emulateMedia({ reducedMotion });
      await host.open();
      await requestWithLetters(host, 1, 'Sin acceso'); // a subject of one line, as the skeleton's rows
      const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string };
      await host.control(`/tickets/${created.ticketId}/category`, { category: 'OPEN' }); // nothing waits for the customer: the card holds «Nueva consulta» only
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      await host.page.route('**/v1/me/tickets*', async (route) => {
        await held;
        await route.fallback();
      });
      await host.open(); // a new page: nothing known yet, and the pill's read is held with the home's
      await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
      const view = host.panel.locator('tasuke-my-tickets');
      const bones = view.locator('[part~="skeleton"]');
      await expect(bones).toBeVisible();
      await host.panel.evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished))); // the panel has opened
      const ground = await host.panel.locator('[part~="panel-body"]').evaluate((body) => getComputedStyle(body).backgroundColor);
      const looks = await bones.evaluate((skeleton) =>
        ['.bone-card', '.bone-tap', '.bone-line', '.bone-row'].map((selector) => {
          const bone = skeleton.querySelector(selector) as HTMLElement;
          const style = getComputedStyle(bone);
          return { background: style.backgroundColor, opacity: Number(getComputedStyle(bone.closest('.skeleton > *') as HTMLElement).opacity) };
        }),
      );
      for (const look of looks) expect(look.background).not.toBe(ground);
      if (reducedMotion === 'reduce') for (const look of looks) expect(look.opacity).toBe(1); // still, and fully drawn
      const boxes = async (card: string, row: string) => Promise.all([view.locator(card).first().boundingBox(), view.locator(row).first().boundingBox()]);
      const [boneCard, boneRow] = await boxes('.bone-card', '.bone-row');
      release();
      await expect(view.locator('[part~="ticket"]')).toHaveCount(1);
      const [card, row] = await boxes('[part~="home-card"]', '[part~="ticket-button"]');
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs((boneCard?.[key] ?? 0) - (card?.[key] ?? 0))).toBeLessThanOrEqual(1);
      for (const key of ['x', 'y', 'width'] as const) expect(Math.abs((boneRow?.[key] ?? 0) - (row?.[key] ?? 0))).toBeLessThanOrEqual(1);
      expect(Math.abs((boneRow?.height ?? 0) - (row?.height ?? 0))).toBeLessThanOrEqual(2);
    });
  }

  // While the topics load, a placeholder holds the topic card at its final height: the message card under it does not move when they arrive.
  test('the new request form keeps its geometry while the topics load', async ({ host }) => {
    await host.page.setViewportSize(desktop);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await host.page.route('**/v1/me/topics', async (route) => {
      await held;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [{ id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c01', name: 'Facturación', parentTopicId: null, depth: 1 }] }) });
    });
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    const form = host.panel.locator('tasuke-new-ticket');
    const topicCard = form.locator('[part~="topic-card"]');
    await expect(topicCard).toHaveAttribute('aria-busy', 'true');
    await host.panel.evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished)));
    const boxes = () => Promise.all([topicCard.boundingBox(), form.locator('[part~="message-card"]').boundingBox()]);
    const [loadingCard, loadingMessage] = await boxes();
    release();
    await expect(form.locator('[part~="topic-1"]')).toBeVisible();
    await expect(topicCard).not.toHaveAttribute('aria-busy', 'true');
    const [card, message] = await boxes();
    for (const key of ['y', 'height'] as const) expect(Math.abs((loadingCard?.[key] ?? 0) - (card?.[key] ?? 0))).toBeLessThanOrEqual(1);
    expect(Math.abs((loadingMessage?.y ?? 0) - (message?.y ?? 0))).toBeLessThanOrEqual(1);
  });

  test('the full list groups by what each request asks of the customer, and a closed request is dashed', async ({ host }) => {
    await host.open();
    const { panel } = host;
    const number = await requestWithLetters(host, 1, 'Ya no la necesito');
    const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string };
    await host.control(`/tickets/${created.ticketId}/category`, { category: 'CLOSED' });
    await host.launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await panel.getByRole('button', { name: copy('myTickets.all') }).click();
    await expect(panel.getByRole('heading', { level: 3 })).toHaveText([copy('myTickets.groups.done')]);
    const row = panel.getByRole('button', { name: new RegExp(number) });
    await expect(row).toHaveCSS('border-top-style', 'dashed');
    await expect(row).toHaveCSS('border-top-left-radius', '16px'); // a flat card: an edge, no shadow
    await expect(row).toHaveCSS('box-shadow', 'none');
    await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    await expect(panel.getByText(copy('launcher.greeting'))).toBeVisible();
  });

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
    await host.panel.getByRole('button', { name: copy('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
    const status = await edge(host.panel.locator('[part~="header"] [part~="status"]'));
    await host.panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    return { ...fields, status, reply: await edge(host.panel.getByLabel(copy('thread.replyLabel'))) };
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
    await host.panel.getByRole('button', { name: copy('newTicket.sent.view') }).click(); // from the confirmation (ADR-0107 point 9)
    const label = host.panel.locator('[part~="header"] [part~="status"]');
    await expect(label).toBeVisible();
    await expect(label).not.toHaveCSS('background-color', 'rgb(17, 24, 39)');
    await expect(label).toHaveCSS('border-top-style', 'solid');
    await expect(label).toHaveCSS('color', 'rgb(17, 24, 39)');
  });
});
