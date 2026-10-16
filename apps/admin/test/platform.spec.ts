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

/** The list of agents is paged, newest first: an agent registered long ago (the seeded one, once the suite has registered more than a page) is reached by loading more pages. */
async function agentRowOnAnyPage(page: Page, name: string): Promise<Locator> {
  const row = agentRow(page, name);
  const rows = page.getByRole('row');
  const more = page.locator('[data-part="load-more"]');
  await expect(rows.nth(1)).toBeVisible();
  while ((await row.count()) === 0 && (await more.isVisible())) {
    const before = await rows.count();
    await more.click();
    await expect(rows).not.toHaveCount(before);
  }
  return row;
}

async function newProduct(): Promise<{ id: string; name: string; prefix: string }> {
  const name = `Producto ${letters()}`;
  const prefix = letters();
  const { id } = await (await platformAdminClient()).productsCreate({ name, prefix, timeZone: 'America/Santiago', ownerMembership: false });
  return { id, name, prefix };
}

test.describe('the administration of the platform', () => {
  test('a platform administrator registers an agent, links their identity and gives them a role, and that agent can sign in @critical', async ({ page, browser }) => {
    const product = await newProduct();
    const name = `Barbara ${tag()}`;
    const subject = `e2e-bl-${tag()}`;
    const email = `barbara-${tag()}@example.test`;
    const other = { name: `Carlos ${tag()}` };
    await (await platformAdminClient()).agentsRegister({ displayName: other.name });
    await signIn(page, agent);

    await test.step('the Platform section has agents, API keys, identity providers and the installation', async () => {
      await expect(page.locator('[data-part="platform-section"]').getByRole('link')).toHaveText([message('shell.platform.products'), message('shell.platform.agents'), message('shell.platform.apiKeys'), message('shell.platform.identityProviders'), message('shell.platform.mailboxes'), message('shell.platform.installation')]); // single mode: the «Instalación» page (ADR-0052 §5)
      await platformLink(page, 'agents').click();
      await expect(page.getByRole('heading', { name: message('platform.agents.title'), level: 1 })).toBeVisible();
    });

    await test.step('your own account offers no change but linking an identity, and says why', async () => {
      const mine = await agentRowOnAnyPage(page, agent.displayName);
      await expect(mine.locator('[data-part="you"]')).toHaveText(message('platform.agents.you'));
      await expect(mine.locator('[data-part="deactivate"]')).toHaveCount(0);
      await expect(mine.locator('[data-part="self-note"]')).toHaveText(message('platform.agents.selfNote'));
    });

    await test.step('registers an agent: a name and an optional e-mail whose toggletip says what it is for, and the e-mail is never shown', async () => {
      await page.getByRole('button', { name: message('platform.agents.register') }).click();
      await expect(dialog(page).getByRole('textbox')).toHaveCount(2);
      const help = dialog(page).getByRole('button', { name: message('platform.agents.emailHelpLabel') });
      await expect(help).toHaveAttribute('aria-expanded', 'false');
      await help.click();
      await expect(dialog(page).getByText(message('platform.agents.emailHelp'))).toBeVisible();
      await page.keyboard.press('Escape'); // closes the toggletip and only it
      await expect(help).toHaveAttribute('aria-expanded', 'false');
      await expect(dialog(page)).toBeVisible();
      await dialog(page).getByLabel(message('platform.agents.nameLabel')).fill(name);
      await dialog(page).getByLabel(message('platform.agents.emailLabel')).fill(email);
      await dialog(page).getByRole('button', { name: message('platform.agents.registerSubmit') }).click();
      await expect(toast(page, 'platform.toast.agentRegistered')).toBeVisible();
      await expect(agentRow(page, name)).toContainText(message('platform.agents.noRoles'));
      await expect(page.getByText(email)).toHaveCount(0);
      expect(await page.content()).not.toContain(email);
    });

    await test.step('links the identity they sign in with', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.linkIdentityOf', { name }) }).click();
      await dialog(page).getByLabel(message('platform.agents.providerLabel')).selectOption({ label: 'Development' });
      await dialog(page).getByLabel(message('platform.agents.subjectLabel')).fill(subject);
      await dialog(page).getByRole('button', { name: message('platform.agents.linkSubmit') }).click();
      await expect(toast(page, 'platform.toast.identityLinked')).toBeVisible();
      await expect(agentRow(page, name).locator('[data-part="provider"]')).toHaveText('dev-idp');
    });

    await test.step('the same identity cannot be linked to ANOTHER agent, and the API says so in words', async () => {
      await agentRow(page, other.name).getByRole('button', { name: message('platform.agents.linkIdentityOf', { name: other.name }) }).click();
      await dialog(page).getByLabel(message('platform.agents.providerLabel')).selectOption({ label: 'Development' });
      await dialog(page).getByLabel(message('platform.agents.subjectLabel')).fill(subject);
      await dialog(page).getByRole('button', { name: message('platform.agents.linkSubmit') }).click();
      await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.IDENTITY_ALREADY_LINKED'));
      await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
    });

    await test.step('gives a role in a product, chosen by name', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.grantRoleOf', { name }) }).click();
      await dialog(page).getByLabel(message('platform.agents.productLabel')).selectOption({ label: product.name });
      await dialog(page).getByRole('button', { name: message('platform.agents.grantSubmit') }).click(); // the role it opens on: Agent
      await expect(toast(page, 'platform.toast.roleGranted')).toBeVisible();
      await expect(agentRow(page, name).locator('[data-part="role"]')).toContainText(`${product.name} · ${message('platform.roles.AGENT')}`);
    });

    await test.step('changes that role to Supervisor from its chip, and it is still Supervisor after a reload', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.changeRoleOf', { name, product: product.name, role: message('platform.roles.AGENT') }) }).click();
      await dialog(page).getByLabel(message('platform.agents.roleLabel')).selectOption({ label: message('platform.roles.SUPERVISOR') });
      await dialog(page).getByRole('button', { name: message('platform.agents.changeRoleSubmit') }).click();
      await expect(toast(page, 'platform.toast.roleChanged')).toBeVisible();
      await page.reload();
      await expect(agentRow(page, name).locator('[data-part="role"]')).toContainText(`${product.name} · ${message('platform.roles.SUPERVISOR')}`);
      await expect(agentRow(page, name).locator('[data-part="role"]')).toHaveCount(1);
    });

    await test.step('that agent signs in with the identity that was linked', async () => {
      const context = await browser.newContext();
      const signedIn = await context.newPage();
      await signIn(signedIn, { subject, email: `${subject}@example.test` });
      await expect(signedIn.getByTestId('agent-name')).toHaveText(name);
      await expect(signedIn.locator('[data-part="platform-section"]')).toHaveCount(0); // not a platform administrator
      await signedIn.goto('/platform/agents');
      await expect(signedIn.getByText(message('config.forbiddenPlatform.title'))).toBeVisible();
      await context.close();
    });

    await test.step('removes the role after saying what it means', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.revokeRoleOf', { name, role: message('platform.roles.SUPERVISOR'), product: product.name }) }).click();
      await dialog(page).getByRole('button', { name: message('platform.agents.revokeSubmit') }).click();
      await expect(toast(page, 'platform.toast.roleRevoked')).toBeVisible();
      await expect(agentRow(page, name)).toContainText(message('platform.agents.noRoles'));
    });

    await test.step('deactivates the agent after saying what it means, from the menu of more actions', async () => {
      await expect(agentRow(page, name).getByRole('button', { name: message('platform.agents.linkIdentityOf', { name }) })).toBeVisible(); // the safe actions are in the row
      await expect(agentRow(page, name).getByRole('button', { name: message('platform.agents.deactivateOf', { name }) })).toBeHidden(); // deactivating is not
      await agentRow(page, name).getByText(message('platform.agents.moreActions')).click();
      // A table must not clip what opens from its rows: no ancestor that hides its overflow may cut the item (a toast over it is not a clip).
      const item = agentRow(page, name).getByRole('button', { name: message('platform.agents.deactivateOf', { name }) });
      await expect(item).toBeVisible();
      expect(await item.evaluate((element) => {
        const box = element.getBoundingClientRect();
        for (let parent = element.parentElement; parent !== null && parent !== document.body; parent = parent.parentElement) {
          if (getComputedStyle(parent).overflow === 'visible') continue;
          const clip = parent.getBoundingClientRect();
          if (box.top < clip.top - 0.5 || box.bottom > clip.bottom + 0.5 || box.left < clip.left - 0.5 || box.right > clip.right + 0.5) return false;
        }
        return true;
      }), 'the menu of a row is not clipped by the table').toBe(true);
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.deactivateOf', { name }) }).click();
      await expect(dialog(page)).toContainText(message('platform.agents.deactivateText'));
      await dialog(page).getByRole('button', { name: message('platform.agents.deactivateSubmit') }).click();
      await expect(toast(page, 'platform.toast.agentDeactivated')).toBeVisible();
      await expect(agentRow(page, name).locator('[data-part="inactive"]')).toHaveText(message('platform.agents.inactive'));
      await expect(agentRow(page, name).getByRole('button')).toHaveText([message('platform.agents.reactivate')]); // a deactivated agent is offered only its way back
    });

    await test.step('the deactivated agent cannot sign in: a sign-in never reactivates anybody (ADR-0046)', async () => {
      const context = await browser.newContext();
      const refused = await context.newPage();
      await refused.goto('/login');
      await refused.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
      await refused.getByLabel('Subject').fill(subject);
      await refused.getByLabel('Email').fill(`${subject}@example.test`);
      await refused.getByRole('button', { name: 'Sign in' }).click();
      await expect(refused).toHaveURL(/\/login\?error=AUTHENTICATION_FAILED/);
      await expect(refused.getByTestId('login-error')).toHaveText(message('errors.AUTHENTICATION_FAILED'));
      await context.close();
    });

    await test.step('reactivates the agent after saying what it means, and they sign in again with the same identity', async () => {
      await agentRow(page, name).getByRole('button', { name: message('platform.agents.reactivateOf', { name }) }).click();
      await expect(dialog(page)).toContainText(message('platform.agents.reactivateText'));
      await dialog(page).getByRole('button', { name: message('platform.agents.reactivateSubmit') }).click();
      await expect(toast(page, 'platform.toast.agentReactivated')).toBeVisible();
      await expect(agentRow(page, name).locator('[data-part="inactive"]')).toHaveCount(0);
      const context = await browser.newContext();
      const signedIn = await context.newPage();
      await signIn(signedIn, { subject, email: `${subject}@example.test` });
      await expect(signedIn.getByTestId('agent-name')).toHaveText(name);
      await context.close();
    });
  });

  test('a platform administrator renames a product: only the name changes, and the new name shows @critical', async ({ page }) => {
    const product = await newProduct();
    const renamed = `${product.name} Cloud`;
    await signIn(page, agent);
    await platformLink(page, 'products').click();
    await expect(page.getByRole('heading', { name: message('platform.products.title'), level: 1 })).toBeVisible();
    await page.getByRole('row').filter({ hasText: product.name }).getByRole('button', { name: message('platform.products.renameOf', { product: product.name }) }).click();
    await expect(dialog(page)).toContainText(message('platform.products.renameText', { prefix: product.prefix }));
    await dialog(page).getByLabel(message('platform.products.nameLabel')).fill(renamed);
    await dialog(page).getByRole('button', { name: message('platform.products.renameSubmit') }).click();
    await expect(toast(page, 'config.toast.productRenamed')).toBeVisible();
    const row = page.getByRole('row').filter({ hasText: renamed });
    await expect(row.locator('[data-part="prefix"]')).toHaveText(product.prefix);
    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: renamed }).locator('[data-part="prefix"]')).toHaveText(product.prefix);
  });

  test('a platform administrator creates an API key whose secret is shown once, and revokes it @critical', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const product = await newProduct();
    const label = `Backoffice ${tag()}`;
    await signIn(page, agent);
    await platformLink(page, 'apiKeys').click();
    await expect(page.getByRole('heading', { name: message('platform.keys.title'), level: 1 })).toBeVisible();
    const keyRow = page.getByRole('row').filter({ hasText: label });

    await test.step('asks for a name, a product and a permission', async () => {
      await page.getByRole('button', { name: message('platform.keys.create') }).click();
      await dialog(page).getByRole('button', { name: message('platform.keys.createSubmit') }).click();
      await expect(dialog(page)).toContainText(message('platform.keys.scopesRequired'));
      await dialog(page).getByLabel(message('platform.keys.labelLabel')).fill(label);
      await dialog(page).getByLabel(message('platform.keys.productLabel')).selectOption({ label: product.name });
      await dialog(page).getByLabel(message('platform.keys.scope.tickets:create')).check();
      await dialog(page).getByLabel(message('platform.keys.scope.tickets:read')).check();
      await dialog(page).getByRole('button', { name: message('platform.keys.createSubmit') }).click();
    });

    let secret = '';
    await test.step('shows the secret once, and Escape does not lose it before it is copied', async () => {
      const shown = page.getByRole('dialog', { name: message('platform.keys.secret.title') });
      const field = shown.getByRole('textbox', { name: message('platform.keys.secret.label', { label }) });
      secret = await field.inputValue();
      expect(secret).toMatch(/^tsk_/);
      await page.keyboard.press('Escape');
      await expect(shown).toBeVisible();
      await expect(shown.getByRole('alert')).toContainText(message('platform.keys.secret.warning'));
      await shown.getByRole('button', { name: message('platform.keys.secret.copy') }).click();
      await expect(shown.getByRole('status')).toHaveText(message('platform.keys.secret.copied'));
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);
      await shown.getByRole('button', { name: message('platform.keys.secret.done') }).click();
      await expect(shown).toBeHidden();
    });

    await test.step('afterwards only the prefix is there: not on the page, not after a reload', async () => {
      await page.locator('[data-part="filter"] select').selectOption({ label: product.name }); // the list is paged: the product's own keys are what this test looks at
      await expect(keyRow).toContainText(product.name);
      await expect(keyRow.locator('[data-part="scope"]')).toHaveText([message('platform.keys.scope.tickets:create'), message('platform.keys.scope.tickets:read')]);
      await expect(keyRow.locator('[data-part="state"]')).toHaveText(message('platform.keys.active'));
      expect(await page.content()).not.toContain(secret);
      await page.reload();
      await page.locator('[data-part="filter"] select').selectOption({ label: product.name });
      await expect(keyRow).toBeVisible();
      expect(await page.content()).not.toContain(secret);
      const listed = (await (await platformAdminClient()).apiKeysList({ productId: product.id })).items.find((key) => key.label === label);
      expect(listed?.prefix).toBeTruthy();
      expect(secret.startsWith(`tsk_${listed?.prefix ?? ''}_`)).toBe(true); // the prefix the API lists is the one in the key, and it is what the row shows
      await expect(keyRow.locator('[data-part="prefix"]')).toContainText(listed?.prefix ?? '');
    });

    await test.step('revokes it after saying what it means', async () => {
      await keyRow.getByRole('button', { name: message('platform.keys.revokeOf', { label }) }).click();
      await expect(dialog(page)).toContainText(message('platform.keys.revokeText'));
      await dialog(page).getByRole('button', { name: message('platform.keys.revokeSubmit') }).click();
      await expect(toast(page, 'platform.toast.keyRevoked')).toBeVisible();
      await expect(keyRow.locator('[data-part="state"]')).toHaveText(message('platform.keys.revoked'));
      await expect(keyRow.getByRole('button')).toHaveCount(0);
      const listed = (await (await platformAdminClient()).apiKeysList({ productId: product.id })).items;
      expect(listed.find((key) => key.label === label)?.revokedAt).not.toBeNull();
    });
  });
});
