import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** The paper page of the sign-in frame (`AuthFrame`): a layer that paints the base surface. */
const PAGE_LAYER = '.auth-frame__page';

/**
 * Where a field lies. Every pop layer of the panel (dialog, menu, product switcher, context menu) lifts `--color-surface` to `--color-surface-pop` on itself, so what lies on it takes
 * that surface too. The screens before sign-in have none since they moved onto the frame (DESIGN.md, 2026-11-05: the login card left the Pop layer), so a field «on the pop
 * layer» lies in a holder on the page that makes the same declaration.
 */
type Layer = 'page' | 'pop';

interface Painted {
  readonly background: string;
  readonly placeholder: string;
  readonly placeholderOpacity: string;
}

/** What the panel paints for an element placed on a layer of the login page. */
const paintedOn = async (page: Page, layer: Layer, html: string): Promise<Painted> =>
  page.evaluate(
    ([host, kind, markup]) => {
      const holder = document.createElement('div');
      if (kind === 'pop') holder.style.setProperty('--color-surface', 'var(--color-surface-pop)');
      holder.innerHTML = markup;
      document.querySelector(host)!.append(holder);
      const element = holder.firstElementChild!;
      const placeholder = getComputedStyle(element, '::placeholder');
      return { background: getComputedStyle(element).backgroundColor, placeholder: placeholder.color, placeholderOpacity: placeholder.opacity };
    },
    [PAGE_LAYER, layer, html] as const,
  );

/** What the browser paints for the same element with none of the panel's styles: an empty frame of this page. */
const backgroundByBrowser = async (page: Page, html: string): Promise<string> =>
  page.evaluate(async (markup) => {
    const frame = document.createElement('iframe');
    frame.srcdoc = `<!doctype html><body>${markup}</body>`;
    await new Promise((resolve) => {
      frame.addEventListener('load', resolve, { once: true });
      document.body.append(frame);
    });
    const content = frame.contentWindow!;
    return content.getComputedStyle(content.document.body.firstElementChild!).backgroundColor;
  }, html);

test.describe('the text fields of base.css', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator(PAGE_LAYER)).toBeVisible();
  });

  test.describe('in light, what the browser paints stays', () => {
    for (const html of [
      '<input type="submit">',
      '<input type="button">',
      '<input type="reset">',
      '<input type="text" disabled>',
      '<input disabled>',
      '<textarea disabled></textarea>',
      '<input type="text">',
      '<textarea></textarea>',
      '<input type="text" readonly>',
    ]) {
      test(`on ${html}`, async ({ page }) => {
        expect((await paintedOn(page, 'pop', html)).background).toBe(await backgroundByBrowser(page, html));
      });
    }
  });

  test.describe('in dark', () => {
    test.beforeEach(async ({ page }) => {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    });

    for (const html of ['<input type="text">', '<input>', '<input type="search">', '<textarea></textarea>']) {
      test(`${html} takes the surface of the pop layer it lies on, and of the page elsewhere`, async ({ page }) => {
        expect((await paintedOn(page, 'pop', html)).background).toBe('rgb(46, 42, 37)');
        expect((await paintedOn(page, 'page', html)).background).toBe('rgb(32, 29, 26)');
      });
    }

    test('a placeholder is the muted ink, whole', async ({ page }) => {
      const painted = await paintedOn(page, 'pop', '<input placeholder="x">');
      expect(painted.placeholder).toBe('rgb(185, 176, 163)');
      expect(painted.placeholderOpacity).toBe('1');
    });

    test('a button-type input is not given a field surface', async ({ page }) => {
      expect((await paintedOn(page, 'pop', '<input type="submit">')).background).not.toBe('rgb(46, 42, 37)');
    });
  });
});
