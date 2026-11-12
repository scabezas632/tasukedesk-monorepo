import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';
import type { Page, Route } from '@playwright/test';
import type { PublicWidgetAppearance } from '@tasuke/sdk';
import { DEFAULT_APPEARANCE } from '../dev/fake-api.ts';
import { widgetUrl } from './support/ports.ts';

// ADR-0107 points 15, 18, 19 and 21: the product's appearance, read by the widget on connect, between the host and the defaults.
const TEAL = 'rgb(15, 118, 110)';
const TEAL_DARK = 'rgb(94, 234, 212)';
const INDIGO = 'rgb(30, 58, 138)';
const DARK_SURFACE = 'rgb(18, 23, 43)';

const teal = (overrides: Partial<PublicWidgetAppearance> = {}): PublicWidgetAppearance => ({
  ...DEFAULT_APPEARANCE,
  colors: {
    light: { ...DEFAULT_APPEARANCE.colors.light, accent: '#0f766e', headerBackground: '#0f766e' },
    dark: { ...DEFAULT_APPEARANCE.colors.dark, accent: '#5eead4', headerBackground: '#5eead4' },
  },
  radius: 0,
  ...overrides,
});

/** A wide picture (400 × 100), so the header has to scale it down to its box. */
const logoSvg = (fill: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100" viewBox="0 0 400 100"><rect width="400" height="100" rx="12" fill="${fill}"/></svg>`;

/** The product appearance of this page, answered in place of the fake's defaults; `hold` keeps the read waiting until it is released. */
async function serveAppearance(page: Page, appearance: PublicWidgetAppearance, options: { hold?: Promise<void> } = {}): Promise<void> {
  await page.route('**/v1/widget/appearance', async (route: Route) => {
    await options.hold;
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { etag: '"teal"', 'cache-control': 'no-cache' }, body: JSON.stringify(appearance) });
  });
  await page.route('**/logos/**', (route: Route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: logoSvg(route.request().url().endsWith('dark') ? '#f5f5f4' : '#1c1917') }));
}

async function openPanel(host: WidgetHost) {
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  return host.panel.getByRole('button', { name: copy('myTickets.newTicket') });
}

test.describe('the product appearance (ADR-0107 points 18 and 19)', () => {
  test('a product value applies to the launcher and to the views inside it', async ({ host }) => {
    await serveAppearance(host.page, teal());
    await host.open();
    const fab = host.launcher.locator('[part~="launcher-button"]');
    await expect(fab).toHaveCSS('background-color', TEAL);
    const action = await openPanel(host);
    await expect(action).toHaveCSS('background-color', TEAL); // inside <tasuke-my-tickets>
    await expect(action).toHaveCSS('border-radius', '0px');
    await expect(host.panel.locator('[part~="panel-header"]')).toHaveCSS('background-color', TEAL);
  });

  test('a host CSS property beats it, on the element or on an ancestor', async ({ host }) => {
    await serveAppearance(host.page, teal());
    await host.open({ theme: true }); // html.themed sets --tasuke-accent and --tasuke-radius on the root
    const action = await openPanel(host);
    await expect(action).toHaveCSS('background-color', 'rgb(194, 65, 12)');
    await expect(host.panel.locator('[part~="panel-header"]')).toHaveCSS('background-color', 'rgb(194, 65, 12)'); // the header follows the host's accent
    await host.page.addStyleTag({ content: 'tasuke-launcher { --tasuke-accent: rgb(1, 2, 3); }' });
    await expect(action).toHaveCSS('background-color', 'rgb(1, 2, 3)');
  });

  test('the product\'s theme applies without a theme attribute, and an attribute beats it', async ({ host }) => {
    await serveAppearance(host.page, teal({ theme: 'dark' }));
    await host.open();
    const action = await openPanel(host);
    await expect(host.panel).toHaveCSS('background-color', DARK_SURFACE);
    await expect(action).toHaveCSS('background-color', TEAL_DARK);
    await expect(host.launcher).toHaveCSS('color-scheme', 'dark');

    await host.open({ colorTheme: 'light' });
    await openPanel(host);
    await expect(host.panel).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(action).toHaveCSS('background-color', TEAL);
  });

  test('the product\'s dark palette follows theme="auto" on a dark system', async ({ host }) => {
    await host.page.emulateMedia({ colorScheme: 'dark' });
    await serveAppearance(host.page, teal());
    await host.open({ colorTheme: 'auto' });
    const action = await openPanel(host);
    await expect(action).toHaveCSS('background-color', TEAL_DARK);
    await host.page.emulateMedia({ colorScheme: 'light' });
    await expect(action).toHaveCSS('background-color', TEAL);
  });

  test('the last appearance applies at once on the next visit, before the read answers', async ({ host }) => {
    await serveAppearance(host.page, teal());
    await host.open();
    await expect(host.launcher.locator('[part~="launcher-button"]')).toHaveCSS('background-color', TEAL);
    await host.page.unrouteAll({ behavior: 'wait' });
    let release: () => void = () => undefined;
    await serveAppearance(host.page, teal(), { hold: new Promise<void>((resolve) => (release = resolve)) });
    await host.open();
    await expect(host.launcher.locator('[part~="launcher-button"]')).toHaveCSS('background-color', TEAL);
    release();
  });

  test('a failed read keeps the Tasuke defaults', async ({ host }) => {
    await host.page.route('**/v1/widget/appearance', (route: Route) => route.abort());
    await host.open();
    await expect(host.launcher.locator('[part~="launcher-button"]')).toHaveCSS('background-color', INDIGO);
    await expect(await openPanel(host)).toHaveCSS('background-color', INDIGO);
  });
});

