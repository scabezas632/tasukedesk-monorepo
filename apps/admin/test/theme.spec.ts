import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { THEME_STORAGE_KEY, themeHeadScript } from '../app/utils/theme-preference';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

const DARK_GROUND = 'rgb(22, 20, 18)';
const LIGHT_GROUND = 'rgb(236, 239, 246)';

/**
 * ADR-0102 §5.1: the theme is the agent's, kept by the API. Each test signs in as an agent of its own, so a choice one test makes never reaches another (the bootstrap
 * administrator is shared by every test of the run).
 */
const ownAgent = async (): Promise<{ subject: string; email: string; displayName: string }> => (await seedWorkspace()).agent;

const selector = (page: Page): Locator => page.getByRole('combobox', { name: message('shell.theme.label') });
const theme = (page: Page): Locator => page.locator('html');
const openLogin = async (page: Page): Promise<void> => {
  await page.goto('/login');
  await expect(selector(page)).toBeVisible();
};
const choose = (page: Page, option: 'system' | 'light' | 'dark'): Promise<string[]> => selector(page).selectOption(option);
const setSystem = (page: Page, colorScheme: 'light' | 'dark'): Promise<void> => page.emulateMedia({ colorScheme });
/** Every access to the storages throws, as in a browser with site data blocked. */
const refuseStorage = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, name, {
        configurable: true,
        get() {
          throw new DOMException('The storage is denied', 'SecurityError');
        },
      });
    }
  });

test.describe('the theme before the first paint (ADR-0097 §6)', () => {
  test('the script is in the head the server delivers, before any stylesheet', async ({ request }) => {
    const html = await (await request.get('/login')).text();
    const head = html.slice(0, html.indexOf('</head>'));
    const script = head.indexOf(themeHeadScript);
    const stylesheet = head.search(/<link[^>]*rel="?stylesheet/);
    expect(script, 'the script is in the head, unescaped').toBeGreaterThan(-1);
    expect(stylesheet, 'the page has a stylesheet to compare with').toBeGreaterThan(-1);
    expect(script).toBeLessThan(stylesheet);
    expect(head.lastIndexOf('<script', script), 'an inline classic script: nothing to wait for').toBe(head.lastIndexOf('<script>', script));
  });

  test('a dark preference never shows light: the attribute is dark before the body exists, and was never anything else', async ({ page }) => {
    await page.addInitScript((key) => {
      localStorage.setItem(key, 'dark');
      const trail: string[] = [];
      (window as unknown as { themeTrail: string[] }).themeTrail = trail;
      new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'attributes') trail.push(`was:${String(record.oldValue)}`);
          for (const node of record.addedNodes) if (node.nodeName === 'BODY' || (node.nodeName === 'LINK' && (node as HTMLLinkElement).rel === 'stylesheet')) trail.push(node.nodeName);
        }
      }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-theme'], attributeOldValue: true });
    }, THEME_STORAGE_KEY);
    await openLogin(page);
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    const trail = await page.evaluate(() => (window as unknown as { themeTrail: string[] }).themeTrail);
    expect(trail[0], 'the attribute is set first, from nothing').toBe('was:null');
    expect(trail).toContain('BODY');
    expect(trail).toContain('LINK');
    expect(trail.filter((entry) => entry.startsWith('was:') && entry !== 'was:null' && entry !== 'was:dark')).toEqual([]);
  });

  test('the head alone paints dark: without the scripts of the app the page is already on the dark ground', async ({ page }) => {
    await page.addInitScript((key) => localStorage.setItem(key, 'dark'), THEME_STORAGE_KEY);
    await page.route('**/_nuxt/**/*.js', (route) => route.abort());
    await page.goto('/login');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    await expect(theme(page)).toHaveCSS('background-color', DARK_GROUND);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark');
  });
});

