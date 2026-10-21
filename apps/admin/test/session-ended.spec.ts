import { expect, test } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

test.describe('a session the API ended behind the panel', () => {
  test('sends the agent to the login page instead of leaving a generic error on the home page @critical', async ({ page }) => {
    const admin = await platformAdminClient();
    const subject = `e2e-offboarded-${Date.now().toString(36)}`;
    const { id } = await admin.agentsRegister({ displayName: 'Grace Offboarded', email: `${subject}@example.test` });
    await admin.agentsLinkIdentity(id, { provider: agent.provider, subject });

    await test.step('the agent signs in and sees their name', async () => {
      await page.goto('/login');
      await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
      await page.getByLabel('Subject').fill(subject);
      await page.getByLabel('Email').fill(`${subject}@example.test`);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByTestId('agent-name')).toHaveText('Grace Offboarded');
    });

    await test.step('an administrator deactivates the agent: the API ends their sessions at once', async () => {
      await admin.agentsDeactivate(id);
    });

    await test.step('the next thing the panel loads for them ends their session and leads to the login page', async () => {
      await page.reload();
      await expect(page).toHaveURL((url) => url.pathname === '/login' && url.searchParams.get('returnTo') === '/inbox'); // T19: the page it was on
      await expect(page.getByRole('heading', { name: message('auth.login.title') })).toBeVisible();
      await expect(page.getByTestId('agent-name')).toHaveCount(0);
      await expect(page.getByText(message('auth.login.endedTitle')), 'the page says the session ended').toBeVisible();
      await expect(page.locator('[data-part="tasu"]'), 'and Tasu rests').toHaveAttribute('src', '/brand/tasu-resting.webp');
    });
  });

  test('brings the agent back to the page the session ended on once they sign in again, with its fragment (T19) @critical', async ({ page }) => {
    const admin = await platformAdminClient();
    const world = await seedWorkspace();
    const { id } = await world.openTicket({ body: 'Ticket open when the session ended' });
    const ticketPage = `/inbox/${id}?product=${world.productId}`;

    const workingOn = `/inbox/${id}#escalations`; // ADR-0074 §2: the panel selects the product of the link and drops it from the address
    await test.step('the agent works on a ticket', async () => {
      await signIn(page, world.agent);
      await page.goto(`${ticketPage}#escalations`);
      await expect(page).toHaveURL((url) => `${url.pathname}${url.search}${url.hash}` === workingOn);
      await expect(page.getByTestId('agent-name')).toHaveText(world.agent.displayName);
    });

    await test.step('the API ends their session: the next request of the page leads to the login page, which names the ticket page', async () => {
      await admin.agentsDeactivate(world.agent.id);
      // The page's own next call to the BFF, without a reload: a reload may meet the server's gate first (T18), which never sees the fragment.
      await page.evaluate(() => (globalThis as unknown as { $fetch: (url: string) => Promise<unknown> }).$fetch('/api/me').catch(() => undefined));
      await expect(page).toHaveURL((url) => url.pathname === '/login' && url.searchParams.get('returnTo') === workingOn);
      await expect(page.locator('[data-part="ended"]'), 'the page still says the session ended').toContainText(message('auth.login.endedTitle'));
    });

    await test.step('signing in again lands back on the ticket page', async () => {
      await admin.agentsReactivate(world.agent.id);
      await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
      await page.getByLabel('Subject').fill(world.agent.subject);
      await page.getByLabel('Email').fill(world.agent.email);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page).toHaveURL((url) => `${url.pathname}${url.search}${url.hash}` === workingOn);
      await expect(page.getByTestId('agent-name')).toHaveText(world.agent.displayName);
    });
  });
});
