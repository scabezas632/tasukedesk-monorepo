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

/** The product's administrator registers the support mailbox and connects it at the fake of Google, by its own consent. */
async function connectMailbox(page: Page, mailbox: string): Promise<void> {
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
}

/** An e-mail of a customer arrives at the mailbox, and the agent opens the ticket it opened from the inbox once the poll read it. */
async function receiveAndOpen(page: Page, mailbox: string, subject: string): Promise<void> {
  await deliver(mailbox, ['From: "Jane Customer" <jane@example.org>', `To: ${mailbox}`, `Subject: ${subject}`, `Message-ID: <${randomBytes(6).toString('hex')}@example.org>`, 'Content-Type: text/plain; charset=utf-8', '', 'No me llega el pedido'].join('\r\n'));
  await expect(async () => {
    await page.goto('/inbox');
    await expect(page.getByRole('row').filter({ hasText: subject })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 40_000 });
  await page.getByRole('row').filter({ hasText: subject }).getByRole('link').first().click();
  await expect(detail(page).locator('[data-part="body"]').first()).toHaveText('No me llega el pedido');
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
      await connectMailbox(page, mailbox);
    });

    const subject = `Pedido ${randomBytes(3).toString('hex')}`;
    await test.step('an e-mail to the mailbox opens a ticket of the product', async () => {
      await receiveAndOpen(page, mailbox, subject);
      await expect(detail(page).locator('[data-part="unverified-sender"]')).toBeVisible(); // no Authentication-Results of Google: not verified
    });

    await test.step('the reply leaves from the mailbox, in the customer\'s language, without the number in the subject nor a subaddress', async () => {
      await detail(page).locator('[data-part="open-reply"]').click();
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
      await detail(page).locator('[data-part="open-reply"]').click();
      await expect(composer(page)).toBeDisabled();
      await expect(detail(page).locator('[data-part="send-reply"]')).toBeDisabled();
      await detail(page).locator('[data-part="close-composer"]').click();
      await detail(page).locator('[data-part="open-note"]').click();
      await expect(detail(page).getByRole('textbox', { name: message('tickets.note.heading') })).toBeEnabled();
    });
  });

  // ADR-0061: Gmail's authenticated delivery report of the reply's To is polled like any e-mail; the panel says the reply was not delivered and why, the composer warns
  // that the contact's address bounced (without the address, and without blocking the reply), and the author hears of it in the bell.
  test('shows a bounced reply as not delivered, warns in the composer and tells the author in the bell @critical', async ({ page }) => {
    test.setTimeout(150_000);
    const world = await seedWorkspace();
    const mailbox = `soporte-${randomBytes(4).toString('hex')}@acme.example.com`;
    const subject = `Rebote ${randomBytes(3).toString('hex')}`;
    const reason = message('tickets.delivery.bounce.UNKNOWN_RECIPIENT');
    await signIn(page, world.agent);
    await connectMailbox(page, mailbox);
    await receiveAndOpen(page, mailbox, subject);
    const ticketUrl = page.url();
    const ticketNumber = (await detail(page).locator('[data-part="number"]').first().textContent()) ?? '';

    await test.step('the reply leaves from the mailbox', async () => {
      await detail(page).locator('[data-part="open-reply"]').click();
      await composer(page).fill('Sale mañana');
      await detail(page).getByRole('button', { name: message('tickets.replyComposer.submit') }).click();
      await expect(detail(page).locator('[data-part="delivery"]').first()).toHaveAttribute('data-status', 'SENT', { timeout: 45_000 });
    });

    await test.step('Gmail reports that it bounced: the reply reads «No entregado» with the reason, and can be resent', async () => {
      const [sent] = await sentBy(mailbox);
      const messageId = /^Message-ID: (<[^>]+>)/im.exec(sent?.raw ?? '')?.[1] ?? '';
      expect(messageId).not.toBe('');
      await deliver(mailbox, [
        'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>', `To: ${mailbox}`, 'Subject: Delivery Status Notification (Failure)', 'Auto-Submitted: auto-replied', `Message-ID: <dsn-${randomBytes(6).toString('hex')}@mx.google.com>`,
        'Authentication-Results: mx.google.com; dkim=pass header.i=@googlemail.com header.s=20230601', 'Content-Type: multipart/report; boundary="b1"; report-type=delivery-status', '',
        '--b1', 'Content-Type: text/plain', '', 'Address not found', '--b1', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; googlemail.com', '',
        'Final-Recipient: rfc822; jane@example.org', 'Action: failed', 'Status: 5.1.1', '', '--b1', 'Content-Type: text/rfc822-headers', '', `Message-ID: ${messageId}`, 'To: jane@example.org', '', '--b1--', '',
      ].join('\r\n'));
      const delivery = detail(page).locator('[data-part="delivery"]').first();
      await expect(async () => {
        await page.goto(ticketUrl);
        await expect(delivery).toHaveAttribute('data-bounced', 'true', { timeout: 2_000 });
      }).toPass({ timeout: 60_000 });
      await expect(delivery).toContainText(`${message('tickets.delivery.BOUNCED')}: ${reason}`);
      await expect(delivery.locator('[data-part="resend"]')).toBeVisible();
    });

    await test.step('the ticket and the composer warn that the address bounced, without the address, and sending stays enabled', async () => {
      await expect(async () => {
        await page.goto(ticketUrl);
        await detail(page).locator('[data-part="open-reply"]').click();
        await expect(detail(page).locator('[data-part="reply-composer"] [data-part="address-bounced"]')).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      const warnings = detail(page).locator('[data-part="address-bounced"]');
      await expect(warnings).toHaveCount(2);
      await expect(warnings.first()).toContainText(reason);
      await expect(detail(page)).not.toContainText('jane@example.org');
      await composer(page).fill('¿Tienes otra dirección?');
      await expect(detail(page).locator('[data-part="send-reply"]')).toBeEnabled();
    });

    await test.step('the author hears of it in the bell, with the reason and never the address', async () => {
      // The notice comes from its own consumer of the bounce event, so it is not ordered with the contact flag the previous step waited for.
      const notice = page.locator('[data-part="notification"]').filter({ hasText: ticketNumber });
      await expect(async () => {
        await page.goto(ticketUrl);
        await page.locator('[data-part="bell"]').click();
        await expect(notice.locator('[data-part="notification-text"]')).toHaveText(message('shell.notifications.bouncedWith', { number: ticketNumber, reason }), { timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await expect(page.locator('[data-part="menu-panel"]')).not.toContainText('jane@example.org');
    });
  });
});
