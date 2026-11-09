import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';

/** A real PNG of one pixel: the API reads the type from the bytes, and the browser draws the preview. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const composer = (page: Page): Locator => detail(page).locator('[data-part="reply-composer"]');
const field = (page: Page): Locator => composer(page).locator('[data-part="rich-text-field"]');
const bar = (page: Page): Locator => composer(page).getByRole('toolbar', { name: message('tickets.editor.toolbar') });
const tool = (page: Page, key: string): Locator => bar(page).locator(`[data-tool="${key}"]`);

/** Where the text box is on the screen: what must not move while the agent uses the bar. */
async function place(box: Locator): Promise<{ top: number; height: number }> {
  const rect = await box.boundingBox();
  if (rect === null) throw new Error('the text box is not on the screen');
  return { top: Math.round(rect.y), height: Math.round(rect.height) };
}

/** The bar is one row: every button it shows starts at the same height, and the bar is 44 px high. */
async function expectOneRow(page: Page): Promise<void> {
  const rows = await bar(page).evaluate((element) => {
    const tops = [...element.querySelectorAll('button')].map((button) => Math.round(button.getBoundingClientRect().top + button.getBoundingClientRect().height / 2));
    return { centres: [...new Set(tops)].length, height: Math.round(element.getBoundingClientRect().height) };
  });
  expect(rows.centres, 'every button of the bar sits on one line').toBe(1);
  expect(rows.height).toBeGreaterThanOrEqual(44);
  expect(rows.height).toBeLessThanOrEqual(45); // 44 px and its top edge
}

/**
 * The composer's bar (option B of 2026-11-08): the tools sit in one row under the text inside the same frame, and pressing any of them, switching to the formatting tools
 * or opening a panel never moves the text box, because a pressed tool never grows and a panel is a layer over the text.
 */
test.describe('the composer bar', () => {
  test.use({ viewport: { width: 1440, height: 900 } }); // the 460 px ticket pane of the design: one known width, one known path to every tool

  test('pressing a tool, switching with Aa or opening a panel leaves the text box where it is, on a bar of one row', async ({ page }) => {
    test.setTimeout(90_000);
    const world = await seedWorkspace();
    const { number } = await world.openTicket({ body: 'No veo la factura' });
    await signIn(page, world.agent);
    await page.goto('/inbox');
    await page.getByRole('row').filter({ hasText: number }).getByRole('link', { name: number }).click();
    await detail(page).locator('[data-part="open-reply"]').click();
    await field(page).click();
    await page.keyboard.type('Hola Jane, te adjunto la captura');
    await composer(page).locator('[data-part="rich-image-input"]').setInputFiles({ name: 'captura.png', mimeType: 'image/png', buffer: PIXEL });
    await expect(field(page).locator('img.rich__image')).toHaveCount(1);
    await expect(composer(page).locator('[data-part="attachment-item"]')).toHaveAttribute('data-state', 'ready');
    await expectOneRow(page);
    await composer(page).locator('[data-part="reply-hint"]').scrollIntoViewIfNeeded(); // the whole composer in sight: a click never has to scroll to reach a tool
    const before = await place(field(page));
    const unmoved = async (what: string): Promise<void> => expect(await place(field(page)), what).toEqual(before);

    await test.step('Aa and the formatting tools', async () => {
      await tool(page, 'format').click();
      await expect(tool(page, 'bold')).toBeVisible();
      await unmoved('after Aa');
      await expectOneRow(page);
      await tool(page, 'bold').click();
      await expect(tool(page, 'bold')).toHaveAttribute('aria-pressed', 'true');
      await unmoved('after bold');
      await expect(tool(page, 'bold')).toHaveCSS('font-weight', await tool(page, 'italic').evaluate((element) => getComputedStyle(element).fontWeight)); // pressed is never bolder
      await tool(page, 'more').click();
      await expect(composer(page).locator('[data-part="more-menu"]')).toBeVisible();
      await unmoved('with ⋯ open');
      await page.keyboard.press('Escape');
      await expect(tool(page, 'more')).toBeFocused();
      await tool(page, 'format').click();
      await expect(tool(page, 'link')).toBeVisible();
      await unmoved('back to the insert tools');
    });

    await test.step('each panel opens over the text', async () => {
      for (const [key, part] of [['link', 'link-form'], ['emoji', 'emoji-picker']] as const) {
        await tool(page, key).click();
        await expect(composer(page).locator(`[data-part="${part}"]`)).toBeVisible();
        await unmoved(`with the ${key} panel open`);
        await page.keyboard.press('Escape');
        await expect(composer(page).locator(`[data-part="${part}"]`)).toBeHidden();
        await expect(tool(page, key)).toBeFocused();
      }
      await field(page).locator('img.rich__image').click(); // the image selected: its alternative text can be written
      // In the 460 px pane, beside Send, the alternative text does not fit the bar: it lives in ⋯, opens from there, and Escape goes back to ⋯.
      await expect(tool(page, 'imageAlt')).toHaveCount(0);
      await tool(page, 'more').click();
      await unmoved('with ⋯ open in the insert tools');
      await composer(page).locator('[data-part="more-menu"] [data-tool="imageAlt"]').click();
      await expect(composer(page).locator('[data-part="image-alt-form"]')).toBeVisible();
      await unmoved('with the alternative text panel open');
      await page.keyboard.press('Escape');
      await expect(tool(page, 'more')).toBeFocused();
      await unmoved('at the end');
    });
  });
});
