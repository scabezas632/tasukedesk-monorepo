import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const ACK_RULE = 'Acuse de recibo';

/**
 * The acknowledgement of new e-mail tickets (ADR-0050, ADR-0085 §9) is a pre-created automation rule: the replies screen points to Automations, where the administrator turns
 * the rule on and edits its customer notice template.
 */
test.describe('the acknowledgement of new e-mail tickets', () => {
  test('is configured as an automation rule after the replies screen redirects there @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);

    await test.step('the replies screen no longer hosts the legacy panel and points to automations', async () => {
      await page.goto('/product/replies');
      await expect(page.getByRole('region', { name: message('config.replies.customerNotices.title') })).toBeVisible();
      await expect(page.getByRole('link', { name: message('config.replies.customerNotices.openAutomations') })).toHaveAttribute('href', '/product/automations');
      await expect(page.getByRole('region', { name: message('config.acknowledgement.title') })).toHaveCount(0);
    });

    await test.step('the pre-created rule is turned on and its notice template is saved', async () => {
      await page.goto('/product/automations');
      const row = page.locator('[data-part="automation-rule"]').filter({ hasText: ACK_RULE });
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: message('config.automations.turnOn') }).click();
      await expect(row.locator('[data-enabled="true"]')).toBeVisible();
      await row.getByRole('button', { name: message('config.automations.edit') }).click();
      const editor = page.locator('[data-part="automation-rule-editor"]');
      await expect(editor).toBeVisible();
      const template = editor.getByRole('textbox', { name: message('config.automations.editor.noticeTemplate') });
      await template.fill(`Recibimos {{ticket.number}} — {{ticket.subject}}`);
      await editor.getByRole('button', { name: message('common.save') }).click();
      await expect(editor).toHaveCount(0);
      await page.reload();
      await expect(page.locator('[data-part="automation-rule"]').filter({ hasText: ACK_RULE }).locator('[data-enabled="true"]')).toBeVisible();
    });
  });
});
