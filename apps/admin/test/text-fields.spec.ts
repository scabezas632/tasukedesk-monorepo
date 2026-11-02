import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const POP_LAYER = '.login__card';
const PAGE_LAYER = '.login';

interface Painted {
  readonly background: string;
  readonly placeholder: string;
}

/** What the panel paints for an element placed on a layer of the login page. */
const paintedOn = async (page: Page, layer: string, html: string): Promise<Painted> =>
  page.evaluate(
    ([host, markup]) => {
      const holder = document.createElement('div');
      holder.innerHTML = markup!;
      document.querySelector(host!)!.append(holder);
      const element = holder.firstElementChild!;
      return { background: getComputedStyle(element).backgroundColor, placeholder: getComputedStyle(element, '::placeholder').color };
    },
    [layer, html],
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
    await expect(page.locator(POP_LAYER)).toBeVisible();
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
        expect((await paintedOn(page, POP_LAYER, html)).background).toBe(await backgroundByBrowser(page, html));
      });
    }
  });

  test.describe('in dark', () => {
    test.beforeEach(async ({ page }) => {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    });

    for (const html of ['<input type="text">', '<input>', '<input type="search">', '<textarea></textarea>']) {
      test(`${html} takes the surface of the pop layer it lies on, and of the page elsewhere`, async ({ page }) => {
        expect((await paintedOn(page, POP_LAYER, html)).background).toBe('rgb(41, 50, 87)');
        expect((await paintedOn(page, PAGE_LAYER, html)).background).toBe('rgb(28, 35, 64)');
      });
    }

    test('a placeholder is the muted ink, whole', async ({ page }) => {
      expect((await paintedOn(page, POP_LAYER, '<input placeholder="x">')).placeholder).toBe('rgb(179, 187, 210)');
      const opacity = await page.evaluate(() => {
        const field = document.createElement('input');
        document.querySelector('.login__card')!.append(field);
        return getComputedStyle(field, '::placeholder').opacity;
      });
      expect(opacity).toBe('1');
    });

    test('a button-type input is not given a field surface', async ({ page }) => {
      expect((await paintedOn(page, POP_LAYER, '<input type="submit">')).background).not.toBe('rgb(41, 50, 87)');
    });
  });
});
