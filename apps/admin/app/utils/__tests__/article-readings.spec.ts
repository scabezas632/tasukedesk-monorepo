import { describe, expect, it } from 'vitest';
import { answerOf, markOf } from '../article-readings';

/** ADR-0170 §4: the words and the mark of what a customer answered, next to a ticket and on the page of a contact. */
const t = (key: string, values?: Record<string, unknown>): string => (values === undefined ? key : `${key}(${JSON.stringify(values)})`);
const words = 'tickets.detail.articleReadings';

describe('answerOf', () => {
  it.each([
    ['REQUEST', true, 'answer.yes'],
    ['REQUEST', false, 'answer.no'],
    ['REQUEST', null, 'answer.none'],
    ['ACADEMY', true, 'academy.yes'],
    ['ACADEMY', false, 'academy.no'],
    ['ACADEMY', null, 'academy.none'],
  ] as const)('says what was asked in that place: %s, %s', (place, resolved, key) => {
    expect(answerOf({ place, resolved, published: true }, t)).toBe(`${words}.${key}`);
  });

  it('adds that the article is no longer published', () => {
    expect(answerOf({ place: 'REQUEST', resolved: null, published: false }, t)).toBe(`${words}.unpublished({"answer":"${words}.answer.none"})`);
  });
});

describe('markOf', () => {
  it.each([
    [true, 'check', 'success'],
    [false, 'triangle-alert', 'warning'],
    [null, 'minus', 'none'],
  ] as const)('marks the answer %s with its own shape, never by colour alone', (resolved, icon, tone) => {
    expect(markOf(resolved)).toEqual({ icon, tone });
  });
});
