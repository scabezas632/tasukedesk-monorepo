import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/**
 * Pictures for design review of the dialogs and screens that came with the history work: the link dialog that asks about the customer's other open tickets, the rename and remove-domain
 * dialogs of a company, the change of a role and the inbox filtered by a customer. Taken on request (`E2E_SCREENSHOTS=1`), never part of the gate; the images go to the git-ignored
 * apps/admin/.impeccable/review/. The tickets are real, made through the API.
 */
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));
const WIDE = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;
const tag = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** The same screen on a desktop and on a phone, by the name of the picture (the phone one is the whole page). */
async function both(page: Page, name: string, ready: () => Promise<void>): Promise<void> {
  await page.setViewportSize(WIDE);
  await ready();
  await page.screenshot({ path: `${directory}${name}.png` });
  await page.setViewportSize(PHONE);
  await ready();
  await page.screenshot({ path: `${directory}${name}-mobile.png`, fullPage: true });
}

test.describe('screenshots of the dialogs of the history work', () => {
  test('the link dialog asks about the customer\'s other open tickets, and the inbox filtered by that customer', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const admin = await platformAdminClient();
    const company = `Constructora Andes ${tag()}`;
    await admin.companiesCreate({ name: company });
    const world = await seedWorkspace();
    const requester = `jane-${tag()}@customers.example.test`; // no company has this domain: the customer starts with none
    const first = await world.openTicket({ body: 'No puedo iniciar sesión desde ayer.', subject: 'Sin acceso', requester, priority: 'HIGH' });
    await world.openTicket({ body: 'Necesito el certificado de la última obra.', subject: 'Reenvío de certificado', requester });
    await world.openTicket({ body: 'El panel de facturación responde error 500.', subject: 'Facturación caída', requester, priority: 'URGENT' });
    await world.openTicket({ body: 'Una consulta de otra persona.', subject: 'Otro cliente', requester: `ana-${tag()}@customers.example.test` });
    await signIn(page, world.agent);

    await both(page, 'dialog-link-company', async () => {
      await page.goto(`/inbox/${first.id}`);
      const detail = page.getByRole('region', { name: message('tickets.detail.label') });
      await expect(detail.locator('[data-part="number"]')).toHaveText(first.number);
      await detail.locator('[data-part="link-company"]').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(message('tickets.company.label')).selectOption({ label: company });
      await expect(dialog.locator('[data-part="other-open"]')).toBeVisible();
    });

    await page.keyboard.press('Escape');
    await both(page, 'inbox-customer-chip', async () => {
      await page.goto(`/inbox/${first.id}`);
      await page.getByRole('region', { name: message('tickets.detail.label') }).getByRole('link', { name: message('tickets.detail.customerHistory') }).click();
      await expect(page.locator('[data-filter="customer"]').or(page.locator('.filters [data-part="toggle-count"]')).filter({ visible: true }).first()).toBeVisible(); // on a phone the sheet has it
      await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(3);
    });
  });

  test('the rename and the remove-domain dialogs of a company, and the change of a role', async ({ page }) => {
    mkdirSync(directory, { recursive: true });
    const admin = await platformAdminClient();
    const name = `Inmobiliaria Sur ${tag()}`;
    const { id } = await admin.companiesCreate({ name });
    await admin.companiesAddDomain(id, { domain: `sur-${tag()}.test` });
    await admin.companiesAddDomain(id, { domain: `sur-grupo-${tag()}.test` });
    const colleague = `Barbara Liskov ${tag()}`; // tagged like every other entity of the run, so the row is found exactly
    const world = await seedWorkspace();
    const { id: other } = await admin.agentsRegister({ displayName: colleague });
    await admin.agentsLinkIdentity(other, { provider: agent.provider, subject: `shot-${tag()}` });
    await admin.agentsGrantRole(other, world.productId, { role: 'SUPERVISOR' });
    await signIn(page, agent);

    const settings = (): ReturnType<Page['locator']> => page.locator('[data-part="company-settings"]'); // renaming and the domains are on the page of the company
    await both(page, 'dialog-rename-company', async () => {
      await page.goto(`/companies/${id}?tab=settings`);
      await settings().getByRole('button', { name: message('config.companies.renameOf', { company: name }) }).click();
      await expect(page.getByRole('dialog').getByLabel(message('config.name.label'))).toHaveValue(name);
    });
    await page.keyboard.press('Escape');

    await both(page, 'dialog-remove-domain', async () => {
      await page.goto(`/companies/${id}?tab=settings`);
      await settings().locator('[data-part="remove-domain"]').first().click();
      await expect(page.getByRole('dialog').getByRole('button', { name: message('config.companies.removeDomainSubmit') })).toBeVisible();
    });
    await page.keyboard.press('Escape');

    await both(page, 'dialog-change-role', async () => {
      await page.goto('/platform/agents');
      const barbara = page.getByRole('row').filter({ hasText: colleague });
      await barbara.locator('[data-part="change-role"]').first().click();
      await expect(page.getByRole('dialog').getByRole('button', { name: message('platform.agents.changeRoleSubmit') })).toBeVisible();
    });
  });
});
