import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { urls } from './support/ports';
import { seedWorkspace, signIn } from './support/seed';

/** ADR-0170 §7: how the certificates of a product look, chosen with a preview. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const words = (key: string, values: Record<string, string> = {}) => message(`dojo.certificateDesign.${key}`, values);
const option = (page: Page, of: 'header' | 'frame', value: string) => page.locator(`input[name="certificate-${of}"][value="${value}"]`);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const save = (page: Page) => button(page, message('config.widget.save'));
const field = (page: Page, key: 'heading' | 'name' | 'role') => page.getByLabel(words(`texts.${key}`), { exact: true });
const sheet = (page: Page) => part(page, 'sheet');

const shots = process.env.E2E_SCREENSHOTS === '1';
/** A picture of the sheet alone, to compare with the one the API draws. */
const drawing = async (page: Page, name: string): Promise<void> => {
  const size = page.viewportSize();
  if (!shots || !size) return;
  // As tall as the sheet needs, or the edge of the window and the bar of a phone end up in the picture.
  await page.setViewportSize({ width: size.width, height: 3200 });
  await sheet(page).screenshot({ path: `.impeccable/review/certificate-${name}.png` });
  await page.setViewportSize(size);
};

/** A logo of the brand, drawn in the browser, which reads on the paper and on the band. */
async function logoOf(page: Page): Promise<File> {
  const url = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 440, height: 128 });
    const pen = canvas.getContext('2d');
    if (pen === null) return '';
    pen.fillStyle = 'orange';
    pen.fillRect(0, 0, 440, 128);
    pen.fillStyle = 'white';
    pen.fillRect(24, 24, 80, 80);
    pen.font = 'bold 56px sans-serif';
    pen.fillText('Obra Pro', 156, 84);
    return canvas.toDataURL('image/png');
  });
  return new File([Buffer.from(url.split(',')[1] ?? '', 'base64')], 'logo.png', { type: 'image/png' });
}

/** Nothing of the sheet is wider than the sheet. */
async function fits(page: Page): Promise<void> {
  expect(await sheet(page).evaluate((drawn) => drawn.scrollWidth - drawn.clientWidth)).toBeLessThanOrEqual(0);
}

