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

  // ADR-0195 §1. The installation of these tests has no antivirus, so the page is told that it could not look into the file; the rest is the real API.
  test('asks before it downloads a file the antivirus could not check', async ({ page }) => {
    const world = await seedWorkspace();
    const { number } = await world.openTicket({ body: 'No puedo ver la factura' });
    await page.route(/\/api\/tickets\/[0-9a-f-]{36}$/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replaceAll('"scanStatus":"NOT_SCANNED"', '"scanStatus":"UNSCANNABLE"') });
    });
    await signIn(page, world.agent);
    await page.goto('/inbox');
    await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();
    await detail(page).locator('[data-part="open-reply"]').click();
    await replyComposer(page).locator('[data-part="attachment-input"]').setInputFiles({ name: 'captura.png', mimeType: 'image/png', buffer: PIXEL });
    await expect(replyComposer(page).locator('[data-part="attachment-item"]')).toHaveAttribute('data-state', 'ready');
    await detail(page).getByRole('textbox', { name: message('tickets.replyComposer.heading') }).fill('Te adjunto la captura de la factura');
    await detail(page).getByRole('button', { name: message('tickets.replyComposer.submit') }).click();

    const file = replies(page).filter({ hasText: 'Te adjunto la captura' }).getByRole('button', { name: 'captura.png' });
    const question = page.getByRole('dialog', { name: message('tickets.attachments.unscannableDownload.title') });
    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    await file.click();
    await expect(question).toContainText('captura.png');
    await question.getByRole('button', { name: message('common.cancel') }).click();
    await expect(question).toBeHidden();
    expect(downloads).toEqual([]);

    await file.click();
    const [download] = await Promise.all([page.waitForEvent('download'), question.getByRole('button', { name: message('tickets.attachments.unscannableDownload.go') }).click()]);
    expect(download.suggestedFilename()).toBe('captura.png');
    await expect(question).toBeHidden();
  });
});
