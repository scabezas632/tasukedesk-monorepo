import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/**
 * The notice to the customer when their ticket is escalated (ADR-0053 §3), on the real API: the product's administrator finds it off under the reply settings, right
 * after the acknowledgement, starts from the suggested text, adds the first name with the field picker without typing braces, reads the preview with and without a
 * name, turns it on and saves; the screen keeps it after a reload.
 */
test.describe('the escalation notice to the customer', () => {
  test('is turned on from the suggested text with a field from the picker, previewed in both cases of the name and kept @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/replies');
    const panel = page.getByRole('region', { name: message('config.escalationNotice.title') });
    const toggle = panel.getByRole('checkbox', { name: message('config.escalationNotice.enabled') });
    const text = panel.getByRole('textbox', { name: message('config.escalationNotice.template') });
    const named = panel.locator('[data-part="esc-preview-named"]');
    const unnamed = panel.locator('[data-part="esc-preview-unnamed"]');
    const firstName = message('config.escalationNotice.sample.firstName');

    await test.step('it is off, and says when it is not sent', async () => {
      // Decided 2026-10-20: while it is off the card shows only its first use; the editor opens from its button, on the default text, still off.
      await expect(panel.getByRole('textbox')).toHaveCount(0);
      await panel.getByRole('button', { name: message('config.escalationNotice.firstUse.action') }).click();
      await expect(text).toHaveValue(/\{\{ticket\.number\}\}/);
      await expect(toggle).not.toBeChecked();
      await expect(panel.locator('[data-part="esc-not-sent"]')).toContainText(message('config.escalationNotice.notSent.onePerWindow'));
    });

    await test.step('the suggested text and a field from the picker read in the preview as the customer will see them, with and without a name', async () => {
      await panel.getByRole('button', { name: message('config.escalationNotice.useDefault') }).click();
      await expect(text).toHaveValue(/\{\{ticket\.number\}\}/);
      await text.press('ControlOrMeta+End');
      await text.press('Enter');
      await panel.getByRole('button', { name: message('config.escalationNotice.field.contactFirstName') }).click();
      await expect(text).toHaveValue(/\{\{contact\.firstName\}\}$/);
      await expect(panel.locator('[data-part="esc-preview"]')).toContainText(`Re: ${message('config.escalationNotice.sample.subject')}`);
      await expect(named).toContainText(message('config.escalationNotice.previewWithName', { name: firstName }));
      await expect(named).toContainText(message('config.replies.sample.ticket'));
      await expect(named).toContainText(`Producto ${world.prefix}`);
      await expect(named).toContainText(new RegExp(`${firstName}$`));
      await expect(unnamed).toContainText(message('config.escalationNotice.previewWithoutName'));
      await expect(unnamed).not.toContainText(firstName);
    });

    await test.step('turned on and saved, it is still on after a reload', async () => {
      await toggle.check();
      await panel.getByRole('button', { name: message('config.escalationNotice.save') }).click();
      await expect(page.getByRole('status').filter({ hasText: message('config.toast.escalationNoticeConfigured') })).toBeVisible();
      await page.reload();
      await expect(page.getByRole('region', { name: message('config.escalationNotice.title') }).getByRole('checkbox', { name: message('config.escalationNotice.enabled') })).toBeChecked();
    });
  });
});
