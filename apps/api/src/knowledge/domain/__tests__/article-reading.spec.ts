import { describe, expect, it } from 'vitest';
import { TICKET_OPENED_AFTER_MS, latestPerArticle } from '../article-reading.js';

const at = (iso: string) => new Date(iso);

/** ADR-0170 §4: what a customer read before a ticket. */
describe('the articles a customer read', () => {
  it('are told once each, as they were read last, the newest first', () => {
    const readings = [
      { articleId: 'a', place: 'REQUEST' as const, readAt: at('2026-12-24T09:00:00Z'), resolved: false },
      { articleId: 'b', place: 'ACADEMY' as const, readAt: at('2026-12-24T10:00:00Z'), resolved: null },
      { articleId: 'a', place: 'REQUEST' as const, readAt: at('2026-12-24T11:00:00Z'), resolved: true },
    ];
    expect(latestPerArticle(readings)).toEqual([readings[2], readings[1]]);
    expect(latestPerArticle([])).toEqual([]);
  });

  it('count for the tickets of the next day', () => {
    expect(TICKET_OPENED_AFTER_MS).toBe(24 * 60 * 60 * 1000);
  });
});
