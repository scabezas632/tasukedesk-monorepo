import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import { specialistOf } from './support/specialist';

const tab = (page: Page, key: string): Locator => page.getByRole('tab', { name: message(`config.sla.tabs.${key}`), exact: true });
const toast = (page: Page, key: string): Locator => page.getByRole('status').filter({ hasText: message(key) });
const policyRow = (page: Page, name: string): Locator => page.locator('[data-part="sla-policy"]').filter({ has: page.getByRole('heading', { name, exact: true }) });
const firstResponse = (priority: string): string => message('config.sla.targets.targetOf', { target: message('config.sla.targets.firstResponse'), priority: message(`tickets.priority.${priority}`) });
const policyOf = (page: Page, company: string): Locator => page.getByRole('combobox', { name: message('config.sla.companies.policyOf', { company }), exact: true });
const companyName = (): string => `Contoso ${randomBytes(4).toString('hex')}`;

/** Creates a policy from the «Políticas» tab: its name and, when given, the minutes of the urgent first response. */
async function createPolicy(page: Page, name: string, urgentMinutes?: number): Promise<void> {
  await page.getByRole('button', { name: message('config.sla.policies.add') }).click();
  await expect(page.getByRole('heading', { name: message('config.sla.policies.newTitle') })).toBeFocused();
  await page.getByLabel(message('config.sla.policies.name'), { exact: true }).fill(name);
  if (urgentMinutes !== undefined) {
    await page.getByRole('spinbutton', { name: message('config.sla.targets.hoursOf', { target: firstResponse('URGENT') }) }).fill('0');
    await page.getByRole('spinbutton', { name: message('config.sla.targets.minutesOf', { target: firstResponse('URGENT') }) }).fill(String(urgentMinutes));
  }
  await page.getByRole('button', { name: message('config.sla.policies.create') }).click();
  await expect(policyRow(page, name)).toBeVisible();
}

/**
 * The SLA policies of a product (ADR-0060), on the real API: the administrator creates policies, gives a company one, changes the default one and deletes a policy, whose
 * company goes back to the default; the page of the company says which policy it has. A member reads every tab with nothing to change.
 */
