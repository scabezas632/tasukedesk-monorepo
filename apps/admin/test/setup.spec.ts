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

// Proposal 8, before the claim (the real answer is still UNCLAIMED): the states of an answer the page cannot use, stubbed at the browser's call to the BFF.
test('an installation the panel cannot read says so and «Reintentar» asks again without reloading the page', async ({ page }) => {
  let refused = true;
  await page.route('**/api/setup', (route) => (refused ? route.fulfill({ status: 503, json: { code: 'API_UNREACHABLE' } }) : route.continue()));
  await page.goto(`${setupUrls.admin}/setup`);
  const notice = page.locator('[data-part="setup-unreachable"]');
  await expect(notice).toContainText(message('auth.setup.unreachableTitle'));
  await expect(notice).toContainText(message('errors.API_UNREACHABLE'));
  await expect(page.locator('[data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-fixing.webp');
  await page.evaluate(() => Object.assign(window, { stayedOnPage: true }));
  refused = false;
  await page.getByRole('button', { name: message('common.retry') }).click();
  await expect(page.getByLabel(message('auth.setup.code'))).toBeVisible();
  await expect(notice).toHaveCount(0);
  expect(await page.evaluate(() => (window as { stayedOnPage?: boolean }).stayedOnPage), 'no reload').toBe(true);
  await page.unroute('**/api/setup');
});

test('an installation without a provider of the code flow keeps the code field and offers no way to finish', async ({ page }) => {
  await page.route('**/api/setup', (route) => route.fulfill({ json: { status: 'UNCLAIMED', providers: [] } }));
  await page.goto(`${setupUrls.admin}/setup`);
  const notice = page.locator('[data-part="setup-no-providers"]');
  await expect(notice).toContainText(message('auth.setup.noProvidersTitle'));
  await expect(notice).toContainText('AGENT_IDENTITY_PROVIDERS');
  await expect(page.getByLabel(message('auth.setup.code'))).toBeVisible();
  await expect(page.locator('form button')).toHaveCount(0);
  await page.unroute('**/api/setup');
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
  await expect(page.locator('[data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-resting.webp');
  await page.getByRole('link', { name: message('auth.setup.toLogin') }).click();
  await expect(page).toHaveURL(`${setupUrls.admin}/login`);
});
