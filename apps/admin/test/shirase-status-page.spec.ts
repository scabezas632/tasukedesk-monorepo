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
/** The stack does not tell the API where its users find it, so the links without a domain say its usual port. */
const here = (link: string) => `${urls.api}${new URL(link).pathname}`;

/** A domain is of one page at a time: a try that failed leaves it free for the next one. */
test.afterEach(async () => {
  const admin = await platformAdminClient();
  for (const { id, on } of (await admin.statusPagesRead()).groups) if (on) await admin.statusPagesTurn(id, { on: false });
});

test('a system gets a page at a domain of the installation, that shows only that system to whoever has the link @critical', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const admin = await platformAdminClient();
  const [system, other] = [`Sistema ${world.prefix}`, `Ajeno ${world.prefix}`];
  const title = `No se puede ingresar ${world.prefix}`;
  const { id: groupId } = await admin.serviceComponentsAddGroup({ name: system, visibility: { kind: 'ALL' } });
  const { id: componentId } = await admin.serviceComponentsAddComponent({ name: 'Ingreso', groupId });
  await admin.serviceComponentsAddComponent({ name: 'Compras', groupId: (await admin.serviceComponentsAddGroup({ name: other, visibility: { kind: 'ALL' } })).id });
  const incident = { kind: 'INCIDENT' as const, title, text: 'Buscamos la causa.', audience: { kind: 'ALL' as const }, stage: 'INVESTIGATING' as const, startedAt: new Date().toISOString(), components: [{ componentId, impact: 'DOWN' as const }] };
  const draft = await admin.bulletinsCreate(incident);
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
    await address.getByLabel(copy('address.endingLabel')).fill('con espacios');
    await address.getByRole('button', { name: message('common.save') }).click();
    await expect(address.locator('[data-part="error"]')).toHaveText(copy('address.invalid'));
    await picture(page, 'status-page-address');
    await address.getByLabel(copy('address.endingLabel')).fill(slug);
    await address.getByRole('button', { name: message('common.save') }).click();
    await expect(question.locator('[data-part="where"]')).toContainText(`${new URL(urls.status).host}/${slug}`);
    await question.getByRole('button', { name: copy('turnOn.submit') }).click();
    await expect(question).toHaveCount(0);
    await expect(switchOf(page, system)).toBeChecked();
    first = (await rowOf(page, system).locator('[data-part="open"]').getAttribute('href'))!;
    expect(first).toBe(`${urls.status}/${slug}`);
    await picture(page, 'status-page-list');
  });

  await test.step('without a session, its page tells how that system is, and names no other', async () => {
    await visitor.goto(first);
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

  await test.step('its components and the dialog that publishes name the page, and what is published is there', async () => {
    await page.goto('/shirase/components');
    const seen = page.locator('[data-part="group"]').filter({ hasText: system }).locator('[data-part="seen-in"]');
    await expect(seen.getByRole('link', { name: message('shirase.components.page.own') })).toHaveAttribute('href', '/shirase/status-page');
    const another = `Asistencia no marca ${world.prefix}`;
    const { id } = await admin.bulletinsCreate({ ...incident, title: another });
    await page.goto(`/shirase/bulletins/${id}`);
    await page.locator('[data-part="review"]').click();
    await expect(page.locator('[data-part="publish-page"]').filter({ hasText: system })).toContainText(message('shirase.bulletins.publish.anyone'));
    await expect(page.locator('[data-part="publish"]')).toContainText(message('shirase.bulletins.publish.place.page', { name: system }));
    await picture(page, 'status-page-publish');
    await page.locator('[data-part="publish"]').click();
    await expect(page.locator('[data-part="side-seen"]')).toContainText(copy('named.group', { name: system }));
    await visitor.reload();
    await expect(visitor.getByText(another)).toBeVisible();
    await page.goto('/shirase/status-page');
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

  await test.step('it may have the domain for itself, or none, and the previous address always leads to the new one', async () => {
    const [change, address] = [rowOf(page, system).locator('[data-part="change"]'), page.getByRole('dialog', { name: copy('address.title', { name: system }) })];
    const leadsTo = async (link: string) => {
      const answer = await visitor.request.get(link, { maxRedirects: 0 });
      return [answer.status(), answer.headers().location];
    };
    await change.click();
    await address.getByRole('radio', { name: copy('address.alone') }).check();
    await address.getByRole('button', { name: message('common.save') }).click();
    await expect(rowOf(page, system).locator('[data-part="address"]')).toHaveText(new URL(urls.status).host);
    expect(await leadsTo(first)).toEqual([302, `${urls.status}/`]);
    await visitor.goto(urls.status);
    await expect(visitor.getByRole('heading', { level: 1 })).toContainText(system);

    // Alone in its domain it shows no ending: the one it had is free for another page, which is told whose links it takes.
    await switchOf(page, other).click();
    const [question, theirs] = [page.getByRole('dialog', { name: copy('turnOn.title', { name: other }) }), page.getByRole('dialog', { name: copy('address.title', { name: other }) })];
    await question.locator('[data-part="change"]').click();
    await theirs.getByRole('combobox', { name: copy('address.domain') }).selectOption({ label: copy('address.noDomain') });
    await expect(theirs.locator('[data-part="takes"]')).toHaveCount(0);
    await theirs.getByLabel(copy('address.label')).fill(slug);
    await expect(theirs.locator('[data-part="takes"]')).toContainText(system);
    await page.setViewportSize({ width: 320, height: 720 }); // an address has no spaces to break at
    expect(await theirs.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth)).toBe(0);
    await page.setViewportSize({ width: 1280, height: 720 });
    await picture(page, 'status-page-address-takes');
    await theirs.getByRole('button', { name: message('common.save') }).click();
    await expect(question.locator('[data-part="where"]')).toContainText(`/v1/public/status/${slug}`);
    await question.getByRole('button', { name: message('common.cancel') }).click();
    await expect(rowOf(page, system).locator('[data-part="address"]')).toHaveText(new URL(urls.status).host);

    await change.click();
    await address.getByRole('combobox', { name: copy('address.domain') }).selectOption({ label: copy('address.noDomain') });
    await address.getByLabel(copy('address.label')).fill(`${slug}-3`);
    await address.getByRole('button', { name: message('common.save') }).click();
    await expect(rowOf(page, system).locator('[data-part="address"]')).toContainText(`/v1/public/status/${slug}-3`);
    const link = (await rowOf(page, system).locator('[data-part="open"]').getAttribute('href'))!;
    expect(await leadsTo(urls.status)).toEqual([302, link]);
    await visitor.goto(here(link));
    await expect(visitor.getByRole('heading', { level: 1 })).toContainText(system);
  });

  await test.step('one that is off tells nobody why', async () => {
    await switchOf(page, system).click();
    await expect(switchOf(page, system)).not.toBeChecked();
    expect((await visitor.goto(first))!.status()).toBe(404);
    await expect(visitor.getByText(system)).toHaveCount(0);
  });
  await visitor.context().close();
});
