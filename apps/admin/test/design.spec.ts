import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../app/utils/theme-preference';
import { startDesignServer } from './support/design-server';
import type { DesignServer } from './support/design-server';
import { message } from './support/messages';
import { agent, ports, urls } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('the element has no box on the page');
  return found;
}

const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function openEmailHelp(page: Page): Promise<{ readonly field: Locator; readonly help: Locator }> {
  await signIn(page, agent);
  await page.goto('/platform/agents');
  await page.getByRole('button', { name: message('platform.agents.register') }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: message('platform.agents.emailHelpLabel') }).click();
  return { field: dialog.getByLabel(message('platform.agents.emailLabel')), help: dialog.locator('[data-part="content"]') };
}

test.describe('the toggletip of a field', () => {
  for (const [name, viewport] of [
    ['a desktop', { width: 1440, height: 900 }],
    ['a phone', { width: 390, height: 844 }],
  ] as const) {
    test(`never covers the field it explains, and stays on the screen, on ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const { field, help } = await openEmailHelp(page);
      await expect(help).toContainText(message('platform.agents.emailHelp'));
      const text = await box(help);
      expect(overlap(text, await box(field)), 'the text of the toggletip sits over the input').toBe(false);
      for (const input of await page.getByRole('dialog').locator('input').all()) expect(overlap(text, await box(input)), 'the text of the toggletip sits over another input').toBe(false);
      const dialog = await box(page.getByRole('dialog'));
      expect(text.y, 'the text is clipped above the dialog').toBeGreaterThanOrEqual(dialog.y);
      expect(text.y + text.height, 'the text is clipped below the dialog').toBeLessThanOrEqual(dialog.y + dialog.height);
      expect(text.x).toBeGreaterThanOrEqual(0);
      expect(text.x + text.width).toBeLessThanOrEqual(viewport.width);
    });
  }
});

/** One section per token scale, per Ui component and per domain piece. A new Ui component adds its `ui-<name>` here (frontend-clients skill). */
const SECTIONS = [
  'tokens-color',
  'tokens-triage',
  'tokens-type',
  'tokens-space',
  'tokens-shape',
  'tokens-layout',
  'ui-button',
  'ui-input',
  'ui-color-field',
  'ui-select',
  'ui-multi-select',
  'ui-date-range',
  'ui-range-calendar',
  'ui-checkbox',
  'ui-switch',
  'ui-option-cards',
  'ui-dialog',
  'ui-tabs',
  'ui-resize-handle',
  'ui-field-help',
  'ui-state',
  'ui-notice',
  'ui-icon',
  'ui-sort-header',
  'ui-toast',
  'ui-chip',
  'ui-menu',
  'ui-state-tag',
  'domain-band',
  'domain-seal',
  'domain-stamp',
  'domain-note',
  'domain-tasu',
  'domain-auth-frame',
  'domain-conflict',
] as const;

const tokensCss = readFileSync(new URL('../app/assets/css/tokens.css', import.meta.url), 'utf8');
const tokenNames = [...tokensCss.matchAll(/^\s*(--[\w-]+)\s*:/gm)].map((match) => match[1]!);

test.describe('the component catalog, in development', () => {
  test.describe.configure({ mode: 'serial' }); // one development server for the whole group
  test.use({ baseURL: urls.design });
  let server: DesignServer | undefined;
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    server = await startDesignServer(ports.design, urls.design);
  });
  test.afterAll(async () => {
    await server?.stop();
  });

  async function open(page: Page, viewport = { width: 1440, height: 900 }): Promise<string[]> {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('console', (entry) => {
      if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
    });
    await page.setViewportSize(viewport);
    // An agent of its own: the theme is the agent's, kept by the API (ADR-0102 §5.1), so a choice one test leaves never reaches the next.
    await signIn(page, (await seedWorkspace()).agent);
    await page.goto('/_design');
    await expect(page.locator('[data-design-catalog]')).toBeVisible({ timeout: 90_000 });
    return problems;
  }

  test('renders every section, with no console error', async ({ page }) => {
    test.setTimeout(240_000);
    const problems = await open(page);
    for (const id of SECTIONS) await expect(page.locator(`[data-design-section="${id}"]`), id).toBeVisible();
    await expect(page.locator('[data-design-section]')).toHaveCount(SECTIONS.length);
    expect(problems).toEqual([]);
  });

  // ADR-0100: the ring of a control filled with the action lies past --focus-offset, on the layer, never on the fill (2.49:1 in dark). The stylesheets are read by contrast.spec.ts; this reads
  // the ring the browser computes for every control of the catalog filled with the action, whatever classes its template gives it.
  test('draws the focus ring of every control filled with the action off the control, as the browser computes it', async ({ page }) => {
    test.setTimeout(240_000);
    await open(page);
    const count = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--color-action)';
      document.body.append(probe);
      const action = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const filled = [...document.querySelectorAll<HTMLElement>('[data-design-catalog] :is(button, a[href])')].filter((element) => getComputedStyle(element).backgroundColor === action && !element.matches(':disabled') && element.checkVisibility());
      filled.forEach((element, index) => element.setAttribute('data-filled-action', String(index)));
      return filled.length; // the ones on view: a closed dialog's buttons are filled too, but nobody can reach them
    });
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
      const control = page.locator(`[data-filled-action="${String(index)}"]`);
      // A key first, so the page is in keyboard modality and the focus shows its ring, as it does for an agent who reaches the control with the keyboard.
      await page.keyboard.press('Shift');
      const atRest = await control.evaluate((element) => getComputedStyle(element).boxShadow);
      await control.focus();
      await expect(control).toBeFocused();
      const ring = await control.evaluate((element) => {
        const style = getComputedStyle(element);
        return { shown: element.matches(':focus-visible'), style: style.outlineStyle, offset: Number.parseFloat(style.outlineOffset), shadow: style.boxShadow };
      });
      const name = (await control.textContent())?.trim() ?? String(index);
      expect(ring.shown, name).toBe(true);
      expect(ring.style, name).not.toBe('none');
      expect(ring.offset, name).toBeGreaterThan(0);
      // A line the control has at rest is not its ring: today, in a calendar, is marked inside its day.
      if (ring.shadow !== atRest) expect(ring.shadow, name).not.toContain('inset');
    }
  });

  test('draws every token of tokens.css from the stylesheet, so the catalog never drifts', async ({ page }) => {
    test.setTimeout(240_000);
    await open(page);
    expect(tokenNames.length).toBeGreaterThan(40);
    for (const name of tokenNames) await expect(page.locator(`[data-design-token="${name}"]`), name).toHaveCount(1);
  });

  test('previews both themes: the page repaints and the catalog says the values of the theme on view', async ({ page }) => {
    test.setTimeout(240_000);
    await open(page);
    const html = page.locator('html');
    const ground = page.locator('[data-design-token="--color-ground"] .tok__value');
    const preview = page.getByRole('group', { name: message('design.theme.label') });
    await expect(html).toHaveAttribute('data-theme', 'light'); // the agent's theme, resolved before the first paint
    await expect(ground).toHaveText('#eceff6');

    await preview.getByRole('button', { name: message('design.theme.dark') }).click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(ground).toHaveText('#161412');
    await expect(page.locator('[data-design-token="--color-action-ink"] .tok__value')).toHaveText('#ffffff');
    await expect(page.locator('[data-design-catalog]')).toHaveCSS('background-color', 'rgb(22, 20, 18)');
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark');

    await preview.getByRole('button', { name: message('design.theme.light') }).click();
    await expect(ground).toHaveText('#eceff6');
    await expect(page.locator('[data-design-catalog]')).toHaveCSS('background-color', 'rgb(236, 239, 246)');
  });

  /** Leaves the catalog the way the panel does, without a load that would run the script of the head again. */
  const leaveWithinTheApp = (page: Page): Promise<void> =>
    page.evaluate(async () => {
      const container = document.querySelector('#__nuxt') as unknown as { __vue_app__: { config: { globalProperties: { $router: { push(path: string): Promise<unknown> } } } } };
      await container.__vue_app__.config.globalProperties.$router.push('/login');
    });
  const previewTheme = (page: Page, theme: 'light' | 'dark'): Promise<void> =>
    page.getByRole('group', { name: message('design.theme.label') }).getByRole('button', { name: message(`design.theme.${theme}`) }).click();

  test('gives the agent their preference back on leaving, whatever was previewed', async ({ page }) => {
    test.setTimeout(240_000);
    await page.addInitScript((key) => localStorage.setItem(key, 'dark'), THEME_STORAGE_KEY);
    await open(page);
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await previewTheme(page, 'light');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await leaveWithinTheApp(page);
    await expect(page.locator('[data-design-catalog]')).toHaveCount(0);
    await expect(html).toHaveAttribute('data-theme', 'dark');
  });

  test('follows the system until a theme is picked, with the control and the values in step', async ({ page }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ colorScheme: 'light' });
    await open(page);
    const html = page.locator('html');
    const ground = page.locator('[data-design-token="--color-ground"] .tok__value');
    const darkControl = page.getByRole('group', { name: message('design.theme.label') }).getByRole('button', { name: message('design.theme.dark') });
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(darkControl).toHaveAttribute('aria-pressed', 'false');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(darkControl).toHaveAttribute('aria-pressed', 'true');
    await expect(ground).toHaveText('#161412');

    await previewTheme(page, 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(false);
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await leaveWithinTheApp(page);
    await expect(page.locator('[data-design-catalog]')).toHaveCount(0);
    await expect(html).toHaveAttribute('data-theme', 'light');
  });

  test('holds the preview while the system changes, and gives back the theme the system has on leaving', async ({ page }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ colorScheme: 'light' });
    await open(page);
    const html = page.locator('html');
    await previewTheme(page, 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
    await expect(html).toHaveAttribute('data-theme', 'light');
    await leaveWithinTheApp(page);
    await expect(page.locator('[data-design-catalog]')).toHaveCount(0);
    await expect(html).toHaveAttribute('data-theme', 'dark');
  });

  test('lifts a dialog to the pop surface in dark and leaves it white in light', async ({ page }) => {
    test.setTimeout(240_000);
    await open(page);
    const dialogSection = page.locator('[data-design-section="ui-dialog"]');
    await dialogSection.getByRole('button', { name: message('design.dialog.open') }).click();
    await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(50, 45, 40)');
  });

  test('shows a dialog that opens and closes, and the toasts it is asked for', async ({ page }) => {
    test.setTimeout(240_000);
    await open(page);
    const dialogSection = page.locator('[data-design-section="ui-dialog"]');
    await dialogSection.getByRole('button', { name: message('design.dialog.open') }).click();
    await expect(page.getByRole('dialog', { name: message('design.dialog.title') })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.locator('[data-design-section="ui-toast"]').getByRole('button', { name: message('design.toast.error') }).click();
    await expect(page.getByRole('alert').filter({ hasText: message('design.toast.errorText') })).toBeVisible();
  });

  test('shows the chip and the menu with their states, and the floating panel is whole on the page', async ({ page }) => {
    test.setTimeout(240_000);
    await open(page);
    await expect(page.locator('[data-design-pending]')).toHaveCount(0);
    const chips = page.locator('[data-design-section="ui-chip"]');
    await expect(chips.locator('li.chip')).toHaveCount(6);
    await expect(chips.getByRole('button', { name: message('design.chip.removeLabel') })).toHaveCount(3);
    await expect(chips.locator('button:disabled')).toHaveCount(2);
    const menus = page.locator('[data-design-section="ui-menu"]');
    await expect(menus.locator('[data-part="menu-trigger"][aria-expanded="true"]')).toHaveCount(2);
    const panel = menus.locator('.menu__panel--floating');
    await expect(panel).toBeVisible();
    const found = await box(panel);
    const trigger = await box(menus.locator('[data-part="menu-trigger"][aria-expanded="true"]').nth(1));
    expect(found.y, 'the floating panel opens under its button').toBeGreaterThanOrEqual(trigger.y + trigger.height);
    await expect(menus.getByRole('button', { name: message('design.menu.label') }).first()).toBeVisible();
  });

  for (const width of [390, 320]) {
    test(`does not scroll sideways at ${String(width)} px`, async ({ page }) => {
      test.setTimeout(240_000);
      await open(page, { width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });
  }
});

test.describe('the component catalog, in production', () => {
  const output = fileURLToPath(new URL('../.output/public/', import.meta.url));

  test('is not in the build the stack serves: no route, no page, no trace in the client files @critical', async ({ page }) => {
    const files = readdirSync(output, { recursive: true, encoding: 'utf8' }).map((entry) => `${output}${entry}`).filter((file) => statSync(file).isFile());
    expect(files.length).toBeGreaterThan(0);
    const traces = files.filter((file) => /\.(js|json|html|css)$/.test(file)).filter((file) => /\/_design|data-design-catalog/.test(readFileSync(file, 'utf8')));
    expect(traces).toEqual([]);

    await signIn(page, agent);
    await page.goto('/_design');
    await expect(page.locator('[data-design-catalog]')).toHaveCount(0);
    await expect(page.getByText('404').first()).toBeVisible();
  });
});
