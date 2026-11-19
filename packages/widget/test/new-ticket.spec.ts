import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';

const phone = { width: 390, height: 844 };

async function openForm(host: WidgetHost): Promise<void> {
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await expect(host.panel.getByLabel(copy('newTicket.message'))).toBeVisible();
}

// ADR-0107 points 4 to 9: «Nueva consulta» in the case look, and the confirmation that follows a sent request.
test.describe('a new request', () => {
  test('sits under an accent header named «Nueva consulta», in two cards, with the submit docked at the foot', async ({ host }) => {
    await host.page.setViewportSize(phone);
    await host.open();
    await openForm(host);
    const { launcher, panel } = host;
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('newTicket.title'));
    await expect(launcher.locator('[part~="panel-header"] [part~="back"]')).toBeVisible();
    await expect(launcher.getByRole('dialog', { name: copy('newTicket.title') })).toBeVisible();

    const form = panel.locator('tasuke-new-ticket');
    await expect(form.locator('[part~="topic-card"]')).toHaveClass(/\bcard\b/);
    await expect(form.locator('[part~="message-card"]')).toHaveClass(/\bcard\b/);
    await expect(form.locator('[part~="topic-card"]')).toHaveCSS('border-top-left-radius', '16px');
    await expect(form.locator('[part~="topic-card"]')).toContainText(copy('newTicket.topicHint'));

    // Controls take the control radius (12 on the Tasuke 10), the topic select included, and every field writes at 16 px (no zoom on iOS).
    const topic = panel.getByLabel(copy('newTicket.topic'));
    await expect(topic).toHaveCSS('border-top-left-radius', '12px');
    for (const control of [topic, panel.getByLabel(copy('newTicket.subject')), panel.getByLabel(copy('newTicket.message'))]) await expect(control).toHaveCSS('font-size', '16px');

    // A subtopic hangs from its parent with a 2 px edge.
    await topic.selectOption({ label: 'Aplicación móvil' });
    const nested = form.locator('.topic-level.nested');
    await expect(nested).toBeVisible();
    expect(await nested.evaluate((element) => getComputedStyle(element, '::before').borderInlineStartWidth)).toBe('2px');

    // The submit spans the form and sits at the foot of the panel: below a short form, and docked on screen while a form taller than the panel scrolls under it.
    // Where the reply will be is said under it.
    const submit = panel.getByRole('button', { name: copy('newTicket.submit') });
    const panelBody = launcher.locator('[part~="panel-body"]');
    for (const height of [phone.height, 520]) {
      await host.page.setViewportSize({ width: phone.width, height });
      await panelBody.evaluate((body) => body.scrollTo({ top: 0 }));
      const body = await panelBody.boundingBox();
      const button = await submit.boundingBox();
      const card = await form.locator('[part~="message-card"]').boundingBox();
      const bottom = (body?.y ?? 0) + (body?.height ?? 0);
      expect(button?.width ?? 0, `${height}`).toBeCloseTo(card?.width ?? -1, 0);
      expect((button?.y ?? 0) + (button?.height ?? 0), `${height}`).toBeLessThanOrEqual(bottom);
      expect(button?.y ?? 0, `${height}`).toBeGreaterThan(bottom - 120);
      const hint = await form.locator('[part~="foot"] .hint').boundingBox();
      expect(hint?.y ?? 0, `${height}`).toBeGreaterThan(button?.y ?? 0);
    }
    expect(await panelBody.evaluate((body) => body.scrollHeight > body.clientHeight)).toBe(true); // at 520 px the form is taller than the panel
    await expect(form.locator('[part~="foot"] .hint')).toHaveText(copy('newTicket.hint'));
  });

  test('keeps the draft when the panel closes, and its errors still point at their field', async ({ host }) => {
    await host.open();
    await openForm(host);
    const { launcher, panel } = host;
    await panel.getByLabel(copy('newTicket.subject')).fill('Borrador');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    const message = panel.getByLabel(copy('newTicket.message'));
    await expect(message).toBeFocused();
    await expect(message).toHaveAttribute('aria-invalid', 'true');
    await expect(message).toHaveAccessibleDescription(new RegExp(copy('newTicket.emptyMessage')));
    await launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(panel.getByLabel(copy('newTicket.subject'))).toHaveValue('Borrador');
  });
});

test.describe('the confirmation of a sent request', () => {
  async function send(host: WidgetHost): Promise<{ ticketId: string; number: string }> {
    await host.open();
    await openForm(host);
    const { panel } = host;
    await panel.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    await panel.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' })).selectOption({ label: 'Problema de inicio de sesión' });
    await panel.getByLabel(copy('newTicket.subject')).fill('No puedo entrar a la app');
    await panel.getByLabel(copy('newTicket.message')).fill('Desde ayer la app me pide iniciar sesión de nuevo.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(panel.locator('[part~="sent"]')).toBeVisible();
    return (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
  }

  test('says the number and what was sent, with focus on its heading, and opens the request @critical', async ({ host }) => {
    const opening = host.page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/tickets');
    const { ticketId, number } = await send(host);
    // ADR-0118 §8: the request says the page it came from, never its query string (the harness page has one) or its fragment.
    const page = new URL(host.page.url());
    expect(page.search).not.toBe('');
    const { systemContext } = (await opening).postDataJSON() as { systemContext?: { sourcePage?: { url: string } } };
    expect(systemContext?.sourcePage?.url).toBe(`${page.origin}${page.pathname}`);
    const { panel } = host;
    expect(ticketId).toEqual(expect.any(String));
    const sent = panel.getByRole('status').filter({ hasText: copy('newTicket.sent.title', { number }) });
    await expect(sent).toBeVisible();
    await expect(sent).toContainText(copy('newTicket.sent.text'));
    await expect(sent).not.toHaveCSS('box-shadow', 'none'); // a raised card
    await expect(panel.getByRole('heading', { name: copy('newTicket.sent.title', { number }) })).toBeFocused();
    await expect(host.launcher.locator('#launcher-title')).toHaveText(copy('launcher.sentTitle')); // the header no longer says «Nueva consulta»
    const summary = panel.locator('[part~="sent-summary"]');
    await expect(summary.getByRole('heading', { name: copy('newTicket.sent.summary') })).toBeVisible();
    await expect(summary.locator('dd')).toHaveText(['Aplicación móvil › Problema de inicio de sesión', 'No puedo entrar a la app', 'Desde ayer la app me pide iniciar sesión de nuevo.']);
    await expect(panel.getByLabel(copy('newTicket.message'))).toHaveCount(0);

    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
    await expect(panel.locator('[part~="letter-customer"]')).toContainText('Desde ayer la app me pide iniciar sesión de nuevo.');
    expect((await host.events()).map((event) => event.type)).toEqual(['tasuke:new-ticket-requested', 'tasuke:ticket-created', 'tasuke:ticket-selected']);
  });

  test('stays when the panel closes, and goes back to the home with the request in it', async ({ host }) => {
    const { number } = await send(host);
    const { launcher, panel } = host;
    await launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(panel.getByRole('heading', { name: copy('newTicket.sent.title', { number }) })).toBeVisible();
    await panel.getByRole('button', { name: copy('newTicket.sent.home') }).click();
    await expect(panel.locator('[part~="home-card"]')).toBeVisible();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('launcher.title'));
    await expect(launcher.locator('#launcher-title')).toBeFocused(); // the launcher owns focus; the form it left does not pull it back
    await expect(panel.getByRole('button', { name: new RegExp(number) })).toBeVisible();
  });
});
