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

const saidOf = (answer: string): string => (answer === 'TRUE' ? copy('academy.isTrue') : answer === 'FALSE' ? copy('academy.isFalse') : answer);

/** Answers what an exam asks: everything right, or everything wrong. */
export async function answer(academy: Locator, { questions }: DemoExam, right: boolean): Promise<void> {
  for (const [at, question] of questions.entries()) {
    const labels = (question.options.length === 0 ? ['TRUE', 'FALSE'] : question.options).filter((option) => question.right.includes(option) === right).map(saidOf);
    const group = academy.getByRole('group').nth(at);
    for (const label of question.kind === 'SEVERAL' ? labels : labels.slice(0, 1)) await group.getByLabel(label, { exact: true }).check();
  }
}

/** Neither the page nor anything in the element is wider than the window. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const outside = await page.evaluate(() => {
    const root = document.documentElement;
    const inside = [...(document.querySelector('tasuke-academy')?.shadowRoot?.querySelectorAll<HTMLElement>('*') ?? [])];
    // The table scrolls inside its own box (`article-table`), which does fit.
    const wide = inside.filter((element) => element.closest('[part~="article-table"] *') === null && element.getClientRects().length > 0 && element.getBoundingClientRect().right > root.clientWidth + 0.5);
    return { page: root.scrollWidth - root.clientWidth, wide: wide.map((element) => element.getAttribute('part') ?? element.tagName) };
  });
  expect(outside).toEqual({ page: 0, wide: [] });
}

/** What there is to press that is less than 44 px tall, by its part. */
export const smallTargets = (academy: Locator, targets = 'button, input'): Promise<Array<string | null>> =>
  academy.evaluate((element, of) => [...(element.shadowRoot?.querySelectorAll(of) ?? [])].filter((target) => target.getBoundingClientRect().height < 44).map((target) => target.getAttribute('part')), targets);
