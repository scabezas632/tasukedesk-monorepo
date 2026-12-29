import { DEMO_COURSES } from '../dev/demo-articles.ts';
import { DEMO_PEOPLE } from '../dev/demo-people.ts';
import { expectNoSidewaysScroll, goTo, newcomer, openAcademy, part, phone, smallTargets, titled } from './support/academy.ts';
import { copy, expect, test } from './support/fixtures.ts';
import type { Locator, Page, Route } from '@playwright/test';

const FOLLOWS = '&follows=1';
const NAMES = DEMO_PEOPLE.map(({ name }) => name ?? copy('academy.nameless'));
const START = DEMO_COURSES[0]?.title ?? '';
const DAY = '\\d{1,2} [a-z]{3} \\d{4}';

/** «Avance de tu empresa», of the menu. */
const following = (academy: Locator) => part(academy, 'company-progress');
const follow = (academy: Locator) => goTo(academy, copy('academy.companyProgress'));
const rows = (academy: Locator) => part(academy, 'person-button');
const more = (academy: Locator) => part(academy, 'more-people');
const way = (academy: Locator, by: 'byPerson' | 'bySubject') => academy.getByRole('button', { name: copy(`academy.${by}`), exact: true });
const subjects = (academy: Locator) => part(academy, 'subject-button');
/** What the row that is open shows, and who did it, or what they did. */
const detail = (academy: Locator) => part(academy, 'company-detail');
const did = (academy: Locator) => part(academy, 'accomplishment');
const wide = { width: 1280, height: 860 };
/** Whether the detail stands beside the list, and not under its row. */
const beside = async (academy: Locator, row: Locator): Promise<boolean> => ((await detail(academy).boundingBox())?.x ?? 0) > ((await row.boundingBox())?.x ?? 0) + ((await row.boundingBox())?.width ?? 0);
/** Where the words of something start, whatever room is around them. */
const startOf = (words: Locator): Promise<number> =>
  words.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return Math.round(range.getBoundingClientRect().x);
  });
/** The people in pages of a few, as a company with more than a hundred has them. */
const inPagesOf = (page: Page, limit: number) =>
  page.route(/\/v1\/me\/company-progress\/[^?]+\?/, (route: Route) => route.continue({ url: route.request().url().replace(/limit=\d+/, `limit=${String(limit)}`) }));

