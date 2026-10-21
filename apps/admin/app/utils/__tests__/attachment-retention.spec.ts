import { describe, expect, it } from 'vitest';
import { asksConfirmation, parseRetentionDays, RETENTION_DAYS, RETENTION_STARTS } from '../attachment-retention';

/** ADR-0072 §5, §6, §10: what the «Retención de datos» page checks before it asks the API. */
describe('the attachment retention in the panel', () => {
  it('takes whole days from a week to ten years, and nothing else', () => {
    expect(RETENTION_DAYS).toEqual({ min: 7, max: 3650 });
    expect(parseRetentionDays('7')).toBe(7);
    expect(parseRetentionDays(' 3650 ')).toBe(3650);
    for (const text of ['6', '3651', '30.5', '', 'abc', '1e2', '-30']) expect(parseRetentionDays(text), text).toBeUndefined();
  });

  it('counts from the resolved ticket or from the upload, never «keep forever»', () => {
    expect(RETENTION_STARTS).toEqual(['TICKET_RESOLVED', 'UPLOADED']);
  });

  it('asks before the first save, and before any save that deletes files at the next run', () => {
    expect(asksConfirmation({ configured: false }, { count: 0 })).toBe(true);
    expect(asksConfirmation({ configured: true }, { count: 3 })).toBe(true);
    expect(asksConfirmation({ configured: true }, { count: 0 })).toBe(false);
  });
});
