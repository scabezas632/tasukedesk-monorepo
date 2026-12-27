import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agent as administrator, urls } from './support/ports';
import { signIn } from './support/seed';

/** ADR-0173 §6 and §7: connecting a monitoring tool, from the guided page to the change of its key, and saying what each service affects, against the real API. */
const send = async (key: string, service: string): Promise<number> =>
  (await fetch(`${urls.api}/v1/monitoring/signals`, { method: 'POST', headers: { 'x-monitoring-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ externalId: 'e2e-1', signal: 'fired', services: [service] }) })).status;

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: message('shirase.monitoring.title') });
const waiting = (page: Page, service: string) => page.locator('[data-part="waiting-service"]').filter({ hasText: service });
const assigned = (page: Page, service: string) => page.locator('[data-part="assigned-service"]').filter({ hasText: service });
/** What a list of services holds now: its name, and the components it affects. */
const componentsOf = (row: Locator) => row.locator('[data-part="component"]');

/** A system of its own with one component, and how to take away all that a test leaves behind. */
async function systemOfItsOwn(suffix: string) {
  const admin = await platformAdminClient();
  const system = `Sistema ${suffix}`;
  const { id: groupId } = await admin.serviceComponentsAddGroup({ name: system, visibility: { kind: 'ALL' } });
  const { id } = await admin.serviceComponentsAddComponent({ name: 'Ingreso', groupId });
  const clean = async () => {
    for (const service of (await admin.monitoredServicesList()).items.filter(({ name }) => name.endsWith(suffix))) await admin.monitoredServicesRemove(service.id);
    await admin.serviceComponentsRemoveComponent(id);
    await admin.serviceComponentsRemoveGroup(groupId);
  };
  return { component: `${system} · Ingreso`, clean };
}

test('the administrator of the organization connects New Relic, says what its first service affects and changes its key @critical', async ({ page }) => {
  test.setTimeout(150_000);
  const suffix = Date.now().toString(36);
  const [name, service] = [`New Relic ${suffix}`, `auth-${suffix}`];
  const { component, clean } = await systemOfItsOwn(suffix);
  const value = () => page.getByRole('textbox', { name: message('shirase.monitoring.steps.value'), exact: true });
  await signIn(page, administrator);
  await page.goto('/shirase/bulletins');
  await page.getByRole('navigation', { name: message('shell.nav.label') }).getByRole('link', { name: message('shirase.nav.monitoring'), exact: true }).click();
  await expect(heading(page)).toBeVisible();
  await page.goto('/shirase/monitoring/new?tool=NEW_RELIC');

  let key = '';
  await test.step('the connection is made and its key is shown', async () => {
    await page.getByLabel(message('shirase.monitoring.connectPage.name'), { exact: true }).fill(name);
    await page.locator('[data-part="create"]').click();
    await expect(value()).toHaveValue(/^tsm_/);
    key = await value().inputValue();
    expect(page.url()).not.toContain(key);
    await picture(page, 'monitoring-connect');
  });

  await test.step('the page notices the signal by itself, and leads to say what its service affects', async () => {
    expect(await send(key, service)).toBeLessThan(300);
    const first = page.locator('[data-part="first-signal"]');
    await expect(first).toHaveAttribute('data-state', 'taken', { timeout: 20_000 });
    await expect(first).toContainText(service);
    await first.locator('[data-part="choose-components"]').click();
    await expect(heading(page)).toBeVisible();
    await expect(page).toHaveURL(/\/shirase\/monitoring\?tab=services$/);
    const row = waiting(page, service);
    await expect(row).toContainText(message('shirase.monitoring.tools.NEW_RELIC'));
    await row.locator('[data-part="multi-select-trigger"]').click();
    await row.getByRole('checkbox', { name: component, exact: true }).check();
    await page.keyboard.press('Escape');
    await row.locator('[data-part="save-components"]').click();
    await expect(componentsOf(assigned(page, service))).toHaveText([component]);
    await expect(row).toHaveCount(0);
    await picture(page, 'monitoring-services');
  });

  await test.step('the connection shows the signal', async () => {
    await page.getByRole('tab').first().click();
    await expect(page).toHaveURL(/\/shirase\/monitoring$/);
    await page.locator('[data-part="connection"]').filter({ hasText: name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.locator('[data-part="signal"]')).toContainText(service);
    await picture(page, 'monitoring-connection');
  });

  await test.step('the key is changed, the previous one is cut and stops working', async () => {
    await page.locator('[data-part="rotate"]').click();
    const dialog = page.getByRole('dialog', { name: message('shirase.monitoring.secret.title') });
    const next = await dialog.getByRole('textbox').inputValue();
    expect(next).not.toBe(key);
    for (let times = 0; times < 3; times++) await page.keyboard.press('Escape'); // Chrome closes a dialog on a repeated one without asking
    await expect(dialog.getByRole('textbox'), 'a key that was not copied stays on screen').toHaveValue(next);
    expect(await send(key, service), 'the previous key still works').toBeLessThan(300);
    await dialog.locator('[data-part="cut-new"]').click();
    await expect(dialog).toContainText(message('shirase.monitoring.key.cutDone'));
    expect(await send(key, service)).toBe(401);
    expect(await send(next, service)).toBeLessThan(300);
    await dialog.locator('[data-part="done"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-part="previous"]')).toHaveCount(0);
  });

  await test.step('it is revoked, and no run leaves connections, services or components behind', async () => {
    await page.locator('[data-part="revoke"]').click();
    await page.getByRole('dialog').getByRole('button', { name: message('shirase.monitoring.revoke.action') }).click();
    await expect(page.locator('[data-part="revoked-since"]')).toBeVisible();
    await clean();
  });
});

test('services are written before their first alert, changed and taken off @critical', async ({ page }) => {
  test.setTimeout(90_000);
  const suffix = Date.now().toString(36);
  const [api, worker] = [`reports-api-${suffix}`, `reports-worker-${suffix}`];
  const { component, clean } = await systemOfItsOwn(suffix);
  await signIn(page, administrator);
  await page.goto('/shirase/monitoring?tab=services');

  await test.step('two at once, with what they affect', async () => {
    await page.locator('[data-part="add-services"]').click();
    const dialog = page.getByRole('dialog', { name: message('shirase.monitoring.services.add') });
    await dialog.getByRole('textbox').fill(`${api}\n${worker}\n`);
    await dialog.locator('[data-part="add-component"]').click();
    await page.locator('[data-part="component-choice"]').filter({ hasText: component }).click();
    await dialog.locator('[data-part="submit"]').click();
    await expect(dialog).toHaveCount(0);
    for (const service of [api, worker]) await expect(componentsOf(assigned(page, service))).toHaveText([component]);
    await expect(assigned(page, api).locator('[data-part="last-alert"]')).toHaveText(message('shirase.monitoring.services.never'));
  });

  await test.step('without components one waits again', async () => {
    await assigned(page, worker).locator('[data-part="change-service"]').click();
    const dialog = page.getByRole('dialog', { name: message('shirase.monitoring.services.dialog.changeTitle') });
    await dialog.locator('[data-part="component-remove"]').click();
    await dialog.locator('[data-part="submit"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(waiting(page, worker)).toBeVisible();
    await expect(assigned(page, worker)).toHaveCount(0);
  });

  await test.step('one is taken off, and stays off', async () => {
    await waiting(page, worker).locator('[data-part="remove-waiting"]').click();
    await page.getByRole('dialog').getByRole('button', { name: message('shirase.monitoring.services.removeDialog.confirm'), exact: true }).click();
    await expect(waiting(page, worker)).toHaveCount(0);
    await page.reload();
    await expect(assigned(page, api)).toBeVisible();
    await expect(page.getByText(worker)).toHaveCount(0);
  });
  await clean();
});