test.describe('the progress of the company in <tasuke-academy> (ADR-0170 §10)', () => {
  test('whoever follows them sees what each did and when, without leaving the list, with the keyboard alone @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const others = await openAcademy(page, '', newcomer());
    await expect(part(others, 'topic-button').first()).toBeVisible();
    await expect(following(others)).toHaveCount(0);

    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await follow(academy);
    await expect(rows(academy)).toHaveCount(NAMES.length);
    await expect(rows(academy).first()).toHaveAccessibleName(new RegExp(`^${NAMES[0] ?? ''} ${DAY} 2 rutas, 2 cursos, 7 artículos, 2 exámenes$`));
    await expect(detail(academy)).toHaveCount(0); // nothing opens by itself on a phone

    await rows(academy).nth(3).press('Enter');
    await expect(rows(academy).nth(3)).toBeFocused();
    await expect(rows(academy).nth(3)).toHaveAttribute('aria-expanded', 'true');
    await expect(academy.getByRole('region', { name: NAMES[3] ?? '' })).toBeVisible();
    await expect(did(academy)).toHaveCount(1);
    await expect(did(academy).getByRole('cell').first()).toHaveText('Cambiar los datos de facturación');
    expect(await beside(academy, rows(academy).nth(3))).toBe(false);
    await rows(academy).nth(3).press('Enter');
    await expect(detail(academy)).toHaveCount(0);
    await expect(rows(academy).nth(3)).toBeFocused();
  });

  test('a wide academy shows both, with the first of the list open, and says it with crumbs and not the menu @critical', async ({ page }) => {
    await page.setViewportSize(wide);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await follow(academy);
    await expect(detail(academy)).toBeVisible();
    await expect(titled(academy, copy('academy.companyProgress'))).toBeFocused();
    await expect(rows(academy).first()).toHaveAttribute('aria-expanded', 'true');
    await expect(rows(academy).first()).toHaveAccessibleName(new RegExp(`^${NAMES[0] ?? ''} Último avance: ${DAY}$`));
    expect(await beside(academy, rows(academy).first())).toBe(true);
    await expect(part(academy, 'menu')).toBeHidden();
    await expect(academy.getByRole('searchbox')).toBeHidden();
    await expect(part(academy, 'crumbs')).toBeVisible();
    await expect(academy.getByRole('table', { name: '' }).first()).toBeVisible();
    await expect(academy.getByRole('columnheader', { name: copy('academy.examPassedColumn') }).first()).toBeVisible();

    await rows(academy).last().press('Enter');
    await expect(rows(academy).last()).toBeFocused();
    await expect(academy.getByRole('region', { name: copy('academy.nameless') })).toBeInViewport();
    await rows(academy).last().press('Enter'); // the open one stays
    await expect(rows(academy).last()).toHaveAttribute('aria-expanded', 'true');

    await part(academy, 'crumb').click();
    await expect(titled(academy, copy('academy.homeTitle'))).toBeFocused();
    await expect(part(academy, 'menu')).toBeVisible();
  });

  test('they also see who did each course and each article @critical', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await follow(academy);
    await expect(way(academy, 'byPerson')).toHaveAttribute('aria-pressed', 'true');
    await way(academy, 'bySubject').press('Enter');
    await expect(way(academy, 'bySubject')).toHaveAttribute('aria-pressed', 'true');
    await expect(way(academy, 'bySubject')).toBeFocused();
    await expect(rows(academy)).toHaveCount(0);
    await expect(academy.getByRole('list', { name: copy('academy.courses') }).getByRole('button')).toHaveCount(DEMO_COURSES.length);

    const start = subjects(academy).filter({ hasText: START });
    await expect(start).toHaveAccessibleName(new RegExp(`^${START} ${DAY} Completado por 1 persona · Examen aprobado por 2 personas$`));
    await start.press('Enter');
    await expect(start).toBeFocused();
    await expect(did(academy)).toHaveText([new RegExp(`Andrea Muñoz`), new RegExp(`Íñigo Paredes`)]);
    await expect(did(academy).first().getByRole('cell')).toHaveCount(3);
    await way(academy, 'byPerson').press('Enter');
    await expect(rows(academy)).toHaveCount(NAMES.length);
    await expect(detail(academy)).toHaveCount(0);
  });

  test('a phone shows the first six things of somebody, and the others when it is asked', async ({ page }) => {
    await page.setViewportSize(phone);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await follow(academy);
    await rows(academy).first().click();
    await expect(did(academy).filter({ visible: true })).toHaveCount(6);
    await part(academy, 'show-others').press('Enter');
    await expect(did(academy).filter({ visible: true })).toHaveCount(11);
    await expect(did(academy).nth(6)).toBeFocused();
    await expect(part(academy, 'show-others')).toHaveCount(0);
  });

  test('a company of more than a page grows under who was there, and the focus goes on from the first of those who came', async ({ page }) => {
    await inPagesOf(page, 3);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await follow(academy);
    await expect(rows(academy)).toHaveCount(3);
    await more(academy).press('Enter');
    await expect(rows(academy)).toHaveCount(6);
    await expect(more(academy)).toBeFocused();
    await more(academy).press('Enter');
    await expect(rows(academy).locator('.article-title')).toHaveText(NAMES);
    await expect(more(academy)).toHaveCount(0);
    await expect(rows(academy).last()).toBeFocused();
  });

  test('so does who did one of them, where nothing is pressed', async ({ page }) => {
    await inPagesOf(page, 3);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await follow(academy);
    await way(academy, 'bySubject').click();
    await subjects(academy).filter({ hasText: 'por 4 personas' }).click();
    await expect(did(academy)).toHaveCount(3);
    await more(academy).press('Enter');
    await expect(did(academy)).toHaveCount(4);
    await expect(more(academy)).toHaveCount(0);
    await expect(did(academy).last()).toBeFocused();
    await expect(did(academy).last()).toBeInViewport();
  });

  test('«Ver más personas» lines up with the names it is under, in the list and in what a course opens', async ({ page }) => {
    await inPagesOf(page, 3);
    for (const size of [phone, wide]) {
      await page.setViewportSize(size);
      const academy = await openAcademy(page, FOLLOWS, newcomer());
      await follow(academy);
      await expect(more(academy)).toBeVisible();
      expect(await startOf(more(academy))).toBe(await startOf(rows(academy).first().locator('.article-title')));
      await way(academy, 'bySubject').click();
      await subjects(academy).filter({ hasText: 'por 4 personas' }).click();
      await expect(more(academy)).toBeVisible();
      expect(await startOf(more(academy))).toBe(await startOf(did(academy).first().getByRole('cell').first()));
    }
  });

  test('a page that cannot be read says so beside its button, which asks for it again', async ({ page }) => {
    await inPagesOf(page, 5);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await follow(academy);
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

  test('a company of a hundred, with long names, is read wide and on a phone without scrolling sideways', async ({ page }) => {
    const name = 'a'.repeat(80);
    const items = Array.from({ length: 100 }, (_, at) => ({ id: `0198f0c1-7b2e-7c3a-9d41-0000000a${String(at).padStart(4, '0')}`, name: at === 0 ? name : `Persona ${String(at)}`, learningPathCount: 1, courseCount: 2, articleCount: 7, examCount: 2, lastAt: '2026-12-22T15:00:00.000Z' }));
    await page.route('**/company-progress/people?*', (route: Route) => route.fulfill({ json: { total: 100, items, nextCursor: null } }));
    const title = 'T'.repeat(200);
    await page.route('**/company-progress/people/*', (route: Route) => route.fulfill({ json: { id: items[0]?.id, name, learningPaths: [], courses: [], articles: [{ id: items[1]?.id, title, completedAt: '2026-12-22T15:00:00.000Z', passedAt: '2026-12-22T15:00:00.000Z' }] } }));
    for (const viewport of [wide, { width: 320, height: 640 }]) {
      await page.setViewportSize(viewport);
      const academy = await openAcademy(page, FOLLOWS, newcomer());
      await follow(academy);
      if (viewport.width === 320) await rows(academy).first().click();
      await expect(did(academy)).toHaveCount(1);
      await expectNoSidewaysScroll(page);
      await rows(academy).nth(60).click();
      await expect(rows(academy).nth(60)).toHaveAttribute('aria-expanded', 'true');
      await expect(rows(academy).nth(60)).toBeInViewport();
      await expect(detail(academy)).toBeInViewport();
    }
  });

  test('the academy of a group shows them too', async ({ page }) => {
    const academy = await openAcademy(page, `&group=1${FOLLOWS}`, newcomer());
    await follow(academy);
    await expect(rows(academy)).toHaveCount(NAMES.length);
    await way(academy, 'bySubject').click();
    await expect(subjects(academy).filter({ hasText: START })).toBeVisible();
  });

  for (const zoom of ['100%', '200%']) {
    test(`320 px wide, text at ${zoom}: the company and its people reflow without scrolling sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await inPagesOf(page, 6);
      const academy = await openAcademy(page, FOLLOWS, newcomer());
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
      await part(academy, 'menu-button').click();
      await expect(following(academy)).toBeVisible();
      await expectNoSidewaysScroll(page);
      await following(academy).click();
      await expect(more(academy)).toBeVisible();
      await expectNoSidewaysScroll(page);
      for (const at of [0, 2]) {
        await rows(academy).nth(at).click();
        await expect(part(academy, 'person-articles')).toBeAttached();
        await expectNoSidewaysScroll(page);
      }
      await inPagesOf(page, 1);
      await way(academy, 'bySubject').click();
      await expect(subjects(academy).first()).toBeVisible();
      await expectNoSidewaysScroll(page);
      await subjects(academy).filter({ hasText: START }).click();
      await expect(more(academy)).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  }

  test('everything to press is at least 44 px tall', async ({ page }) => {
    await page.setViewportSize(phone);
    await inPagesOf(page, 3);
    const academy = await openAcademy(page, FOLLOWS, newcomer());
    await part(academy, 'menu-button').click();
    await expect(following(academy)).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await following(academy).click();
    await expect(more(academy)).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await rows(academy).first().click();
    await expect(part(academy, 'person-courses')).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await way(academy, 'bySubject').click();
    await expect(subjects(academy).first()).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
    await subjects(academy).filter({ hasText: 'por 4 personas' }).click();
    await expect(more(academy)).toBeVisible();
    expect(await smallTargets(academy)).toEqual([]);
  });
});
