import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/**
 * The acknowledgement of new e-mail tickets (ADR-0050 §3), on the real API: the product's administrator finds it off under the reply settings, starts from the
 * suggested text, adds the subject with the field picker without typing braces, reads the preview as the customer will see it, turns it on and saves; the screen
 * keeps it after a reload.
 */
test.describe('the acknowledgement of new e-mail tickets', () => {
  test('is turned on from the suggested text with a field from the picker, previewed and kept @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/replies');
    const panel = page.getByRole('region', { name: message('config.acknowledgement.title') });
    const toggle = panel.getByRole('checkbox', { name: message('config.acknowledgement.enabled') });
    const text = panel.getByRole('textbox', { name: message('config.acknowledgement.template') });
    const preview = panel.locator('[data-part="ack-preview"]');

    await test.step('it is off, and says when it is never sent', async () => {
      // Decided 2026-10-20: while it is off the card shows only its first use; the editor opens from its button, on the default text, still off.
      await expect(panel.getByRole('textbox')).toHaveCount(0);
      await panel.getByRole('button', { name: message('config.acknowledgement.firstUse.action') }).click();
      await expect(text).toHaveValue(/\{\{ticket\.number\}\}/);
      await expect(toggle).not.toBeChecked();
      await expect(panel.locator('[data-part="ack-not-sent"]')).toContainText(message('config.acknowledgement.notSent.unauthenticated'));
    });

    await test.step('the suggested text and a field from the picker read in the preview as the customer will see them', async () => {
      await panel.getByRole('button', { name: message('config.acknowledgement.useDefault') }).click();
      await expect(text).toHaveValue(/\{\{ticket\.number\}\}/);
      await text.press('ControlOrMeta+End');
      await text.press('Enter');
      await panel.getByRole('button', { name: message('config.acknowledgement.field.ticketSubject') }).click();
      await expect(text).toHaveValue(/\{\{ticket\.subject\}\}$/);
      await expect(preview).toContainText(message('config.replies.sample.ticket'));
      await expect(preview).toContainText(`Re: ${message('config.acknowledgement.sample.subject')}`);
      await expect(preview).toContainText(`Producto ${world.prefix}`);
    });

    await test.step('turned on and saved, it is still on after a reload', async () => {
      await toggle.check();
      await panel.getByRole('button', { name: message('config.acknowledgement.save') }).click();
      await expect(page.getByRole('status').filter({ hasText: message('config.toast.acknowledgementConfigured') })).toBeVisible();
      await page.reload();
      await expect(page.getByRole('region', { name: message('config.acknowledgement.title') }).getByRole('checkbox', { name: message('config.acknowledgement.enabled') })).toBeChecked();
    });
  });
});
