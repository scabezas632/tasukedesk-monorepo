import { GROUP_NAME } from '../dev/fake-api.ts';
import { copy, expect, test } from './support/fixtures.ts';

// ADR-0116: the same launcher mounted with a product group's `group-key`. Every call names the group, never a product; the customer chooses an alias first, then a
// topic under it, and the request shows in «Mis consultas» with the alias label and the number with its product's prefix.
test.describe('the widget of a product group', () => {
  test('opens a request through an alias and a topic under it, and lists it with the alias label @critical', async ({ host }) => {
    const calls: Array<{ path: string; productKey: string | undefined; groupKey: string | undefined }> = [];
    host.page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/v1/')) calls.push({ path: url.pathname, productKey: request.headers()['product-key'], groupKey: request.headers()['group-key'] });
    });
    await host.open({ key: 'group', brand: 'off' });
    const { launcher, panel } = host;
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(launcher.locator('[part~="panel-header"] [part~="product-name"]')).toHaveText(GROUP_NAME); // the group's appearance, under its name

    await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    const alias = panel.getByLabel(copy('newTicket.topic'), { exact: true });
    await expect(alias.locator('option')).toHaveText([copy('newTicket.chooseAlias'), 'Facturas', 'App de obra']);
    await alias.selectOption({ label: 'App de obra' });
    await panel.getByLabel(copy('newTicket.subtopic', { name: 'App de obra' })).selectOption({ label: 'Problema de inicio de sesión' });
    await panel.getByLabel(copy('newTicket.message')).fill('No puedo entrar desde el celular.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();

    await expect(panel.locator('[part~="sent"]')).toBeVisible();
    const number = String((await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail['number']);
    expect(number).toMatch(/^OBR-\d+$/); // the number with its product's prefix (§12)
    await expect(panel.locator('[part~="sent-summary"] dd').first()).toHaveText('App de obra › Problema de inicio de sesión');

    await panel.getByRole('button', { name: copy('newTicket.sent.home') }).click();
    const row = panel.getByRole('button', { name: new RegExp(number) });
    await expect(row.locator('[part~="ticket-alias"]')).toHaveText('App de obra');

    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => call.productKey !== undefined || call.groupKey !== 'demo-group')).toEqual([]);
    expect(calls.map((call) => call.path)).not.toContain('/v1/me/topics');
  });

  test('says when the aliases could not be read, keeps the message, and offers them on retry', async ({ host }) => {
    let failures = 1;
    await host.page.route('**/v1/me/aliases', async (route) => {
      if (failures-- > 0) return route.fulfill({ status: 503, contentType: 'application/problem+json', body: JSON.stringify({ title: 'x', status: 503, code: 'SERVICE_UNAVAILABLE' }) });
      return route.fallback();
    });
    await host.open({ key: 'group', brand: 'off' });
    const { launcher, panel } = host;
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();

    const failure = panel.locator('[part~="aliases-error"]');
    await expect(failure).toContainText(copy('newTicket.aliasesFailed'));
    await panel.getByLabel(copy('newTicket.message')).fill('No puedo entrar desde el celular.');
    await expect(panel.getByRole('button', { name: copy('newTicket.submit') })).toHaveAttribute('aria-disabled', 'true');

    await failure.getByRole('button', { name: copy('common.retry') }).click();
    await expect(failure).toHaveCount(0);
    const alias = panel.getByLabel(copy('newTicket.topic'), { exact: true });
    await expect(alias.locator('option')).toHaveText([copy('newTicket.chooseAlias'), 'Facturas', 'App de obra']);
    await expect(alias).toBeFocused();
    await expect(panel.getByLabel(copy('newTicket.message'))).toHaveValue('No puedo entrar desde el celular.');
    await expect(panel.getByRole('button', { name: copy('newTicket.submit') })).toHaveAttribute('aria-disabled', 'false');
  });

  test('says a page with both a product key and a group key is set up wrongly, and calls nothing', async ({ host }) => {
    const calls: string[] = [];
    host.page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/v1/')) calls.push(request.url());
    });
    await host.open({ key: 'both' });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel).toContainText(copy('errors.CONFLICTING_KEYS'));
    expect(calls).toEqual([]);
  });
});
