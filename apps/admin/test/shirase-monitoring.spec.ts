import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { agent as administrator, urls } from './support/ports';
import { signIn } from './support/seed';

/** ADR-0173 §6: connecting a monitoring tool, from the guided page to the change of its key, against the real API. */
const send = async (key: string): Promise<number> =>
  (await fetch(`${urls.api}/v1/monitoring/signals`, { method: 'POST', headers: { 'x-monitoring-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ externalId: 'e2e-1', signal: 'fired', services: ['ibuilder-auth'] }) })).status;

test('the administrator of the organization connects New Relic, sees its first signal and changes its key @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const name = `New Relic ${Date.now().toString(36)}`;
  const value = () => page.getByRole('textbox', { name: message('shirase.monitoring.steps.value'), exact: true });
  await signIn(page, administrator);
  await page.goto('/shirase/bulletins');
  await page.getByRole('navigation', { name: message('shell.nav.label') }).getByRole('link', { name: message('shirase.nav.monitoring'), exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: message('shirase.monitoring.title') })).toBeVisible();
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

  await test.step('the page notices the signal by itself, and the connection shows it', async () => {
    expect(await send(key)).toBeLessThan(300);
    await expect(page.locator('[data-part="first-signal"]')).toHaveAttribute('data-state', 'taken', { timeout: 20_000 });
    await page.locator('[data-part="later"]').click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.locator('[data-part="signal"]')).toContainText('ibuilder-auth');
    await picture(page, 'monitoring-connection');
  });

  await test.step('the key is changed, the previous one is cut and stops working', async () => {
    await page.locator('[data-part="rotate"]').click();
    const dialog = page.getByRole('dialog', { name: message('shirase.monitoring.secret.title') });
    const next = await dialog.getByRole('textbox').inputValue();
    expect(next).not.toBe(key);
    for (let times = 0; times < 3; times++) await page.keyboard.press('Escape'); // Chrome closes a dialog on a repeated one without asking
    await expect(dialog.getByRole('textbox'), 'a key that was not copied stays on screen').toHaveValue(next);
    expect(await send(key), 'the previous key still works').toBeLessThan(300);
    await dialog.locator('[data-part="cut-new"]').click();
    await expect(dialog).toContainText(message('shirase.monitoring.key.cutDone'));
    expect(await send(key)).toBe(401);
    expect(await send(next)).toBeLessThan(300);
    await dialog.locator('[data-part="done"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-part="previous"]')).toHaveCount(0);
  });

  await test.step('it is revoked, so that no run leaves connections behind', async () => {
    await page.locator('[data-part="revoke"]').click();
    await page.getByRole('dialog').getByRole('button', { name: message('shirase.monitoring.revoke.action') }).click();
    await expect(page.locator('[data-part="revoked-since"]')).toBeVisible();
  });
});
