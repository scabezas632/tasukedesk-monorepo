import { expect, test } from '@playwright/test';
import { agent } from './support/ports';
import { message } from './support/messages';

test.describe('signing in through the identity provider', () => {
  test('an agent logs in, sees their name and logs out @smoke @critical', async ({ page }) => {
    await test.step('an anonymous visit is sent to the login page', async () => {
      await page.goto('/');
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('heading', { name: message('auth.login.title') })).toBeVisible();
      await expect(page.getByRole('img', { name: message('auth.login.hello') }), 'Tasu greets at the login').toBeVisible();
      await expect(page.getByText(message('auth.login.tagline'))).toBeVisible();
    });

    await test.step('the provider identifies the agent and hands the token back', async () => {
      await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
      // The development provider's own page (tools/dev-idp): it stands in for the login of the product.
      await page.getByLabel('Subject').fill(agent.subject);
      await page.getByLabel('Email').fill(agent.email);
      await page.getByRole('button', { name: 'Sign in' }).click();
    });

    await test.step('the panel shows who is signed in', async () => {
      await expect(page).toHaveURL('/inbox');
      await expect(page.getByTestId('agent-name')).toHaveText(agent.displayName);
    });

    await test.step('the browser holds no token', async () => {
      const cookies = await page.context().cookies();
      const session = cookies.find((cookie) => cookie.name === 'nuxt-session');
      expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
      expect(await page.evaluate(() => document.cookie)).not.toContain('nuxt-session');
      expect(JSON.stringify(await page.evaluate(() => ({ ...localStorage, ...sessionStorage })))).not.toMatch(/tsr_|Bearer|eyJ/);
    });

    await test.step('logging out ends the session', async () => {
      await page.getByRole('button', { name: message('auth.logout.action') }).click();
      await expect(page).toHaveURL(/\/login$/);
      expect((await page.request.get('/api/me')).status()).toBe(401);
    });
  });

  test('a provider that cannot identify the agent leaves them on the login page with the reason', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
    await page.getByLabel('Subject').fill('someone-unknown');
    await page.getByLabel('Email').fill('unknown@example.test');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/login\?error=AUTHENTICATION_FAILED/);
    await expect(page.getByTestId('login-error')).toHaveText(message('errors.AUTHENTICATION_FAILED'));
  });

  // The login page shows the reason the BFF put in the address, but only in words it has: a code that is not one of its own reads as the generic error and is never reflected.
  test.describe('the reason on the login page', () => {
    test('says how long to wait when the brake of the API answered', async ({ page }) => {
      await page.goto('/login?error=RATE_LIMITED&retry=7');
      await expect(page.getByTestId('login-error')).toHaveText(`${message('errors.RATE_LIMITED')} ${message('errors.retryAfter', { seconds: '7' })}`);
    });

    test('says the sign-in expired when the state could not be verified', async ({ page }) => {
      await page.goto('/login?error=LOGIN_STATE_INVALID');
      await expect(page.getByTestId('login-error')).toHaveText(message('errors.LOGIN_STATE_INVALID'));
    });

    test('reads a code it does not know as the generic error, without repeating it', async ({ page }) => {
      await page.goto('/login?error=%3Cimg%20src%3Dx%3E_NOT_A_CODE');
      await expect(page.getByTestId('login-error')).toHaveText(message('errors.UNKNOWN'));
      await expect(page.getByText('NOT_A_CODE')).toHaveCount(0);
    });

    test('does not take any message of the catalog for a reason: only the reasons of a login', async ({ page }) => {
      await page.goto('/login?error=retryAfter');
      await expect(page.getByTestId('login-error')).toHaveText(message('errors.UNKNOWN'));
    });

    test('ignores a wait that is not a whole number', async ({ page }) => {
      await page.goto('/login?error=RATE_LIMITED&retry=soon');
      await expect(page.getByTestId('login-error')).toHaveText(message('errors.RATE_LIMITED'));
    });
  });
});
