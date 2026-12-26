import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { publisherOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agent as administrator } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0173 §1, §3, §9: Tasuke Shirase beside Desk and Dojo: who opens it, and its components. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const title = (page: Page) => page.getByRole('heading', { level: 1, name: message('shirase.components.title') });
const menu = (page: Page) => page.getByRole('navigation', { name: message('shell.nav.label') });
const productInUse = (page: Page) => page.locator('[data-part="switcher-name"]');
const brand = (page: Page, application: 'desk' | 'shirase') =>
  page.getByRole('button', { name: message('shell.applications.switch', { application: message(`shell.applications.${application}`) }), exact: true });
const change = async (page: Page, from: 'desk' | 'shirase', to: 'desk' | 'shirase') => {
  await brand(page, from).click();
  await page.getByRole('navigation', { name: message('shell.applications.label') }).locator(`[data-part="application-${to}"]`).click();
};

test('who is only a Publicador lands in Shirase, reads its components and is taken back from every other address @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const ticket = await world.openTicket({ body: 'No puedo entrar', subject: `Secreto ${world.prefix}` });
  await signIn(page, await publisherOf(world, 'Marta'), /\/shirase\/components$/);

  await expect(title(page)).toBeVisible();
  await expect(menu(page).getByRole('link')).toHaveText([message('shirase.nav.components')]);
  await expect(productInUse(page), 'nothing takes the place of the product').toHaveCount(0);
  await expect(page.locator('[data-part="applications"]')).toHaveCount(0);
  await expect(page.locator('[data-part="read-only"]')).toHaveText(message('shirase.components.readOnly'));
  await expect(page.locator('[data-part="new-group"]')).toHaveCount(0);

  for (const address of ['/inbox', `/inbox/${ticket.id}`, '/dojo', '/product/topics', '/platform/agents', '/shirase']) {
    await page.goto(address);
    await expect(page).toHaveURL(/\/shirase\/components$/);
    await expect(title(page)).toBeVisible();
    await expect(page.getByText(`Secreto ${world.prefix}`)).toHaveCount(0);
  }
});

test('who works in Desk goes to Shirase and comes back to the same product @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
  await change(page, 'desk', 'shirase');
  await expect(title(page)).toBeVisible();
  await expect(productInUse(page)).toHaveCount(0);
  const [name, chevron] = await Promise.all([brand(page, 'shirase').locator('.apps__current').boundingBox(), brand(page, 'shirase').locator('.apps__chevron').boundingBox()]);
  const overlap = 4; // the chevron takes back --space-1 of the gap (`.apps__chevron` of ApplicationSwitcher)
  expect(chevron!.x, 'the longest name leaves the chevron its room').toBeGreaterThanOrEqual(name!.x + name!.width - overlap);
  await brand(page, 'shirase').click();
  await expect(page.getByRole('navigation', { name: message('shell.applications.label') })).toContainText(message('shell.applications.stays', { product: `Producto ${world.prefix}` }));
  await page.locator('[data-part="application-desk"]').click();
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
});

test('the administrator of the organization makes a group with a component, says who sees it, and makes somebody Publicador @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const [first, second] = await Promise.all([seedWorkspace(), seedWorkspace()]);
  // Two widgets at least, so that who sees a group is asked.
  for (const world of [first, second]) {
    const host = `${world.prefix.toLowerCase()}.test`;
    await world.asAgent.productsConfigureIdentity(world.productId, { issuer: `https://shirase-${host}`, jwksUri: `https://keys-${host}/jwks.json`, algorithms: ['RS256'] });
  }
  const system = `Sistema ${first.prefix}`;
  const widget = message('shirase.components.widget', { name: `Producto ${first.prefix}` });
  await signIn(page, administrator);
  await page.goto('/shirase/components');

  await test.step('a group asks who finds out before it is saved', async () => {
    await page.locator('[data-part="new-group"]').first().click();
    const dialog = page.getByRole('dialog', { name: message('shirase.components.group.newTitle') });
    await dialog.getByLabel(message('config.name.label')).fill(system);
    await dialog.getByRole('button', { name: message('shirase.components.group.create') }).click();
    await expect(dialog.locator('[data-part="audience-error"]')).toHaveText(message('shirase.components.audience.choose'));
    await dialog.getByRole('radio', { name: message('shirase.components.audience.some') }).check();
    await dialog.getByRole('checkbox', { name: new RegExp(`^${widget}\\b`) }).check();
    await picture(page, 'shirase-group-dialog');
    await dialog.getByRole('button', { name: message('shirase.components.group.create') }).click();
    await expect(dialog).toHaveCount(0);
  });

  const card = page.locator('[data-part="group"]').filter({ hasText: system });
  await expect(card.locator('[data-part="seen-in"]')).toContainText(widget);

  await test.step('a component inside it is seen where the group is', async () => {
    await card.locator('[data-part="add-component"]').click();
    const dialog = page.getByRole('dialog', { name: message('shirase.components.component.newTitle') });
    await dialog.getByLabel(message('config.name.label')).fill('Ingreso');
    await expect(dialog.locator('[data-part="audience-sentence"]')).toHaveText(message('shirase.components.component.seenWithGroup'));
    await dialog.getByRole('button', { name: message('shirase.components.component.create') }).click();
    await expect(card.locator('[data-part="component-name"]')).toHaveText('Ingreso');
    await page.reload();
    await expect(card.locator('[data-part="component-name"]')).toHaveText('Ingreso');
    await picture(page, 'shirase-components');
  });

  await test.step('the role Publicador is given and removed in «Personas», without a product', async () => {
    const admin = await platformAdminClient();
    const name = `Olga ${first.prefix}`;
    const { id } = await admin.agentsRegister({ displayName: name });
    await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject: `e2e-shirase-olga-${first.prefix.toLowerCase()}` }); // a role is the action in sight of who can sign in
    await page.goto('/platform/agents');
    const row = page.getByRole('row').filter({ hasText: name });
    await row.getByRole('button', { name: message('platform.agents.grantRoleOf', { name }) }).click();
    const grant = page.getByRole('dialog', { name: message('platform.agents.grantTitle', { name }) });
    await grant.getByRole('radio', { name: new RegExp(`^${message('shell.applications.shirase')}\\b`) }).check();
    await expect(grant.locator('[data-part="publisher-note"]')).toContainText(message('platform.agents.publisherNote'));
    await expect(grant.getByLabel(message('platform.agents.productLabel'))).toHaveCount(0);
    await picture(page, 'personas-publisher-dialog');
    await grant.getByRole('button', { name: message('platform.agents.grantSubmit') }).click();
    await expect(row.locator('[data-part="application"]')).toHaveText([message('shell.applications.shirase')]);
    await expect(row.locator('[data-part="role"]')).toHaveText([message('platform.roles.PUBLISHER')]);
    await row.getByRole('button', { name: message('platform.agents.revokePublisherOf', { name, role: message('platform.roles.PUBLISHER') }) }).click();
    await page.getByRole('dialog').getByRole('button', { name: message('platform.agents.revokeSubmit') }).click();
    await expect(row.locator('[data-part="role"]')).toHaveCount(0);
  });
});
