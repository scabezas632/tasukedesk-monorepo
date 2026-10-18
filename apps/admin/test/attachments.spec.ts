import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/** A real PNG of one pixel: the API reads the type from the bytes, and the browser draws the preview. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const replies = (page: Page): Locator => detail(page).getByRole('article', { name: message('tickets.message.replyOf', { author: 'Grace Hopper' }) });
const replyComposer = (page: Page): Locator => detail(page).locator('[data-part="reply-composer"]');

/**
 * Attachments through the panel (ADR-0049), on the real API and its GridFS store: an agent of the help desk attaches an image to a reply, sends it, sees it in the
 * thread with its preview, and downloads it through the BFF, which streams it with the headers that keep a file from running in a browser.
 */
test.describe('attachments', () => {
  test('attaches an image to a reply, sees it in the thread and downloads it @critical', async ({ page }) => {
    test.setTimeout(90_000);
    const world = await seedWorkspace();
    const { number } = await world.openTicket({ body: 'No puedo ver la factura' });
    await signIn(page, world.agent);
    await page.goto('/inbox');
    await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();

    await test.step('the file is uploaded as soon as it is chosen', async () => {
      await detail(page).locator('[data-part="open-reply"]').click();
      await replyComposer(page).locator('[data-part="attachment-input"]').setInputFiles({ name: 'captura.png', mimeType: 'image/png', buffer: PIXEL });
      await expect(replyComposer(page).locator('[data-part="attachment-item"]')).toHaveAttribute('data-state', 'ready');
      await expect(replyComposer(page)).toContainText(message('tickets.attachments.notScanned'));
    });

    await test.step('a file the API refuses is said next to it, in the words of its code', async () => {
      await replyComposer(page).locator('[data-part="attachment-input"]').setInputFiles({ name: 'instalar.sh', mimeType: 'text/plain', buffer: Buffer.from('#!/bin/sh\necho hi\n') });
      await expect(replyComposer(page).getByRole('alert')).toHaveText(message('errors.ATTACHMENT_TYPE_NOT_ALLOWED'));
      await replyComposer(page).getByRole('button', { name: message('tickets.attachments.remove', { name: 'instalar.sh' }) }).click();
    });

    await test.step('the reply leaves with its image, which the thread shows with a preview', async () => {
      await detail(page).getByRole('textbox', { name: message('tickets.replyComposer.heading') }).fill('Te adjunto la captura de la factura');
      await detail(page).getByRole('button', { name: message('tickets.replyComposer.submit') }).click();
      const reply = replies(page).filter({ hasText: 'Te adjunto la captura' });
      await expect(reply.locator('[data-part="attachment-download"]')).toHaveText('captura.png');
      await expect(reply.locator('[data-part="attachment-thumbnail"]')).toHaveJSProperty('naturalWidth', 1);
      await expect(replyComposer(page)).toBeHidden(); // a sent reply closes its composer
      await expect(replyComposer(page).locator('[data-part="attachment-item"]')).toHaveCount(0); // and empties it, files included
    });

    await test.step('the download comes through the BFF, as a file that cannot run', async () => {
      const link = replies(page).filter({ hasText: 'Te adjunto la captura' }).locator('[data-part="attachment-download"]');
      const href = await link.getAttribute('href');
      expect(href).toMatch(/^\/api\/tickets\/[0-9a-f-]{36}\/attachments\/[0-9a-f-]{36}$/);
      const response = await page.request.get(href as string);
      expect(response.status()).toBe(200);
      expect(response.headers()).toMatchObject({
        'content-type': 'application/octet-stream',
        'x-content-type-options': 'nosniff',
        'content-security-policy': 'sandbox',
        'cache-control': 'private, no-store',
      });
      expect(response.headers()['content-disposition']).toContain(`filename*=UTF-8''captura.png`);
      expect(Buffer.from(await response.body()).equals(PIXEL)).toBe(true);
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
      expect(download.suggestedFilename()).toBe('captura.png');
    });
  });
});
