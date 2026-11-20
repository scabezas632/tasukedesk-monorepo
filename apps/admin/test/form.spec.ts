import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/**
 * ADR-0118 §9: the «Formulario» page, the critical flow of an administrator: add a field, require it on a topic, see the widget's form for that topic in the preview,
 * and see the subtopic inherit the rule.
 */
test.describe('the form of a product', () => {
  test('adds a field, requires it on a topic and previews the form @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/form');
    await expect(page.getByRole('heading', { level: 1, name: message('config.formFields.title') })).toBeVisible();
    await expect(page.getByText(message('config.formFields.empty.title'))).toBeVisible();

    await test.step('add a field', async () => {
      await page.getByRole('button', { name: message('config.formFields.add') }).click();
      const dialog = page.getByRole('dialog', { name: message('config.formFields.addTitle') });
      await dialog.getByLabel(message('config.formFields.label'), { exact: true }).fill('Obra afectada');
      await expect(dialog.getByLabel(message('config.formFields.key'), { exact: true })).toHaveValue('obraAfectada');
      await dialog.getByRole('button', { name: message('common.add') }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator('[data-part="field"][data-key="obraAfectada"]')).toBeVisible();
      await expect(page.locator('[data-part="field-count"]')).toHaveText(message('config.formFields.count', { active: 1, max: 20 }));
    });

    const topics = page.locator('[data-part="form-topics"]');
    const row = page.locator('[data-part="field"][data-key="obraAfectada"]');
    await test.step('require it on «Acceso»', async () => {
      await topics.getByRole('button', { name: /^Acceso/ }).click();
      await expect(row.locator('[data-part="rule-source"]')).toHaveText(message('config.formFields.ruleSource.DEFAULT'));
      await row.getByRole('radio', { name: message('config.formFields.rules.REQUIRED.name') }).check();
      await expect(row.locator('[data-part="rule-source"]')).toHaveText(message('config.formFields.ruleSource.TOPIC'));
      await expect(topics.getByRole('button', { name: /^Acceso/ }).locator('[data-part="topic-summary"]')).toHaveText(message('config.formFields.topics.summary', { visible: 1, required: 1 }));
    });

    await test.step('the preview asks for it, and the subtopic inherits the rule', async () => {
      const preview = page.locator('[data-part="form-preview"]');
      await expect(preview.getByLabel(message('config.formFields.preview.requiredLabel', { label: 'Obra afectada' }))).toBeVisible();
      await expect(preview.locator('[data-part="preview-blocked"]')).toContainText('«Obra afectada»');
      await preview.getByLabel(message('config.formFields.preview.requiredLabel', { label: 'Obra afectada' })).fill('Las Condes');
      await expect(preview.locator('[data-part="preview-ready"]')).toHaveText(message('config.formFields.preview.ready'));

      await topics.getByRole('button', { name: /^Problema de Login/ }).click();
      await expect(row.locator('[data-part="rule-source"]')).toHaveText(message('config.formFields.ruleSource.INHERITED', { topic: 'Acceso' }));
      await expect(row.getByRole('radio', { name: message('config.formFields.rules.REQUIRED.name') })).toBeChecked();
    });
  });
});
