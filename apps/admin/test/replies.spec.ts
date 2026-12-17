import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const replies = (page: Page): Locator => detail(page).getByRole('article', { name: message('tickets.message.replyOf', { author: 'Grace Hopper' }) });
const delivery = (reply: Locator): Locator => reply.locator('[data-part="delivery"]');
const composer = (page: Page): Locator => detail(page).getByRole('textbox', { name: message('tickets.replyComposer.heading') });

/**
 * Replies to the customer through the panel (ADR-0008, ADR-0037, ADR-0048), on the real API and its scheduler: the product's administrator sets the signature, an agent of the help
 * desk replies, undoes it inside the window, gets the text back, replies again and sees it leave. The ticket came from an API key: the customer reads it where they wrote, so the reply is
 * delivered as soon as the window ends (no mailbox in the stack).
 */
test.describe('replying to the customer', () => {
  test('sets the signature of the product with a preview, then replies, undoes, replies again and sees the reply sent @critical', async ({ page }) => {
    test.setTimeout(90_000);
    const world = await seedWorkspace();
    const { number } = await world.openTicket({ body: 'Me cobraron dos veces' });
    await signIn(page, world.agent);

    await test.step('the administrator writes the signature with its smart fields and sees how it reads before saving', async () => {
      await page.goto('/product/replies');
      await expect(page.getByRole('heading', { level: 1, name: message('config.replies.title') })).toBeVisible();
      await expect(page.locator('[data-part="sender-AGENT_AND_PRODUCT"]')).toContainText(message('config.replies.senderOption.AGENT_AND_PRODUCT.tradeoff'));
      await expect(page.locator('[data-part="sender-PRODUCT_ONLY"]')).toContainText(message('config.replies.senderOption.PRODUCT_ONLY.tradeoff'));
      await page.getByRole('textbox', { name: message('config.replies.signature') }).fill('{{agent.displayName}} · {{product.name}}');
      await expect(page.locator('[data-part="signature-preview"]')).toContainText(`${message('config.replies.sample.agent')} · Producto ${world.prefix}`);
      await page.getByRole('button', { name: message('config.replies.save'), exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: message('config.toast.repliesConfigured') })).toBeVisible();
    });

    await test.step('the reply carries no quote until the administrator asks for the last customer message (ADR-0073 §3)', async () => {
      const quote = page.getByRole('group', { name: message('config.replies.quote') });
      await expect(quote.getByRole('radio', { name: message('config.replies.quoteOption.NONE.label') })).toBeChecked();
      await quote.getByRole('radio', { name: message('config.replies.quoteOption.LAST_CUSTOMER_MESSAGE.label') }).check();
      // The toast of the first save may still be showing: wait for this save's own answer before reloading.
      const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/reply-settings') && (response.request().postData() ?? '').includes('LAST_CUSTOMER_MESSAGE'));
      await page.getByRole('button', { name: message('config.replies.save'), exact: true }).click();
      expect((await saved).ok()).toBe(true);
      await page.reload();
      await expect(page.getByRole('group', { name: message('config.replies.quote') }).getByRole('radio', { name: message('config.replies.quoteOption.LAST_CUSTOMER_MESSAGE.label') })).toBeChecked();
    });

    await test.step('a reply is scheduled: the agent sees the countdown, the customer does not see it yet', async () => {
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();
      await detail(page).locator('[data-part="open-reply"]').click();
      await composer(page).fill('Ya devolvimos el cobro duplicado');
      await detail(page).getByRole('button', { name: message('tickets.replyComposer.submit') }).click();
      await expect(delivery(replies(page).first())).toHaveAttribute('data-status', 'SCHEDULED');
      await expect(replies(page).first().locator('[data-part="signature"]')).toHaveText(`Grace Hopper · Producto ${world.prefix}`);
      await expect(composer(page)).toBeHidden(); // a sent reply closes its composer, emptied
    });

    await test.step('the undo opens the composer with the text back in it, and the reply never leaves', async () => {
      await replies(page).first().getByRole('button', { name: message('tickets.delivery.undo') }).click();
      await expect(delivery(replies(page).first())).toHaveAttribute('data-status', 'CANCELLED');
      await expect(composer(page)).toHaveText('Ya devolvimos el cobro duplicado'); // the visual editor (ADR-0087 §4): its text, not a field value
    });

    await test.step('replied again, it leaves once the window is over', async () => {
      await composer(page).fill('Ya devolvimos el cobro duplicado. Saludos');
      await detail(page).getByRole('button', { name: message('tickets.replyComposer.submit') }).click();
      const second = replies(page).filter({ hasText: 'Saludos' });
      await expect(delivery(second)).toHaveAttribute('data-status', 'SCHEDULED');
      await expect(second).toHaveAttribute('data-delivery', 'SENT', { timeout: 45_000 }); // ADR-0158 §6: «Enviada» is said for a moment only; the card keeps the status for the machine
      await expect(delivery(replies(page).first())).toHaveAttribute('data-status', 'CANCELLED');
    });
  });
});
