import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agent as administrator } from './support/ports';
import { platformSection, productSection, sectionNav } from './support/rail';
import { openRowMenu } from './support/row-actions';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §8, §9: Tasuke Dojo beside Desk, and who sees which. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const switcher = (page: Page) => page.getByRole('navigation', { name: message('shell.applications.label') });
const brand = (page: Page, application: 'desk' | 'dojo') => page.getByRole('button', { name: message('shell.applications.switch', { application: message(`shell.applications.${application}`) }), exact: true });
/** A picture of the screen as it is, menu open included: `picture` resizes, which closes it. */
const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SCREENSHOTS === '1') await page.screenshot({ path: fileURLToPath(new URL(`../.impeccable/review/${name}.png`, import.meta.url)), animations: 'disabled' });
};
const change = async (page: Page, from: 'desk' | 'dojo', to: 'desk' | 'dojo') => {
  await brand(page, from).click();
  await switcher(page).locator(`[data-part="application-${to}"]`).click();
};
const menu = (page: Page) => page.getByRole('navigation', { name: message('shell.nav.label') });
const productInUse = (page: Page) => page.locator('[data-part="switcher-name"]');
const articles = (page: Page) => page.getByRole('heading', { level: 1, name: message('dojo.articles.title') });

test('who only has Dojo lands there, sees nothing of Desk and is taken back from its addresses @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const ticket = await world.openTicket({ body: 'No puedo entrar', subject: `Secreto ${world.prefix}` });
  await signIn(page, await dojoPersonOf(world, 'Marta', 'AUTHOR'), /\/dojo$/);

  await expect(articles(page)).toBeVisible();
  await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
  await expect(menu(page).getByRole('link')).toHaveText([message('shell.dojo.articles')]);
  await expect(page.locator('[data-part="applications"]')).toHaveCount(0);
  await picture(page, 'dojo-writer');

  for (const address of ['/inbox', `/inbox/${ticket.id}`, '/contacts', '/product/topics', '/platform/agents']) {
    await page.goto(address);
    await expect(page).toHaveURL(/\/dojo$/);
    await expect(articles(page)).toBeVisible();
    await expect(page.getByText(`Secreto ${world.prefix}`)).toHaveCount(0);
  }
  await page.goto('/profile');
  await expect(menu(page).getByRole('link')).toHaveText([message('shell.dojo.articles')]);
});

test('who has Desk goes from one application to the other and keeps the product @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const [first, second] = await Promise.all([seedWorkspace(), seedWorkspace()]);
  const admin = await platformAdminClient();
  await admin.agentsGrantRole(first.agent.id, second.productId, { role: 'AGENT' });
  await signIn(page, first.agent);
  for (const world of [first, second]) {
    await page.locator('[data-part="trigger"]').click();
    await page.getByRole('option', { name: `Producto ${world.prefix}` }).click();
    await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
    await brand(page, 'desk').click();
    await expect(switcher(page)).toContainText(message('shell.applications.stays', { product: `Producto ${world.prefix}` }));
    await switcher(page).locator('[data-part="application-dojo"]').click();
    await expect(articles(page)).toBeVisible();
    await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
    await change(page, 'dojo', 'desk');
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
  }
  await picture(page, 'desk-with-switcher');
  await page.goto('/dojo');
  await expect(articles(page)).toBeVisible();
  await picture(page, 'dojo');
});

