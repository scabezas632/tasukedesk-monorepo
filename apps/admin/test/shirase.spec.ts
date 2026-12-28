import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { customerOf } from './support/customer';
import { publisherOf } from './support/dojo';
import { message } from './support/messages';
import { picture, shot } from './support/pictures';
import { agent as administrator } from './support/ports';
import { platformSection, productSection, sectionNav } from './support/rail';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0173 §1, §3, §9: Tasuke Shirase beside Desk and Dojo: who opens it, its components and its bulletins. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const title = (page: Page) => page.getByRole('heading', { level: 1, name: message('shirase.components.title') });
const board = (page: Page) => page.getByRole('heading', { level: 1, name: message('shirase.bulletins.title') });
const menu = (page: Page) => page.getByRole('navigation', { name: message('shell.nav.label') });
const productInUse = (page: Page) => page.locator('[data-part="switcher-name"]');
const brand = (page: Page, application: 'desk' | 'shirase') =>
  page.getByRole('button', { name: message('shell.applications.switch', { application: message(`shell.applications.${application}`) }), exact: true });
const change = async (page: Page, from: 'desk' | 'shirase', to: 'desk' | 'shirase') => {
  await brand(page, from).click();
  await page.getByRole('navigation', { name: message('shell.applications.label') }).locator(`[data-part="application-${to}"]`).click();
};

test('who is only a Publicador lands in Shirase, reads its bulletins and components and is taken back from every other address @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const ticket = await world.openTicket({ body: 'No puedo entrar', subject: `Secreto ${world.prefix}` });
  await signIn(page, await publisherOf(world, 'Marta'), /\/shirase\/bulletins$/);

  await expect(board(page)).toBeVisible();
  await expect(menu(page).getByRole('link')).toHaveText([message('shirase.nav.bulletins'), message('shirase.nav.components'), message('shirase.nav.monitoring'), message('shirase.nav.statusPage')]);
  await expect(productInUse(page), 'nothing takes the place of the product').toHaveCount(0);
  await expect(page.locator('[data-part="applications"]')).toHaveCount(0);
  await page.goto('/shirase/components');
  await expect(title(page)).toBeVisible();
  await expect(page.locator('[data-part="read-only"]')).toHaveText(message('shirase.components.readOnly'));
  await expect(page.locator('[data-part="new-group"]')).toHaveCount(0);

  for (const address of ['/inbox', `/inbox/${ticket.id}`, '/dojo', '/product/topics', '/platform/agents', '/shirase']) {
    await page.goto(address);
    await expect(page).toHaveURL(/\/shirase\/bulletins$/);
    await expect(board(page)).toBeVisible();
    await expect(page.getByText(`Secreto ${world.prefix}`)).toHaveCount(0);
  }
});

