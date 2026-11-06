import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

// The panel's error page (proposal 1): on the sign-in frame, in Spanish, with a way out that depends on the agent's own session.

test.describe('the error page of the panel, end to end', () => {
  test('says an address that matches no page was not found, with its path, and leads a signed-in agent back to the inbox', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);

    await test.step('a mistyped address shows the page, not the one Nuxt brings', async () => {
      await page.goto('/tickts/IBU-12?product=p1#notes');
      await expect(page.getByRole('heading', { level: 1, name: message('errorPage.notFound.title') })).toBeVisible();
      await expect(page.getByText(message('errorPage.notFound.text'))).toBeVisible();
      await expect(page.locator('[data-part="error-code"]'), 'the status and the path, without the query or the fragment').toHaveText('Error 404 · /tickts/IBU-12');
      await expect(page.locator('[data-part="tasu"]'), 'Tasu searches').toHaveAttribute('src', '/brand/tasu-searching.webp');
      await expect(page.getByRole('button', { name: message('common.retry') }), 'a missing page does not come back by trying again').toHaveCount(0);
      await expect(page.getByRole('combobox', { name: message('shell.theme.label') }), 'the theme stays at hand').toBeVisible();
      await expect(page).toHaveTitle(message('errorPage.notFound.title'));
    });

    await test.step('the way out clears the error and opens the inbox', async () => {
      await page.getByRole('button', { name: message('errorPage.toInbox') }).click();
      await expect(page).toHaveURL('/inbox');
      await expect(page.getByTestId('agent-name')).toHaveText(world.agent.displayName);
      await expect(page.locator('[data-part="error-code"]')).toHaveCount(0);
    });
  });

  test('says a page failed to render with its status only, and a retry shows it again once it can', async ({ page }) => {
    // An answer the setup screen cannot draw: it awaits /api/setup, so it throws while it renders, before it is shown. (The sign-in no longer awaits its providers: it shows its own states.)
    await page.route('**/api/setup', (route) => route.fulfill({ json: { status: 'UNCLAIMED', providers: [null] }, headers: { 'x-detail': 'internal' } }));

    await test.step('the failure shows the page with the status, Tasu fixing and no internal detail', async () => {
      await page.goto('/setup');
      await expect(page.getByRole('heading', { level: 1, name: message('errorPage.failed.title') })).toBeVisible();
      await expect(page.locator('[data-part="error-code"]')).toHaveText('Error 500');
      await expect(page.locator('[data-part="tasu"]'), 'Tasu fixes').toHaveAttribute('src', '/brand/tasu-fixing.webp');
      await expect(page.locator('main'), 'nothing of the error itself').not.toContainText(/TypeError|Cannot read|null/);
      await expect(page.getByRole('button', { name: message('errorPage.toLogin') }), 'nobody is signed in: the way out is the sign-in').toBeVisible();
      await expect(page.getByRole('button', { name: message('errorPage.toInbox') })).toHaveCount(0);
    });

    await test.step('once the page can render, «Reintentar» shows it', async () => {
      await page.unroute('**/api/setup');
      await page.getByRole('button', { name: message('common.retry') }).click();
      await expect(page.getByRole('heading', { level: 1, name: message('auth.setup.title') })).toBeVisible();
      await expect(page.locator('[data-part="error-code"]')).toHaveCount(0);
    });
  });
});
