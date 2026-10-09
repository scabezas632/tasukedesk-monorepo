import { expect, test } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';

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
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('heading', { name: message('auth.login.title') })).toBeVisible();
      await expect(page.getByTestId('agent-name')).toHaveCount(0);
      await expect(page.getByText(message('auth.login.endedTitle')), 'the page says the session ended').toBeVisible();
      await expect(page.locator('[data-part="tasu"]'), 'and Tasu rests').toHaveAttribute('src', '/brand/tasu-resting.webp');
    });
  });
});
