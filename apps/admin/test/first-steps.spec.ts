import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { signIn } from './support/seed';

/** SP-13d through the panel, on the real API of a self-hosted installation (single mode): the organization administrator follows the first steps until they put them away. */
test.describe('the first steps of a claimed installation', () => {
  test('follows the first steps from the card to their page, explains JIT for a provider of the environment and puts them away', async ({ page }) => {
    const tag = randomBytes(4).toString('hex');
    const person = { subject: `e2e-installer-${tag}`, email: `ines@acme-${tag}.example.test` };
    const admin = await platformAdminClient();
    const { id } = await admin.agentsRegister({ displayName: 'Inés Instaladora', email: person.email });
    await admin.agentsLinkIdentity(id, { provider: agent.provider, subject: person.subject });
    await admin.agentsMarkPlatformAdmin(id);
    await signIn(page, person);

    await test.step('the card of the shell leads to the first steps', async () => {
      const card = page.locator('[data-part="first-steps-card"]');
      await expect(card).toBeVisible();
      await card.getByRole('link', { name: message('firstSteps.card.open') }).click();
      await expect(page.getByRole('heading', { level: 1, name: message('firstSteps.title') })).toBeVisible();
      await expect(page.locator('[data-part="first-steps-card"]')).toHaveCount(0);
    });

    await test.step('each step is said done or pending, and JIT is explained for the provider of the environment', async () => {
      const steps = page.locator('[data-part="step"]');
      await expect(steps).toHaveCount(5);
      await expect(page.locator('[data-step="CREATE_PRODUCT"] [data-part="state"]')).toHaveText(/.+/);
      const jit = page.locator('[data-step="ENABLE_JIT"]');
      await expect(jit.locator('[data-part="state"]')).toHaveText(message('firstSteps.pending'));
      await expect(jit).toContainText(message('firstSteps.jit.domain', { domain: `acme-${tag}.example.test` }));
      await expect(jit.locator('[data-part="jit-environment"]')).toContainText(`"allowedDomains": ["acme-${tag}.example.test"]`);
      await expect(jit.locator('[data-part="enable-jit"]')).toHaveCount(0);
    });

    await test.step('a click anywhere on a step goes to its screen, where the card says what is left', async () => {
      const title = await page.locator('[data-step="REVIEW_TRIAGE"] h3').boundingBox(); // the title, not the words of the link: the whole row is the link
      expect(title).not.toBeNull();
      await page.mouse.click(title!.x + 8, title!.y + title!.height / 2);
      await page.waitForURL(/\/triage$/);
      await expect(page.locator('[data-part="first-steps-card"]')).toBeVisible();
      await page.goto('/platform/first-steps');
      await expect(page.locator('[data-part="step"]')).toHaveCount(5);
    });

    await test.step('putting them away hides the card for the organization', async () => {
      await page.getByRole('button', { name: message('firstSteps.dismiss') }).click();
      await expect(page.locator('[data-part="dismissed"]')).toHaveText(message('firstSteps.dismissed'));
      await page.goto('/inbox');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('[data-part="first-steps-card"]')).toHaveCount(0);
    });
  });
});
