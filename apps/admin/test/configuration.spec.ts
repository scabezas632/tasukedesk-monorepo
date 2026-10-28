import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { openProductGroups } from './support/rail';
import { agent } from './support/ports';
import { pressRowAction } from './support/row-actions';
import { seedWorkspace, signIn } from './support/seed';

const dialog = (page: Page): Locator => page.getByRole('dialog');
const productLink = (page: Page, entry: string): Locator => page.locator('[data-part="product-section"]').getByRole('link', { name: message(`shell.product.${entry}`) });
/** Goes to a configuration screen from the rail, opening its group first. */
async function openEntry(page: Page, entry: string): Promise<void> {
  await openProductGroups(page);
  await productLink(page, entry).click();
}
const toast = (page: Page, key: string): Locator => page.getByRole('status').filter({ hasText: message(key) });

/** A second agent with a role in the product, made through the API. */
async function addAgent(productId: string, role: 'AGENT' | 'SUPERVISOR', displayName: string): Promise<{ subject: string; email: string }> {
  const admin = await platformAdminClient();
  const subject = `e2e-${role.toLowerCase()}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const person = { subject, email: `${subject}@example.test` };
  const { id } = await admin.agentsRegister({ displayName, email: person.email });
  await admin.agentsLinkIdentity(id, { provider: agent.provider, subject });
  await admin.agentsGrantRole(id, productId, { role });
  return person;
}

test.describe('the configuration of a product', () => {
  test('a product administrator creates a team, adds a member, adds a topic and renames a status @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await addAgent(world.productId, 'AGENT', 'Barbara Liskov');
    await signIn(page, world.agent);

    await test.step('the Product section is in the rail, with the screens that exist in its three groups', async () => {
      const section = page.locator('[data-part="product-section"]');
      await expect(section.getByRole('button')).toHaveText(['people', 'tickets', 'channels'].map((group) => new RegExp(message(`shell.product.groups.${group}`))));
      await openProductGroups(page);
      await expect(section.getByRole('link')).toHaveText(['teams', 'identity', 'statuses', 'workflow', 'topics', 'sla', 'satisfactionSurvey', 'satisfactionReport', 'replies', 'automations', 'quickReplies', 'teamQuickReplies', 'myQuickReplies', 'mailbox', 'slack'].map((entry) => message(`shell.product.${entry}`)));
    });

    await test.step('creates a team of level 2', async () => {
      await openEntry(page, 'teams');
      await expect(page.getByRole('heading', { name: message('config.teams.title'), level: 1 })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: 'Mesa de ayuda' })).toContainText(message('config.teams.helpDesk'));
      await page.getByRole('button', { name: message('config.teams.add') }).click();
      await dialog(page).getByLabel(message('config.name.label')).fill('Soporte técnico');
      await dialog(page).getByLabel(message('config.teams.create.level')).fill('2');
      await dialog(page).getByRole('button', { name: message('config.teams.create.submit') }).click();
      await expect(toast(page, 'config.toast.teamCreated')).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: 'Soporte técnico' })).toContainText(message('config.teams.level', { level: '2' }));
    });

    await test.step('adds a member to it, chosen by name', async () => {
      const row = page.getByRole('row').filter({ hasText: 'Soporte técnico' });
      await row.getByRole('button', { name: message('config.teams.addMember') }).click();
      await dialog(page).getByLabel(message('config.teams.memberDialog.label')).selectOption({ label: 'Barbara Liskov' });
      await dialog(page).getByRole('button', { name: message('config.teams.memberDialog.submit'), exact: true }).click();
      await expect(toast(page, 'config.toast.memberAdded')).toBeVisible();
      await expect(row).toContainText('Barbara Liskov');
      await expect(page.getByText('@example.test')).toHaveCount(0); // names, never emails
    });

    await test.step('the help desk cannot be made twice: the API says so in words', async () => {
      await page.getByRole('button', { name: message('config.teams.add') }).click();
      await dialog(page).getByLabel(message('config.name.label')).fill('Otra mesa');
      await dialog(page).getByLabel(message('config.teams.create.level')).fill('1');
      await dialog(page).getByRole('button', { name: message('config.teams.create.submit') }).click();
      await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.HELP_DESK_ALREADY_EXISTS'));
      await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
    });

    await test.step('adds a topic', async () => {
      await openEntry(page, 'topics');
      await page.getByRole('button', { name: message('config.topics.add') }).click();
      await dialog(page).getByLabel(message('config.name.label')).fill('Pagos');
      await dialog(page).getByRole('button', { name: message('common.add') }).click();
      await expect(toast(page, 'config.toast.topicAdded')).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: 'Pagos' })).toContainText(message('config.topics.active'));
    });

    await test.step('renames a status, and the inbox filters see the new name', async () => {
      await openEntry(page, 'statuses');
      const row = page.getByRole('row').filter({ has: page.locator('[data-part="name"]', { hasText: /^Nuevo$/ }) });
      await row.getByRole('button', { name: message('config.statuses.more', { status: 'Nuevo' }) }).click();
      await row.getByRole('button', { name: message('config.statuses.rename') }).click();
      await dialog(page).getByLabel(message('config.name.label')).fill('Recién llegado');
      await dialog(page).getByRole('button', { name: message('common.save') }).click();
      await expect(toast(page, 'config.toast.statusRenamed')).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: 'Recién llegado' })).toBeVisible();
    });

    await test.step('the changes are in the API, not only on the screen', async () => {
      await page.reload();
      await expect(page.getByRole('row').filter({ hasText: 'Recién llegado' })).toBeVisible();
      const catalog = await world.asAgent.statusesRead(world.productId);
      expect(catalog.statuses.map((status) => status.name)).toContain('Recién llegado');
      expect((await world.asAgent.topicsList(world.productId)).items.map((topic) => topic.name)).toContain('Pagos');
    });
  });

  test('a product administrator renames the product and a team, and the new names show @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const renamed = `Renombrado ${world.prefix}`;
    await signIn(page, world.agent);
    await openEntry(page, 'teams');
    const general = page.getByRole('region', { name: message('config.general.title') });

    await test.step('renames the product from the General section of the teams screen; the prefix stays', async () => {
      await expect(general.locator('[data-part="prefix"]')).toContainText(world.prefix);
      await general.getByRole('button', { name: message('config.general.rename') }).click();
      await expect(dialog(page)).toContainText(message('config.general.renameText'));
      await dialog(page).getByLabel(message('config.general.nameLabel')).fill(renamed);
      await dialog(page).getByRole('button', { name: message('config.general.renameSubmit') }).click();
      await expect(toast(page, 'config.toast.productRenamed')).toBeVisible();
      await expect(general.locator('[data-part="product-name"]')).toHaveText(renamed);
      await expect(page.locator('[data-part="context"]')).toContainText(renamed); // the screen title reads the products of the workspace again
    });

    await test.step('renames the help desk; it stays the help desk, with its members', async () => {
      await pressRowAction(page.getByRole('row').filter({ hasText: 'Mesa de ayuda' }), message('config.teams.renameOf', { team: 'Mesa de ayuda' }), message('config.moreActionsOf', { name: 'Mesa de ayuda' }));
      await dialog(page).getByLabel(message('config.name.label')).fill('Soporte N1');
      await dialog(page).getByRole('button', { name: message('common.save') }).click();
      await expect(toast(page, 'config.toast.teamRenamed')).toBeVisible();
      const row = page.getByRole('row').filter({ hasText: 'Soporte N1' });
      await expect(row.locator('[data-part="help-desk"]')).toHaveText(message('config.teams.helpDesk'));
      await expect(row.locator('[data-part="members"]')).toContainText(world.agent.displayName);
    });

    await test.step('both names are kept after a reload', async () => {
      await page.reload();
      await expect(general.locator('[data-part="product-name"]')).toHaveText(renamed);
      await expect(page.getByRole('row').filter({ hasText: 'Soporte N1' })).toHaveCount(1);
    });
  });

  test('the status catalog is one table, a seal row heading each category, so the eye keeps its columns from one category to the next', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/product/statuses');
    const table = page.getByRole('table', { name: message('config.statuses.catalog') });
    await expect(table).toBeVisible();
    await expect(page.locator('table')).toHaveCount(1);
    await expect(table.locator('tbody[data-category]')).toHaveCount(6);
    await expect(page.getByRole('button', { name: message('config.statuses.add') })).toBeVisible(); // the main action, in the header of the screen
  });

  test('archives a topic after asking, and a refused rename says why', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/topics');
    const row = page.getByRole('row').filter({ hasText: 'Facturación' });
    await pressRowAction(row, message('config.topics.rename'), message('config.moreActionsOf', { name: 'Facturación' }));
    await dialog(page).getByLabel(message('config.name.label')).fill('Acceso');
    await dialog(page).getByRole('button', { name: message('common.save') }).click();
    await expect(dialog(page).getByRole('alert')).toHaveText(message('errors.TOPIC_NAME_TAKEN'));
    await dialog(page).getByRole('button', { name: message('common.cancel') }).click();

    await pressRowAction(row, message('config.topics.archive'), message('config.moreActionsOf', { name: 'Facturación' }));
    await expect(dialog(page)).toContainText(message('config.topics.archiveText'));
    await dialog(page).getByRole('button', { name: message('config.topics.archiveSubmit') }).click();
    await expect(toast(page, 'config.toast.topicArchived')).toBeVisible();
    await expect(row).toContainText(message('config.archived'));
    await expect(row.getByRole('button')).toHaveText([message('config.topics.restore')]);
  });

  // ADR-0042: the topics of a product are a tree of up to three levels, two recommended.
  test('builds the topics as a tree: subtopics, a third level with its warning, a move with the subtree, archive and restore @critical', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.goto('/product/topics');
    const rowOf = (name: string): Locator => page.getByRole('row').filter({ has: page.locator('[data-part="name"]', { hasText: new RegExp(`^${name}$`) }) });
    const depthOf = (name: string) => rowOf(name).locator('[data-part="topic"]');
    const addUnder = async (parent: string, name: string, thirdLevel: boolean): Promise<void> => {
      await rowOf(parent).getByRole('button', { name: message('config.topics.addChild') }).click();
      await expect(dialog(page).getByRole('heading')).toHaveText(message('config.topics.addChildTitle', { topic: parent }));
      await expect(dialog(page).getByText(message('config.topics.thirdLevel'))).toHaveCount(thirdLevel ? 1 : 0);
      await dialog(page).getByLabel(message('config.name.label')).fill(name);
      await dialog(page).getByRole('button', { name: message('common.add') }).click();
      await expect(toast(page, 'config.toast.topicAdded')).toBeVisible();
    };

    await test.step('says the recommendation of two levels', async () => {
      await expect(page.getByText(message('config.topics.recommendation'))).toBeVisible();
    });

    await test.step('adds a subtopic and a third level, which is warned about and takes no fourth', async () => {
      await addUnder('Facturación', 'Cobros duplicados', false);
      await expect(depthOf('Cobros duplicados')).toHaveAttribute('data-depth', '2');
      await addUnder('Cobros duplicados', 'Tarjeta', true);
      await expect(depthOf('Tarjeta')).toHaveAttribute('data-depth', '3');
      await expect(rowOf('Tarjeta').getByRole('button', { name: message('config.topics.addChild') })).toHaveCount(0);
    });

    await test.step('does not archive a topic with active subtopics, and shows why', async () => {
      await pressRowAction(rowOf('Facturación'), message('config.topics.archive'), message('config.moreActionsOf', { name: 'Facturación' }));
      await expect(dialog(page).getByRole('alert')).toHaveText(message('config.topics.activeChildren', { count: 1 }));
      await expect(dialog(page).getByRole('button', { name: message('config.topics.archiveSubmit') })).toBeDisabled();
      await dialog(page).getByRole('button', { name: message('common.cancel') }).click();
    });

    await test.step('moves a subtopic with its own subtopic under another topic', async () => {
      await pressRowAction(rowOf('Cobros duplicados'), message('config.topics.move'), message('config.moreActionsOf', { name: 'Cobros duplicados' }));
      await dialog(page).getByLabel(message('config.topics.moveLabel')).selectOption({ label: 'Acceso' });
      await dialog(page).getByRole('button', { name: message('config.topics.moveSubmit') }).click();
      await expect(toast(page, 'config.toast.topicMoved')).toBeVisible();
      const separator = message('common.pathSeparator');
      await expect(rowOf('Tarjeta').locator('[data-part="path"]')).toHaveText(['Acceso', 'Cobros duplicados', 'Tarjeta'].join(separator));
      const tree = await world.asAgent.topicsList(world.productId);
      expect(tree.items.find((topic) => topic.name === 'Cobros duplicados')).toMatchObject({ parentTopicId: world.topics.access, depth: 2 });
    });

    await test.step('archives the leaf and restores it', async () => {
      await pressRowAction(rowOf('Tarjeta'), message('config.topics.archive'), message('config.moreActionsOf', { name: 'Tarjeta' }));
      await dialog(page).getByRole('button', { name: message('config.topics.archiveSubmit') }).click();
      await expect(toast(page, 'config.toast.topicArchived')).toBeVisible();
      await expect(rowOf('Tarjeta')).toContainText(message('config.archived'));
      await rowOf('Tarjeta').getByRole('button', { name: message('config.topics.restore') }).click();
      await expect(dialog(page)).toContainText(message('config.topics.restoreText'));
      await dialog(page).getByRole('button', { name: message('config.topics.restoreSubmit') }).click();
      await expect(toast(page, 'config.toast.topicRestored')).toBeVisible();
      await expect(rowOf('Tarjeta')).toContainText(message('config.topics.active'));
    });

    await test.step('reflows at 320 px without scrolling sideways', async () => {
      await page.setViewportSize({ width: 320, height: 640 });
      await expect(rowOf('Tarjeta')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });
  });

  test('shows the customer identity as issuer and host only, and configures it', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openEntry(page, 'identity');
    await expect(page.getByText(message('config.identity.empty.title'))).toBeVisible();
    await page.getByRole('button', { name: message('config.identity.configure') }).click();
    await dialog(page).getByLabel(message('config.identity.dialog.issuer')).fill(`https://acme-${world.prefix.toLowerCase()}.test`);
    await dialog(page).getByLabel(message('config.identity.dialog.jwksUri')).fill(`https://keys-${world.prefix.toLowerCase()}.test/.well-known/jwks.json?token=secret`);
    await dialog(page).getByRole('button', { name: message('config.identity.dialog.submit') }).click();
    await expect(toast(page, 'config.toast.identityConfigured')).toBeVisible();
    await expect(page.locator('[data-part="jwks-host"]')).toHaveText(`keys-${world.prefix.toLowerCase()}.test`);
    await expect(page.locator('[data-part="issuer"]')).toHaveText(`https://acme-${world.prefix.toLowerCase()}.test`);
    expect(await page.content()).not.toContain('token=secret'); // the address of the keys never reaches the page
    await page.reload();
    expect(await page.content()).not.toContain('token=secret');
  });

  // ADR-0023, ADR-0044: the public keys pasted instead of an address, and the origins the widget may be used from.
  test('configures pasted public keys and the allowed origins of the widget, showing the kids and the origins and never a key', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await openEntry(page, 'identity');
    await page.getByRole('button', { name: message('config.identity.configure') }).click();
    await dialog(page).getByLabel(message('config.identity.dialog.issuer')).fill(`https://acme-${world.prefix.toLowerCase()}.test`);
    await dialog(page).getByLabel(message('config.identity.dialog.keySource')).selectOption('PUBLIC_KEYS');
    const x = Buffer.alloc(32, 1).toString('base64url');
    await dialog(page).getByLabel(message('config.identity.dialog.publicKeys')).fill(JSON.stringify({ keys: [{ kid: 'ed-2026-10', kty: 'OKP', crv: 'Ed25519', x }] }));
    await dialog(page).getByLabel(message('config.identity.dialog.allowedOrigins')).fill('https://app.acme.test\nhttp://localhost:3523');
    await dialog(page).getByRole('button', { name: message('config.identity.dialog.submit') }).click();
    await expect(toast(page, 'config.toast.identityConfigured')).toBeVisible();
    await expect(page.locator('[data-part="public-key-ids"]')).toHaveText('ed-2026-10');
    await expect(page.locator('[data-part="allowed-origins"] li')).toHaveText(['https://app.acme.test', 'http://localhost:3523']);
    expect(await page.content()).not.toContain(x);
  });

  test.describe('who sees it', () => {
    test('a plain agent only reads the SLA and keeps quick replies in the Product section, and is told the other screens are for administrators', async ({ page }) => {
      const world = await seedWorkspace();
      const plain = await addAgent(world.productId, 'AGENT', 'Linus Agente');
      await signIn(page, plain);
      await expect(page.getByTestId('agent-name')).toHaveText('Linus Agente');
      await openProductGroups(page);
      await expect(page.locator('[data-part="product-section"]').getByRole('link')).toHaveText(['sla', 'teamQuickReplies', 'myQuickReplies'].map((entry) => message(`shell.product.${entry}`)));
      await page.goto('/product/teams');
      await expect(page.getByText(message('config.forbidden.title'))).toBeVisible();
      await expect(page.getByRole('button', { name: message('config.teams.add') })).toHaveCount(0);
    });

    test('a supervisor does not get it either: only the SLA, to read, and the quick replies', async ({ page }) => {
      const world = await seedWorkspace();
      const supervisor = await addAgent(world.productId, 'SUPERVISOR', 'Sara Supervisora');
      await signIn(page, supervisor);
      await openProductGroups(page);
      await expect(page.locator('[data-part="product-section"]').getByRole('link')).toHaveText(['sla', 'teamQuickReplies', 'myQuickReplies'].map((entry) => message(`shell.product.${entry}`)));
    });
  });

  test('is usable on a phone: the lists reflow and nothing scrolls sideways', async ({ page }) => {
    const world = await seedWorkspace();
    await signIn(page, world.agent);
    await page.setViewportSize({ width: 360, height: 800 });
    for (const path of ['/product/teams', '/product/statuses', '/product/workflow', '/product/topics', '/product/identity', '/product/replies', '/product/quick-replies', '/product/team-quick-replies', '/product/my-quick-replies']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
    await page.goto('/product/teams');
    await expect(page.getByRole('row').filter({ hasText: 'Mesa de ayuda' })).toBeVisible();
    await page.getByRole('button', { name: message('config.teams.add') }).click();
    await expect(dialog(page)).toBeVisible();
    const box = await dialog(page).boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(360);
  });
});
