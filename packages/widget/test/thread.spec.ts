import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';

/** The accent's tint on the default look: #1e3a8a 10% into white, as Chromium serializes a color-mix(). */
const TINT = 'color(srgb 0.911765 0.922745 0.954118)';
// The customer's own cards: the default accent 30% into the surface.
const CUSTOMER_TINT = 'color(srgb 0.735294 0.768235 0.862353)';

/** Opens the launcher, sends a request, has Support ask something and leaves it waiting for the customer; the thread is left open. */
async function waitingRequest(host: WidgetHost): Promise<{ ticketId: string; number: string }> {
  const { panel } = host;
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await panel.getByLabel(copy('newTicket.subject')).fill('No puedo subir el libro de obra');
  await panel.getByLabel(copy('newTicket.message')).fill('Desde el celular se queda cargando.');
  await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
  await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
  const created = (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
  await host.control(`/tickets/${created.ticketId}/support-reply`, { body: '¿Qué versión de la aplicación tienes?' });
  await host.control(`/tickets/${created.ticketId}/category`, { category: 'WAITING_CUSTOMER' });
  await reopen(host, created.number);
  return created;
}

async function reopen(host: WidgetHost, number: string): Promise<void> {
  await host.panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
  await host.panel.getByRole('button', { name: new RegExp(number) }).first().click();
  await expect(host.panel.locator('[part~="case-card"]')).toBeVisible();
}

test.describe('a request as a case (ADR-0107 points 3 to 5)', () => {
  test('a raised case card on the header, a tinted status block, and the history as message cards', async ({ host }) => {
    await host.open();
    const { number } = await waitingRequest(host);
    const { launcher, panel } = host;
    const card = panel.locator('[part~="case-card"]');
    await expect(card).not.toHaveCSS('box-shadow', 'none');
    await expect(card.locator('[part~="case-meta"]')).toContainText(`${copy('thread.case')} ${number}`);
    await expect(card.getByRole('heading', { level: 2 })).toHaveText('No puedo subir el libro de obra');
    // The header's fill reaches behind the top of the card, so the card sits on it (at the top of the request; a waiting one opens on its last letter).
    await panel.locator('[part~="panel-body"]').evaluate((body) => body.scrollTo({ top: 0 }));
    const header = await launcher.locator('[part~="panel-header"]').boundingBox();
    const cardBox = await card.boundingBox();
    expect(Math.abs((cardBox?.y ?? 0) - ((header?.y ?? 0) + (header?.height ?? 0)))).toBeLessThan(2);
    const band = await panel.locator('tasuke-ticket-thread').evaluate((element) => getComputedStyle(element.shadowRoot?.querySelector('.case-view') as Element).backgroundImage);
    expect(band).toContain('linear-gradient');
    // «Esperamos tu respuesta» on the accent's tint (10% into the surface), with the clock and its line.
    const block = card.locator('[part~="case-status"]');
    await expect(block).toHaveCSS('background-color', TINT);
    await expect(block.locator('svg.clock')).toBeVisible();
    await expect(block).toContainText(copy('thread.caseStatus.WAITING_CUSTOMER'));
    // «Tú escribiste» tinted with the accent, «Soporte respondió» raised with the name in the accent; no bubbles, no avatars.
    await expect(panel.getByRole('heading', { name: copy('thread.letters') })).toBeVisible();
    const customer = panel.locator('[part~="letter-customer"]');
    const support = panel.locator('[part~="letter-support"]');
    await expect(customer).toHaveCSS('background-color', CUSTOMER_TINT);
    await expect(support).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(support.getByRole('heading', { name: copy('thread.support') })).toHaveCSS('color', 'rgb(30, 58, 138)');
    const [customerBox, supportBox] = [await customer.boundingBox(), await support.boundingBox()];
    expect(customerBox?.width).toBe(supportBox?.width); // full width, both
    expect(customerBox?.x).toBe(supportBox?.x); // never alternating sides
    await expect(panel.locator('[part~="letter"] img')).toHaveCount(0);
    await expect(panel.locator('[part~="thread-foot"]')).toContainText(copy('thread.footHint'));
  });

  test('«Responder» opens the reply view: the header says so, Support\'s question is the context, and Back returns with the draft', async ({ host }) => {
    await host.open();
    const { number } = await waitingRequest(host);
    const { launcher, panel } = host;
    await panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('thread.reply'));
    await expect(panel.locator('[part~="reply-context"]')).toHaveText(`${number} · No puedo subir el libro de obra`);
    await expect(panel.locator('[part~="reply-context"]')).toHaveCSS('color', 'rgb(255, 255, 255)'); // it continues the header, in its ink
    await expect(panel.locator('[part~="reply-quote-head"]')).toContainText(copy('thread.supportAsked'));
    await expect(panel.locator('[part~="reply-quote"] blockquote')).toHaveText('¿Qué versión de la aplicación tienes?');
    const box = panel.getByLabel(copy('thread.replyLabel'));
    await expect(box).toBeFocused();
    await expect(box).toHaveAccessibleDescription(copy('thread.replyHint'));
    await expect(panel.getByRole('button', { name: copy('thread.cancel') })).toBeVisible();
    await box.fill('La 4.12.0');

    // The draft survives a close of the panel: it opens again on the reply view.
    await launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(panel.getByLabel(copy('thread.replyLabel'))).toHaveValue('La 4.12.0');

    await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('launcher.title'));
    await expect(panel.locator('[part~="case-card"]')).toBeVisible();
    await expect(panel.getByRole('button', { name: copy('thread.reply'), exact: true })).toBeFocused();
    await panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    await expect(panel.getByLabel(copy('thread.replyLabel'))).toHaveValue('La 4.12.0');
    await panel.getByRole('button', { name: copy('thread.cancel') }).click();
    await expect(panel.getByRole('button', { name: copy('thread.reply'), exact: true })).toBeFocused();
  });

  test('the send button keeps its width while it sends', async ({ host }) => {
    await host.open();
    await waitingRequest(host);
    const { page, panel } = host;
    await panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    await panel.getByLabel(copy('thread.replyLabel')).fill('La 4.12.0');
    const send = panel.getByRole('button', { name: copy('thread.send') });
    const before = (await send.boundingBox())?.width ?? 0;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (entered = resolve));
    await page.route('**/v1/tickets/*/messages', async (route) => {
      const hold = new Promise<void>((resolve) => (release = resolve));
      entered(); // only now is there a request to release
      await hold;
      await route.continue();
    });
    await send.click();
    await held;
    const sending = panel.getByRole('button', { name: copy('thread.sending') });
    await expect(sending).toHaveAttribute('aria-disabled', 'true');
    expect(Math.abs(((await sending.boundingBox())?.width ?? 0) - before)).toBeLessThanOrEqual(0.5);
    release();
    await expect(panel.getByRole('status').filter({ hasText: copy('thread.sent') })).toBeVisible();
  });

  // ADR-0035: a reply to a closed request opens a follow-up, which the request then shows; the launcher follows it.
  test('after a reply that opened a follow-up, «Responder» opens the reply view of the follow-up and Back returns to it', async ({ host }) => {
    await host.open();
    const { ticketId, number } = await waitingRequest(host);
    const { launcher, panel } = host;
    await host.control(`/tickets/${ticketId}/category`, { category: 'CLOSED' });
    await reopen(host, number);
    await panel.getByRole('button', { name: copy('thread.writeAgain'), exact: true }).click();
    await panel.getByLabel(copy('thread.replyLabel')).fill('Vuelve a pasar con la 4.13.0');
    await panel.getByRole('button', { name: copy('thread.send') }).click();
    const followUpOf = async () => (await host.events()).find((event) => event.type === 'tasuke:reply-sent' && event.detail['followUp'] === true)?.detail;
    await expect.poll(followUpOf).toBeDefined();
    const followUp = (await followUpOf()) as { ticketId: string };
    expect(followUp.ticketId).not.toBe(ticketId);
    await expect(panel.locator('tasuke-ticket-thread')).toHaveAttribute('ticket-id', followUp.ticketId);
    await expect(panel.getByRole('button', { name: copy('thread.reply'), exact: true })).toBeVisible();

    await panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('thread.reply'));
    await expect(panel.getByLabel(copy('thread.replyLabel'))).toBeFocused();
    await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('launcher.title'));
    await expect(panel.locator('[part~="case-card"]')).toBeVisible();
    await expect(panel.getByRole('button', { name: copy('thread.reply'), exact: true })).toBeFocused();
  });

  test('a solved request offers «Volver a escribir sobre esto», and a closed one says a follow-up will be opened', async ({ host }) => {
    await host.open();
    const { ticketId, number } = await waitingRequest(host);
    const { panel } = host;
    await host.control(`/tickets/${ticketId}/category`, { category: 'SOLVED' });
    await reopen(host, number);
    await expect(panel.locator('[part~="case-status"]')).not.toHaveCSS('background-color', TINT); // neutral
    await expect(panel.locator('[part~="case-status-text"]')).toHaveText(copy('thread.caseStatus.SOLVED'));
    await expect(panel.getByRole('button', { name: copy('thread.writeAgain'), exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: copy('thread.reply'), exact: true })).toHaveCount(0);

    await host.control(`/tickets/${ticketId}/category`, { category: 'CLOSED' });
    await reopen(host, number);
    await expect(panel.locator('[part~="case-status-text"]')).toHaveText(copy('thread.caseStatus.CLOSED'));
    await expect(panel.locator('[part~="thread-foot"]')).toContainText(copy('thread.followUpHint'));
    await panel.getByRole('button', { name: copy('thread.writeAgain'), exact: true }).click();
    await expect(panel.getByLabel(copy('thread.replyLabel'))).toHaveAccessibleDescription(copy('thread.followUpHint'));
  });
});

