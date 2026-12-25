import { randomBytes } from 'node:crypto';
import { expect, test as base } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { translateAcademy } from '../../src/i18n/academy-messages.ts';
import type { AcademyMessageKey } from '../../src/i18n/academy-messages.ts';
import type { RealStack } from './real-stack.ts';
import { stackPorts } from './ports.ts';
import { startRealStack } from './stack.ts';
import type { Locale, MessageKey } from '../../src/i18n/messages.ts';

/** Copy from the production catalogs, so a change of wording does not break the tests (playwright skill). */
export const copy = (key: MessageKey | AcademyMessageKey, params?: Record<string, string>, locale: Locale = 'es'): string => translateAcademy(locale, key, params);

export interface HostOptions {
  readonly lang?: Locale;
  readonly brand?: 'off';
  readonly theme?: boolean;
  /** The value of the `theme` attribute of the launcher; left out, no attribute. Apart from `theme`, which turns on the host's own variables. */
  readonly colorTheme?: string;
  /** The value of the `font` attribute of the launcher (`brand` or `host`); left out, no attribute. */
  readonly font?: string;
  /** The value of the `variant` attribute of the launcher (`case` or `chat`); left out, no attribute. */
  readonly variant?: string;
  /** `group`: the fake's product group, mounted with `group-key` (ADR-0116 §2); `both`: a product key and a group key at once. Left out, the product. */
  readonly key?: 'group' | 'both';
  /** The real API of the stack (W5e) and the product to talk to, across origins; left out, the fake of the host, on its own origin. */
  readonly api?: { readonly url: string; readonly productId: string };
}

export interface WidgetHost {
  /** The customer of this test: nobody else's tickets are visible (each test is a world of its own). */
  readonly customer: string;
  readonly page: Page;
  readonly launcher: Locator;
  readonly panel: Locator;
  open(options?: HostOptions): Promise<void>;
  events(): Promise<Array<{ type: string; detail: Record<string, unknown> }>>;
  tokenRequests(): Promise<boolean[]>;
  /** What an agent or time would do in the real system, through the fake's controls. */
  control(path: string, body?: unknown): Promise<void>;
}

export const test = base.extend<{ host: WidgetHost }, { realStack: RealStack }>({
  /**
   * The real stack (MongoDB, the API, the development identity provider) for the tests that ask for it, once per worker: a run of the fake-only specs never starts
   * it, and a failure to start it fails only those tests. Specs that use it run serially, so one worker per browser project owns that project's ports.
   */
  realStack: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads what a fixture needs from this pattern; this one needs no other fixture
    async ({}, use, workerInfo) => {
      const signingKeyPem = process.env['WIDGET_DEMO_SIGNING_KEY'];
      if (signingKeyPem === undefined) throw new Error('playwright.config.ts sets WIDGET_DEMO_SIGNING_KEY for the development host and the real stack');
      // Each browser project has ports of its own: the projects run at once, and each runs the real-API spec in one worker (serial).
      const running = await startRealStack(signingKeyPem, stackPorts(workerInfo.project.name));
      await use(running.stack);
      await running.stop();
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  host: async ({ page, request }, use) => {
    const customer = `c-${randomBytes(5).toString('hex')}`;
    const launcher = page.locator('tasuke-launcher');
    await use({
      customer,
      page,
      launcher,
      panel: launcher.locator('[part~="panel"]'),
      async open(options = {}) {
        const query = new URLSearchParams({ customer });
        if (options.lang !== undefined) query.set('lang', options.lang);
        if (options.brand !== undefined) query.set('brand', options.brand);
        if (options.theme === true) query.set('theme', '1');
        if (options.colorTheme !== undefined) query.set('colorTheme', options.colorTheme);
        if (options.font !== undefined) query.set('font', options.font);
        if (options.variant !== undefined) query.set('variant', options.variant);
        if (options.key !== undefined) query.set('key', options.key);
        if (options.api !== undefined) {
          query.set('api', options.api.url);
          query.set('product', options.api.productId);
        }
        await page.goto(`/harness/launcher.html?${query.toString()}`);
        await expect(launcher.locator('[part~="launcher-button"]')).toBeVisible();
      },
      events: () => page.evaluate(() => (window as unknown as { __events: Array<{ type: string; detail: Record<string, unknown> }> }).__events),
      tokenRequests: () => page.evaluate(() => (window as unknown as { __tokenRequests: boolean[] }).__tokenRequests),
      async control(path, body = {}) {
        const answer = await request.post(`/__fake${path}`, { data: body });
        expect(answer.status()).toBe(204);
      },
    });
  },
});

export { expect };
