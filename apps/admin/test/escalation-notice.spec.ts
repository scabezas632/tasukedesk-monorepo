import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const ESC_RULE = 'Aviso al derivar';

/**
 * The notice to the customer when their ticket is escalated (ADR-0053, ADR-0085 §9) is a pre-created automation rule, configured on the Automations screen like the acknowledgement.
 */
test.describe('the escalation notice to the customer', () => {
  test('is configured as an automation rule @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);

    await test.step('the replies screen points to automations instead of the legacy panel', async () => {
      await page.goto('/product/replies');
      await expect(page.getByRole('region', { name: message('config.replies.customerNotices.title') })).toBeVisible();
      await expect(page.getByRole('region', { name: message('config.escalationNotice.title') })).toHaveCount(0);
    });

    await test.step('the pre-created rule is turned on and its notice template is saved', async () => {
      await page.goto('/product/automations');
      const row = page.locator('[data-part="automation-rule"]').filter({ hasText: ESC_RULE });
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: message('config.automations.turnOn') }).click();
      await expect(row.locator('[data-enabled="true"]')).toBeVisible();
      await row.getByRole('button', { name: message('config.automations.edit') }).click();
      const editor = page.locator('[data-part="automation-rule-editor"]');
      await expect(editor).toBeVisible();
      const template = editor.getByRole('textbox', { name: message('config.automations.editor.noticeTemplate') });
      await template.fill('Hola {{contact.firstName}}, seguimos con {{ticket.number}}');
      await editor.getByRole('button', { name: message('common.save') }).click();
      await expect(editor).toHaveCount(0);
      await page.reload();
      await expect(page.locator('[data-part="automation-rule"]').filter({ hasText: ESC_RULE }).locator('[data-enabled="true"]')).toBeVisible();
    });
  });
});
