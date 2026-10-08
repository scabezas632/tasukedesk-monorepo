import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { PublishWorkflowVersionRequest, TasukeClient } from '@tasuke/sdk';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

const dialog = (page: Page): Locator => page.getByRole('dialog');
const tab = (page: Page, name: 'versions' | 'edit' | 'compare'): Locator => page.getByRole('tab', { name: message(`config.workflow.tabs.${name}`) });
const toast = (page: Page, key: string, values: Record<string, string> = {}): Locator => page.getByRole('status').filter({ hasText: message(key, values) });
const publishButton = (page: Page): Locator => page.locator('[data-part="publish"]');

async function openEditor(page: Page): Promise<void> {
  await page.locator('[data-part="product-section"]').getByRole('link', { name: message('shell.product.workflow') }).click();
  await expect(page.getByRole('heading', { level: 1, name: message('config.workflow.title') })).toBeVisible();
  await tab(page, 'edit').click();
  await expect(publishButton(page)).toBeVisible();
}

/** Opens the form of a new step from a status of the editor, with the target already chosen. */
async function addStep(page: Page, from: string, to: string): Promise<Locator> {
  await page.getByRole('button', { name: message('config.workflow.editor.addStepFrom', { status: from }) }).click();
  const form = dialog(page);
  const target = form.getByLabel(message('config.workflow.step.target'));
  await target.selectOption((await target.locator('option', { hasText: new RegExp(`^${to} \\(`) }).getAttribute('value')) ?? '');
  return form;
}

/** The transitions of a version as the publish request wants them, plus one more: what a second administrator would publish. */
async function publishAsOther(admin: TasukeClient, world: Workspace, from: string, to: string): Promise<number> {
  const catalog = await admin.statusesRead(world.productId);
  const id = (name: string): string => catalog.statuses.find((status) => status.name === name)!.id;
  const current = await admin.workflowsRead(world.productId, '1');
  const request: PublishWorkflowVersionRequest = {
    basedOnVersion: current.number,
    transitions: [...current.transitions.map((t) => ({ fromStatusId: t.fromStatusId, toStatusId: t.toStatusId, conditions: t.conditions, validators: t.validators })), { fromStatusId: id(from), toStatusId: id(to) }],
  };
  return (await admin.workflowsPublish(world.productId, request)).number;
}

