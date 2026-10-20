import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { agentClient, signIn } from './support/seed';

const dialog = (page: Page): Locator => page.getByRole('dialog');
const letters = (length: number): string => Array.from(randomBytes(length), (byte) => String.fromCharCode(65 + (byte % 26))).join('');
const suffix = (): string => randomBytes(4).toString('hex');

test.describe('the products of the organization', () => {
  // ADR-0058 §8: the form starts on the browser's zone, which this test fixes so it can tell it from the server's.
  test.use({ timezoneId: 'America/Bogota' });

  test('an organization administrator creates a product from the panel, lands on its configuration and finds it in the product switcher @critical', async ({ page }) => {
    // An administrator of the organization of its own (ADR-0017): the products it creates make it their owner (ADR-0030 §4), which must not change what the other tests' agents see.
    const admin = await platformAdminClient();
    const person = { subject: `e2e-owner-${suffix()}`, email: `margaret-${suffix()}@example.test` };
    const { id: ownerId } = await admin.agentsRegister({ displayName: 'Margaret Hamilton', email: person.email });
    await admin.agentsLinkIdentity(ownerId, { provider: agent.provider, subject: person.subject });
    await admin.agentsMarkPlatformAdmin(ownerId);
    // A product it already runs, so the switcher is a menu to choose from.
    const taken = letters(5);
    await (await agentClient(person.subject, person.email)).productsCreate({ name: `Primero ${taken}`, prefix: taken, timeZone: 'America/Santiago' });
    const prefix = letters(5);
    const name = `Facturación ${prefix}`;
    await signIn(page, person);

    await test.step('the products are an entry of the organization in the rail', async () => {
      await page.locator('[data-part="platform-section"]').getByRole('link', { name: message('shell.platform.products') }).click();
      await expect(page.getByRole('heading', { name: message('platform.products.title'), level: 1 })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: `Primero ${taken}` })).toContainText(taken);
    });

    await test.step('a prefix another product has is refused next to the prefix, keeping what was typed', async () => {
      await page.getByRole('button', { name: message('platform.products.create') }).click();
      await expect(dialog(page).getByRole('checkbox', { name: message('platform.products.ownerLabel') })).toBeChecked();
      await expect(dialog(page)).toContainText(message('platform.products.ownerHelp'));
      await expect(dialog(page).getByLabel(message('platform.products.timeZoneLabel'))).toHaveValue('America/Bogota');
      await expect(dialog(page)).toContainText(message('platform.products.timeZoneHint'));
      await dialog(page).getByLabel(message('platform.products.nameLabel')).fill(name);
      await dialog(page).getByLabel(message('platform.products.prefixLabel')).fill(taken.toLowerCase());
      await dialog(page).getByRole('button', { name: message('platform.products.createSubmit') }).click();
      const prefixField = dialog(page).getByLabel(message('platform.products.prefixLabel'));
      await expect(prefixField).toHaveAttribute('aria-invalid', 'true');
      await expect(prefixField).toHaveAccessibleDescription(new RegExp(message('errors.PRODUCT_PREFIX_TAKEN').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      await expect(dialog(page).getByLabel(message('platform.products.nameLabel'))).toHaveValue(name);
    });

    await test.step('creates it and lands on the configuration of the new product, with its seeded help desk', async () => {
      await dialog(page).getByLabel(message('platform.products.prefixLabel')).fill(prefix);
      await dialog(page).getByRole('button', { name: message('platform.products.createSubmit') }).click();
      await page.waitForURL(/\/product\/teams$/);
      await expect(page.getByRole('heading', { name: message('config.teams.title'), level: 1 })).toBeVisible();
      await expect(page.locator('[data-part="context"]')).toContainText(name);
      await expect(page.getByRole('main')).toContainText('Mesa de ayuda');
    });

    await test.step('its SLA runs in the zone the form started on, the browser\'s', async () => {
      const owner = await agentClient(person.subject, person.email);
      const created = (await owner.productsList({ limit: 100 })).items.find((product) => product.prefix === prefix);
      expect((await owner.productsSla(created?.id ?? '')).calendar.timeZone).toBe('America/Bogota');
    });

    await test.step('the product switcher has it, as the product in use', async () => {
      const shown = page.locator('[data-part="switcher-name"]');
      await expect(shown).toHaveText(prefix); // the rail shows the prefix, whole, and keeps the name as its tooltip
      await expect(shown).toHaveAttribute('title', name);
      const clipped = await shown.evaluate((element) => element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight + 1);
      expect(clipped, 'the prefix is cut').toBe(false);
      const trigger = page.locator('[data-part="trigger"]');
      const crowded = await trigger.evaluate((element) => element.scrollWidth > element.clientWidth);
      expect(crowded, 'the switcher overflows the rail').toBe(false);
      await page.getByRole('button', { name: message('shell.switcher.label', { product: name }) }).click();
      await expect(page.getByRole('option', { name: new RegExp(`^${name}`) })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('option', { name: new RegExp(`^Primero ${taken}`) })).toHaveAttribute('aria-selected', 'false');
    });
  });
});
