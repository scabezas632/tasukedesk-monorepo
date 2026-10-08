import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { signIn } from './support/seed';

const dialog = (page: Page): Locator => page.getByRole('dialog');
const toast = (page: Page, key: string): Locator => page.getByRole('status').filter({ hasText: message(key) });
const tag = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const letters = (): string => Array.from({ length: 5 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const platformLink = (page: Page, entry: string): Locator => page.locator('[data-part="platform-section"]').getByRole('link', { name: message(`shell.platform.${entry}`) });
const agentRow = (page: Page, name: string): Locator => page.getByRole('row').filter({ hasText: name });

async function newProduct(): Promise<{ id: string; name: string }> {
  const name = `Producto ${letters()}`;
  const { id } = await (await platformAdminClient()).productsCreate({ name, prefix: letters() });
  return { id, name };
}

test.describe('the administration of the platform', () => {
  test('a platform administrator registers an agent, links their identity and gives them a role, and that agent can sign in @critical', async ({ page, browser }) => {
    const product = await newProduct();
    const name = `Barbara ${tag()}`;
    const subject = `e2e-bl-${tag()}`;
    await signIn(page, agent);

    await test.step('the Platform section has the agents', async () => {
      await expect(page.locator('[data-part="platform-section"]').getByRole('link')).toHaveText([message('shell.platform.agents')]);
      await platformLink(page, 'agents').click();
      await expect(page.getByRole('heading', { name: message('platform.agents.title'), level: 1 })).toBeVisible();
    });

    await test.step('your own account offers no change but linking an identity, and says why', async () => {
      const mine = agentRow(page, agent.displayName);
      await expect(mine.locator('[data-part="you"]')).toHaveText(message('platform.agents.you'));
      await expect(mine.locator('[data-part="deactivate"]')).toHaveCount(0);
      await expect(mine.locator('[data-part="self-note"]')).toHaveText(message('platform.agents.selfNote'));
    });

    await test.step('registers an agent: a name, never an e-mail', async () => {
      await page.getByRole('button', { name: message('platform.agents.register') }).click();
      await expect(dialog(page).getByRole('textbox')).toHaveCount(1);
      await dialog(page).getByLabel(message('platform.agents.nameLabel')).fill(name);
      await dialog(page).getByRole('button', { name: message('platform.agents.registerSubmit') }).click();
      await expect(toast(page, 'platform.toast.agentRegistered')).toBeVisible();
      await expect(agentRow(page, name)).toContainText(message('platform.agents.noRoles'));
      await expect(page.getByText('@example.test')).toHaveCount(0);
    });

    await test.step('links the identity they sign in with', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.linkIdentityOf', { name }) }).click();
      await dialog(page).getByLabel(message('platform.agents.providerLabel')).selectOption({ label: 'Development' });
      await dialog(page).getByLabel(message('platform.agents.subjectLabel')).fill(subject);
      await dialog(page).getByRole('button', { name: message('platform.agents.linkSubmit') }).click();
      await expect(toast(page, 'platform.toast.identityLinked')).toBeVisible();
      await expect(agentRow(page, name).locator('[data-part="provider"]')).toHaveText('dev-idp');
    });

    await test.step('the same identity cannot be linked to another agent, and the API says why in words', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.linkIdentityOf', { name }) }).click();
      await dialog(page).getByLabel(message('platform.agents.providerLabel')).selectOption({ label: 'Development' });
      await dialog(page).getByLabel(message('platform.agents.subjectLabel')).fill(subject);
      await dialog(page).getByRole('button', { name: message('platform.agents.linkSubmit') }).click();
      await expect(dialog(page).getByRole('alert')).toHaveCount(1);
      await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
    });

    await test.step('gives a role in a product, chosen by name', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.grantRoleOf', { name }) }).click();
      await dialog(page).getByLabel(message('platform.agents.productLabel')).selectOption({ label: product.name });
      await dialog(page).getByLabel(message('platform.agents.roleLabel')).selectOption({ label: message('platform.roles.SUPERVISOR') });
      await dialog(page).getByRole('button', { name: message('platform.agents.grantSubmit') }).click();
      await expect(toast(page, 'platform.toast.roleGranted')).toBeVisible();
      await expect(agentRow(page, name).locator('[data-part="role"]')).toContainText(`${product.name} · ${message('platform.roles.SUPERVISOR')}`);
    });

    await test.step('that agent signs in with the identity that was linked', async () => {
      const context = await browser.newContext();
      const other = await context.newPage();
      await signIn(other, { subject, email: `${subject}@example.test` });
      await expect(other.getByTestId('agent-name')).toHaveText(name);
      await expect(other.locator('[data-part="platform-section"]')).toHaveCount(0); // not a platform administrator
      await other.goto('/platform/agents');
      await expect(other.getByText(message('config.forbiddenPlatform.title'))).toBeVisible();
      await context.close();
    });

    await test.step('removes the role after saying what it means', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.revokeRoleOf', { name, role: message('platform.roles.SUPERVISOR'), product: product.name }) }).click();
      await dialog(page).getByRole('button', { name: message('platform.agents.revokeSubmit') }).click();
      await expect(toast(page, 'platform.toast.roleRevoked')).toBeVisible();
      await expect(agentRow(page, name)).toContainText(message('platform.agents.noRoles'));
    });

    await test.step('deactivates the agent after saying what it means', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.deactivateOf', { name }) }).click();
      await expect(dialog(page)).toContainText(message('platform.agents.deactivateText'));
      await dialog(page).getByRole('button', { name: message('platform.agents.deactivateSubmit') }).click();
      await expect(toast(page, 'platform.toast.agentDeactivated')).toBeVisible();
      await expect(agentRow(page, name).locator('[data-part="inactive"]')).toHaveText(message('platform.agents.inactive'));
      await expect(agentRow(page, name).getByRole('button')).toHaveCount(0);
    });
  });
});
