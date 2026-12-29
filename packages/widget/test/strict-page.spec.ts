import { DEMO_COURSES } from '../dev/demo-articles.ts';
import type { DemoCourse } from '../dev/demo-articles.ts';
import { goTo, newcomer, openAcademy, part } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page, Route } from '@playwright/test';

// A product may forbid inline styles in its page (`style-src` without 'unsafe-inline'), and the README asks nothing for them: what an element measures for itself is written through the
// CSSOM, never in a `style` attribute, which such a page ignores.
const forbidInlineStyles = (page: Page) =>
  page.route('**/harness/*.html*', async (route: Route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "style-src 'self'" } });
  });

const desktop = { width: 1280, height: 860 };
/** The course that gives a certificate without an exam. */
const COURSE = DEMO_COURSES[1] as DemoCourse;

async function boxOf(locator: Locator): Promise<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('the element is not laid out');
  return box;
}

test.describe('in a page that forbids inline styles', () => {
  test('the progress of the company keeps its list, with what is open beside it', async ({ page }) => {
    await forbidInlineStyles(page);
    await page.setViewportSize(desktop);
    const academy = await openAcademy(page, '&follows=1', newcomer());
    await goTo(academy, copy('academy.companyProgress'));
    await expect(part(academy, 'company-detail')).toBeVisible();
    const [first, last, detail, card] = await Promise.all([part(academy, 'person-button').first(), part(academy, 'person-button').last(), part(academy, 'company-detail'), academy.locator('.backdrop').first()].map(boxOf));
    expect(detail?.x).toBeGreaterThan((first?.x ?? 0) + (first?.width ?? 0));
    expect(card?.y).toBeLessThanOrEqual(first?.y ?? 0);
    expect((card?.y ?? 0) + (card?.height ?? 0)).toBeGreaterThanOrEqual((last?.y ?? 0) + (last?.height ?? 0)); // one card behind them all
  });

  test('a certificate keeps the colours of its brand, in the list and by itself', async ({ page }) => {
    await forbidInlineStyles(page);
    await page.route('**/v1/me/certificates**', async (route: Route) => {
      const answered = await route.fetch();
      type Brand = { readonly brand: object };
      const body = (await answered.json()) as Brand & { readonly items?: readonly Brand[] };
      const branded = <T extends Brand>(of: T): T => ({ ...of, brand: { ...of.brand, header: '#0f766e', accent: '#0f766e' } });
      return route.fulfill({ response: answered, json: body.items === undefined ? branded(body) : { items: body.items.map(branded) } });
    });
    const academy = await openAcademy(page, '', newcomer());
    await goTo(academy, copy('academy.courses'));
    await part(academy, 'course-button').filter({ hasText: COURSE.title }).click();
    await part(academy, 'course-continue').click();
    await part(academy, 'complete').click();
    await expect(part(academy, 'step-count')).toContainText('2');
    await part(academy, 'complete').click();
    await part(academy, 'see-certificate').click();
    const band = part(academy, 'certificate-brand');
    await expect(band).toHaveCSS('background-color', 'rgb(15, 118, 110)');
    await part(academy, 'crumb').first().click();
    await goTo(academy, copy('academy.myCertificates'));
    await expect(part(academy, 'certificate-sheet').locator('.sheet-band')).toHaveCSS('background-color', 'rgb(15, 118, 110)');
  });

  test('the bar of a file going up says how much of it did', async ({ host }) => {
    const { page, panel } = host;
    await forbidInlineStyles(page);
    await host.open();
    await host.control('/upload-delay', { ms: 1500 });
    await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
    await panel.locator('tasuke-new-ticket input[type="file"]').setInputFiles({ name: 'factura.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    const bar = panel.getByRole('progressbar');
    await expect(bar).toBeVisible();
    const done = bar.locator('span');
    expect(await done.evaluate((span) => span.style.width)).toBe(`${(await bar.getAttribute('aria-valuenow')) ?? ''}%`);
  });
});
