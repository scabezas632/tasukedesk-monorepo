import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { startDesignServer } from './support/design-server';
import type { DesignServer } from './support/design-server';
import { agent, ports, urls } from './support/ports';
import { signIn } from './support/seed';

/**
 * Pictures of the component catalog for design review: `E2E_SCREENSHOTS=1 corepack pnpm turbo run test:e2e --filter=admin` writes them to apps/admin/.impeccable/review/ (git-ignored). The catalog
 * exists only in development, so this spec starts a development server of its own (on its own port, apart from the one of design.spec.ts).
 */
test.skip(process.env.E2E_SCREENSHOTS === undefined, 'screenshots are taken on request (E2E_SCREENSHOTS=1)');
const directory = fileURLToPath(new URL('../.impeccable/review/', import.meta.url));

test.describe('screenshots of the component catalog', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ baseURL: urls.designShots });
  let server: DesignServer | undefined;
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    server = await startDesignServer(ports.designShots, urls.designShots);
  });
  test.afterAll(async () => {
    await server?.stop();
  });

  for (const [name, viewport] of [
    ['design', { width: 1440, height: 900 }],
    ['design-mobile', { width: 390, height: 844 }],
  ] as const) {
    test(`the catalog, the whole page, on ${name === 'design' ? 'a desktop' : 'a phone'}`, async ({ page }) => {
      test.setTimeout(240_000);
      mkdirSync(directory, { recursive: true });
      await page.setViewportSize(viewport);
      await signIn(page, agent);
      await page.goto('/_design');
      await expect(page.locator('[data-design-catalog]')).toBeVisible({ timeout: 90_000 });
      await expect(page.locator('[data-design-token]').first()).toBeVisible();
      await page.screenshot({ path: `${directory}${name}.png`, fullPage: true });
    });
  }
});
