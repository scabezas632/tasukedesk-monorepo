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
    await expect(page.getByText(message('config.formFields.empty.title'), { exact: true })).toBeVisible();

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
      await topics.getByRole('treeitem', { name: /^Acceso/ }).click();
      await expect(row.locator('[data-part="rule-source"]')).toHaveText(message('config.formFields.ruleSource.DEFAULT'));
      await row.getByRole('radio', { name: message('config.formFields.rules.REQUIRED.name') }).check();
      await expect(row.locator('[data-part="rule-source"]')).toHaveText(message('config.formFields.ruleSource.TOPIC'));
      await expect(topics.getByRole('treeitem', { name: /^Acceso/ }).locator('[data-part="topic-summary"]')).toHaveText(message('config.formFields.topics.summary', { visible: 1, required: 1 }));
    });

    await test.step('the preview asks for it, and the subtopic inherits the rule', async () => {
      const preview = page.locator('[data-part="form-preview"]');
      await expect(preview.getByLabel(message('config.formFields.preview.requiredLabel', { label: 'Obra afectada' }))).toBeVisible();
      await expect(preview.locator('[data-part="preview-blocked"]')).toContainText('«Obra afectada»');
      await preview.getByLabel(message('config.formFields.preview.requiredLabel', { label: 'Obra afectada' })).fill('Las Condes');
      await expect(preview.locator('[data-part="preview-ready"]')).toHaveText(message('config.formFields.preview.ready'));

      await topics.getByRole('treeitem', { name: /^Problema de Login/ }).click();
      await expect(row.locator('[data-part="rule-source"]')).toHaveText(message('config.formFields.ruleSource.INHERITED', { topic: 'Acceso' }));
      await expect(row.getByRole('radio', { name: message('config.formFields.rules.REQUIRED.name') })).toBeChecked();
    });
  });

  // ADR-0118 §2, §5, Q8: a «Selección múltiple» with fixed options decides on another field when it contains an option, in the preview as in the widget.
  test('adds a multiple choice that raises another field when it contains an option', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/form');
    await expect(page.getByRole('heading', { level: 1, name: message('config.formFields.title') })).toBeVisible();
    const add = async (label: string, fill: (dialog: ReturnType<typeof page.getByRole>) => Promise<void>) => {
      await page.getByRole('button', { name: message('config.formFields.add') }).click();
      const dialog = page.getByRole('dialog', { name: message('config.formFields.addTitle') });
      await dialog.getByLabel(message('config.formFields.label'), { exact: true }).fill(label);
      await fill(dialog);
      await dialog.getByRole('button', { name: message('common.add') }).click();
      await expect(dialog).toBeHidden();
    };

    await add('Módulos', async (dialog) => {
      await dialog.getByLabel(message('config.formFields.type'), { exact: true }).selectOption({ label: message('config.formFields.types.MULTI_SELECT.name') });
      for (const option of ['Planos', 'Costos']) {
        await dialog.locator('[data-part="add-option"]').click();
        await dialog.locator('[data-part="option"] input').nth(-2).fill(option);
      }
    });
    // A field is one line: what the customer does with it, its condition and its key are in the details, one click away.
    await page.locator('[data-part="field"][data-key="modulos"] [data-part="field-toggle"]').click();
    await expect(page.locator('[data-part="field"][data-key="modulos"]')).toContainText(message('config.formFields.types.MULTI_SELECT.sentence'));
    await add('Lámina', async (dialog) => {
      await dialog.getByLabel(message('config.formFields.defaultRule'), { exact: true }).selectOption('HIDDEN');
      await dialog.getByLabel(message('config.formFields.condition.use')).check();
      await dialog.getByLabel(message('config.formFields.condition.controller'), { exact: true }).selectOption({ label: 'Módulos' });
      await dialog.getByRole('group', { name: message('config.formFields.condition.valuesContains', { field: 'Módulos' }) }).getByLabel('Planos').check();
    });
    await page.locator('[data-part="field"][data-key="lamina"] [data-part="field-toggle"]').click();
    await expect(page.locator('[data-part="field"][data-key="lamina"] [data-part="field-condition"]')).toHaveText(
      message('config.formFields.condition.summaryContains', { rule: message('config.formFields.rules.REQUIRED.name'), field: 'Módulos', values: 'Planos' }),
    );

    const preview = page.locator('[data-part="form-preview"]');
    const modules = preview.getByRole('group', { name: 'Módulos' });
    await modules.getByLabel('Costos').check();
    await expect(preview.locator('[data-key="lamina"]')).toHaveCount(0);
    await modules.getByLabel('Planos').check();
    await expect(preview.locator('[data-key="lamina"] [data-part="raised"]')).toHaveText(message('config.formFields.preview.raised'));
  });

  // ADR-0118 §7, §8, §9: a list of site options previews with sample options, and a context field is listed apart with the code to send it.
  test('adds a list of site options and a context field', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/form');
    await expect(page.getByRole('heading', { level: 1, name: message('config.formFields.title') })).toBeVisible();

    await test.step('a suggested list of site options', async () => {
      await page.getByRole('button', { name: message('config.formFields.add') }).click();
      const dialog = page.getByRole('dialog', { name: message('config.formFields.addTitle') });
      await dialog.getByLabel(message('config.formFields.label'), { exact: true }).fill('Obra');
      await dialog.getByLabel(message('config.formFields.type'), { exact: true }).selectOption('SELECT');
      await dialog.getByLabel(message('config.formFields.fill'), { exact: true }).selectOption('SUGGESTED');
      await dialog.getByLabel(message('config.formFields.source'), { exact: true }).selectOption('HOST');
      await dialog.getByRole('button', { name: message('common.add') }).click();
      await expect(dialog).toBeHidden();
      await page.locator('[data-part="field"][data-key="obra"] [data-part="field-toggle"]').click();
      await expect(page.locator('[data-part="field"][data-key="obra"]')).toContainText(message('config.formFields.sources.HOST.sentence'));
      const preview = page.locator('[data-part="form-preview"]');
      await expect(preview.getByLabel('Obra', { exact: true })).toHaveValue('sample-1');
      await expect(preview.locator('[data-key="obra"] [data-part="from-site"]')).toHaveText(message('config.formFields.preview.fromSite'));
    });

    await test.step('a context field signed in the token', async () => {
      await page.getByRole('button', { name: message('config.formFields.add') }).click();
      const dialog = page.getByRole('dialog', { name: message('config.formFields.addTitle') });
      await dialog.getByLabel(message('config.formFields.label'), { exact: true }).fill('Plan');
      await dialog.getByLabel(message('config.formFields.fill'), { exact: true }).selectOption('CONTEXT');
      await dialog.getByLabel(message('config.formFields.trust'), { exact: true }).selectOption('TOKEN');
      await dialog.getByRole('button', { name: message('common.add') }).click();
      await expect(dialog).toBeHidden();
      // The form fields are in «Formulario»; the context field is not among them, and is listed in its own tab.
      await expect(page.locator('[data-part="field"][data-key="plan"]')).toHaveCount(0);
      await expect(page.locator('[data-part="field-count"]')).toHaveText(message('config.formFields.count', { active: 2, max: 20 }));
      await page.getByRole('tab', { name: message('config.formFields.tabs.context', { count: 1 }) }).click();
      const context = page.locator('[data-part="form-context"]');
      await expect(context.locator('[data-part="context-field"][data-key="plan"]')).toContainText(message('config.formFields.trusts.TOKEN.name'));
      await expect(context.locator('[data-part="example-token"]')).toContainText('"tasuke_context"');
      await expect(context.locator('[data-part="example-host"]')).toContainText('"obra"');
    });
  });
});