test('the administrator finds in Dojo the configuration it shares with Desk, and reads it in the application they came from @critical', async ({ page, context }) => {
  test.setTimeout(150_000);
  const [world, written] = await Promise.all([seedWorkspace(), seedWorkspace()]);
  const admin = await platformAdminClient();
  await admin.agentsMarkPlatformAdmin(world.agent.id);
  await admin.agentsGrantKnowledgeRole(world.agent.id, written.productId, { role: 'EDITOR' }); // a product where they have nothing in Desk
  const own = `Producto ${world.prefix}`;
  const choose = async (name: string) => {
    await page.locator('[data-part="trigger"]').click();
    await page.getByRole('option', { name }).click();
  };
  const go = (area: Locator, entry: string) => area.getByRole('link', { name: message(`shell.${entry}`), exact: true }).click();
  const place = page.locator('[data-part="context"]');
  const opened = menu(page).locator('[aria-current="page"]');
  await signIn(page, world.agent);
  await change(page, 'desk', 'dojo');
  await choose(own);
  await expect(menu(page).getByRole('link')).toHaveText(
    [
      'dojo.articles', 'dojo.paths', 'dojo.indicators', 'dojo.settings',
      'product.topics', 'product.brand', 'product.identity',
      'platform.products', 'platform.organizationBrand', 'platform.agents', 'platform.sections.access',
    ].map((entry) => message(`shell.${entry}`)),
  );
  await picture(page, 'dojo-shared-menu');

  await test.step('a page of the organization stays in Dojo, also when it is loaded again or in another tab', async () => {
    await go(platformSection(page), 'platform.agents');
    await expect(page).toHaveURL(/\/platform\/agents$/);
    await expect(opened).toHaveText([message('shell.platform.agents')]);
    await expect(place).toHaveText(message('shell.platform.title'));
    await page.reload();
    await expect(brand(page, 'dojo')).toBeVisible();
    await expect(opened).toHaveText([message('shell.platform.agents')]);
    const tab = await context.newPage();
    await tab.goto('/platform/agents');
    await expect(brand(tab, 'dojo')).toBeVisible();
    await tab.close();
  });

  await test.step('«Acceso» has no API keys, which only serve the tickets', async () => {
    await go(platformSection(page), 'platform.sections.access');
    await expect(sectionNav(page).getByRole('link')).toHaveText([message('shell.platform.identityProviders'), message('shell.platform.personalAccessTokens')]);
    await expect(brand(page, 'dojo')).toBeVisible();
    await picture(page, 'dojo-shared-access');
  });

  await test.step('a product renamed in «Productos» is renamed in Dojo', async () => {
    await go(platformSection(page), 'platform.products');
    await expect(sectionNav(page).getByRole('link')).toHaveText([message('shell.platform.products'), message('shell.platform.productGroups')]);
    await page.getByRole('button', { name: message('platform.products.renameOf', { product: own }), exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(message('platform.products.nameLabel')).fill(`${own} Nuevo`);
    await dialog.getByRole('button', { name: message('platform.products.renameSubmit') }).click();
    await expect(productInUse(page)).toHaveText(`${own} Nuevo`);
    await go(sectionNav(page), 'platform.productGroups');
    await expect(opened).toHaveText([message('shell.platform.products')]);
    await picture(page, 'dojo-shared-groups');
  });

  await test.step('the pages of the product say only which one it is', async () => {
    await go(productSection(page), 'product.topics');
    await expect(page.getByRole('heading', { level: 1, name: message('config.topics.title') })).toBeVisible();
    await expect(place).toHaveText(`${own} Nuevo`);
    await expect(page.locator('[data-part="name"]').filter({ hasText: 'Facturación' })).toBeVisible();
    await picture(page, 'dojo-shared-topics');
    await page.goto('/dojo/settings/certificate');
    await page.getByRole('link', { name: message('dojo.certificateDesign.logo.change') }).click();
    await expect(page).toHaveURL(/\/product\/brand$/);
    await expect(opened).toHaveText([message('shell.product.brand')]);
    await expect(brand(page, 'dojo')).toBeVisible();
    await picture(page, 'dojo-shared-brand');
  });

  await test.step('choosing a product where they only write articles leaves the configuration of the other one', async () => {
    await choose(`Producto ${written.prefix}`);
    await expect(page).toHaveURL(/\/dojo$/);
    await expect(productInUse(page)).toHaveText(`Producto ${written.prefix}`);
    await expect(productSection(page)).toHaveCount(0);
    await expect(platformSection(page).getByRole('link')).toHaveCount(4);
  });

  await test.step('from Desk, the same pages are in the menu of Desk', async () => {
    await change(page, 'dojo', 'desk');
    await expect(page).toHaveURL(/\/inbox$/);
    await go(platformSection(page), 'platform.agents');
    await expect(page).toHaveURL(/\/platform\/agents$/);
    await expect(brand(page, 'desk')).toBeVisible();
    await page.reload();
    await expect(brand(page, 'desk')).toBeVisible();
    await expect(menu(page).getByRole('link', { name: message('shell.queue.inbox') })).toBeVisible();
  });

  await page.goto('/dojo');
  await choose(`${own} Nuevo`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: message('shell.menu') }).click();
  await expect(productSection(page)).toBeVisible();
  await shot(page, 'dojo-shared-drawer');
  await go(platformSection(page), 'platform.sections.access');
  await expect(page.locator('[data-part="section-select"]')).toBeVisible();
  await shot(page, 'dojo-shared-access-phone');
});

test('the brand opens the applications at a desk and in the bar of a phone, fits at 320 px and gives the focus back @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await page.goto('/dojo');
  await expect(articles(page)).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await brand(page, 'dojo').click();
    await expect(switcher(page).getByRole('link')).toHaveCount(3); // Shirase too (ADR-0173 §1)
    await expect(switcher(page)).toBeInViewport({ ratio: 1 });
    // Above the page and out of the rail, which scrolls and is narrower than it.
    const onTop = await switcher(page).evaluate((menu) => {
      const box = menu.getBoundingClientRect();
      return menu.contains(document.elementFromPoint(box.right - 24, box.top + box.height / 2));
    });
    expect(onTop, 'the menu is not clipped by the rail').toBe(true);
    await shot(page, `switcher-desk-${theme}`);
    await page.keyboard.press('Escape');
    await expect(switcher(page)).toHaveCount(0);
    await expect(brand(page, 'dojo')).toBeFocused();
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'switcher-closed-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, 'switcher-closed');

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const bar = page.locator('header');
    await expect(brand(page, 'dojo')).toBeInViewport({ ratio: 1 });
    await expect(bar.locator('[data-part="bell"], .topbar__bell').first()).toBeInViewport({ ratio: 1 });
    await expect(bar.locator(`[title="Producto ${world.prefix}"]`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `no sideways scroll at ${width}`).toBe(0);
    await shot(page, `switcher-bar-${width}`);
    await brand(page, 'dojo').click();
    await expect(switcher(page)).toBeInViewport({ ratio: 1 });
    await shot(page, `switcher-phone-${width}`);
    await page.locator('[data-part="application-ground"]').click({ position: { x: 5, y: 500 } });
    await expect(switcher(page)).toHaveCount(0);
  }
  await page.getByRole('button', { name: message('shell.menu') }).click();
  await expect(menu(page)).toBeVisible();
  await expect(brand(page, 'dojo'), 'the drawer does not repeat the switcher').toHaveCount(1);
  await shot(page, 'switcher-drawer');
});

