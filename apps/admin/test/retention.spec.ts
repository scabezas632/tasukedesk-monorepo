import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { agent } from './support/ports';
import { signIn } from './support/seed';

/**
 * ADR-0072 §5, §10 through the panel, on the real API of a self-hosted installation: the organization administrator finds that nothing is deleted while the
 * retention was never saved, sets it up and saves it only after confirming the count of the next run. The stack is a throwaway organization and this is the
 * only flow that saves its retention, so it starts unconfigured.
 */
test.describe('the «Retención de datos» page', () => {
  test('saves the attachment retention after confirming what the next run deletes', async ({ page }) => {
    await signIn(page, agent);
    await page.getByRole('link', { name: message('shell.platform.retention') }).click();
    await expect(page.getByRole('heading', { level: 1, name: message('retention.title') })).toBeVisible();

    const card = page.locator('[data-part="attachment-retention"]');
    await expect(page.locator('[data-part="state-tag"]')).toHaveAttribute('data-state', 'off');
    await expect(card).toContainText(message('retention.notConfigured'));
    await expect(card.locator('[data-part="retention-default-preview"]')).toContainText(message('retention.defaultPreview', { count: 0, size: '0 B' }, 0));

    await card.getByRole('button', { name: message('retention.start') }).click();
    await card.getByLabel(message('retention.days.label')).fill('30');
    await card.getByLabel(message('retention.startsFrom.UPLOADED.label')).check();
    await card.getByRole('button', { name: message('retention.save') }).click();

    const dialog = page.getByRole('dialog', { name: message('retention.confirm.title') });
    await expect(dialog).toContainText(message('retention.confirm.text', { count: 0, size: '0 B' }, 0));
    await dialog.getByRole('button', { name: message('retention.confirm.submit') }).click();

    await expect(page.getByText(message('retention.toast.saved'))).toBeVisible();
    await expect(page.locator('[data-part="state-tag"]')).toHaveAttribute('data-state', 'configured');
    await expect(card.locator('[data-part="retention-summary"]')).toHaveText(message('retention.summary', { days: 30, start: message('retention.summaryStart.UPLOADED') }));
  });
});
