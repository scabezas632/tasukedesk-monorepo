import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { agent } from './support/ports';
import { openFromRail } from './support/rail';
import { signIn } from './support/seed';

/**
 * ADR-0079 through the panel, on the real API: the organization administrator finds «Importar desde Zendesk» in the rail and the wizard opens on the connection, the
 * token in a password field. The stack cannot stand in for Zendesk (the API only talks to https://<subdomain>.zendesk.com), so the steps after the connection are
 * covered by the component and page specs of the panel and by the API's own end-to-end tests.
 */
test.describe('the «Importar desde Zendesk» page', () => {
  test('opens on the connection step for an organization that never connected Zendesk', async ({ page }) => {
    await signIn(page, agent);
    await openFromRail(page, 'platform', 'zendeskImport', { single: true });

    await expect(page.getByRole('heading', { level: 1, name: message('zendeskImport.title') })).toBeVisible();
    await expect(page.locator('[data-part="step-connect"]')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('[data-part="step-map"]')).toBeDisabled();
    const card = page.locator('[data-part="zendesk-connect"]');
    await expect(card.locator('[data-part="state-tag"]')).toHaveAttribute('data-state', 'off');
    await expect(card.getByLabel(message('zendeskImport.connect.form.token'))).toHaveAttribute('type', 'password');
    await expect(page.locator('[data-part="zendesk-history"]')).toHaveCount(0);
  });
});
