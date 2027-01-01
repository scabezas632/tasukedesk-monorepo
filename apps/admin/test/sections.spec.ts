import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { platformAdminClient } from './support/admin-api';
import { platformSection, productSection, sectionNav } from './support/rail';
import { seedWorkspace, signIn } from './support/seed';

/**
 * The navigation by sections (DESIGN.md, Sections and sub-navigation, 2026-11-05): one rail entry per section, and on the section's page a sub-navigation of its pages, a row above
 * the title and a select above it on a phone. The old addresses of the team and personal quick replies open the one quick replies page on their scope.
 */
test.describe('the sections of the panel', () => {
  test('a rail entry opens its section, whose sub-navigation moves between its pages @smoke', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    const tickets = productSection(page).getByRole('link', { name: message('shell.product.sections.tickets'), exact: true });

    await tickets.click();
    await expect(page).toHaveURL(/\/product\/statuses$/);
    await expect(tickets).toHaveAttribute('aria-current', 'page');
    await expect(sectionNav(page)).toHaveAccessibleName(message('shell.product.sections.tickets'));
    await expect(sectionNav(page).getByRole('link')).toHaveText(['statuses', 'workflow', 'topics', 'form', 'tags', 'sla', 'automations'].map((entry) => message(`shell.product.${entry}`)));
    await expect(sectionNav(page).getByRole('link', { name: message('shell.product.statuses') })).toHaveAttribute('aria-current', 'page');

    await sectionNav(page).getByRole('link', { name: message('shell.product.topics') }).click();
    await expect(page).toHaveURL(/\/product\/topics$/);
    await expect(page.getByRole('heading', { level: 1, name: message('config.topics.title') })).toBeVisible();
    await expect(sectionNav(page).getByRole('link', { name: message('shell.product.topics') })).toHaveAttribute('aria-current', 'page');
    await expect(tickets).toHaveAttribute('aria-current', 'page'); // the section stays current while the agent moves inside it
    await expect(page.locator('[data-part="section-name"]')).toHaveText(message('shell.product.sections.tickets'));
    await expect(page.locator('[data-part="context"]')).toHaveCount(0);
  });

  // ADR-0107 §22: «Apariencia del widget» joins «Productos», which gets its first sub-navigation.
  test('the organization\'s Productos section moves between its products and the widget appearance they inherit', async ({ page }) => {
    const world = await seedWorkspace();
    await (await platformAdminClient()).agentsMarkPlatformAdmin(world.agent.id);
    await signIn(page, world.agent);
    const products = platformSection(page).getByRole('link', { name: message('shell.platform.products'), exact: true });

    await products.click();
    await expect(page).toHaveURL(/\/platform\/products$/);
    await expect(sectionNav(page).getByRole('link')).toHaveText([
      message('shell.platform.products'),
      message('shell.platform.productGroups'),
      message('shell.platform.widgetAppearance'),
      message('shell.platform.organizationFields'),
    ]);
    await sectionNav(page).getByRole('link', { name: message('shell.platform.widgetAppearance') }).click();
    await expect(page).toHaveURL(/\/platform\/widget-appearance$/);
    await expect(page.getByRole('heading', { level: 1, name: message('config.orgWidget.title') })).toBeVisible();
    await expect(sectionNav(page).getByRole('link', { name: message('shell.platform.widgetAppearance') })).toHaveAttribute('aria-current', 'page');
    await expect(products).toHaveAttribute('aria-current', 'page');
  });

  test('a section with one page has no sub-navigation', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await productSection(page).getByRole('link', { name: message('shell.product.teams'), exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: message('config.teams.title') })).toBeVisible();
    await expect(sectionNav(page)).toHaveCount(0);
    await expect(page.locator('[data-part="section-select"]')).toHaveCount(0);
  });

  test('on a phone the sub-navigation is a select above the content that goes to the page picked', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/product/statuses');
    await expect(sectionNav(page)).toBeHidden();
    const select = page.locator('[data-part="section-select"]').getByLabel(message('shell.product.sections.tickets'));
    const optionOf = (key: string): string => `${message('shell.product.sections.tickets')}: ${message(key)}`;
    await expect(select).toBeVisible();
    await expect(select).toHaveValue('/product/statuses');
    const selectBox = await select.boundingBox();
    const titleBox = await page.getByRole('heading', { level: 1 }).boundingBox();
    expect(selectBox!.y).toBeLessThan(titleBox!.y);
    await select.selectOption({ label: optionOf('shell.product.workflow') });
    await expect(page).toHaveURL(/\/product\/workflow$/);
    await expect(page.getByRole('heading', { level: 1, name: message('config.workflow.title') })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('the old addresses of the team and personal quick replies open the quick replies page on their scope', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    const scopes = page.locator('[data-part="quick-replies-scope"]');
    for (const [path, scope] of [['/product/team-quick-replies', 'team'], ['/product/my-quick-replies', 'mine']] as const) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`/product/quick-replies\\?scope=${scope}$`));
      await expect(page.getByRole('heading', { level: 1, name: message('config.quickReplies.page.title') })).toBeVisible();
      await expect(scopes.getByRole('tab', { name: message(`config.quickReplies.page.scopes.${scope}`) })).toHaveAttribute('aria-selected', 'true');
    }
    await scopes.getByRole('tab', { name: message('config.quickReplies.page.scopes.product') }).click();
    await expect(page).toHaveURL(/\/product\/quick-replies\?scope=product$/);
  });

  test('the old address of «Tiempo en estado» opens the dashboards, where its figures are now', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/time-in-status');
    await expect(page).toHaveURL(/\/product\/dashboards$/);
    await expect(page.getByRole('heading', { level: 1, name: message('analytics.dashboards.title') })).toBeVisible();
  });
});