// ADR-0118 §10: «Datos de tu consulta» on the customer's request, edited in place. The fake knows no custom fields, so the test adds them to its view of the request
// and answers the edit; everything else is the fake's.
test.describe('the custom fields of a request', () => {
  const editableCustomFields = [
    { fieldId: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01', key: 'projectId', label: 'Obra', help: null, type: 'TEXT', options: [], required: true },
    { fieldId: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f02', key: 'platform', label: 'Plataforma', help: null, type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }], required: false },
  ];

  test('lists the fields the customer may edit and saves a change, by keyboard @critical', async ({ host }) => {
    let customFields: unknown[] = [{ fieldId: editableCustomFields[0]?.fieldId, key: 'projectId', value: 'Las Condes' }];
    const sent: unknown[] = [];
    await host.page.route(/\/v1\/tickets\/[^/]+$/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      const view = (await response.json()) as Record<string, unknown>;
      return route.fulfill({ response, json: { ...view, customFields, editableCustomFields } });
    });
    await host.page.route(/\/v1\/me\/tickets\/[^/]+\/custom-fields$/, async (route) => {
      sent.push(route.request().postDataJSON());
      customFields = [{ fieldId: editableCustomFields[0]?.fieldId, key: 'projectId', value: 'Vitacura' }, { fieldId: editableCustomFields[1]?.fieldId, key: 'platform', value: 'app', label: 'App móvil' }];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ customFields }) });
    });
    await host.open();
    await waitingRequest(host);
    const fields = host.panel.locator('[part~="ticket-fields"]');
    await expect(fields.getByRole('heading', { name: copy('customFields.title') })).toBeVisible();
    await expect(fields.locator('dd')).toHaveText(['Las Condes', copy('ticketFields.empty')]);

    await fields.getByRole('button', { name: copy('ticketFields.edit') }).click();
    const project = fields.getByLabel(`Obra ${copy('customFields.required')}`);
    await expect(project).toHaveValue('Las Condes');
    await project.fill('Vitacura');
    await project.press('Tab');
    await expect(fields.getByLabel(`Plataforma ${copy('newTicket.optional')}`)).toBeFocused();
    await fields.getByLabel(`Plataforma ${copy('newTicket.optional')}`).selectOption({ label: 'App móvil' });
    await fields.getByRole('button', { name: copy('ticketFields.save') }).click();

    await expect(fields.getByRole('status')).toHaveText(copy('ticketFields.saved'));
    await expect(fields.locator('dd')).toHaveText(['Vitacura', 'App móvil']);
    expect(sent).toEqual([{ values: { projectId: 'Vitacura', platform: 'app' } }]);
  });
});
