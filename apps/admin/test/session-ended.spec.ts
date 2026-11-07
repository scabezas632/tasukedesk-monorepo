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
      await expect(page).toHaveURL(/\/inbox$/); // the root has handed over to the inbox (ADR-0102 §5.2): the reload below is of the inbox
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
      await expect(page.locator('[data-part="speech"]'), 'with no greeting of the hour').toHaveCount(0);
    });

    await test.step('its notice keeps one shape and its own tokens on both themes', async () => {
      const notice = page.locator('[data-part="ended"]');
      const paint = (): Promise<{ painted: Record<string, string>; tokens: Record<string, string> }> =>
        notice.evaluate((element) => {
          const probe = document.body.appendChild(document.createElement('div'));
          probe.style.cssText = 'background: var(--color-warning-bg); border: 1px solid var(--color-warning-line); color: var(--color-ink)';
          const box = getComputedStyle(element);
          const token = getComputedStyle(probe);
          const colors = {
            painted: { ground: box.backgroundColor, edge: box.borderTopColor, ink: box.color, mark: getComputedStyle(element.querySelector('svg')!).color },
            tokens: { ground: token.backgroundColor, edge: token.borderTopColor, ink: token.color, mark: token.borderTopColor },
          };
          probe.remove();
          return colors;
        });
      const shape = (): Promise<string> =>
        notice.evaluate((element) => {
          const box = getComputedStyle(element);
          const { width, height } = element.getBoundingClientRect();
          return JSON.stringify({ width, height, radius: box.borderTopLeftRadius, edge: box.borderTopWidth, padding: box.padding, weight: box.fontWeight, size: box.fontSize });
        });
      const groundIn = async (theme: 'light' | 'dark'): Promise<string> => {
        await page.evaluate((chosen) => document.documentElement.setAttribute('data-theme', chosen), theme);
        await expect(async () => {
          const { painted, tokens } = await paint();
          expect(painted, `the ${theme} notice paints the warning ground and edge, the normal ink, and its mark in the colour of the edge`).toEqual(tokens);
        }).toPass();
        await expect(notice.locator('svg')).toBeVisible();
        return (await paint()).painted['ground']!;
      };

      const lightGround = await groundIn('light');
      const lightShape = await shape();
      expect(await groundIn('dark'), 'the themes really differ').not.toBe(lightGround);
      expect(await shape(), 'the same box in both themes').toBe(lightShape);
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
