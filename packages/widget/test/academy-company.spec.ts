import { DEMO_PEOPLE } from '../dev/demo-people.ts';
import { expectNoSidewaysScroll, newcomer, openAcademy, part, phone, smallTargets, titled } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page, Route } from '@playwright/test';

const FOLLOWS = '&follows=1';
const NAMES = DEMO_PEOPLE.map(({ name }) => name ?? copy('academy.nameless'));
const DAY = '\\d{1,2} [a-z]{3} \\d{4}';

const following = (academy: Locator) => academy.getByRole('button', { name: copy('academy.companyProgress'), exact: true });
const rows = (academy: Locator) => part(academy, 'person-button');
const more = (academy: Locator) => part(academy, 'more-people');
/** The company in pages of a few people, as one with more than a hundred has them. */
const inPagesOf = (page: Page, limit: number) =>
  page.route('**/v1/me/company-progress/people?*', (route: Route) => route.continue({ url: route.request().url().replace(/limit=\d+/, `limit=${String(limit)}`) }));

test.describe('the people of the company in <tasuke-academy> (ADR-0170 §10)', () => {
  test('whoever follows them sees what each did and when, and comes back to where they were, with the keyboard alone @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const others = await openAcademy(page, '', newcomer());
    await expect(part(others, 'section').first()).toBeVisible();
    await expect(following(others)).toHaveCount(0);

    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await following(academy).press('Enter');
    await expect(titled(academy, copy('academy.companyProgress'))).toBeFocused();
    await expect(titled(academy, copy('academy.companyProgress'))).toBeInViewport();
    await expect(rows(academy)).toHaveCount(NAMES.length);
    await expect(rows(academy).first()).toHaveText(new RegExp(`^\\s*${NAMES[0] ?? ''}\\s+Completó 2 rutas y 7 artículos · Aprobó 2 exámenes\\s+Último avance: ${DAY}\\s*$`));

    await rows(academy).nth(3).press('Enter');
    await expect(titled(academy, NAMES[3] ?? '')).toBeFocused();
    await expect(titled(academy, NAMES[3] ?? '')).toBeInViewport();
    await expect(part(academy, 'person-paths')).toHaveCount(0); // they finished none
    await expect(academy.getByRole('region', { name: copy('academy.articles') }).getByRole('listitem')).toHaveText(new RegExp(`Completado el ${DAY}\\s+Examen aprobado el ${DAY}`));
    await academy.getByRole('button', { name: copy('academy.backTo', { place: copy('academy.companyProgress') }) }).press('Enter');
    await expect(rows(academy).nth(3)).toBeFocused();
    await expect(rows(academy).nth(3)).toBeInViewport();
    await part(academy, 'back').press('Enter');
    await expect(following(academy)).toBeFocused();
  });

  test('a company of more than a page grows under who was there, and the focus goes on from the first of those who came', async ({ page }) => {
    await inPagesOf(page, 3);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await following(academy).click();
    await expect(rows(academy)).toHaveCount(3);
    await more(academy).press('Enter');
    await expect(rows(academy)).toHaveCount(6);
    await expect(more(academy)).toBeFocused();
    await more(academy).press('Enter');
    await expect(rows(academy).locator('.article-title')).toHaveText(NAMES);
    await expect(more(academy)).toHaveCount(0);
    await expect(rows(academy).last()).toBeFocused();
  });

  test('a page that cannot be read says so beside its button, which asks for it again', async ({ page }) => {
    await inPagesOf(page, 5);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await following(academy).click();
    await page.route('**/people?*cursor=*', (route: Route) => route.abort());
    await more(academy).press('Enter');
    await expect(academy.getByRole('alert')).toBeInViewport();
    await expect(rows(academy)).toHaveCount(5);
    await expect(more(academy)).toBeFocused();
    await page.unroute('**/people?*cursor=*');
    await more(academy).press('Enter');
    await expect(rows(academy)).toHaveCount(NAMES.length);
    await expect(academy.getByRole('alert')).toHaveCount(0);
  });

  test('the academy of a group shows them too', async ({ page }) => {
    const academy = await openAcademy(page, `&group=1${FOLLOWS}`, newcomer());
    await following(academy).click();
    await expect(rows(academy)).toHaveCount(NAMES.length);
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: the company and its people reflow without scrolling sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await inPagesOf(page, 6);
      const academy = await openAcademy(page, FOLLOWS, newcomer());
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      await expect(following(academy)).toBeVisible();
      await expectNoSidewaysScroll(page);
      await following(academy).click();
      await expect(more(academy)).toBeVisible();
      await expectNoSidewaysScroll(page);
      for (const at of [0, 2]) {
        await rows(academy).nth(at).click();
        await expect(part(academy, 'person-articles')).toBeVisible();
        await expectNoSidewaysScroll(page);
        await part(academy, 'back').click();
      }
    });
  }

  test('everything to press is at least 44 px tall', async ({ page }) => {
    await page.setViewportSize(phone);
    await inPagesOf(page, 3);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await expect(following(academy)).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await following(academy).click();
    await expect(more(academy)).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await rows(academy).first().click();
    await expect(part(academy, 'person-paths')).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
  });
});
