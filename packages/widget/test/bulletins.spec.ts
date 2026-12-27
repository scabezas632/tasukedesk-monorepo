import { copy, expect, test } from './support/fixtures.ts';
import { demoBulletin } from '../dev/fake-api.ts';
import { bulletinEs } from '../src/i18n/messages.ts';

// ADR-0173 §4: what the team tells of the service before a request is opened. The fake publishes nothing until a scenario asks (`/__fake/bulletins`).
test('a customer reads an incident on the home, opens a request from it and keeps what they typed @critical', async ({ host }) => {
  const { launcher, page, panel } = host;
  await host.control('/bulletins', { customer: host.customer, bulletins: ['open', 'resolved'] });
  await host.open();
  await launcher.getByRole('button', { name: copy('launcher.open') }).click();

  await test.step('the home says it above «Nueva consulta»', async () => {
    const service = panel.getByRole('region', { name: bulletinEs.status });
    await expect(service.getByRole('heading', { name: 'No se puede ingresar a Obralia' })).toBeVisible();
    await expect(service).toContainText(bulletinEs.down);
    await expect(service.locator('[part~="bulletin-resolved"]')).toBeVisible();
    await expect(panel.getByRole('button', { name: copy('myTickets.newTicket') })).toBeInViewport();
  });

  await test.step('«Me pasa lo mismo» leaves its place, and the focus, to the line that thanks them', async () => {
    await panel.getByRole('button', { name: bulletinEs.affected }).press('Enter');
    await expect(panel.locator('[part~="bulletin-noted"]')).toBeFocused();
    await expect(panel.locator('[part~="bulletin-noted"]')).toContainText(bulletinEs.noted);
    await expect(panel.getByRole('button', { name: bulletinEs.affected })).toHaveCount(0);
  });

  await test.step('the detail takes the focus, lists the updates and returns to where it was', async () => {
    const open = panel.getByRole('button', { name: bulletinEs.open });
    await open.click();
    await expect(launcher.locator('#launcher-title')).toHaveText(bulletinEs.status);
    await expect(panel.getByRole('heading', { name: 'No se puede ingresar a Obralia' })).toBeFocused();
    await expect(panel.locator('[part~="bulletin-update"]')).toHaveCount(3);
    await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
    await expect(open).toBeFocused();
    await open.click();
  });

  await test.step('a request opened from it is about the incident: it says so on top, keeps what was typed, and is sent linked to it', async () => {
    await panel.getByRole('button', { name: bulletinEs.request }).click();
    const message = panel.getByLabel(copy('newTicket.message'));
    await expect(panel.getByLabel(copy('newTicket.subject'))).toBeFocused();
    await message.fill('No puedo entrar desde la web.');
    const line = panel.getByRole('button', { name: /No se puede ingresar a Obralia/ });
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.locator('[part~="bulletin-text"]')).toBeVisible();
    await expect(panel.getByRole('checkbox', { name: bulletinEs.about })).toBeChecked();
    await line.press('Enter');
    await expect(line).toHaveAttribute('aria-expanded', 'false');
    await expect(line).toContainText(bulletinEs.about);
    await expect(message).toHaveValue('No puedo entrar desde la web.');
    const opening = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/tickets');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    expect((await opening).postDataJSON()).toMatchObject({ body: 'No puedo entrar desde la web.', bulletinId: demoBulletin('open', new Date()).id });
  });
});

test('a customer reads a planned maintenance on the home, and over a new request', async ({ host }) => {
  const { launcher, panel } = host;
  await host.control('/bulletins', { customer: host.customer, bulletins: ['planned'] });
  await host.open();
  await launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await panel.getByRole('region', { name: bulletinEs.status }).getByRole('button', { name: /Mantención de documentos/ }).click();
  await expect(panel.getByRole('heading', { name: 'Mantención de documentos' })).toBeFocused();
  await expect(panel.getByText(bulletinEs.maintenanceScheduled)).toBeVisible();
  await panel.getByRole('button', { name: copy('launcher.back'), exact: true }).click();
  await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  const line = panel.getByRole('button', { name: /Mantención de documentos/ });
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  await line.press('Enter');
  await expect(panel.locator('[part~="bulletin-text"]')).toContainText('servidor de documentos');
  await expect(panel.getByRole('checkbox', { name: bulletinEs.aboutMaintenance })).not.toBeChecked();
  await expect(panel.getByRole('button', { name: copy('newTicket.submit') })).toBeInViewport();
});