test.describe('the workflow of a product', () => {
  test('a product administrator adds a step with a team condition and publishes the next version @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openEditor(page);

    await test.step('the steps of the current version are listed by status', async () => {
      await expect(page.locator('[data-part="based-on"]')).toHaveText(message('config.workflow.editor.basedOn', { number: '1' }));
      await expect(page.locator('[data-part="changes"]')).toHaveText('Sin cambios');
    });

    await test.step('adds a step from "Esperando cliente" to "Cerrado" that only the help desk can take', async () => {
      const form = await addStep(page, 'Esperando cliente', 'Cerrado');
      await form.getByLabel(new RegExp(`^Mesa de ayuda`)).check();
      await form.getByRole('button', { name: message('config.workflow.step.submitAdd') }).click();
      await expect(dialog(page)).toBeHidden();
      await expect(page.locator('[data-part="changes"]')).toHaveText('1 cambio sin publicar');
      await expect(page.locator('li[data-status] [data-part="marker"]')).toHaveText(message('config.workflow.editor.added'));
    });

    await test.step('publishes it: the API now has version 2 with that step and its team', async () => {
      await publishButton(page).click();
      await expect(toast(page, 'config.toast.workflowPublished', { number: '2' })).toBeVisible();
      await expect(page.locator('[data-part="based-on"]')).toHaveText(message('config.workflow.editor.basedOn', { number: '2' }));
      const published = await world.asAgent.workflowsRead(world.productId, '2');
      const catalog = await world.asAgent.statusesRead(world.productId);
      const named = (name: string): string => catalog.statuses.find((status) => status.name === name)!.id;
      expect(published.transitions).toHaveLength(12);
      expect(published.transitions).toContainEqual(expect.objectContaining({ fromStatusId: named('Esperando cliente'), toStatusId: named('Cerrado'), conditions: expect.objectContaining({ teamIds: [world.teamId] }) }));
    });

    await test.step('the versions list marks version 1 as replaced, and the comparison shows only the added step as a change', async () => {
      await tab(page, 'versions').click();
      await expect(page.locator('tr[data-version="2"] [data-part="current"]')).toBeVisible();
      await expect(page.locator('tr[data-version="1"] [data-part="replaced"]')).toHaveText('Reemplazada por la versión 2');
      await tab(page, 'compare').click();
      await expect(page.locator('[data-part="summary"]')).toHaveText('1 de 12 pasos distintos');
      await expect(page.locator('tr[data-kind="added"]')).toHaveCount(1);
      await expect(page.locator('tr[data-kind="removed"]')).toHaveCount(0);
    });
  });

  test('another administrator publishes first: the conflict shows both versions on one grid, the rebase keeps both changes and publishing succeeds @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openEditor(page);

    const form = await addStep(page, 'Nuevo', 'Cerrado');
    await form.getByRole('button', { name: message('config.workflow.step.submitAdd') }).click();
    await expect(page.locator('[data-part="changes"]')).toHaveText('1 cambio sin publicar');

    // The second session publishes version 2 first.
    expect(await publishAsOther(world.asAgent, world, 'Esperando cliente', 'Cerrado')).toBe(2);

    await publishButton(page).click();
    const conflict = page.locator('[data-part="conflict"]');
    await expect(conflict).toBeVisible();
    await expect(conflict.getByRole('heading', { level: 2 })).toHaveText(message('config.workflow.conflict.title'));
    await expect(conflict.locator('[data-part="left-label"]')).toHaveText(message('config.workflow.compare.theirs', { number: '2' }));
    await expect(conflict.locator('[data-part="right-label"]')).toHaveText(message('config.workflow.compare.draft'));
    // The same grid: each step in its own row; theirs only on the left, mine only on the right.
    await expect(conflict.locator('tr[data-kind="removed"]')).toHaveCount(1);
    await expect(conflict.locator('tr[data-kind="added"]')).toHaveCount(1);
    await expect(conflict.locator('tr[data-kind="removed"] [data-part="right"]')).toHaveText(message('config.workflow.compare.absent'));
    await expect(conflict.locator('tr[data-kind="added"] [data-part="left"]')).toHaveText(message('config.workflow.compare.absent'));
    expect((await world.asAgent.workflowsList(world.productId)).items.map((v) => v.number)).toEqual([2, 1]); // nothing was published by the conflicting attempt

    await conflict.getByRole('button', { name: message('config.workflow.conflict.rebase', { theirs: '2' }) }).click();
    await expect(conflict).toBeHidden();
    await expect(page.locator('[data-part="based-on"]')).toHaveText(message('config.workflow.editor.basedOn', { number: '2' }));
    await expect(page.locator('[data-part="rebased"]')).toContainText(message('config.workflow.rebased.title', { number: '2' }));
    await expect(page.locator('[data-part="changes"]')).toHaveText('1 cambio sin publicar');

    await publishButton(page).click();
    await expect(toast(page, 'config.toast.workflowPublished', { number: '3' })).toBeVisible();
    const catalog = await world.asAgent.statusesRead(world.productId);
    const named = (name: string): string => catalog.statuses.find((status) => status.name === name)!.id;
    const latest = await world.asAgent.workflowsRead(world.productId, '3');
    expect(latest.transitions).toHaveLength(13);
    expect(latest.transitions).toContainEqual(expect.objectContaining({ fromStatusId: named('Nuevo'), toStatusId: named('Cerrado') }));
    expect(latest.transitions).toContainEqual(expect.objectContaining({ fromStatusId: named('Esperando cliente'), toStatusId: named('Cerrado') }));
  });

  test('a way into Resuelto without the open-escalations check is flagged before publishing, and cannot be published', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openEditor(page);

    const form = await addStep(page, 'Nuevo', 'Resuelto');
    await expect(form.getByLabel(message('config.workflow.step.validator'))).toBeChecked(); // chosen for the administrator
    await form.getByLabel(message('config.workflow.step.validator')).uncheck();
    await form.getByRole('button', { name: message('config.workflow.step.submitAdd') }).click();

    const problems = page.locator('[data-part="problems"]');
    await expect(problems).toBeVisible();
    await expect(problems.locator('[data-issue="SOLVED_NEEDS_VALIDATOR"]')).toHaveText('El paso de Nuevo a Resuelto lleva a un estado Resuelto y debe exigir que no haya derivaciones abiertas.');
    await expect(page.locator('li[data-edge] [data-part="flagged"]')).toHaveText(message('config.workflow.editor.flagged'));
    await expect(publishButton(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(publishButton(page)).toContainText(message('config.workflow.editor.blockedReason'));
    await publishButton(page).click({ force: true });
    expect((await world.asAgent.workflowsList(world.productId)).items.map((v) => v.number)).toEqual([1]);

    await test.step('checking it again clears the problem and allows publishing', async () => {
      await page.getByRole('button', { name: message('config.workflow.editor.editStepOf', { from: 'Nuevo', to: 'Resuelto' }) }).click();
      await dialog(page).getByLabel(message('config.workflow.step.validator')).check();
      await dialog(page).getByRole('button', { name: message('config.workflow.step.submitEdit') }).click();
      await expect(problems).toBeHidden();
      await publishButton(page).click();
      await expect(toast(page, 'config.toast.workflowPublished', { number: '2' })).toBeVisible();
    });
  });

  test('is usable on a phone: the versions, the editor and the comparison reflow and nothing scrolls sideways', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/product/workflow');
    const overflow = (): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

    await expect(page.locator('tr[data-version="1"]')).toBeVisible();
    expect(await overflow(), 'versions').toBeLessThanOrEqual(0);

    await tab(page, 'edit').click();
    await expect(page.getByRole('button', { name: message('config.workflow.editor.addStepFrom', { status: 'Nuevo' }) })).toBeVisible();
    expect(await overflow(), 'editor').toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: message('config.workflow.editor.addStepFrom', { status: 'Nuevo' }) }).click();
    await expect(dialog(page)).toBeVisible();
    expect((await dialog(page).boundingBox())?.width ?? 0).toBeLessThanOrEqual(360);
    await dialog(page).getByRole('button', { name: message('common.cancel') }).click();

    await tab(page, 'compare').click();
    await expect(page.locator('[data-part="summary"]')).toBeVisible();
    expect(await overflow(), 'compare').toBeLessThanOrEqual(0);
  });
});