test.describe('Tasu, the seal and the logo (ADR-0107 points 15 and 21)', () => {
  test('a product without Tasu shows the empty state in words only', async ({ host }) => {
    await serveAppearance(host.page, teal({ tasu: false }));
    await host.open();
    await openPanel(host);
    await expect(host.panel.getByText(copy('myTickets.emptyTitle'))).toBeVisible();
    await expect(host.panel.locator('img[part~="tasu"]')).toHaveCount(0);
  });

  test('the product logo fills the brand part, at most 32 × 160 px, the dark one in the dark theme, and brand="off" keeps it', async ({ host }) => {
    // Absolute addresses on the API, as the real read answers them (here the fake's origin).
    await serveAppearance(host.page, teal({ logo: { light: `${widgetUrl}/v1/widget/logos/p1/aaaa-light`, dark: `${widgetUrl}/v1/widget/logos/p1/bbbb-dark` } }));
    await host.open();
    await openPanel(host);
    const logo = host.panel.locator('[part~="panel-header"] [part~="logo"]');
    const light = logo.locator('img.logo-light');
    await expect(light).toBeVisible();
    await expect(logo.locator('img.logo-dark')).toBeHidden();
    await expect(light).toHaveJSProperty('complete', true);
    const box = await light.boundingBox();
    expect(box?.height ?? 0).toBeLessThanOrEqual(32.5);
    expect(box?.width ?? 0).toBeLessThanOrEqual(160.5);
    expect(Math.abs((box?.width ?? 0) / (box?.height ?? 1) - 4)).toBeLessThan(0.1); // never stretched
    await expect(host.panel.locator('[part~="panel-header"] [part~="brand"] svg')).toHaveCount(0);

    await host.open({ colorTheme: 'dark', brand: 'off' });
    await openPanel(host);
    await expect(logo.locator('img.logo-dark')).toBeVisible();
    await expect(logo.locator('img.logo-light')).toBeHidden();

    await host.page.addStyleTag({ content: 'tasuke-launcher::part(logo) { display: none; }' });
    await expect(logo).toBeHidden();
  });
});

// ADR-0107 point 1: the bundled Plus Jakarta Sans, registered as 'Tasuke Sans', is the default; `font="host"` or the product's `host` inherits the page's font
// (the test host writes in Courier New); a host --tasuke-font always wins.
test.describe('the typeface (ADR-0107 point 1)', () => {
  const BRAND = '"Tasuke Sans", system-ui, sans-serif';
  const PAGE = '"Courier New", monospace';

  /** Whether the bundled face is in the document's font set, and loaded. */
  const brandFace = (host: WidgetHost) =>
    host.page.evaluate(async () => {
      await document.fonts.ready;
      const faces = [...document.fonts].filter((face) => face.family.replace(/"/g, '') === 'Tasuke Sans');
      return { faces: faces.length, loaded: faces.every((face) => face.status === 'loaded'), check: document.fonts.check('800 16px "Tasuke Sans"') };
    });

  test('writes in the bundled face by default, titles included, and the face loads from the bundle', async ({ host }) => {
    const requests: string[] = [];
    host.page.on('request', (request) => requests.push(request.url()));
    await host.open();
    const action = await openPanel(host);
    await expect(action).toHaveCSS('font-family', BRAND);
    await expect(host.panel.getByRole('heading', { name: copy('launcher.title') })).toHaveCSS('font-family', BRAND);
    await expect(host.panel.getByRole('heading', { name: copy('myTickets.howItWorks') })).toHaveCSS('font-family', BRAND);
    expect(await brandFace(host)).toEqual({ faces: 1, loaded: true, check: true });
    expect(requests.filter((url) => /fonts\.(googleapis|gstatic)\.com|\.woff2?(\?|$)/.test(url))).toEqual([]); // nothing fetched: the bytes are in the bundle
    await expect(host.page.locator('body')).toHaveCSS('font-family', PAGE); // the page keeps its own
  });

  test('font="host" inherits the page\'s font and registers no face', async ({ host }) => {
    await host.open({ font: 'host' });
    const action = await openPanel(host);
    await expect(action).toHaveCSS('font-family', PAGE);
    await expect(host.panel.getByRole('heading', { name: copy('launcher.title') })).toHaveCSS('font-family', PAGE);
    expect((await brandFace(host)).faces).toBe(0);
  });

  test('a product that asks for the page\'s font gets it, and font="brand" beats the product', async ({ host }) => {
    await serveAppearance(host.page, teal({ font: 'host' }));
    await host.open();
    const action = await openPanel(host);
    await expect(action).toHaveCSS('font-family', PAGE);

    await host.open({ font: 'brand' });
    await openPanel(host);
    await expect(action).toHaveCSS('font-family', BRAND);
    expect(await brandFace(host)).toEqual({ faces: 1, loaded: true, check: true });
  });

  test('a host --tasuke-font wins over the bundled face, whatever the attribute says', async ({ host }) => {
    await host.open({ theme: true, font: 'brand' }); // html.themed sets --tasuke-font and --tasuke-font-heading to Georgia
    const action = await openPanel(host);
    await expect(action).toHaveCSS('font-family', 'Georgia, serif');
    await expect(host.panel.getByRole('heading', { name: copy('launcher.title') })).toHaveCSS('font-family', 'Georgia, serif');
  });
});
