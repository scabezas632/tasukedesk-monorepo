import { randomBytes } from 'node:crypto';
import { expect, test as base } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { translate } from '../../src/i18n/translate.ts';
import { realStack } from './real-stack.ts';
import type { Locale, MessageKey } from '../../src/i18n/messages.ts';

/** Copy from the production catalog, so a change of wording does not break the tests (playwright skill). */
export const copy = (key: MessageKey, params?: Record<string, string>, locale: Locale = 'es'): string => translate(locale, key, params);

export interface HostOptions {
  readonly lang?: Locale;
  readonly brand?: 'off';
  readonly theme?: boolean;
  /** `real`: the page talks to the real API of the stack (W5e), across origins; left out, to the fake of the host. */
  readonly api?: 'real';
  /** The product key for the real API; left out, the product the stack arranged. */
  readonly product?: string;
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

export const test = base.extend<{ host: WidgetHost }>({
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
        if (options.api === 'real') {
          query.set('api', realStack().apiUrl);
          query.set('product', options.product ?? realStack().productId);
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
