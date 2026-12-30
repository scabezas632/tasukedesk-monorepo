import { fileURLToPath } from 'node:url';
import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';

const INDIGO = 'rgb(30, 58, 138)';
const WHITE = 'rgb(255, 255, 255)';
// The dark palette of src/theme/theme.ts; its contrast is asserted in src/theme/__tests__/themes.spec.ts.
const DARK = { accent: 'rgb(165, 180, 252)', accentInk: 'rgb(18, 23, 43)', ink: 'rgb(232, 234, 244)', surface: 'rgb(18, 23, 43)' } as const;

async function openPanel(host: WidgetHost) {
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  return host.panel.getByRole('button', { name: copy('myTickets.newTicket') });
}

test.describe('the theme of the widget', () => {
  test('dark changes the launcher and the view inside it', async ({ host }) => {
    await host.open({ colorTheme: 'dark' });
    const fab = host.launcher.locator('[part~="launcher-button"]');
    await expect(fab).toHaveCSS('background-color', DARK.accent);
    await expect(fab).toHaveCSS('color', DARK.accentInk);
    await expect(fab).toHaveCSS('right', '24px'); // the launcher keeps --_edge for its own spacing
    await expect(host.launcher).toHaveCSS('color-scheme', 'dark');
    const action = await openPanel(host);
    await expect(host.panel).toHaveCSS('background-color', DARK.surface);
    // ADR-0107 point 2: the title sits on the filled header, in the accent's ink; the views write in the ink.
    await expect(host.panel.getByRole('heading', { name: copy('launcher.title') })).toHaveCSS('color', DARK.accentInk);
    await expect(host.panel.locator('[part~="panel-header"]')).toHaveCSS('background-color', DARK.accent);
    await expect(host.panel.getByRole('heading', { name: copy('myTickets.howItWorks') })).toHaveCSS('color', DARK.ink);
    await expect(action).toHaveCSS('background-color', DARK.accent); // inside the shadow root of <tasuke-my-tickets>: the launcher passed it down
    await expect(action).toHaveCSS('color', DARK.accentInk);
    await expect(host.launcher.locator('tasuke-my-tickets')).toHaveCSS('color-scheme', 'dark');
  });

  for (const [title, colorTheme] of [
    ['no attribute', undefined],
    ['an unknown value', 'sepia'],
    ['light', 'light'],
  ] as const) {
    test(`${title} is the light theme, even on a dark system`, async ({ host }) => {
      await host.page.emulateMedia({ colorScheme: 'dark' });
      await host.open(colorTheme === undefined ? {} : { colorTheme });
      const action = await openPanel(host);
      await expect(action).toHaveCSS('background-color', INDIGO);
      await expect(action).toHaveCSS('color', WHITE);
      await expect(host.panel).toHaveCSS('background-color', WHITE);
    });
  }

  test('auto follows the system, also when it changes while the widget is open', async ({ host }) => {
    await host.page.emulateMedia({ colorScheme: 'light' });
    await host.open({ colorTheme: 'auto' });
    const action = await openPanel(host);
    await expect(action).toHaveCSS('background-color', INDIGO);
    await expect(host.launcher).toHaveCSS('color-scheme', 'light');
    await host.page.emulateMedia({ colorScheme: 'dark' });
    await expect(action).toHaveCSS('background-color', DARK.accent);
    await expect(action).toHaveCSS('color', DARK.accentInk);
    await expect(host.panel).toHaveCSS('background-color', DARK.surface);
    await expect(host.launcher).toHaveCSS('color-scheme', 'dark');
  });

  test('a page that asks for no theme keeps its own colour scheme, as before', async ({ host }) => {
    await host.open();
    await expect(host.launcher).toHaveCSS('color-scheme', 'normal');
    await host.open({ colorTheme: 'light' });
    await expect(host.launcher).toHaveCSS('color-scheme', 'light');
  });

  test('the host\'s variables win over the dark defaults', async ({ host }) => {
    await host.open({ theme: true, colorTheme: 'dark' });
    const action = await openPanel(host);
    await expect(action).toHaveCSS('background-color', 'rgb(194, 65, 12)');
    await expect(host.panel).toHaveCSS('background-color', 'rgb(255, 253, 248)');
    await expect(host.panel.getByRole('heading', { name: copy('myTickets.howItWorks') })).toHaveCSS('color', 'rgb(28, 25, 23)');
    await expect(host.panel.locator('[part~="panel-header"]')).toHaveCSS('background-color', 'rgb(194, 65, 12)'); // the header follows the host's accent
    // A host that sets its own accent in dark sets its ink too: nothing else decides it, in either theme.
    await expect(action).toHaveCSS('color', DARK.accentInk);
    await host.page.locator('html').evaluate((root) => root.style.setProperty('--tasuke-accent-ink', 'rgb(1, 2, 3)'));
    await expect(action).toHaveCSS('color', 'rgb(1, 2, 3)');
  });

  test('--tasuke-accent-ink also reaches the light theme', async ({ host }) => {
    await host.open();
    const action = await openPanel(host);
    await host.page.locator('html').evaluate((root) => root.style.setProperty('--tasuke-accent-ink', 'rgb(1, 2, 3)'));
    await expect(action).toHaveCSS('color', 'rgb(1, 2, 3)');
  });

  test('assigned as a property it reflects, drives the CSS and reaches the views', async ({ host }) => {
    await host.open();
    const action = await openPanel(host);
    await expect(action).toHaveCSS('background-color', INDIGO);
    await host.launcher.evaluate((element) => {
      (element as HTMLElement & { theme: string }).theme = 'dark';
    });
    await expect(host.launcher).toHaveAttribute('theme', 'dark');
    await expect(host.launcher.locator('tasuke-my-tickets')).toHaveAttribute('theme', 'dark');
    await expect(action).toHaveCSS('background-color', DARK.accent);
  });
});

