import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { urls } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const composer = (page: Page): Locator => detail(page).getByRole('textbox', { name: message('tickets.replyComposer.heading') });

/** The fake of Google of the stack, driven over its control routes: what arrives in a mailbox and what the mailbox sent. */
async function deliver(mailbox: string, raw: string): Promise<void> {
  const answer = await fetch(`${urls.google}/_fake/deliver`, { method: 'POST', body: JSON.stringify({ email: mailbox, raw: Buffer.from(raw).toString('base64') }) });
  expect(answer.ok).toBe(true);
}
async function sentBy(mailbox: string): Promise<Array<{ raw: string }>> {
  return ((await (await fetch(`${urls.google}/_fake/sent`, { method: 'POST', body: JSON.stringify({ email: mailbox }) })).json()) as { sent: Array<{ raw: string }> }).sent;
}

/**
 * The e-mail channel through the panel (ADR-0048), on the real API, its scheduler and a fake of Google: the product's administrator registers the support mailbox and connects it by
 * its own consent, an e-mail opens a ticket, the agent replies, and the reply leaves from the mailbox in the customer's thread.
 */
test.describe('the support mailbox', () => {
  test('connects the mailbox, receives an e-mail as a ticket and replies to it by e-mail @critical', async ({ page }) => {
    test.setTimeout(120_000);
    const world = await seedWorkspace();
    const mailbox = `soporte-${randomBytes(4).toString('hex')}@acme.example.com`;
    await signIn(page, world.agent);

    await test.step('the administrator registers the mailbox of the product and connects it at Google', async () => {
      await page.goto('/product/mailbox');
      await expect(page.getByRole('heading', { level: 1, name: message('mailboxes.productTitle') })).toBeVisible();
      await page.getByRole('button', { name: message('mailboxes.register') }).click();
      await page.getByRole('textbox', { name: message('mailboxes.form.address') }).fill(mailbox);
      await page.getByRole('button', { name: message('mailboxes.form.register'), exact: true }).click();
      const row = page.getByRole('row').filter({ hasText: mailbox });
      await expect(row.locator('[data-part="state"]')).toHaveText(message('mailboxes.status.NOT_CONNECTED'));
      await row.getByRole('button', { name: message('mailboxes.connectOf', { address: mailbox }) }).click();
      await page.waitForURL(/\/product\/mailbox$/);
      await expect(page.getByRole('status').filter({ hasText: message('mailboxes.toast.connected') })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: mailbox }).locator('[data-part="state"]')).toHaveText(message('mailboxes.status.CONNECTED'));
    });

    const subject = `Pedido ${randomBytes(3).toString('hex')}`;
    await test.step('an e-mail to the mailbox opens a ticket of the product', async () => {
      await deliver(mailbox, ['From: "Jane Customer" <jane@example.org>', `To: ${mailbox}`, `Subject: ${subject}`, `Message-ID: <${randomBytes(6).toString('hex')}@example.org>`, 'Content-Type: text/plain; charset=utf-8', '', 'No me llega el pedido'].join('\r\n'));
      await expect(async () => {
        await page.goto('/inbox');
        await expect(page.getByRole('row').filter({ hasText: subject })).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 40_000 });
      await page.getByRole('row').filter({ hasText: subject }).getByRole('link').first().click();
      await expect(detail(page).locator('[data-part="body"]').first()).toHaveText('No me llega el pedido');
      await expect(detail(page).locator('[data-part="unverified-sender"]')).toBeVisible(); // no Authentication-Results of Google: not verified
    });

    await test.step('the reply leaves from the mailbox, in the customer\'s language, without the number in the subject nor a subaddress', async () => {
      await composer(page).fill('Sale mañana');
      await detail(page).getByRole('button', { name: message('tickets.replyComposer.submit') }).click();
      await expect(detail(page).locator('[data-part="delivery"]').first()).toHaveAttribute('data-status', 'SENT', { timeout: 45_000 });
      const [sent] = await sentBy(mailbox);
      expect(sent?.raw).toMatch(/^Subject: Re: Pedido /m);
      expect(sent?.raw).toMatch(/^To: "Jane Customer" <jane@example\.org>/m);
      expect(sent?.raw).toMatch(new RegExp(`^Reply-To: <${mailbox.replace(/\./g, '\\.')}>`, 'm')); // no subaddress by default (decision of 2026-10-12)
    });

    await test.step('a READ_ONLY mailbox: the ticket says so, the reply composer is locked and notes still work (decision of 2026-10-12)', async () => {
      const ticketUrl = page.url();
      await page.goto('/product/mailbox');
      await page.getByRole('button', { name: message('mailboxes.editOf', { address: mailbox }) }).click();
      await page.getByRole('combobox', { name: message('mailboxes.form.mode') }).selectOption('READ_ONLY');
      await page.getByRole('button', { name: message('mailboxes.form.save'), exact: true }).click();
      await expect(page.getByRole('row').filter({ hasText: mailbox }).locator('[data-part="mode"]')).toHaveText(message('mailboxes.mode.READ_ONLY'));
      await page.goto(ticketUrl);
      await expect(detail(page).locator('[data-part="read-only"]')).toHaveText(message('tickets.readOnlyMailbox'));
      await expect(composer(page)).toBeDisabled();
      await expect(detail(page).locator('[data-part="send-reply"]')).toBeDisabled();
      await expect(detail(page).getByRole('textbox', { name: message('tickets.note.heading') })).toBeEnabled();
    });
  });
});
