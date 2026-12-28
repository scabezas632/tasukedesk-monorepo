import { expectNoSidewaysScroll, goTo, openAcademy, part, smallTargets } from './support/academy.ts';
import { serveArticles } from './support/articles.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator } from '@playwright/test';

// ADR-0175: the customer makes the text of the widget and of the academy larger or smaller, and the browser remembers it.

const KEY = 'tasuke.widget.text-size';
const fontSize = (locator: Locator): Promise<number> => locator.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));

test.describe('the size of the text', () => {
  test('grows with the keyboard, in the panel and in its views, and is there on the next visit @critical', async ({ host }) => {
    await host.open();
    const { launcher, panel, page } = host;
    const action = panel.getByRole('button', { name: copy('myTickets.newTicket') });
    await launcher.getByRole('button', { name: copy('launcher.open') }).press('Enter');
    const [initial, spacing] = [await fontSize(action), await action.evaluate((element) => getComputedStyle(element).paddingInlineStart)];
    await panel.getByRole('button', { name: copy('textSize.name') }).press('Enter');
    const larger = panel.getByRole('button', { name: copy('textSize.larger') });
    await larger.press('Enter');
    await larger.press('Enter');
    await larger.press('Enter');
    await expect(panel.getByRole('status').filter({ hasText: copy('textSize.name') })).toHaveText(/150\s%/);
    await expect(larger).toBeFocused();
    await expect(larger).toHaveAttribute('aria-disabled', 'true');
    expect(await fontSize(action)).toBeCloseTo(initial * 1.5, 1);
    expect(await action.evaluate((element) => getComputedStyle(element).paddingInlineStart)).toBe(spacing);
    expect(await smallTargets(launcher, 'dialog button:not([part="resize-handle"])')).toEqual([]);
    await page.reload();
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    expect(await fontSize(action)).toBeCloseTo(initial * 1.5, 1);
  });

  test('is one for the academy and the «Ayuda» button of its page, though each is a file of its own', async ({ page }) => {
    const academy = await openAcademy(page, '&widget=1');
    const pill = page.locator('tasuke-launcher').getByRole('button', { name: copy('launcher.open') });
    const [title, help] = [await fontSize(academy.locator('h2').first()), await fontSize(pill)];
    await part(academy, 'text-size-larger').click();
    await expect.poll(() => fontSize(pill)).toBeCloseTo(help * 1.15, 1);
    expect(await fontSize(academy.locator('h2').first())).toBeCloseTo(title * 1.15, 1);
    expect(await smallTargets(academy)).toEqual([]);
  });

  test('at its largest, on the narrowest phone, the header keeps its row and its place, and nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript((key) => localStorage.setItem(key, '150'), KEY);
    await serveArticles(page);
    await page.goto('/?customer=demo-customer');
    const launcher = page.locator('tasuke-launcher');
    const [close, back] = [part(launcher, 'close'), launcher.getByRole('button', { name: copy('launcher.back'), exact: true })];
    /** The way back and the way out side by side, at the top of the window, which the panel itself never scrolls away from. */
    const expectHeader = async (): Promise<void> => {
      await part(launcher, 'panel').evaluate((panel) => panel.scrollTo(0, 1000));
      const [first, last, header] = await Promise.all([back, close, part(launcher, 'panel-header')].map((locator) => locator.boundingBox()));
      expect(header?.y).toBe(0);
      expect(last?.y).toBe(first?.y);
    };
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expectNoSidewaysScroll(page);
    await launcher.getByRole('button', { name: copy('myTickets.all') }).click();
    await expect(launcher.locator('[part~="ticket"]')).toHaveCount(6);
    await expectHeader();
    await expectNoSidewaysScroll(page);
    // A word of a title is never cut in two to leave room for the number of the request.
    const subject = launcher.locator('[part~="ticket-subject"]').filter({ hasText: 'presupuesto' });
    const line = await subject.evaluate((element) => {
      const word = document.createRange();
      const text = [...element.childNodes].find((node) => node.textContent?.includes('presupuesto')) as Text;
      const at = text.data.indexOf('presupuesto');
      word.setStart(text, at);
      word.setEnd(text, at + 'presupuesto'.length);
      return word.getClientRects().length;
    });
    expect(line).toBe(1);
    await back.click();
    await launcher.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await launcher.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    await launcher.getByLabel(copy('newTicket.message')).fill('No puedo entrar desde ayer. Cambié de teléfono y me pide iniciar sesión otra vez.');
    await part(launcher, 'articles-toggle').click();
    await expect(part(launcher, 'article-button')).toHaveCount(3);
    await part(launcher, 'article-button').last().scrollIntoViewIfNeeded();
    await expectHeader();
    await expectNoSidewaysScroll(page);
  });

  test('at its largest, on the narrowest phone, the academy reflows', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript((key) => localStorage.setItem(key, '150'), KEY);
    const academy = await openAcademy(page);
    await expectNoSidewaysScroll(page);
    await goTo(academy, 'Aplicación móvil');
    await expectNoSidewaysScroll(page);
    await academy.getByRole('button', { name: /Recuperar el acceso/ }).click();
    await expect(academy.locator('[part~="inline-image"]')).toBeVisible();
    await expectNoSidewaysScroll(page);
  });
});