test.describe('the preference on the login page', () => {
  test('is on system by default, with the current option exposed', async ({ page }) => {
    await openLogin(page);
    await expect(selector(page)).toHaveValue('system');
    await expect(selector(page).getByRole('option', { selected: true })).toHaveText(message('shell.theme.options.system'));
    await expect(selector(page).getByRole('option')).toHaveText([message('shell.theme.options.system'), message('shell.theme.options.light'), message('shell.theme.options.dark')]);
  });

  test('a dark choice paints at once and survives a reload', async ({ page }) => {
    await openLogin(page);
    await choose(page, 'dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    await expect(theme(page)).toHaveCSS('background-color', DARK_GROUND);
    expect(await page.evaluate((key) => localStorage.getItem(key), THEME_STORAGE_KEY)).toBe('dark');
    await page.reload();
    await expect(selector(page)).toHaveValue('dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
  });

  test('a choice made before signing in is the one on the rail, and it survives logging out', async ({ page }) => {
    await openLogin(page);
    await choose(page, 'dark');
    await signIn(page, await ownAgent());
    await expect(selector(page)).toHaveValue('dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: message('auth.logout.action') }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(selector(page)).toHaveValue('dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
  });
});

test.describe('the preference on every screen before sign-in (ADR-0101)', () => {
  test('the invitation and the setup carry the selector, and a choice made there is the login\'s', async ({ page }) => {
    await page.goto('/invitation');
    await expect(page.getByTestId('invitation-error')).toHaveText(message('errors.INVITATION_INVALID'));
    await choose(page, 'dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    await page.goto('/setup');
    await expect(page.getByRole('heading', { name: message('auth.setup.title') })).toBeVisible();
    await expect(selector(page)).toHaveValue('dark');
    await openLogin(page);
    await expect(selector(page)).toHaveValue('dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
  });
});

test.describe('system follows the system (ADR-0097 §3)', () => {
  for (const [colorScheme, ground] of [['dark', DARK_GROUND], ['light', LIGHT_GROUND]] as const) {
    test(`opens ${colorScheme} when the system is ${colorScheme}, and writes the resolved value`, async ({ page }) => {
      await setSystem(page, colorScheme);
      await openLogin(page);
      await expect(theme(page)).toHaveAttribute('data-theme', colorScheme);
      await expect(theme(page)).toHaveCSS('background-color', ground);
    });
  }

  test('changes live while on system, and stops on a fixed choice', async ({ page }) => {
    await setSystem(page, 'light');
    await openLogin(page);
    await setSystem(page, 'dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    await setSystem(page, 'light');
    await expect(theme(page)).toHaveAttribute('data-theme', 'light');

    await choose(page, 'light');
    await setSystem(page, 'dark');
    await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
    await expect(theme(page)).toHaveAttribute('data-theme', 'light');

    await choose(page, 'system');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
  });

  test('changes live inside the panel too', async ({ page }) => {
    await setSystem(page, 'light');
    await signIn(page, await ownAgent());
    await setSystem(page, 'dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
  });

  test('changes live on a page the agent has not touched the selector of', async ({ page }) => {
    await setSystem(page, 'light');
    await page.goto('/invitation');
    await expect(page.getByRole('heading', { name: message('auth.invitation.title') })).toBeVisible();
    await expect(page.getByTestId('invitation-error')).toHaveText(message('errors.INVITATION_INVALID')); // the page ended here, with no redirect to come
    await expect(theme(page)).toHaveAttribute('data-theme', 'light');
    await expect(selector(page)).toHaveValue('system'); // ADR-0101: the invitation carries the selector too, and nobody chose
    // the app is mounted, so the plugin already ran its first apply: from here only its listener can repaint
    await setSystem(page, 'dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
  });
});

test.describe('a browser that refuses the storage (ADR-0097 §5)', () => {
  test('renders on system, with no error, and still lets the agent change the theme of this visit', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await refuseStorage(page);
    await setSystem(page, 'dark');
    await openLogin(page);
    await expect(selector(page)).toHaveValue('system');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    await setSystem(page, 'light');
    await expect(theme(page)).toHaveAttribute('data-theme', 'light');
    await choose(page, 'dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    expect(errors).toEqual([]);
  });

  test('lets the agent sign in and work on system', async ({ page }) => {
    await refuseStorage(page);
    await setSystem(page, 'dark');
    const agent = await ownAgent();
    await signIn(page, agent);
    await expect(page.getByTestId('agent-name')).toHaveText(agent.displayName);
    await expect(selector(page)).toHaveValue('system');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
  });
});

test.describe('the selector on the rail (ADR-0097 §4)', () => {
  test('sits beside the logout, and a choice survives a reload', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, await ownAgent());
    const rail = page.locator('#rail');
    await expect(rail.getByRole('combobox', { name: message('shell.theme.label') })).toBeVisible();
    await expect(rail.locator('.rail__foot').getByRole('button', { name: message('auth.logout.action') })).toBeVisible();
    await expect(rail.locator('.rail__foot').getByRole('combobox', { name: message('shell.theme.label') })).toHaveValue('system');
    await choose(page, 'dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(selector(page)).toHaveValue('dark');
    await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
  });

  for (const width of [390, 320]) {
    test(`is in the drawer of a ${String(width)} px phone, whole on the screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await signIn(page, await ownAgent());
      await page.getByRole('button', { name: message('shell.menu') }).click();
      await expect(selector(page)).toBeVisible();
      await selector(page).scrollIntoViewIfNeeded();
      const box = await selector(page).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      await choose(page, 'dark');
      await expect(theme(page)).toHaveAttribute('data-theme', 'dark');
    });
  }
});

test.describe('the selector on the login page of a phone', () => {
  test('does not make the page scroll sideways at 320 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openLogin(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});
