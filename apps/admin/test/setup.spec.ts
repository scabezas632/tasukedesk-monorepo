import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { oidcProvider } from './support/ports';
import { setupUrls, startSetupStack } from './support/setup-stack';
import type { SetupStack } from './support/setup-stack';

/**
 * ADR-0052 §4, the happy path in a browser: a fresh self-hosted installation (no BOOTSTRAP_ADMIN_*) writes a setup code to the API log; the person opens the panel on its
 * PUBLIC_URL, follows «Configurar Tasuke» from the login page, types the code, signs in at the identity provider and lands in the panel as the administrator. The code is then
 * spent. Its own stack: the shared one already has an administrator.
 */
test.describe.configure({ mode: 'serial' });

let stack: SetupStack;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  stack = await startSetupStack();
});
test.afterAll(async () => {
  await stack.stop();
});

test('the first administrator claims the installation with the setup code of the API log @critical', async ({ page }) => {
  await page.goto(`${setupUrls.admin}/login`);
  await page.getByTestId('login-setup').click();
  await expect(page).toHaveURL(`${setupUrls.admin}/setup`);
  await expect(page.getByRole('heading', { name: message('auth.setup.title') })).toBeVisible();

  await page.getByLabel(message('auth.setup.code')).fill(stack.setupCode.toLowerCase());
  await page.getByRole('button', { name: message('auth.setup.continueWith', { provider: oidcProvider.label }) }).click();
  await expect(page.getByRole('heading', { name: 'Development identity provider' })).toBeVisible();
  await page.getByLabel('Subject').fill('setup-admin');
  await page.getByLabel('Email').fill('grace@example.test');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(`${setupUrls.admin}/inbox`);
  await expect(page.getByTestId('agent-name')).toHaveText('grace');
  const me = await page.request.get(`${setupUrls.admin}/api/me`);
  expect(((await me.json()) as { platformAdmin?: boolean }).platformAdmin).toBe(true);

  // SP-13d: after the claim the shell offers the first steps.
  await expect(page.locator('[data-part="first-steps-card"]')).toBeVisible();

  // ADR-0052 §5: no GMAIL_OAUTH_* here, so the administrator saves the Gmail client from the «Instalación › Gmail» page, its secret never shown back.
  await page.goto(`${setupUrls.admin}/platform/installation/gmail`);
  const gmail = page.locator('[data-part="gmail"]');
  await expect(gmail).toContainText(message('installation.gmail.none'));
  await expect(gmail.locator('[data-part="redirect"] input')).toHaveValue(`${setupUrls.admin}/mailboxes/callback`);
  await gmail.getByLabel(message('installation.gmail.form.clientId')).fill('setup-client.apps.googleusercontent.com');
  await gmail.getByLabel(message('installation.gmail.form.clientSecret')).fill('GOCSPX-setup-secret');
  await gmail.getByRole('button', { name: message('installation.gmail.form.save') }).click();
  await expect(page.getByRole('status').filter({ hasText: message('installation.gmail.toast.saved') })).toBeVisible();
  await expect(gmail).toContainText(message('installation.gmail.saved'));
  await expect(gmail.locator('[data-part="gmail-client-id"]')).toHaveText('setup-client.apps.googleusercontent.com');
  await expect(page.getByText('GOCSPX-setup-secret')).toHaveCount(0);

  // Spent: the screen now says the installation has an administrator.
  await page.context().clearCookies();
  await page.goto(`${setupUrls.admin}/setup`);
  await expect(page.getByTestId('setup-claimed')).toHaveText(message('auth.setup.claimed'));
});