test('the administrator gives, changes and removes a role of Dojo in «Personas», and the one of Desk stays @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const admin = await platformAdminClient();
  const name = `Olga ${world.prefix}`;
  const { id } = await admin.agentsRegister({ displayName: name });
  await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject: `e2e-olga-${world.prefix.toLowerCase()}` });
  await admin.agentsGrantRole(id, world.productId, { role: 'AGENT' });
  await signIn(page, administrator);
  await page.goto('/platform/agents');
  const row = page.getByRole('row').filter({ hasText: name });
  const product = `Producto ${world.prefix}`;
  await expect(row.locator('[data-part="role"]')).toContainText(message('platform.roles.AGENT'));

  await row.getByRole('button', { name: message('platform.agents.grantRoleOf', { name }) }).click();
  const grant = page.getByRole('dialog', { name: message('platform.agents.grantTitle', { name }) });
  await grant.getByRole('radio', { name: new RegExp(`^${message('shell.applications.dojo')}\\b`) }).check();
  await grant.getByLabel(message('platform.agents.productLabel')).selectOption({ label: product });
  await grant.getByRole('button', { name: message('platform.agents.grantSubmit') }).click();
  // Both applications at once: the role of Desk stays beside the new one of Dojo.
  await expect(row.locator('[data-part="application"]')).toHaveText([message('shell.applications.desk'), message('shell.applications.dojo')]);
  await expect(row.locator('[data-part="role"]')).toContainText([message('platform.roles.AGENT'), message('platform.roles.AUTHOR')]);

  await page.getByLabel(message('platform.agents.application'), { exact: true }).selectOption('dojo');
  await page.getByLabel(message('platform.agents.filter'), { exact: true }).selectOption({ label: product });
  await expect(page.getByRole('row').filter({ hasText: world.agent.displayName })).toContainText(message('platform.roles.PRODUCT_ADMIN'));
  await expect(row).toBeVisible();
  await page.getByRole('searchbox', { name: message('platform.agents.search') }).fill(name.toLowerCase());
  await expect(page.locator('tbody').getByRole('row')).toHaveCount(1);
  expect(page.url(), 'the text of a search never travels in the address').not.toContain('olga');
  await picture(page, 'personas-dojo');

  await row.getByRole('button', { name: message('platform.agents.changeRoleOf', { name, product, role: message('platform.roles.AUTHOR') }) }).click();
  const change = page.getByRole('dialog', { name: message('platform.agents.changeRoleTitle', { name, product }) });
  await change.getByRole('radio', { name: new RegExp(`^${message('platform.roles.EDITOR')}\\b`) }).check();
  await change.getByRole('button', { name: message('platform.agents.changeRoleSubmit') }).click();
  await expect(row.locator('[data-part="role"]').last()).toContainText(message('platform.roles.EDITOR'));

  await row.getByRole('button', { name: message('platform.agents.revokeRoleOf', { name, product, role: message('platform.roles.EDITOR') }) }).click();
  await page.getByRole('dialog').getByRole('button', { name: message('platform.agents.revokeSubmit') }).click();
  await expect(row).toHaveCount(0); // the filter lists who has a role in Dojo in this product
  await page.getByLabel(message('platform.agents.application'), { exact: true }).selectOption('');
  await expect(row.locator('[data-part="role"]')).toContainText([message('platform.roles.AGENT')]);
  await picture(page, 'personas-desk');
});