test.describe('styling the widget from the host', () => {
  test('the public variables and ::part restyle it; the Tasuke look is the default', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    const action = host.panel.getByRole('button', { name: copy('myTickets.newTicket') });
    await expect(action).toHaveCSS('background-color', 'rgb(30, 58, 138)'); // Tasuke indigo
    await expect(action).toHaveCSS('border-radius', '12px'); // ADR-0107 point 7: controls 12 on the Tasuke radius of 10

    await host.open({ theme: true });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(action).toHaveCSS('background-color', 'rgb(194, 65, 12)');
    await expect(action).toHaveCSS('border-radius', '0px');
    await expect(action).toHaveCSS('font-family', 'Georgia, serif');
    await expect(host.panel).toHaveCSS('background-color', 'rgb(255, 253, 248)');
    await expect(host.panel.getByRole('heading', { name: copy('myTickets.howItWorks') })).toHaveCSS('color', 'rgb(28, 25, 23)');
    await expect(host.panel.locator('[part~="panel-header"]')).toHaveCSS('background-color', 'rgb(194, 65, 12)');
    await expect(host.launcher.locator('[part~="launcher-button"]')).toHaveCSS('border-radius', '8px'); // ::part(launcher-button)
  });

  // ADR-0107 point 15: the header defaults to the accent and its ink; --tasuke-header-bg and --tasuke-header-ink change it, even to a plain header.
  test('the header takes the accent and its ink, and --tasuke-header-bg / --tasuke-header-ink restyle it', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    const header = host.panel.locator('[part~="panel-header"]');
    const title = host.panel.getByRole('heading', { name: copy('launcher.title') });
    await expect(header).toHaveCSS('background-color', 'rgb(30, 58, 138)');
    await expect(title).toHaveCSS('color', 'rgb(255, 255, 255)');
    await host.page.locator('html').evaluate((root) => {
      root.style.setProperty('--tasuke-header-bg', 'var(--tasuke-surface, rgb(255, 255, 255))');
      root.style.setProperty('--tasuke-header-ink', 'rgb(17, 24, 39)');
    });
    await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(title).toHaveCSS('color', 'rgb(17, 24, 39)');
    await expect(host.panel.getByRole('button', { name: copy('common.close'), exact: true })).toHaveCSS('color', 'rgb(17, 24, 39)');
  });

  test('Tasu belongs to the brand layer: brand="off" removes it and keeps the words', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.locator('img[part~="tasu"]')).toBeVisible();
    await expect(host.panel.locator('img[part~="tasu"]')).toHaveAttribute('alt', '');

    await host.open({ brand: 'off' });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(host.panel.getByText(copy('myTickets.emptyTitle'))).toBeVisible();
    await expect(host.panel.locator('img')).toHaveCount(0);
  });

  test('Tasu is the one of the category the brand chose, and the one the widget carries when its image does not load (ADR-0185)', async ({ host }) => {
    const { page } = host;
    await page.route('**/v1/widget/appearance', async (route) => {
      const response = await route.fetch();
      if (response.status() === 304) return route.fulfill({ response }); // the page keeps the one it has
      return route.fulfill({ response, json: { ...((await response.json()) as object), tasuCategory: 'construction' } });
    });
    const tasu = host.panel.locator('img[part~="tasu"]');
    const open = async () => {
      await host.open();
      await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
      await expect(tasu).toBeVisible();
    };
    await page.route('**/v1/widget/tasu/construction/inbox-zero.webp', (route) => route.fulfill({ path: fileURLToPath(new URL('../src/brand/tasu/construction/inbox-zero.webp', import.meta.url)) }));
    await open();
    await expect(tasu).toHaveAttribute('src', /\/v1\/widget\/tasu\/construction\/inbox-zero\.webp$/);
    await expect(tasu).toHaveJSProperty('naturalHeight', 240);

    await page.route('**/v1/widget/tasu/**', (route) => route.abort());
    await open();
    await expect(tasu).toHaveAttribute('src', /^data:image\/webp/);
    await expect(tasu).toHaveJSProperty('complete', true);
    expect(await tasu.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  });

  test('host styles do not leak in, and the widget\'s do not leak out', async ({ host }) => {
    await host.open();
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    const action = host.panel.getByRole('button', { name: copy('myTickets.newTicket') });
    await expect(action).toHaveCSS('text-transform', 'none'); // the host's `button { text-transform: uppercase }` stays outside
    await expect(action).toHaveCSS('letter-spacing', 'normal');
    await expect(host.page.locator('#host-button')).toHaveCSS('text-transform', 'uppercase');
    await expect(host.page.locator('body')).toHaveCSS('font-family', '"Courier New", monospace');
  });
});
