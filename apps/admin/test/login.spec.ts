import { expect, test } from '@playwright/test';
import { agent } from './support/ports';
import { message } from './support/messages';

test.describe('signing in through the identity provider', () => {
  test('an agent logs in, sees their name and logs out @smoke @critical', async ({ page }) => {
    await test.step('an anonymous visit is sent to the login page', async () => {
      await page.goto('/');
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('heading', { name: message('auth.login.title') })).toBeVisible();
    });

    await test.step('the provider identifies the agent and hands the token back', async () => {
      await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
      // The development provider's own page (tools/dev-idp): it stands in for the login of the product.
      await page.getByLabel('Subject').fill(agent.subject);
      await page.getByLabel('Email').fill(agent.email);
      await page.getByRole('button', { name: 'Sign in' }).click();
    });

    await test.step('the panel shows who is signed in', async () => {
      await expect(page).toHaveURL('/');
      await expect(page.getByTestId('agent-name')).toHaveText(message('home.welcome', { name: agent.displayName }));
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
});
