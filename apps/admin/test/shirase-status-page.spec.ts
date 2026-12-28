import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { publisherOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agent as administrator, urls } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0173 §8: the public status page of a system, from the switch in Shirase to what somebody without a session reads. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const copy = (key: string, values: Record<string, string> = {}) => message(`shirase.statusPage.${key}`, values);
const rowOf = (page: Page, system: string) => page.locator('[data-part="page"]').filter({ hasText: system });
const switchOf = (page: Page, system: string) => rowOf(page, system).getByRole('switch', { name: copy('group.label', { name: system }) });
/** The stack does not tell the API where its users find it, so its links say its usual port. */
const here = (link: string) => `${urls.api}${new URL(link).pathname}`;

test('a system gets a page at its own address, that shows only that system to whoever has the link @critical', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const admin = await platformAdminClient();
  const [system, other] = [`Sistema ${world.prefix}`, `Ajeno ${world.prefix}`];
  const title = `No se puede ingresar ${world.prefix}`;
  const { id: groupId } = await admin.serviceComponentsAddGroup({ name: system, visibility: { kind: 'ALL' } });
  const { id: componentId } = await admin.serviceComponentsAddComponent({ name: 'Ingreso', groupId });
  await admin.serviceComponentsAddComponent({ name: 'Compras', groupId: (await admin.serviceComponentsAddGroup({ name: other, visibility: { kind: 'ALL' } })).id });
  const draft = await admin.bulletinsCreate({ kind: 'INCIDENT', title, text: 'Buscamos la causa.', audience: { kind: 'ALL' }, stage: 'INVESTIGATING', startedAt: new Date().toISOString(), components: [{ componentId, impact: 'DOWN' }] });
  await admin.bulletinsPublish(draft.id, { expectedVersion: draft.version });
  const slug = `estado-${world.prefix.toLowerCase()}`;
  const visitor = await (await browser.newContext()).newPage();
  let first = '';
  await signIn(page, administrator);

  await test.step('turning it on says first what becomes public, and lets its address be chosen', async () => {
    await page.goto('/shirase/status-page');
    await expect(switchOf(page, system)).not.toBeChecked();
    await switchOf(page, system).click();
    const question = page.getByRole('dialog', { name: copy('turnOn.title', { name: system }) });
    await expect(question.locator('[data-part="public"]')).toContainText('Ingreso');
    await picture(page, 'status-page-turn-on');
    await question.locator('[data-part="change"]').click();
    const address = page.getByRole('dialog', { name: copy('address.title', { name: system }) });
    await address.getByLabel(copy('address.label')).fill('con espacios');
    await address.getByRole('button', { name: message('common.save') }).click();
    await expect(address.locator('[data-part="error"]')).toHaveText(copy('address.invalid'));
    await picture(page, 'status-page-address');
    await address.getByLabel(copy('address.label')).fill(slug);
    await address.getByRole('button', { name: message('common.save') }).click();
    await expect(question.locator('[data-part="where"]')).toContainText(`/${slug}`);
    await question.getByRole('button', { name: copy('turnOn.submit') }).click();
    await expect(question).toHaveCount(0);
    await expect(switchOf(page, system)).toBeChecked();
    first = (await rowOf(page, system).locator('[data-part="open"]').getAttribute('href'))!;
    expect(new URL(first).pathname.endsWith(`/${slug}`)).toBe(true);
    await picture(page, 'status-page-list');
  });

  await test.step('without a session, its page tells how that system is, and names no other', async () => {
    await visitor.goto(here(first));
    await expect(visitor.getByRole('heading', { level: 1 })).toContainText(system);
    await expect(visitor.getByText(title)).toBeVisible();
    await expect(visitor.getByText(other)).toHaveCount(0);
  });

  await test.step('the last 90 days of the pages are told with a bar for each day once that is chosen', async () => {
    const choice = page.locator('[data-part="history"]').getByRole('combobox', { name: copy('history.title') });
    await choice.selectOption('BARS');
    await expect(choice).toHaveValue('BARS');
    await visitor.reload();
    const bars = visitor.getByRole('img', { name: /^Ingreso, / });
    await expect(bars).toBeVisible();
    await expect(bars.locator('path.is-down')).toHaveCount(1);
    await choice.selectOption('LIST');
    await expect(choice).toHaveValue('LIST');
    await visitor.reload();
    await expect(visitor.getByRole('heading', { level: 1 })).toContainText(system);
    await expect(bars).toHaveCount(0);
  });

  await test.step('who publishes copies the link, and changes nothing', async () => {
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const publisher = await context.newPage();
    await signIn(publisher, await publisherOf(world, 'Paula'), /\/shirase\/bulletins$/);
    await publisher.goto('/shirase/status-page');
    await expect(publisher.locator('[data-part="read-only"]')).toHaveText(copy('readOnly'));
    await expect(publisher.getByRole('switch')).toHaveCount(0);
    await rowOf(publisher, system).locator('[data-part="copy"]').click();
    await expect.poll(() => publisher.evaluate(() => navigator.clipboard.readText())).toBe(first);
    await picture(publisher, 'status-page-read-only');
    await context.close();
  });

  await test.step('the previous address leads to the new one, and one that is off tells nobody why', async () => {
    await rowOf(page, system).locator('[data-part="change"]').click();
    const address = page.getByRole('dialog', { name: copy('address.title', { name: system }) });
    await address.getByLabel(copy('address.label')).fill(`${slug}-2`);
    await address.getByRole('button', { name: message('common.save') }).click();
    await expect(rowOf(page, system).locator('[data-part="address"]')).toContainText(`/${slug}-2`);
    const moved = await visitor.request.get(here(first), { maxRedirects: 0 });
    expect([moved.status(), moved.headers().location]).toEqual([302, `${first}-2`]);
    await switchOf(page, system).click();
    await expect(switchOf(page, system)).not.toBeChecked();
    expect((await visitor.goto(here(first)))!.status()).toBe(404);
    await expect(visitor.getByText(system)).toHaveCount(0);
  });
  await visitor.context().close();
});