test.describe('the SLA policies of a product', () => {
  test('the administrator creates «Premium», assigns a company, changes the default and deletes a policy, whose company falls back @critical', async ({ page }) => {
    const company = companyName();
    const world = await seedWorkspace({ companyName: company });
    await signIn(page, world.agent);
    await page.goto('/product/sla');

    await test.step('«Políticas» lists «Estándar», the default one, with its targets', async () => {
      await tab(page, 'policies').click();
      await expect(tab(page, 'policies')).toHaveAttribute('aria-selected', 'true');
      await expect(policyRow(page, 'Estándar').locator('[data-part="sla-policy-default"]')).toHaveText(message('config.sla.policies.default'));
      await expect(page.locator('[data-part="sla-policy-count"]')).toHaveText(message('config.sla.policies.count', { count: 1, max: 20 }));
    });

    await test.step('creates «Premium» with an urgent first response of 30 minutes, and «Oro»', async () => {
      await createPolicy(page, 'Premium', 30);
      await expect(toast(page, 'config.toast.slaPolicyCreated')).toBeVisible();
      await createPolicy(page, 'Oro');
      const policies = await world.asAgent.slaPoliciesList(world.productId);
      expect(policies.items.find((policy) => policy.name === 'Premium')?.customerTargets.URGENT.firstResponseMinutes).toBe(30);
      await policyRow(page, 'Premium').getByText(message('config.sla.policies.showTargets')).click();
      await expect(policyRow(page, 'Premium').locator('[data-part="sla-summary-customer"] [data-priority="URGENT"]')).toContainText(message('config.sla.summary.minutes', { minutes: 30 }));
    });

    await test.step('a name another policy has is refused on the name, whatever its case', async () => {
      await page.getByRole('button', { name: message('config.sla.policies.add') }).click();
      const name = page.getByLabel(message('config.sla.policies.name'), { exact: true });
      await name.fill('premium');
      await page.getByRole('button', { name: message('config.sla.policies.create') }).click();
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('[data-part="sla-policy-name"]')).toContainText(message('errors.SLA_POLICY_NAME_TAKEN'));
      await page.getByRole('button', { name: message('common.cancel') }).click();
    });

    await test.step('«Empresas» gives the company «Oro»', async () => {
      await tab(page, 'companies').click();
      await page.getByLabel(message('config.sla.companies.search'), { exact: true }).fill(company);
      await expect(policyOf(page, company)).toHaveValue('');
      await policyOf(page, company).selectOption({ label: 'Oro' });
      await expect(toast(page, 'config.toast.slaPolicyAssigned')).toBeVisible();
      await expect.poll(async () => (await world.asAgent.slaPoliciesCompanies(world.productId)).items.find((row) => row.companyId === world.company)?.policyName).toBe('Oro');
    });

    await test.step('the page of the company says it has «Oro» in the product', async () => {
      await page.goto(`/companies/${world.company}?tab=policies`);
      await expect(page.locator('[data-part="company-sla-policies"]')).toContainText('Oro');
      await page.goto('/product/sla');
    });

    await test.step('«Premium» becomes the default policy', async () => {
      await tab(page, 'policies').click();
      await page.getByRole('button', { name: message('config.sla.policies.makeDefaultOf', { name: 'Premium' }) }).click();
      await expect(toast(page, 'config.toast.slaDefaultPolicyChanged')).toBeVisible();
      await expect(policyRow(page, 'Premium').locator('[data-part="sla-policy-default"]')).toBeVisible();
      await expect(policyRow(page, 'Estándar').locator('[data-part="sla-policy-default"]')).toHaveCount(0);
      await expect(policyRow(page, 'Premium').getByRole('button', { name: message('config.sla.policies.removeOf', { name: 'Premium' }) })).toHaveCount(0);
      await expect.poll(async () => (await world.asAgent.productsSla(world.productId)).customerTargets.URGENT.firstResponseMinutes).toBe(30);
    });

    await test.step('deleting «Oro» says its companies get «Premium», and the company falls back to the default one', async () => {
      await page.getByRole('button', { name: message('config.sla.policies.removeOf', { name: 'Oro' }) }).click();
      const dialog = page.getByRole('dialog', { name: message('config.sla.policies.delete.title', { name: 'Oro' }) });
      await expect(dialog).toContainText(message('config.sla.policies.delete.companies', { name: 'Premium' }));
      await dialog.getByRole('button', { name: message('config.sla.policies.delete.confirm') }).click();
      await expect(toast(page, 'config.toast.slaPolicyDeleted')).toBeVisible();
      await expect(policyRow(page, 'Oro')).toHaveCount(0);
      await tab(page, 'companies').click();
      await page.getByLabel(message('config.sla.companies.search'), { exact: true }).fill(company);
      await expect(policyOf(page, company)).toHaveValue('');
      await expect(policyOf(page, company).locator('option:checked')).toHaveText(message('config.sla.companies.default', { name: 'Premium' }));
    });

    await test.step('the page of the company says it has the default policy', async () => {
      await page.goto(`/companies/${world.company}?tab=policies`);
      await expect(page.locator('[data-part="company-sla-policies"]')).toContainText(message('companies.slaPolicies.default', { name: 'Premium' }));
    });
  });

  test('a member who does not administer the product reads the policies and the companies, with nothing to change', async ({ page }) => {
    const company = companyName();
    const world = await seedWorkspace({ companyName: company });
    const sla = await world.asAgent.productsSla(world.productId);
    const { id } = await world.asAgent.slaPoliciesCreate(world.productId, { name: 'Premium', customerTargets: sla.customerTargets, defaultLevelTargets: sla.defaultLevelTargets, levelTargets: [] });
    await world.asAgent.slaPoliciesAssign(world.productId, world.company, { policyId: id });
    const tomas = await specialistOf(world);
    await signIn(page, tomas);
    await page.goto('/product/sla');

    await tab(page, 'policies').click();
    await expect(policyRow(page, 'Premium')).toBeVisible();
    await expect(page.getByRole('tabpanel').getByRole('button')).toHaveCount(0);
    await tab(page, 'companies').click();
    await page.getByLabel(message('config.sla.companies.search'), { exact: true }).fill(company);
    const row = page.locator('[data-part="sla-company"]').filter({ hasText: company });
    await expect(row.locator('[data-part="sla-company-policy"]')).toHaveText('Premium');
    await expect(page.getByRole('tabpanel').getByRole('combobox')).toHaveCount(0);

    await page.goto(`/companies/${world.company}?tab=policies`);
    await expect(page.locator('[data-part="company-sla-policies"]')).toContainText('Premium');
  });

  test('every tab and the form of a policy reflow at 320 px without scrolling sideways', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/product/sla');
    const fits = async (): Promise<void> => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

    await expect(page.getByRole('tab', { name: message('config.sla.tabs.general') })).toBeVisible();
    await fits();
    await tab(page, 'policies').click();
    await expect(policyRow(page, 'Estándar')).toBeVisible();
    await fits();
    await page.getByRole('button', { name: message('config.sla.policies.add') }).click();
    await page.getByRole('button', { name: message('config.sla.levels.add') }).click();
    await fits();
    await page.getByRole('button', { name: message('common.cancel') }).click();
    await tab(page, 'companies').click();
    await expect(page.locator('[data-part="sla-company"]').first()).toBeVisible();
    await fits();
  });
});