test('who works in Desk goes to Shirase and comes back to the same product @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await expect(productInUse(page)).toHaveText(`Producto ${world.prefix}`);
  await change(page, 'desk', 'shirase');
  await expect(board(page)).toBeVisible();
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

test('the administrator finds in Shirase the configuration of the organization that it uses, and reads it there @critical', async ({ page, context }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  await (await platformAdminClient()).agentsMarkPlatformAdmin(world.agent.id);
  const go = (area: Locator, entry: string) => area.getByRole('link', { name: message(`shell.${entry}`), exact: true }).click();
  const opened = menu(page).locator('[aria-current="page"]');
  await signIn(page, world.agent);
  await change(page, 'desk', 'shirase');
  await expect(platformSection(page).getByRole('link')).toHaveText(['products', 'organizationBrand', 'agents', 'sections.access'].map((entry) => message(`shell.platform.${entry}`)));
  await expect(productSection(page), 'it has no product').toHaveCount(0);
  await picture(page, 'shirase-shared-menu');

  await test.step('a page of the organization stays in Shirase, also when it is loaded again or in another tab', async () => {
    await go(platformSection(page), 'platform.agents');
    await expect(page).toHaveURL(/\/platform\/agents$/);
    await expect(page.locator('[data-part="context"]')).toHaveText(message('shell.platform.title'));
    await page.reload();
    await expect(brand(page, 'shirase')).toBeVisible();
    await expect(opened).toHaveText([message('shell.platform.agents')]);
    const tab = await context.newPage();
    await tab.goto('/platform/agents');
    await expect(brand(tab, 'shirase')).toBeVisible();
    await tab.close();
  });

  await test.step('the brand that the status page leads to has beside it how that page looks', async () => {
    await page.goto('/shirase/status-page');
    await page.locator('[data-part="brand"]').click();
    await expect(page).toHaveURL(/\/platform\/brand$/);
    await expect(sectionNav(page).getByRole('link')).toHaveText([message('shell.platform.organizationBrand'), message('shell.platform.organizationPublicPages')]);
    await go(sectionNav(page), 'platform.organizationPublicPages');
    await expect(page.getByRole('heading', { level: 1, name: message('config.orgPublicPages.title') })).toBeVisible();
    await expect(opened).toHaveText([message('shell.platform.organizationBrand')]);
    await expect(brand(page, 'shirase')).toBeVisible();
    await picture(page, 'shirase-shared-public-pages');
  });

  await test.step('«Acceso» has no API keys, which only serve the tickets', async () => {
    await go(platformSection(page), 'platform.sections.access');
    await expect(sectionNav(page).getByRole('link')).toHaveText([message('shell.platform.identityProviders'), message('shell.platform.personalAccessTokens')]);
  });

  await test.step('from Desk, the same pages are in the menu of Desk', async () => {
    await change(page, 'shirase', 'desk');
    await expect(page).toHaveURL(/\/inbox$/);
    await go(platformSection(page), 'platform.agents');
    await expect(brand(page, 'desk')).toBeVisible();
  });

  await page.goto('/shirase/bulletins');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: message('shell.menu') }).click();
  await expect(platformSection(page)).toBeVisible();
  await shot(page, 'shirase-shared-drawer');
  await go(platformSection(page), 'platform.organizationBrand');
  await expect(page.locator('[data-part="section-select"]')).toBeVisible();
  await shot(page, 'shirase-shared-brand-phone');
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
    await expect(dialog.locator('[data-part="choice-error"]')).toHaveText(message('shirase.components.audience.choose'));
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

/** A system of its own, seen in the widget of a product of its own, with one component. */
async function systemWithComponent(world: Awaited<ReturnType<typeof seedWorkspace>>): Promise<{ system: string; widget: string }> {
  const host = `${world.prefix.toLowerCase()}.test`;
  await world.asAgent.productsConfigureIdentity(world.productId, { issuer: `https://shirase-${host}`, jwksUri: `https://keys-${host}/jwks.json`, algorithms: ['RS256'] });
  const admin = await platformAdminClient();
  const system = `Sistema ${world.prefix}`;
  const { id: groupId } = await admin.serviceComponentsAddGroup({ name: system, visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: world.productId }] } });
  await admin.serviceComponentsAddComponent({ name: 'Ingreso', groupId });
  return { system, widget: message('shirase.components.widget', { name: `Producto ${world.prefix}` }) };
}

/** An incident of that system that began now, published through the API. */
async function publishedIncident(system: string, title: string): Promise<string> {
  const admin = await platformAdminClient();
  const component = (await admin.serviceComponentsList()).groups.find(({ name }) => name === system)!.components[0]!;
  const incident = { kind: 'INCIDENT' as const, title, text: 'Buscamos la causa.', audience: { kind: 'ALL' as const }, stage: 'INVESTIGATING' as const, startedAt: new Date().toISOString() };
  const draft = await admin.bulletinsCreate({ ...incident, components: [{ componentId: component.id, impact: 'DOWN' }] });
  await admin.bulletinsPublish(draft.id, { expectedVersion: draft.version });
  return draft.id;
}