test('the administrator opens the design of the certificates from its card, changes it, is asked on leaving, saves it and finds it again @critical', async ({ page }) => {
  test.setTimeout(240_000);
  const world = await seedWorkspace();
  // This stack names no public address, so the API says its logos are at the development one: they are fetched from where it listens.
  await page.route('http://localhost:3000/**', async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace('http://localhost:3000', urls.api) }) }));
  await signIn(page, world.agent);
  await page.goto('/dojo/settings');
  await part(page, 'public-certificates').getByRole('link', { name: message('dojo.settings.certificates.customize') }).click();
  await expect(page).toHaveURL(/\/dojo\/settings\/certificate$/);
  await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeVisible();
  await expect(page.getByRole('navigation', { name: message('shell.nav.label') }).locator('[aria-current="page"]')).toHaveText([message('shell.dojo.settings')]);
  // No name of the academy and no logo yet.
  await expect(part(page, 'certificate-no-name')).toContainText(words('noName'));
  await expect(part(page, 'certificate-logo')).toContainText(words('logo.none'));
  await expect(save(page)).toBeDisabled();
  await picture(page, 'certificate-no-name-no-logo');

  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { academyName: 'Academia Obra Pro' });
  await page.reload();
  await expect(part(page, 'certificate-no-name')).toHaveCount(0);
  await expect(sheet(page)).toContainText('Academia Obra Pro');
  await picture(page, 'certificate-no-logo');
  await world.asAgent.productBrandUploadLogo(world.productId, 'light', { file: await logoOf(page) });
  await page.reload();
  await expect.poll(() => sheet(page).locator('img').evaluate((logo: HTMLImageElement) => logo.naturalWidth)).toBeGreaterThan(0);
  await picture(page, 'certificate-open');

  // Every header and every frame, drawn at once.
  for (const header of ['logo', 'name', 'band']) {
    await option(page, 'header', header).check();
    for (const frame of ['plain', 'none', 'classic']) {
      await option(page, 'frame', frame).check();
      await expect(sheet(page)).toHaveClass(new RegExp(`sheet--${frame}`));
      await fits(page);
      await drawing(page, `sheet-${header}-${frame}`);
    }
  }
  await option(page, 'header', 'logo').check();
  await option(page, 'frame', 'plain').check();
  await page.getByRole('switch', { name: words('medal.label') }).click();
  await picture(page, 'certificate-logo-plain');
  await option(page, 'header', 'name').check();
  await option(page, 'frame', 'none').check();
  await picture(page, 'certificate-name-none');

  await page.getByRole('tab', { name: words('texts.en') }).click();
  await field(page, 'heading').fill('Diploma');
  await field(page, 'name').fill('Elena Prado');
  await field(page, 'role').fill('Head of training');
  await expect(sheet(page)).toContainText('Diploma');
  await expect(sheet(page)).toContainText('This certifies that');
  await expect(sheet(page)).toContainText('Elena Prado');
  await picture(page, 'certificate-english');
  await option(page, 'header', 'logo').check();
  await option(page, 'frame', 'plain').check();
  await drawing(page, 'signed-logo-plain');
  await option(page, 'header', 'name').check();
  await option(page, 'frame', 'none').check();
  await button(page, words('preview.annulled')).click();
  await expect(sheet(page)).toContainText('Annulled');
  await picture(page, 'certificate-annulled');
  await option(page, 'header', 'band').check();
  await option(page, 'frame', 'classic').check();
  await drawing(page, 'annulled-band-classic');
  await option(page, 'header', 'name').check();
  await option(page, 'frame', 'none').check();
  await button(page, words('preview.valid')).click();
  await button(page, words('preview.phone')).click();
  await picture(page, 'certificate-phone-preview');
  await drawing(page, 'phone-name-none');
  await button(page, words('preview.desktop')).click();

  // Leaving asks, and staying keeps everything.
  await page.getByRole('link', { name: message('dojo.settings.title'), exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(message('config.unsavedChanges.text'));
  await dialog.getByRole('button', { name: message('config.unsavedChanges.stay') }).click();
  await expect(field(page, 'name')).toHaveValue('Elena Prado');

  // A role without a name is said at the field and not sent.
  await field(page, 'name').fill('');
  await save(page).click();
  await expect(page.getByText(words('errors.roleWithoutName'))).toBeVisible();
  await expect(field(page, 'name')).toBeFocused();
  await picture(page, 'certificate-role-without-name');
  await field(page, 'name').fill('Elena Prado');

  await save(page).click();
  await expect(page.getByText(words('saved'))).toBeVisible();
  await expect(part(page, 'certificate-unsaved')).toHaveCount(0);
  await page.reload();
  await expect(option(page, 'header', 'name')).toBeChecked();
  await expect(option(page, 'frame', 'none')).toBeChecked();
  await expect(page.getByRole('switch', { name: words('medal.label') })).not.toBeChecked();
  await expect(field(page, 'name')).toHaveValue('Elena Prado');
  await page.getByRole('tab', { name: words('texts.en') }).click();
  await expect(field(page, 'heading')).toHaveValue('Diploma');

  // Long words stay inside the sheet, wide and narrow.
  await option(page, 'header', 'logo').check();
  await option(page, 'frame', 'classic').check();
  await field(page, 'heading').fill('x'.repeat(40));
  await field(page, 'name').fill('N'.repeat(80));
  await field(page, 'role').fill('R'.repeat(80));
  await fits(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await fits(page);
  await button(page, words('preview.phone')).click();
  await fits(page);
  await drawing(page, 'long-320');

  // 1024 and 1280: the three choices stay readable.
  for (const width of shots ? [1024, 1280] : []) {
    await page.setViewportSize({ width, height: 800 });
    await page.screenshot({ path: `.impeccable/review/certificate-${width}.png`, fullPage: true });
  }
});

test('the keyboard alone reaches every choice of the design', async ({ page }) => {
  const world = await seedWorkspace();
  await signIn(page, world.agent);
  await page.goto('/dojo/settings/certificate');
  await expect(option(page, 'header', 'band')).toBeChecked();
  const reached = new Set<string>();
  await page.getByRole('link', { name: message('dojo.settings.title'), exact: true }).first().focus();
  for (let step = 0; step < 30; step += 1) {
    await page.keyboard.press('Tab');
    reached.add(await page.evaluate(() => {
      const at = document.activeElement as HTMLInputElement | null;
      return at === null ? '' : at.getAttribute('name') || at.getAttribute('role') || at.closest('[data-part]')?.getAttribute('data-part') || at.textContent?.trim() || '';
    }));
  }
  for (const name of ['certificate-header', 'certificate-frame', 'switch', 'tab', 'certificate-title', 'certificate-name', 'certificate-role', words('preview.valid'), words('preview.phone')]) expect([...reached]).toContain(name);
  await option(page, 'frame', 'classic').focus();
  await page.keyboard.press('ArrowRight');
  await expect(option(page, 'frame', 'plain')).toBeChecked();
  await save(page).press('Enter');
  await expect(page.getByText(words('saved'))).toBeVisible();
});
