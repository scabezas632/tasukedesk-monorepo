import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/** The smallest PNG: its signature and an IHDR chunk, enough for the type the API sniffs. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201fe0b2f6a0000000049454e44ae426082', 'hex');
const toast = (page: Page, key: string): Locator => page.getByRole('status').filter({ hasText: message(key) });
const replyRow = (page: Page, title: string): Locator => page.locator('[data-part="quick-reply"]').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const action = (page: Page, key: string, title: string): Locator => page.getByRole('button', { name: message(`config.quickReplies.${key}`, { title }), exact: true });

/**
 * The quick replies of a product (ADR-0078 §8, §9), on the real API: its administrator creates one with a field and a shortcut, sees the preview with sample values, changes
 * it, reads its history, archives it (an active product reply cannot be deleted) and deletes it for good after a question.
 */
test.describe('the quick replies of a product', () => {
  test('the administrator creates, edits, archives and deletes a product quick reply @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/quick-replies');
    await expect(page.getByRole('heading', { name: message('config.quickReplies.product.title'), level: 1 })).toBeVisible();
    await expect(page.getByText(message('config.quickReplies.empty.title'))).toBeVisible();

    await test.step('creates «Reembolso» with a field, a shortcut and a topic, and sees it previewed', async () => {
      await page.getByRole('button', { name: message('config.quickReplies.add') }).click();
      await expect(page.getByRole('heading', { name: message('config.quickReplies.newTitle') })).toBeFocused();
      await page.getByLabel(message('config.quickReplies.title'), { exact: true }).fill('Reembolso');
      await page.getByLabel(message('config.quickReplies.shortcut'), { exact: true }).fill('reembolso');
      await page.getByLabel('Facturación', { exact: true }).check();
      await page.getByLabel(message('config.quickReplies.text'), { exact: true }).fill('Hola {{contact.firstName}}, ya pedimos tu reembolso.');
      await expect(page.locator('[data-part="quick-reply-preview"]')).toContainText(`Hola ${message('config.quickReplies.sample.firstName')}, ya pedimos tu reembolso.`);
      await page.getByRole('button', { name: message('config.quickReplies.create') }).click();
      await expect(toast(page, 'config.quickReplies.toast.created')).toBeVisible();
      await expect(page.locator('[data-part="quick-reply-files"]')).toBeVisible();
      const listed = await world.asAgent.cannedResponsesManaged({ productId: world.productId, scope: 'PRODUCT' });
      expect(listed.items.map((item) => [item.title, item.shortcut, item.topicIds])).toEqual([['Reembolso', 'reembolso', [world.topics.billing]]]);
    });

    await test.step('adds an image, previews it and downloads it through the panel', async () => {
      await page.getByLabel(message('config.quickReplies.files.add'), { exact: true }).setInputFiles({ name: 'captura.png', mimeType: 'image/png', buffer: PNG });
      await expect(toast(page, 'config.quickReplies.toast.fileAdded')).toBeVisible();
      const file = page.locator('[data-part="quick-reply-file"]').filter({ hasText: 'captura.png' });
      const preview = await page.request.get((await file.getByRole('link', { name: message('config.quickReplies.files.previewOf', { name: 'captura.png' }) }).getAttribute('href')) ?? '');
      expect(preview.status()).toBe(200);
      expect(preview.headers()['content-type']).toBe('image/png');
      expect(Buffer.from(await preview.body())).toEqual(PNG);
      const downloading = page.waitForEvent('download');
      await file.getByRole('button', { name: message('config.quickReplies.files.downloadOf', { name: 'captura.png' }) }).click();
      expect((await downloading).suggestedFilename()).toBe('captura.png');
      await page.getByRole('button', { name: message('config.quickReplies.close') }).click();
    });

    await test.step('a field outside the closed set is refused before saving, on the text', async () => {
      await action(page, 'editOf', 'Reembolso').click();
      const text = page.getByLabel(message('config.quickReplies.text'), { exact: true });
      await text.fill('Tu correo es {{contact.email}}');
      await page.getByRole('button', { name: message('config.quickReplies.save') }).click();
      await expect(text).toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('[data-part="quick-reply-text"]')).toContainText(message('config.quickReplies.errors.textUnknown', { fields: 'contact.email' }));
    });

    await test.step('renames it «Reembolso total»', async () => {
      await page.getByLabel(message('config.quickReplies.text'), { exact: true }).fill('Hola {{contact.firstName}}, ya pedimos tu reembolso total.');
      await page.getByLabel(message('config.quickReplies.title'), { exact: true }).fill('Reembolso total');
      await page.getByRole('button', { name: message('config.quickReplies.save') }).click();
      await expect(toast(page, 'config.quickReplies.toast.updated')).toBeVisible();
      await expect(replyRow(page, 'Reembolso total')).toContainText('/reembolso');
    });

    await test.step('its history says it was created and changed, by whom, without its text', async () => {
      await action(page, 'historyOf', 'Reembolso total').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.locator('[data-part="quick-reply-history-entry"]').first()).toHaveAttribute('data-change', 'UPDATED');
      await expect(dialog.locator('[data-part="quick-reply-history-entry"][data-change="CREATED"]')).toContainText(world.agent.displayName);
      await expect(dialog).not.toContainText('reembolso total.');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    });

    await test.step('archives it: it leaves the list, and comes back with «Mostrar archivadas» to be deleted', async () => {
      await expect(action(page, 'removeOf', 'Reembolso total')).toHaveCount(0);
      await action(page, 'archiveOf', 'Reembolso total').click();
      await expect(toast(page, 'config.quickReplies.toast.archived')).toBeVisible();
      await expect(replyRow(page, 'Reembolso total')).toHaveCount(0);
      await page.getByLabel(message('config.quickReplies.showArchived'), { exact: true }).check();
      await expect(replyRow(page, 'Reembolso total')).toContainText(message('config.quickReplies.archivedTag'));
    });

    await test.step('deletes it for good after a question', async () => {
      await action(page, 'removeOf', 'Reembolso total').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(message('config.quickReplies.delete.text'));
      await dialog.getByRole('button', { name: message('config.quickReplies.delete.confirm') }).click();
      await expect(toast(page, 'config.quickReplies.toast.deleted')).toBeVisible();
      await expect(page.getByText(message('config.quickReplies.empty.title'))).toBeVisible();
      expect((await world.asAgent.cannedResponsesManaged({ productId: world.productId, scope: 'PRODUCT', includeArchived: 'true' })).items).toEqual([]);
    });
  });
});