test('a Publicador publishes an incident, updates it and resolves it @critical', async ({ page }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const { system, widget } = await systemWithComponent(world);
  const title = `No se puede ingresar ${world.prefix}`;
  await signIn(page, await publisherOf(world, 'Paula'), /\/shirase\/bulletins$/);

  await test.step('write it and see who will see it before publishing', async () => {
    await page.locator('[data-part="new-bulletin"]').click();
    await page.locator('[data-part="add-component"]').click();
    await page.getByRole('button', { name: `${system} · Ingreso`, exact: true }).click();
    await page.getByText(message('shirase.bulletins.state.DOWN'), { exact: true }).first().click();
    await page.getByLabel(message('shirase.bulletins.editor.titleLabel'), { exact: true }).fill(title);
    await page.getByLabel(message('shirase.bulletins.editor.message'), { exact: true }).fill('Estamos buscando la causa.');
    await picture(page, 'shirase-editor');
    await page.locator('[data-part="review"]').click();
    await expect(page.locator('[data-part="publish-widget"]').filter({ hasText: widget })).toContainText(message('shirase.bulletins.publish.sees'));
    await picture(page, 'shirase-publish-dialog');
    await page.locator('[data-part="publish"]').click();
    await expect(page.locator('[data-part="composer"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  });

  await test.step('it shows on the list, and takes an update and its resolution', async () => {
    await page.goto('/shirase/bulletins');
    const card = page.locator('[data-part="open-card"]').filter({ hasText: title });
    await expect(card).toContainText(message('shirase.bulletins.state.DOWN'));
    await picture(page, 'shirase-bulletins');
    await card.getByRole('link', { name: message('shirase.bulletins.publishUpdate') }).click();
    const composer = page.locator('[data-part="composer"]');
    const field = composer.getByLabel(message('shirase.bulletins.detail.message'), { exact: true });
    await expect(field).toBeFocused();
    await composer.getByText(message('shirase.bulletins.stage.IDENTIFIED'), { exact: true }).click();
    await field.fill('Encontramos la causa.');
    await composer.locator('[data-part="publish-update"]').click();
    await expect(page.locator('[data-part="update"]')).toHaveCount(2);
    await picture(page, 'shirase-bulletin');
    await composer.getByText(message('shirase.bulletins.stage.RESOLVED'), { exact: true }).click();
    await field.fill('Ya se puede ingresar.');
    await composer.getByRole('button', { name: message('shirase.bulletins.detail.publishLast.INCIDENT') }).click();
    await expect(composer).toHaveCount(0);
    await expect(page.locator('[data-part="update"]')).toHaveCount(3);
    await page.goto('/shirase/bulletins/closed');
    await expect(page.locator('[data-part="closed-item"]').filter({ hasText: title })).toBeVisible();
  });
});

test('a customer says an incident happens to them too: everybody sees how many, and the help desk who @critical', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  const { system } = await systemWithComponent(world);
  const title = `No se puede ingresar ${world.prefix}`;
  const incident = await publishedIncident(system, title);
  await (await customerOf(world, 'Ana Rojas')).customerBulletinsMarkAffected(incident);
  const side = (of: Page) => of.locator('[data-part="side-affected"]');

  await test.step('who publishes knows how many', async () => {
    await signIn(page, await publisherOf(world, 'Paula'), /\/shirase\/bulletins$/);
    const card = page.locator('[data-part="open-card"]').filter({ hasText: title });
    await expect(card.locator('dl')).toContainText(message('shirase.bulletins.affected.label', {}, 1));
    await card.getByRole('link', { name: message('shirase.bulletins.view') }).click();
    await expect(side(page)).toContainText(message('shirase.bulletins.affected.said', { count: 1 }, 1));
    await expect(side(page).getByRole('button')).toHaveCount(0);
  });

  await test.step('the help desk of a product that knows the customer sees who, and goes to them', async () => {
    const desk = await (await browser.newContext()).newPage();
    await signIn(desk, world.agent);
    await desk.goto(`/shirase/bulletins/${incident}`);
    await side(desk).getByRole('button', { name: message('shirase.bulletins.affected.see') }).click();
    await desk.getByRole('dialog').getByRole('link', { name: 'Ana Rojas' }).click();
    await expect(desk).toHaveURL(/\/contacts\/[\w-]+$/);
    await desk.context().close();
  });
});

test('the help desk links the tickets of an incident, from the ticket and from the incident; who only publishes reads how many @critical', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const { system } = await systemWithComponent(world);
  const title = `No se puede ingresar ${world.prefix}`;
  const incident = await publishedIncident(system, title);
  const first = await world.openTicket({ body: 'No me deja entrar', subject: 'No puedo entrar' });
  const second = await world.openTicket({ body: 'A mi equipo tampoco', subject: 'Nadie de mi equipo entra' });
  const asked = await (await customerOf(world, 'Ana Rojas')).ticketsOpen({ body: 'Escribo por este problema.', subject: 'Entrar desde la web', bulletinId: incident });
  const detail = page.getByRole('region', { name: message('tickets.detail.label') });
  const tag = detail.locator('[data-part="ticket-bulletin"]');
  const side = (of: Page) => of.locator('[data-part="linked-tickets"]');
  const linked = (count: number) => message('shirase.bulletins.linked.count', { count }, count);
  const menuOf = async (action: string) => {
    await detail.getByRole('button', { name: message('tickets.actions.more') }).click();
    await page.getByRole('button', { name: message(`shirase.bulletins.choose.${action}`), exact: true }).click();
  };
  await signIn(page, world.agent);

  await test.step('what the customer wrote about the incident was born linked to it', async () => {
    await page.goto(`/inbox/${asked.id}`);
    await expect(tag).toHaveText(title);
  });

  await test.step('another is linked from its menu, and its tag leads to the incident', async () => {
    await page.goto(`/inbox/${first.id}`);
    await expect(detail.locator('[data-part="number"]')).toHaveText(first.number);
    await expect(tag).toHaveCount(0);
    await menuOf('action');
    const choose = page.getByRole('dialog', { name: message('shirase.bulletins.choose.action') });
    await choose.getByRole('radio', { name: new RegExp(title) }).check();
    await choose.getByRole('button', { name: message('shirase.bulletins.choose.submit'), exact: true }).click();
    await expect(choose).toHaveCount(0);
    await expect(tag).toHaveText(title);
    await tag.click();
    await expect(page).toHaveURL(new RegExp(`/shirase/bulletins/${incident}$`));
  });

  await test.step('the incident offers the rest, none ticked', async () => {
    await expect(side(page)).toContainText(linked(2));
    await side(page).locator('[data-part="link-tickets"]').click();
    const link = page.getByRole('dialog', { name: message('shirase.bulletins.linked.dialog.title.INCIDENT') });
    await expect(link.locator('[data-part="candidate"]')).toHaveCount(1);
    const box = link.getByRole('checkbox', { name: new RegExp(second.number) });
    await expect(box).not.toBeChecked();
    await box.check();
    await link.getByRole('button', { name: message('shirase.bulletins.linked.dialog.submitCount', { count: 1 }, 1) }).click();
    await expect(link).toHaveCount(0);
    await expect(side(page)).toContainText(linked(3));
    await expect(side(page).locator('[data-part="linked-ticket"]')).toHaveCount(3);
  });

  await test.step('who only publishes reads how many, never which', async () => {
    const other = await (await browser.newContext()).newPage();
    const tickets: string[] = [];
    other.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/tickets')) tickets.push(request.url());
    });
    await signIn(other, await publisherOf(world, 'Paula'), /\/shirase\/bulletins$/);
    await other.goto(`/shirase/bulletins/${incident}`);
    await expect(side(other)).toContainText(linked(3));
    await expect(side(other).getByRole('button')).toHaveCount(0);
    await expect(other.getByText('Nadie de mi equipo entra')).toHaveCount(0);
    expect(tickets).toEqual([]);
    await other.context().close();
  });

  await test.step('taken away from its menu, the ticket no longer counts', async () => {
    await page.goto(`/inbox/${first.id}`);
    await expect(tag).toHaveText(title);
    await menuOf('unlink');
    await expect(tag).toHaveCount(0);
    await page.goto(`/shirase/bulletins/${incident}`);
    await expect(side(page)).toContainText(linked(2));
  });
});

