import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { agent, gmail, urls } from './support/ports';
import { sectionNav } from './support/rail';
import { signIn } from './support/seed';

/** ADR-0052 §5 through the panel, on the real API of a self-hosted installation (single mode): the organization administrator reads the install diagnosis and copies the addresses to authorize. */
test.describe('the «Instalación» page of a self-hosted installation', () => {
  test('shows the diagnosis of the installation with the addresses to copy and, on its Gmail page, the Gmail client of the environment @smoke', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: urls.admin });
    await signIn(page, agent);

    // «Instalación» is the first page of Integraciones: the section's link leads to it, and its sub-navigation marks it.
    const integrations = page.locator('[data-part="platform-section"]').getByRole('link', { name: message('shell.platform.sections.integrations') });
    await integrations.click();
    await expect(page.getByRole('heading', { level: 1, name: message('installation.title') })).toBeVisible();
    await expect(integrations).toHaveAttribute('aria-current', 'page');
    await expect(sectionNav(page).getByRole('link', { name: message('shell.platform.installationPages.general'), exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-part="check"][data-check="mongodb"] [data-part="state"]')).toHaveText(message('installation.status.ok'), { timeout: 30_000 });
    await expect(page.locator('[data-part="check"][data-check="sign-in"]')).toContainText('dev-oidc');

    const mailboxes = page.locator('[data-part="address-mailboxes"]');
    await expect(mailboxes.getByRole('textbox')).toHaveValue(`${urls.admin}/mailboxes/callback`);
    await mailboxes.getByRole('button', { name: message('installation.copy.of', { label: message('installation.addresses.mailboxes') }) }).click();
    await expect(mailboxes.locator('[data-part="copied"]')).toHaveText(message('installation.copy.done'));
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${urls.admin}/mailboxes/callback`);

    // The Gmail client has a page of its own, one press away from the diagnosis.
    await page.locator('[data-part="installation-pages"] [data-part="page-gmail"]').click();
    await expect(page).toHaveURL(/\/platform\/installation\/gmail$/);
    await expect(sectionNav(page).getByRole('link', { name: message('shell.platform.installationPages.gmail'), exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(sectionNav(page).locator('a[aria-current="page"]')).toHaveCount(1);
    await expect(integrations).toHaveAttribute('aria-current', 'page');
    const client = page.locator('[data-part="gmail"]');
    await expect(client).toContainText(message('installation.gmail.environment'));
    await expect(client.locator('[data-part="gmail-client-id"]')).toHaveText(gmail.clientId);
    await expect(page.getByText(gmail.clientSecret)).toHaveCount(0);
    await expect(client.locator('form')).toHaveCount(0); // GMAIL_OAUTH_* win: read-only
  });
});