test('pictures of «Personas» with one role, several products, both applications, a product administrator and who cannot sign in', async ({ page }) => {
  test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
  test.setTimeout(120_000);
  const [world, second] = await Promise.all([seedWorkspace(), seedWorkspace()]);
  const admin = await platformAdminClient();
  const register = async (name: string, signsIn = true): Promise<string> => {
    const { id } = await admin.agentsRegister({ displayName: `${name} ${world.prefix}` });
    if (signsIn) await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject: `e2e-${id}` });
    return id;
  };
  await admin.agentsGrantRole(await register('Ana'), world.productId, { role: 'SUPERVISOR' });
  const bruno = await register('Bruno');
  await admin.agentsGrantRole(bruno, world.productId, { role: 'AGENT' });
  await admin.agentsGrantRole(bruno, second.productId, { role: 'VIEWER' });
  await admin.agentsGrantKnowledgeRole(bruno, world.productId, { role: 'EDITOR' });
  await admin.agentsGrantKnowledgeRole(bruno, second.productId, { role: 'AUTHOR' });
  await admin.agentsGrantRole(await register('Carla'), world.productId, { role: 'PRODUCT_ADMIN' });
  await register('Dora', false);
  await admin.agentsDeactivate(await register('Elena'));
  await signIn(page, administrator);
  await page.goto('/platform/agents');
  await page.getByRole('searchbox', { name: message('platform.agents.search') }).fill(world.prefix);
  await expect(page.locator('tbody').getByRole('row')).toHaveCount(5);
  await picture(page, 'personas-list');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: message('platform.agents.filters'), exact: true }).click();
  await shot(page, 'personas-filters-mobile');
  await page.setViewportSize({ width: 1280, height: 720 });

  const ana = page.getByRole('row').filter({ hasText: `Ana ${world.prefix}` });
  await ana.getByRole('button', { name: message('platform.agents.grantRoleOf', { name: `Ana ${world.prefix}` }) }).click();
  await expect(page.getByRole('dialog').locator('[data-part="role-choice"]')).toBeVisible();
  await picture(page, 'personas-grant');
  await page.keyboard.press('Escape');
  await openRowMenu(ana, message('platform.agents.moreActionsOf', { name: `Ana ${world.prefix}` }));
  await shot(page, 'personas-menu');
});