test('who resolves an incident answers its linked tickets at once, those of their own product, and a ticket of it does the same @critical', async ({ page }) => {
  test.setTimeout(150_000);
  const [world, other] = await Promise.all([seedWorkspace(), seedWorkspace()]);
  const { system } = await systemWithComponent(world);
  const incident = await publishedIncident(system, `No se puede ingresar ${world.prefix}`);
  const long = 'Me saca cada vez que entro y tengo que volver a escribir la clave desde el principio. '.repeat(2).trim();
  const mine = [await world.openTicket({ body: 'No me deja entrar', subject: long }), await world.openTicket({ body: 'A mi equipo tampoco', subject: long })];
  const theirs = await other.openTicket({ body: 'No carga', subject: 'La página no carga' });
  for (const { id } of mine) await world.asAgent.ticketsChangeBulletin(id, { bulletinId: incident });
  await other.asAgent.ticketsChangeBulletin(theirs.id, { bulletinId: incident });
  await (await platformAdminClient()).agentsGrantBulletinPublisher(world.agent.id);
  const product = (of: typeof world, key: string, count: number) => message(`shirase.bulletins.linked.products.${key}`, { name: `Producto ${of.prefix}`, count }, count);
  const replyTo = message('shirase.bulletins.linked.products.reply', { count: 2 }, 2);
  const dialog = page.getByRole('dialog', { name: message('tickets.commonReply.bulletin.title') });
  const recipient = (id: string) => dialog.locator(`[data-recipient="${id}"] input[type="checkbox"]`);
  await signIn(page, world.agent);

  await test.step('its card says how many each product has, and who answers them', async () => {
    await page.goto(`/shirase/bulletins/${incident}`);
    const rows = page.locator('[data-part="linked-tickets"] [data-part="linked-product"]');
    await expect(rows.filter({ hasText: product(world, 'row', 2) }).getByRole('button', { name: replyTo })).toBeVisible();
    await expect(rows.filter({ hasText: product(other, 'row', 1) })).toContainText(product(other, 'team', 1));
  });

  await test.step('resolving it says how many are still open, and answers those of the product', async () => {
    const composer = page.locator('[data-part="composer"]');
    await composer.getByText(message('shirase.bulletins.stage.RESOLVED'), { exact: true }).click();
    await composer.getByLabel(message('shirase.bulletins.detail.message'), { exact: true }).fill('Ya se puede ingresar.');
    await composer.locator('[data-part="publish-update"]').click();
    const step = page.getByRole('dialog', { name: message('shirase.bulletins.closed.title.INCIDENT') });
    await expect(step).toContainText(message('shirase.bulletins.closed.left', { count: 3 }, 3));
    await picture(page, 'shirase-closed-step');
    await step.getByRole('button', { name: replyTo }).click();
    await expect(step).toHaveCount(0);
    for (const { id } of mine) await expect(recipient(id)).toBeChecked();
    await expect(recipient(theirs.id)).toHaveCount(0);
    await dialog.getByRole('textbox', { name: message('tickets.commonReply.body') }).fill('Ya puedes entrar');
    await dialog.getByRole('button', { name: message('tickets.commonReply.submit', { count: 2 }, 2) }).click();
    await expect(dialog.locator('[data-common-reply-ticket]')).toHaveCount(2);
    for (const row of await dialog.locator('[data-common-reply-ticket]').all()) await expect(row).toHaveAttribute('data-outcome', 'SENT', { timeout: 60_000 });
  });

  await test.step('a ticket of it answers the same ones, itself first', async () => {
    await page.goto(`/inbox/${mine[1]!.id}`);
    const detail = page.getByRole('region', { name: message('tickets.detail.label') });
    await expect(detail.getByText('Ya puedes entrar')).toBeVisible();
    await detail.getByRole('button', { name: message('tickets.actions.more') }).click();
    await page.getByRole('button', { name: message('tickets.commonReply.bulletin.title'), exact: true }).click();
    await expect(dialog.locator('[data-recipient]')).toHaveCount(2);
    await expect(dialog.locator('[data-recipient]').first()).toHaveAttribute('data-recipient', mine[1]!.id);
    await page.setViewportSize({ width: 320, height: 800 });
    const cut = await dialog.locator('[data-recipient]').evaluateAll((rows) => rows.filter((row) => row.scrollHeight > row.clientHeight).length);
    expect(cut).toBe(0); // a full list scrolls: no subject is written over the next one
  });
});

