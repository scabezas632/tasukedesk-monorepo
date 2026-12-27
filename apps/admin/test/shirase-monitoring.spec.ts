import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { publisherOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agent as administrator, urls } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0173 §6 and §7: connecting a monitoring tool, from the guided page to the change of its key, saying what each service affects, and what a person does with the drafts of the alerts and with what they say of a published incident, against the real API. */
const send = async (key: string, service: string, signal = 'fired'): Promise<number> =>
  (await fetch(`${urls.api}/v1/monitoring/signals`, { method: 'POST', headers: { 'x-monitoring-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ externalId: `e2e-${service}`, signal, services: [service] }) })).status;

/** These run at once, and may begin in the same millisecond. */
const tag = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: message('shirase.monitoring.title') });
const waiting = (page: Page, service: string) => page.locator('[data-part="waiting-service"]').filter({ hasText: service });
const assigned = (page: Page, service: string) => page.locator('[data-part="assigned-service"]').filter({ hasText: service });
/** What a list of services holds now: its name, and the components it affects. */
const componentsOf = (row: Locator) => row.locator('[data-part="component"]');

/** A signal is stored first and worked apart: what the newest one of a connection did, once somebody worked it. */
const didOf = async (connectionId: string): Promise<string | undefined> => (await (await platformAdminClient()).monitoringConnectionsSignals(connectionId)).items[0]?.outcome?.did;

/** As long as the real ones: what stands beside a name has to stay in reach. */
const NAME = 'Emisión de documentos tributarios';

/** A system of its own with one component, how to add others to it, and how to take away all that a test leaves behind. */
async function systemOfItsOwn(suffix: string) {
  const admin = await platformAdminClient();
  const system = `Facturación electrónica ${suffix}`;
  const { id: groupId } = await admin.serviceComponentsAddGroup({ name: system, visibility: { kind: 'ALL' } });
  const ids: string[] = [];
  const addComponent = async (name: string): Promise<string> => {
    const { id } = await admin.serviceComponentsAddComponent({ name, groupId });
    ids.push(id);
    return id;
  };
  const componentId = await addComponent(NAME);
  const clean = async () => {
    const { drafts, open } = await admin.bulletinsBoard();
    for (const draft of drafts.filter(({ alerts }) => alerts?.services.names.some((name) => name.endsWith(suffix)))) await admin.bulletinsDiscard(draft.id, { expectedVersion: draft.version });
    for (const incident of open.filter(({ components }) => components.some((component) => ids.includes(component.id)))) await admin.bulletinsPost(incident.id, { expectedVersion: incident.version, stage: 'RESOLVED', text: 'Ya funciona.' });
    for (const service of (await admin.monitoredServicesList()).items.filter(({ name }) => name.endsWith(suffix))) await admin.monitoredServicesRemove(service.id);
    for (const id of ids) await admin.serviceComponentsRemoveComponent(id);
    await admin.serviceComponentsRemoveGroup(groupId);
  };
  return { system, componentId, component: `${system} · ${NAME}`, addComponent, clean };
}

test('the administrator of the organization connects New Relic, says what its first service affects and changes its key @critical', async ({ page }) => {
  test.setTimeout(150_000);
  const suffix = tag();
  const [name, service] = [`New Relic ${suffix}`, `billing-documents-production-${suffix}`];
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
  const suffix = tag();
  const [api, worker] = [`billing-documents-api-${suffix}`, `billing-documents-worker-${suffix}`];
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

test('an alert leaves a draft that a Publicador hears of and publishes, and another that they discard @critical', async ({ page }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const suffix = tag();
  const [known, unknown] = [`billing-documents-production-${suffix}`, `legacy-synchronization-worker-${suffix}`];
  const admin = await platformAdminClient();
  const { system, componentId, component, clean } = await systemOfItsOwn(suffix);
  const { id: connectionId, key } = await admin.monitoringConnectionsCreate({ name: `Grafana ${suffix}`, tool: 'GRAFANA' });
  await admin.monitoredServicesAdd({ names: [known], componentIds: [componentId] });
  const title = `Problemas en ${NAME}`; // for the customers, so the API writes it, always in Spanish
  const card = (service: string) => page.locator('[data-part="alert-card"]').filter({ hasText: service });
  const did = () => didOf(connectionId);
  await signIn(page, await publisherOf(world, 'Paula'), /\/shirase\/bulletins$/);

  await test.step('the bell tells who publishes, and leads to the draft', async () => {
    expect(await send(key, known)).toBeLessThan(300);
    const told = page.locator('[data-part="notification"]').filter({ hasText: message('shell.notifications.incident.inGroups', { components: NAME, groups: system }) });
    await expect(async () => {
      await page.goto('/shirase/bulletins');
      await expect(card(known)).toContainText(title, { timeout: 2_000 });
      await page.locator('[data-part="bell"]').click();
      await expect(told).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await told.click();
    await expect(page.getByRole('heading', { level: 1, name: message('shirase.bulletins.editor.editTitle.INCIDENT') })).toBeVisible();
  });

  await test.step('it is already written: only its impact is missing, and it asks for it', async () => {
    const chosen = page.locator('[data-part="chosen-component"]');
    await expect(chosen).toContainText(component);
    await expect(chosen.locator('[data-part="brought-by"]')).toContainText(known);
    await expect(page.getByLabel(message('shirase.bulletins.editor.titleLabel'), { exact: true })).toHaveValue(title);
    await picture(page, 'shirase-alert-draft');
    await page.locator('[data-part="review"]').click();
    await expect(page.locator('[data-part="publish-dialog"]')).toHaveCount(0);
    await chosen.getByText(message('shirase.bulletins.state.DOWN'), { exact: true }).click();
    await page.locator('[data-part="review"]').click();
    await page.locator('[data-part="publish"]').click();
    await expect(page.locator('[data-part="composer"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  });

  await test.step('the connection says what the signal did, and leads to the incident', async () => {
    await page.goto(`/shirase/monitoring/${connectionId}`);
    const signal = page.locator('[data-part="signal"]').filter({ hasText: known });
    await expect(signal.locator('[data-part="did"]')).toHaveText(message('shirase.monitoring.signals.outcome.DRAFTED.titled', { name: title }));
    await signal.getByRole('link', { name: title }).click();
    await expect(page.locator('[data-part="composer"]')).toBeVisible();
  });

  await test.step('a draft that is discarded silences its alert', async () => {
    expect(await send(key, unknown)).toBeLessThan(300);
    await expect.poll(did).toBe('DRAFTED');
    await page.goto('/shirase/bulletins');
    await expect(card(unknown)).toBeVisible();
    await picture(page, 'shirase-to-review');
    await card(unknown).locator('[data-part="discard"]').click();
    const dialog = page.getByRole('dialog', { name: message('shirase.bulletins.discard.title') });
    await expect(dialog).toContainText(message('shirase.bulletins.discard.silences', {}, 1));
    await dialog.getByRole('button', { name: message('shirase.bulletins.discard.confirm'), exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card(unknown)).toHaveCount(0);
    expect(await send(key, unknown)).toBeLessThan(300);
    await expect.poll(did).toBe('SILENCED');
    await page.reload();
    await expect(page.locator('[data-part="open-card"]').filter({ hasText: system })).toContainText(title);
    await expect(card(unknown)).toHaveCount(0);
    await page.goto('/shirase/bulletins/closed?tab=discarded');
    await expect(page.locator('[data-part="discarded-item"]').filter({ hasText: unknown })).toHaveCount(1);
  });
  await admin.monitoringConnectionsRevoke(connectionId);
  await clean();
});

test('the drafts of one failure are joined, published from a phone and followed until every alert recovers @critical', async ({ page }) => {
  test.setTimeout(150_000);
  const world = await seedWorkspace();
  const suffix = tag();
  const [billing, gateway, reports] = [`billing-documents-production-${suffix}`, `payments-gateway-production-${suffix}`, `reports-${suffix}`];
  const admin = await platformAdminClient();
  const { system, componentId, addComponent, clean } = await systemOfItsOwn(suffix);
  const [app, mails] = [await addComponent('App Onsite'), await addComponent('Informes')];
  const { id: connectionId, key } = await admin.monitoringConnectionsCreate({ name: `New Relic ${suffix}`, tool: 'NEW_RELIC' });
  for (const [service, componentIds] of [[billing, [componentId]], [gateway, [app]], [reports, [componentId, mails]]] as const) await admin.monitoredServicesAdd({ names: [service], componentIds: [...componentIds] });
  const signal = async (service: string, did: string, word?: string) => {
    expect(await send(key, service, word)).toBeLessThan(300);
    await expect.poll(() => didOf(connectionId)).toBe(did);
  };
  const mine = async () => (await admin.bulletinsBoard()).drafts.filter(({ alerts }) => alerts?.services.names.some((name) => name.endsWith(suffix)));
  await signIn(page, await publisherOf(world, 'Paula'), /\/shirase\/bulletins$/);
  let drafts: string[] = [];

  await test.step('the ones chosen become one, with the components and the alerts of both', async () => {
    await signal(billing, 'DRAFTED');
    await signal(gateway, 'DRAFTED');
    drafts = (await mine()).map(({ id }) => id);
    expect(drafts).toHaveLength(2);
    await page.reload();
    await page.locator('[data-part="join"]').click();
    for (const service of [billing, gateway]) await page.locator('[data-part="join-row"]').filter({ hasText: service }).getByRole('checkbox').check();
    await expect(page.locator('[data-part="chosen"]')).toHaveText(message('shirase.bulletins.join.chosen', { count: 2 }, 2));
    await picture(page, 'shirase-join');
    await page.locator('[data-part="join-one"]').click();
    const card = page.locator('[data-part="alert-card"]').filter({ hasText: billing });
    await expect(card).toContainText(gateway);
    await expect(page.locator('[data-part="alert-card"]').filter({ hasText: gateway })).toHaveCount(1);
    await expect(page.locator('[data-part="join-row"]')).toHaveCount(0);
  });

  await test.step('on a phone it is one screen, reached also from the one that is gone', async () => {
    const [stays] = await mine();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/shirase/bulletins/${drafts.find((id) => id !== stays?.id)}`);
    await expect(page).toHaveURL(new RegExp(`${stays?.id}$`));
    await expect(page.locator('[data-part="words"]')).toContainText(`Problemas en ${NAME} y App Onsite`);
    await expect(page.locator('[data-part="more-options"]')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-part="see-alerts"]')).toBeHidden();
    await picture(page, 'shirase-alert-phone');
    await page.setViewportSize({ width: 390, height: 844 });
    for (const row of await page.locator('[data-part="chosen-component"]').all()) await row.getByText(message('shirase.bulletins.state.DOWN'), { exact: true }).click();
    await page.locator('[data-part="review-phone"]').click();
    await page.locator('[data-part="publish"]').click();
    await expect(page.locator('[data-part="composer"]')).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step('another alert suggests the component that it brings, and a person adds it', async () => {
    await signal(reports, 'JOINED');
    await page.reload();
    const suggested = page.locator('[data-part="suggested-component"]');
    await expect(suggested).toHaveCount(1);
    await expect(suggested).toContainText(`${system} · Informes`);
    await suggested.locator('[data-part="add-suggested"]').click();
    const dialog = page.getByRole('dialog', { name: message('shirase.bulletins.detail.changeTitle') });
    await dialog.locator('[data-part="chosen-component"]').filter({ hasText: 'Informes' }).getByText(message('shirase.bulletins.state.DEGRADED'), { exact: true }).click();
    await dialog.getByRole('button', { name: message('shirase.bulletins.detail.changeSubmit'), exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(suggested).toHaveCount(0);
    await expect(page.locator('[data-part="side-components"]')).toContainText('Informes');
  });

  await test.step('once every alert recovered it suggests to watch, and publishes nothing by itself', async () => {
    for (const [service, did] of [[billing, 'RECOVERED'], [gateway, 'RECOVERED'], [reports, 'SUGGESTED_MONITORING']] as const) await signal(service, did, 'recovered');
    await page.reload();
    await expect(page.locator('[data-part="recovered"]')).toBeVisible();
    await expect(page.locator('[data-part="stage"]').first()).toHaveText(message('shirase.bulletins.stage.INVESTIGATING'));
    await picture(page, 'shirase-recovered');
    await page.locator('[data-part="watch"]').click();
    const composer = page.locator('[data-part="composer"]');
    await expect(composer.getByRole('radio', { name: message('shirase.bulletins.stage.MONITORING'), exact: true })).toBeChecked();
    await composer.getByRole('textbox').fill('Ya funciona. Lo miramos un rato antes de cerrar.');
    await composer.locator('[data-part="publish-update"]').click();
    await expect(page.locator('[data-part="stage"]').first()).toHaveText(message('shirase.bulletins.stage.MONITORING'));
    await expect(page.locator('[data-part="recovered"]')).toHaveCount(0);
  });
  await admin.monitoringConnectionsRevoke(connectionId);
  await clean();
});
