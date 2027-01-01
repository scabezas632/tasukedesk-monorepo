import type { DataRetention } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { asksToConfirm, formOf, longestTicketMonths, parseMonths, raisedAudit, termsOf } from '../data-retention';

const SAVED: DataRetention = {
  ticketMonths: 24,
  auditMonths: 36,
  products: [{ productId: 'p1', ticketMonths: 36 }],
  version: 2,
  configuredAt: '2027-01-02T12:00:00.000Z',
  fixed: { discardedTicketDays: 90, contactMonths: 24, deliveredEventDays: 90 },
};
const form = (over: Partial<ReturnType<typeof formOf>> = {}) => ({ ...formOf(SAVED, ['p1', 'p2']), ...over });

/** ADR-0191 §6: what the page checks before asking the API, which still decides. */
describe('the periods of the data', () => {
  it('are whole months, from one to ten years', () => {
    expect([' 1 ', '120'].map(parseMonths)).toEqual([1, 120]);
    for (const text of ['0', '121', '1.5', '-3', '', 'siempre']) expect(parseMonths(text), text).toBeUndefined();
  });

  it('fill the form as they are, without the products that are gone', () => {
    expect(form()).toEqual({ tickets: '24', audit: '36', products: [{ productId: 'p1', months: '36' }] });
    expect(formOf(SAVED, ['p2']).products).toEqual([]);
  });

  it('are sent only when every one is valid', () => {
    expect(termsOf(form())).toEqual({ ticketMonths: 24, auditMonths: 36, products: [{ productId: 'p1', ticketMonths: 36 }] });
    expect(termsOf(form({ tickets: '' }))).toBeUndefined();
    expect(termsOf(form({ audit: '200' }))).toBeUndefined();
    expect(termsOf(form({ products: [{ productId: 'p1', months: '0' }] }))).toBeUndefined();
    expect(termsOf(form({ audit: '35' }))).toBeUndefined(); // never less than the longest of the tickets
  });

  it('take the audit trail with them when the tickets are kept for longer, and never shorten it', () => {
    expect(longestTicketMonths(form({ tickets: '48' }))).toBe(48);
    expect(raisedAudit(form({ tickets: '48' }))).toBe('48');
    expect(raisedAudit(form({ products: [{ productId: 'p1', months: '60' }] }))).toBe('60');
    expect(raisedAudit(form({ tickets: '12', products: [] }))).toBeUndefined();
    expect(raisedAudit(form({ tickets: 'x', products: [] }))).toBeUndefined();
    expect(raisedAudit(form({ audit: '' }))).toBeUndefined(); // what is not written yet is an error of its own
  });

  it('ask before the first save, before one that reaches tickets and before shortening anything', () => {
    const same = termsOf(form())!;
    const none = { tickets: 0, discarded: 0 };
    expect(asksToConfirm(SAVED, same, none)).toBe(false);
    expect(asksToConfirm(SAVED, { ...same, auditMonths: 48 }, none)).toBe(false);
    expect(asksToConfirm({ ...SAVED, configuredAt: null }, same, none)).toBe(true);
    expect(asksToConfirm(SAVED, same, { tickets: 1, discarded: 0 })).toBe(true);
    expect(asksToConfirm({ ...SAVED, auditMonths: 48 }, same, none)).toBe(true);
    expect(asksToConfirm(SAVED, { ...same, ticketMonths: 23 }, none)).toBe(true);
    expect(asksToConfirm(SAVED, { ...same, products: [] }, none)).toBe(true); // from 36 to the 24 of the organization
    expect(asksToConfirm(SAVED, { ...same, products: [...same.products, { productId: 'p2', ticketMonths: 12 }] }, none)).toBe(true);
  });
});