test('a Publicador plans a maintenance for one company, starts it and ends it @critical', async ({ page }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const { system, widget } = await systemWithComponent(world);
  const company = `Constructora ${world.prefix}`;
  await (await platformAdminClient()).companiesCreate({ name: company });
  const title = `Mantención ${world.prefix}`;
  const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await signIn(page, await publisherOf(world, 'Paula'), /\/shirase\/bulletins$/);

  await test.step('say when it is and who it is for, and see it before publishing', async () => {
    await page.locator('[data-part="new-bulletin"]').click();
    await page.getByRole('radio', { name: new RegExp(`^${message('shirase.bulletins.editor.kind.MAINTENANCE.name')}\\b`) }).check();
    await page.locator('[data-part="add-component"]').click();
    await page.getByRole('button', { name: `${system} · Ingreso`, exact: true }).click();
    await page.getByLabel(message('shirase.bulletins.editor.titleLabel'), { exact: true }).fill(title);
    await page.getByLabel(message('shirase.bulletins.editor.message'), { exact: true }).fill('Vamos a cambiar el servidor.');
    await page.getByLabel(message('shirase.bulletins.editor.window.day'), { exact: true }).fill(nextWeek);
    await page.getByLabel(message('shirase.bulletins.editor.window.from'), { exact: true }).fill('22:00');
    await page.getByLabel(message('shirase.bulletins.editor.window.to'), { exact: true }).fill('01:30');
    await expect(page.locator('[data-part="window-lasts"]')).toContainText('3 h 30 min');
    await page.getByRole('radio', { name: message('shirase.bulletins.companies.some'), exact: true }).check();
    await expect(page.locator('[data-part="company-list"]')).toBeVisible();
    // The specs of a shard share their companies: a list of many shows only its first ones, and is searched.
    const search = page.getByRole('searchbox', { name: message('shirase.bulletins.editor.companies.search') });
    if (await search.isVisible()) await search.fill(company);
    await page.getByRole('checkbox', { name: company, exact: true }).check();
    await picture(page, 'shirase-maintenance-editor');
    await page.locator('[data-part="review"]').click();
    const dialog = page.getByRole('dialog', { name: message('shirase.bulletins.publish.title.MAINTENANCE') });
    await expect(dialog.locator('[data-part="publish-widget"]').filter({ hasText: widget })).toContainText(message('shirase.bulletins.publish.sees'));
    await expect(dialog.locator('[data-part="publish-companies"]')).toContainText(company);
    await expect(dialog.locator('[data-part="publish-when"]')).toContainText('22:00');
    await dialog.locator('[data-part="publish"]').click();
    await expect(page.locator('[data-part="side-when"]')).toContainText('3 h 30 min');
    await expect(page.locator('[data-part="side-seen"]')).toContainText(company);
  });

  await test.step('it waits in the list until somebody says that it started, and that it ended', async () => {
    await page.goto('/shirase/bulletins');
    const row = page.locator('[data-part="planned-row"]').filter({ hasText: title });
    await expect(row).toContainText(message('shirase.bulletins.stage.SCHEDULED'));
    await row.getByRole('link', { name: message('shirase.bulletins.openIt') }).click();
    const composer = page.locator('[data-part="composer"]');
    const field = composer.getByLabel(message('shirase.bulletins.detail.message'), { exact: true });
    await composer.getByText(message('shirase.bulletins.stage.IN_PROGRESS'), { exact: true }).click();
    await field.fill('Empezamos.');
    await composer.locator('[data-part="publish-update"]').click();
    await expect(page.locator('[data-part="update"]')).toHaveCount(2);
    await page.goto('/shirase/bulletins');
    const card = page.locator('[data-part="open-card"]').filter({ hasText: title });
    await expect(card).toContainText(message('shirase.bulletins.stage.IN_PROGRESS'));
    await card.getByRole('link', { name: message('shirase.bulletins.view') }).click();
    await composer.getByText(message('shirase.bulletins.stage.FINISHED'), { exact: true }).click();
    await field.fill('Terminamos.');
    await composer.getByRole('button', { name: message('shirase.bulletins.detail.publishLast.MAINTENANCE') }).click();
    await expect(composer).toHaveCount(0);
  });
});

test('who only writes drafts saves one and cannot publish it @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  const title = `Lentitud ${world.prefix}`;
  await signIn(page, world.agent);
  await page.goto('/shirase/bulletins/new');
  await page.getByLabel(message('shirase.bulletins.editor.titleLabel'), { exact: true }).fill(title);
  await expect(page.locator('[data-part="review"]')).toHaveCount(0);
  await expect(page.getByText(message('shirase.bulletins.editor.whoPublishes'))).toBeVisible();
  await page.locator('[data-part="save"]').click();
  await expect(page).toHaveURL(/\/shirase\/bulletins\/[0-9a-f-]{36}$/);
  await page.goto('/shirase/bulletins');
  await expect(page.locator('[data-part="draft-row"]').filter({ hasText: title })).toContainText(message('shirase.bulletins.keepWriting'));
});
