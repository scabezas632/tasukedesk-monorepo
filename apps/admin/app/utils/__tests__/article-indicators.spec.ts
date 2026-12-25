import { describe, expect, it } from 'vitest';
import type { TicketTopicCount, Topic } from '@tasuke/sdk';
import { MAX_UNCOVERED_TOPICS, resolvedPercent, unanswered, uncoveredTopics } from '../article-indicators';

const tally = (overrides: object = {}) => ({ shown: 10, opened: 6, resolved: 2, unresolved: 1, tickets: 1, ...overrides });

/** ADR-0170 §4: what the editor reads of the articles. */
describe('how an article did', () => {
  it('is the share of «Sí» among those who answered, and nothing while nobody did', () => {
    expect(resolvedPercent(tally())).toBe(67);
    expect(resolvedPercent(tally({ resolved: 0 }))).toBe(0);
    expect(resolvedPercent(tally({ resolved: 0, unresolved: 0 }))).toBeNull();
  });

  it('counts whoever left without answering apart, never as a yes', () => {
    expect(unanswered(tally())).toBe(3);
    expect(unanswered(tally({ opened: 3 }))).toBe(0);
  });
});

describe('the topics without an article', () => {
  const topic = (id: string, name: string, parentTopicId: string | null = null, archived = false): Topic => ({ id, productId: 'p1', name, parentTopicId, depth: parentTopicId === null ? 1 : 2, archived });
  const count = (topicId: string | null, tickets: number, capped = false): TicketTopicCount => ({ topicId, count: tickets, capped });
  const TOPICS = [topic('t1', 'Cuenta'), topic('t2', 'Clave', 't1'), topic('t3', 'Pagos'), topic('t4', 'Vieja', null, true)];

  it('are those with tickets that no published article names, by their path and in the order they come', () => {
    expect(uncoveredTopics([count('t2', 1000, true), count(null, 40), count('t3', 9), count('t1', 2)], TOPICS, [{ topicIds: ['t3'] }, { topicIds: [] }])).toEqual([
      { id: 't2', path: ['Cuenta', 'Clave'], count: 1000, capped: true },
      { id: 't1', path: ['Cuenta'], count: 2, capped: false },
    ]);
  });

  it('say that a topic lacks its own article even where the one above it has one', () => {
    expect(uncoveredTopics([count('t2', 5)], TOPICS, [{ topicIds: ['t1'] }]).map(({ id }) => id)).toEqual(['t2']);
  });

  it('leave out what no article may have: an archived topic, or one the product does not have', () => {
    expect(uncoveredTopics([count('t4', 9), count('other', 3)], TOPICS, [])).toEqual([]);
  });

  it('are the first ones only', () => {
    const many = Array.from({ length: MAX_UNCOVERED_TOPICS + 5 }, (_, index) => topic(`m${index}`, `Tema ${index}`));
    expect(uncoveredTopics(many.map(({ id }) => count(id, 1)), many, []).map(({ id }) => id)).toEqual(many.slice(0, MAX_UNCOVERED_TOPICS).map(({ id }) => id));
  });
});
