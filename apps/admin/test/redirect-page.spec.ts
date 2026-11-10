import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/**
 * ADR-0108 §1, §2: an address in a customer's message is a link that opens the redirect page in a new tab, which shows where it leads and goes there only on the click,
 * without a referrer. The page needs a session: an anonymous visit signs in first and comes back to it. The destination is stubbed in the browser (it is not the API).
 */
const DESTINATION = 'https://pagos.example.test/factura?id=42';
const REDIRECT = `/redirect?url=${encodeURIComponent(DESTINATION)}`;
/** The redirect page for the destination. The router writes the query back with its own, lighter encoding: the page is the same as long as `url` reads the same. */
const onRedirect = (url: URL): boolean => url.pathname === '/redirect' && url.searchParams.get('url') === DESTINATION;

/** Answers the destination in the browser and records the headers of its request. */
async function stubDestination(page: Page): Promise<Array<Record<string, string>>> {
  const requests: Array<Record<string, string>> = [];
  await page.context().route('https://pagos.example.test/**', async (route) => {
    requests.push(route.request().headers());
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Pagos</title><h1>Pagos</h1>' });
  });
  return requests;
}

test.describe('the links of a message and the redirect page', () => {
  test('opens an address of a message on the redirect page, and goes there only on «Ir a la página», with no referrer', async ({ page }) => {
    test.setTimeout(90_000);
    const world = await seedWorkspace();
    const { number } = await world.openTicket({ body: `No puedo pagar: ${DESTINATION}. Gracias` });
    await signIn(page, world.agent);
    const requests = await stubDestination(page);
    await page.goto('/inbox');
    await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();

    const link = page.getByRole('link', { name: DESTINATION, exact: true });
    await test.step('the address is a link to the redirect page, without the period that follows it', async () => {
      await expect(link).toHaveAttribute('href', REDIRECT);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    });

    const [redirect] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
    await test.step('the new tab says the agent is leaving, shows the host, and stays there', async () => {
      await expect(redirect.getByRole('heading', { level: 1, name: message('redirect.title') })).toBeVisible();
      await expect(redirect.locator('[data-part="redirect-host"]')).toHaveText('pagos.example.test');
      await expect(redirect.locator('[data-part="redirect-address"]')).toHaveText(DESTINATION);
      expect(await redirect.evaluate(() => window.opener === null), 'no way back to the panel').toBe(true);
      expect(requests, 'nothing reached the destination before the click').toHaveLength(0);
      await expect(redirect).toHaveURL(onRedirect);
    });

    await test.step('«Ir a la página» opens the destination without a Referer', async () => {
      await redirect.getByRole('link', { name: message('redirect.go') }).click();
      await expect(redirect).toHaveURL(DESTINATION);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.referer).toBeUndefined();
    });
  });

  test('sends an anonymous visit to the sign-in and back to the same redirect page', async ({ page }) => {
    const world = await seedWorkspace();
    await page.goto(REDIRECT);
    await expect(page).toHaveURL(/\/login\?/);
    await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
    await page.getByLabel('Subject').fill(world.agent.subject);
    await page.getByLabel('Email').fill(world.agent.email);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(onRedirect);
    await expect(page.getByRole('heading', { level: 1, name: message('redirect.title') })).toBeVisible();
  });

  test('warns about an address that is not http or https, with nothing to open', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto(`/redirect?url=${encodeURIComponent('javascript:alert(1)')}`);
    await expect(page.getByRole('heading', { level: 1, name: message('redirect.invalid.title') })).toBeVisible();
    await expect(page.getByRole('link', { name: message('redirect.go') })).toHaveCount(0);
    await expect(page.getByRole('button', { name: message('redirect.close') })).toBeVisible();
  });
});
