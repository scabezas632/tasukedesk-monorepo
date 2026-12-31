import { randomBytes } from 'node:crypto';
import type { DemoExam } from '../../dev/demo-articles.ts';
import { copy, expect } from './fixtures.ts';
import type { Locator, Page } from '@playwright/test';

export const phone = { width: 390, height: 844 };

/** Somebody who did nothing in the academy yet: what a customer does in it stays for as long as the host runs. */
export const newcomer = (): string => `walker-${randomBytes(4).toString('hex')}`;

export async function openAcademy(page: Page, query = '', customer = 'reader'): Promise<Locator> {
  const academy = page.locator('tasuke-academy');
  await page.goto(`/harness/academy.html?customer=${customer}${query}`);
  await expect(academy.locator('h2').first()).toBeVisible();
  return academy;
}

export const part = (academy: Locator, name: string): Locator => academy.locator(`[part~="${name}"]`);
export const titled = (academy: Locator, name: string): Locator => academy.getByRole('heading', { level: 2, name });

/** To a page of the menu, which a phone has folded, or at the foot of a portal, with the keyboard. `title`: what the page is titled, when it is not its name in the menu. */
export async function goTo(academy: Locator, name: string, title = name): Promise<void> {
  const [folded, listed, tab] = [part(academy, 'menu-button'), part(academy, 'menu-item').filter({ hasText: name }), part(academy, 'page-tab').filter({ hasText: name })];
  const item = (await tab.isVisible()) ? tab : listed;
  if ((await folded.isVisible()) && !(await item.isVisible())) await folded.press('Enter');
  await item.press('Enter');
  await expect(titled(academy, title)).toBeFocused();
}

/** The search, which a phone has behind its button. */
export async function searchField(academy: Locator): Promise<Locator> {
  const [button, field] = [part(academy, 'search-button'), academy.getByRole('searchbox', { name: copy('academy.search') })];
  if (!(await field.isVisible())) await button.click();
  await expect(field).toBeVisible();
  return field;
}

const saidOf = (answer: string): string => (answer === 'TRUE' ? copy('academy.isTrue') : answer === 'FALSE' ? copy('academy.isFalse') : answer);

/** Goes over the questions of an exam from the first one, answers everything right or everything wrong, and stays in what they answered, ready to be sent. */
export async function answer(academy: Locator, { questions }: DemoExam, right: boolean): Promise<void> {
  for (const [at, question] of questions.entries()) {
    const labels = (question.options.length === 0 ? ['TRUE', 'FALSE'] : question.options).filter((option) => question.right.includes(option) === right).map(saidOf);
    await expect(part(academy, 'question-place')).toHaveText(copy('academy.questionPlace', { place: String(at + 1), count: String(questions.length) }));
    for (const label of question.kind === 'SEVERAL' ? labels : labels.slice(0, 1)) await academy.getByLabel(label, { exact: true }).check();
    await part(academy, 'next-question').click();
  }
  await expect(academy.getByRole('heading', { level: 3, name: copy('academy.checkTitle') })).toBeFocused();
}

/** Puts an exam as long as they get (ADR-0170 §6) in place of those of the demo. */
export async function withLongExam(page: Page): Promise<void> {
  await page.route(/\/v1\/me\/exams\/[^/]+$/, async (route) => {
    const response = await route.fetch();
    const exam = (await response.json()) as { questions: Array<{ id: string; text: string }>; questionCount: number };
    const [first] = exam.questions;
    exam.questions = Array.from({ length: 40 }, (_, index) => ({ ...first, id: `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b9${String(index).padStart(3, '0')}`, text: `Pregunta larga ${index + 1}` }));
    exam.questionCount = 40;
    await route.fulfill({ response, json: exam });
  });
}

/** Neither the page nor anything in the element is wider than the window. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const outside = await page.evaluate(() => {
    const root = document.documentElement;
    const inside = [...(document.querySelector('tasuke-academy')?.shadowRoot?.querySelectorAll<HTMLElement>('*') ?? [])];
    // The table scrolls inside its own box (`article-table`), which does fit; what is only for who listens is cut to a point, and what a drawing has, to its own.
    const wide = inside.filter((element) => element.closest('[part~="article-table"] *, .visually-hidden *, svg *') === null && element.getClientRects().length > 0 && element.getBoundingClientRect().right > root.clientWidth + 0.5);
    return { page: root.scrollWidth - root.clientWidth, wide: wide.map((element) => element.getAttribute('part') ?? element.tagName) };
  });
  expect(outside).toEqual({ page: 0, wide: [] });
}

/** What there is to press on screen that is less than 44 px tall, by its part. */
export const smallTargets = (academy: Locator, targets = 'button, input'): Promise<Array<string | null>> =>
  academy.evaluate(
    (element, of) =>
      [...(element.shadowRoot?.querySelectorAll(of) ?? [])].filter((target) => target.getClientRects().length > 0 && target.getBoundingClientRect().height < 44).map((target) => target.getAttribute('part')),
    targets,
  );