test('the administrator of the product turns the suggestions of the widget on, names its academy, lets its certificates be public and shows companies their progress, and nobody else has that page @critical', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await page.goto('/dojo');
  await menu(page).getByRole('link', { name: message('shell.dojo.settings') }).click();
  await expect(page).toHaveURL(/\/dojo\/settings$/);
  await expect(menu(page).locator('[aria-current="page"]')).toHaveText([message('shell.dojo.settings')]);
  const card = (part: string) => page.locator(`[data-part="${part}"]`);
  const [suggestions, academy, certificates, companies] = ['article-suggestions', 'academy-settings', 'public-certificates', 'company-progress'].map(card) as [Locator, Locator, Locator, Locator];
  const tag = (part: Locator) => part.locator('[data-part="state-tag"]');
  const actionOf = (part: Locator, action: string, title: string) => part.getByRole('button', { name: message('dojo.settings.actionOf', { action: message(action), title: message(title) }), exact: true });
  const start = card('academy-start');
  const steps = (done: number) => message('dojo.settings.start.progress', { done: String(done), total: '4' });
  // Nothing is set up yet: no article published, nothing on, and this stack has no address for its customers.
  await expect(start).toContainText(steps(0));
  await expect(tag(suggestions)).toHaveText(message('dojo.settings.suggestions.state.off'));
  await picture(page, 'dojo-settings');

  // The step opens the dialog of its part, and nothing is saved until «Guardar».
  await start.getByRole('button', { name: message('dojo.settings.start.suggestions.title') }).click();
  const dialog = page.getByRole('dialog');
  const switchOf = (name: string) => dialog.getByRole('switch', { name: message(name) });
  await expect(switchOf('dojo.settings.suggestions.label')).toBeChecked();
  await expect(tag(suggestions)).toHaveText(message('dojo.settings.suggestions.state.off'));
  await picture(page, 'dojo-settings-dialog-suggestions');
  await dialog.getByRole('button', { name: message('common.save') }).click();
  await expect(page.getByText(message('dojo.settings.suggestions.on'))).toBeVisible();
  await expect(tag(suggestions)).toHaveText(message('dojo.settings.suggestions.state.on'));
  await expect(actionOf(suggestions, 'dojo.settings.configure', 'dojo.settings.suggestions.title')).toBeFocused(); // the step is done
  await expect(start).toContainText(steps(1));

  await actionOf(academy, 'dojo.settings.academy.giveAddress', 'dojo.settings.academy.title').click();
  await dialog.getByLabel(message('dojo.settings.academy.label'), { exact: true }).fill('Academia Obralia');
  const address = dialog.getByLabel(message('dojo.settings.academy.url'), { exact: true });
  await address.fill('https://app.obralia.example/academia');
  await picture(page, 'dojo-settings-dialog-academy');
  await address.press('Enter');
  await expect(page.getByText(message('dojo.settings.academy.saved'))).toBeVisible();
  await expect(tag(academy)).toHaveText(message('dojo.settings.academy.state.on'));
  await expect(academy).toContainText('Academia Obralia');
  await expect(actionOf(academy, 'dojo.settings.academy.change', 'dojo.settings.academy.title')).toBeFocused();

  // Escape drops what was chosen, and the focus goes back to what opened the dialog.
  const turnOn = actionOf(certificates, 'dojo.settings.turnOn', 'dojo.settings.certificates.title');
  await turnOn.press('Enter');
  await expect(switchOf('dojo.settings.certificates.label')).toBeChecked();
  await picture(page, 'dojo-settings-dialog-certificates');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(turnOn).toBeFocused();
  await turnOn.press('Enter');
  await dialog.getByRole('button', { name: message('common.save') }).click();
  await expect(page.getByText(message('dojo.settings.certificates.on'))).toBeVisible();
  await expect(actionOf(certificates, 'dojo.settings.configure', 'dojo.settings.certificates.title')).toBeFocused();

  await actionOf(companies, 'dojo.settings.turnOn', 'dojo.settings.companies.title').click();
  await picture(page, 'dojo-settings-dialog-companies');
  await dialog.getByRole('button', { name: message('common.save') }).click();
  await expect(page.getByText(message('dojo.settings.companies.on'))).toBeVisible();

  await page.reload();
  await expect(tag(suggestions)).toHaveText(message('dojo.settings.suggestions.state.on'));
  await expect(tag(academy)).toHaveText(message('dojo.settings.academy.state.on'));
  await expect(tag(certificates)).toHaveText(message('dojo.settings.certificates.state.on'));
  await expect(tag(companies)).toHaveText(message('dojo.settings.companies.state.on'));
  // With an article published, only the address of the certificates is missing, and nobody gives it from here.
  const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title: 'Bajar una factura', summary: 'Dónde está.', text: 'Abre tu perfil.', topicIds: [world.topics.billing], language: 'es' });
  await world.asAgent.articlesPublish(id, { expectedVersion: version });
  await page.reload();
  await expect(start).toContainText(steps(3));
  await expect(start.getByRole('button')).toHaveCount(0);
  await picture(page, 'dojo-settings-on');

  const other = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'UTC' })).newPage();
  await signIn(other, await dojoPersonOf(world, 'Marta', 'AUTHOR'), /\/dojo$/);
  await expect(menu(other).getByRole('link')).toHaveText([message('shell.dojo.articles')]);
  await other.goto('/dojo/settings');
  await expect(other.getByText(message('config.forbidden.title'))).toBeVisible();
  await expect(other.getByRole('switch')).toHaveCount(0);
});
