import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { pressRowAction } from './support/row-actions';
import { agent, oidcProvider, urls } from './support/ports';
import { signIn } from './support/seed';

const dialog = (page: Page): Locator => page.getByRole('dialog');
const toast = (page: Page, key: string): Locator => page.getByRole('status').filter({ hasText: message(key) });
const providerRow = (page: Page, slug: string): Locator => page.locator(`tbody tr[data-slug="${slug}"]`);
const tag = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.describe('the identity providers of the organization (ADR-0046)', () => {
  test('the administrator adds a provider, edits it, disables and enables it, and deletes it @critical', async ({ page, browser }) => {
    const slug = `e2e-${tag()}`;
    const name = `Backoffice ${slug}`;
    await signIn(page, agent);

    await test.step('the screen lists the providers of the installation’s configuration, read-only', async () => {
      await page.locator('[data-part="platform-section"]').getByRole('link', { name: message('shell.platform.identityProviders') }).click();
      await expect(page.getByRole('heading', { name: message('platform.providers.title'), level: 1 })).toBeVisible();
      for (const environment of [agent.provider, oidcProvider.name]) {
        await expect(providerRow(page, environment).locator('[data-part="environment"]')).toHaveText(message('platform.providers.environment'));
        await expect(providerRow(page, environment).getByRole('button')).toHaveCount(0);
      }
      await expect(providerRow(page, oidcProvider.name).locator('[data-part="kind"]')).toHaveText(message('platform.providers.kind.OIDC'));
      await expect(providerRow(page, oidcProvider.name).locator('[data-part="jit"]')).toHaveText(message('platform.providers.jitOn'));
    });

    await test.step('adds a bridge: only the fields of its kind are asked', async () => {
      await page.getByRole('button', { name: message('platform.providers.create') }).click();
      await dialog(page).getByLabel(message('platform.providers.form.kind')).selectOption('BRIDGE');
      await expect(dialog(page).getByLabel(message('platform.providers.form.clientId'))).toHaveCount(0);
      await dialog(page).getByLabel(message('platform.providers.form.displayName')).fill(name);
      await dialog(page).getByLabel(message('platform.providers.form.slug')).fill(slug);
      await dialog(page).getByLabel(message('platform.providers.form.issuer')).fill(`https://${slug}.example.com`);
      await dialog(page).getByLabel(message('platform.providers.form.jwksUri')).fill(`https://${slug}.example.com/.well-known/jwks.json`);
      await dialog(page).getByLabel(message('platform.providers.form.ssoUrl')).fill(`https://${slug}.example.com/tasuke/sso`);
      await dialog(page).getByRole('button', { name: message('platform.providers.form.createSubmit') }).click();
      await expect(toast(page, 'platform.toast.providerCreated')).toBeVisible();
      await expect(providerRow(page, slug).locator('[data-part="name"]')).toHaveText(name);
      await expect(providerRow(page, slug).locator('[data-part="kind"]')).toHaveText(message('platform.providers.kind.BRIDGE'));
      await expect(providerRow(page, slug).locator('[data-part="state"]')).toHaveText(message('platform.providers.enabled'));
    });

    await test.step('the login page offers it at once, from the API’s sign-in options (F63)', async () => {
      const anonymous = await browser.newContext({ locale: 'es-ES' });
      const login = await anonymous.newPage();
      await login.goto('/login');
      await expect(login.getByRole('link', { name: message('auth.login.continueWith', { provider: name }) })).toBeVisible();
      await anonymous.close();
    });

    await test.step('edits its name; the issuer is shown and cannot change', async () => {
      await providerRow(page, slug).getByRole('button', { name: message('platform.providers.editOf', { name }) }).click();
      await expect(dialog(page).getByText(`https://${slug}.example.com`, { exact: false })).toBeVisible();
      await dialog(page).getByLabel(message('platform.providers.form.displayName')).fill(`${name} 2`);
      await dialog(page).getByRole('button', { name: message('platform.providers.form.editSubmit') }).click();
      await expect(toast(page, 'platform.toast.providerUpdated')).toBeVisible();
      await expect(providerRow(page, slug).locator('[data-part="name"]')).toHaveText(`${name} 2`);
    });

    await test.step('disables it after saying its sessions close, and enables it again', async () => {
      await pressRowAction(providerRow(page, slug), message('platform.providers.disableOf', { name: `${name} 2` }), message('config.moreActionsOf', { name: `${name} 2` }));
      await expect(dialog(page).getByText(message('platform.providers.disableText'))).toBeVisible();
      await dialog(page).getByRole('button', { name: message('platform.providers.disableSubmit') }).click();
      await expect(providerRow(page, slug).locator('[data-part="state"]')).toHaveText(message('platform.providers.disabled'));
      await pressRowAction(providerRow(page, slug), message('platform.providers.enableOf', { name: `${name} 2` }), message('config.moreActionsOf', { name: `${name} 2` }));
      await dialog(page).getByRole('button', { name: message('platform.providers.enableSubmit') }).click();
      await expect(providerRow(page, slug).locator('[data-part="state"]')).toHaveText(message('platform.providers.enabled'));
    });

    await test.step('deletes it', async () => {
      await pressRowAction(providerRow(page, slug), message('platform.providers.removeOf', { name: `${name} 2` }), message('config.moreActionsOf', { name: `${name} 2` }));
      await dialog(page).getByRole('button', { name: message('platform.providers.removeSubmit') }).click();
      await expect(toast(page, 'platform.toast.providerRemoved')).toBeVisible();
      await expect(providerRow(page, slug)).toHaveCount(0);
    });
  });

  test('a direct load of the screen fills in this panel’s return address, and the server sends only the shell of the SPA', async ({ page }) => {
    await signIn(page, agent);
    const shell = await (await page.request.get('/platform/identity-providers', { headers: { accept: 'text/html' } })).text();
    expect(shell).not.toContain(message('platform.providers.title')); // ADR-0012: nothing of the page is rendered on the server
    await page.goto('/platform/identity-providers');
    await page.reload();
    await page.getByRole('button', { name: message('platform.providers.create') }).click();
    await expect(dialog(page).getByLabel(message('platform.providers.form.redirectUris'))).toHaveValue(`${urls.admin}/auth/oidc/callback`);
  });

  test('says in words why the API refuses a provider, and keeps what was typed', async ({ page }) => {
    const slug = `e2e-${tag()}`;
    await signIn(page, agent);
    await page.goto('/platform/identity-providers');
    await page.getByRole('button', { name: message('platform.providers.create') }).click();
    await dialog(page).getByLabel(message('platform.providers.form.kind')).selectOption('BRIDGE');
    await dialog(page).getByLabel(message('platform.providers.form.displayName')).fill('Local');
    await dialog(page).getByLabel(message('platform.providers.form.slug')).fill(slug);
    // A provider of the organization must be https on a public name (ADR-0046 §9): this machine is not one.
    await dialog(page).getByLabel(message('platform.providers.form.issuer')).fill('http://127.0.0.1:9');
    await dialog(page).getByLabel(message('platform.providers.form.jwksUri')).fill('http://127.0.0.1:9/jwks');
    await dialog(page).getByLabel(message('platform.providers.form.ssoUrl')).fill('http://127.0.0.1:9/sso');
    await dialog(page).getByRole('button', { name: message('platform.providers.form.createSubmit') }).click();
    await expect(dialog(page).locator('[data-part="error"]')).toHaveText(message('errors.INVALID_IDENTITY_PROVIDER_DATA'));
    await expect(dialog(page).getByLabel(message('platform.providers.form.slug'))).toHaveValue(slug);
    await expect(providerRow(page, slug)).toHaveCount(0);
  });
});
