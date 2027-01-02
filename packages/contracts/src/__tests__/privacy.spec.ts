import { describe, expect, it } from 'vitest';
import { configureDataRetentionRequestSchema, confirmErasureRequestSchema, correctPersonRequestSchema, findPersonRequestSchema, keepTicketRequestSchema, listPersonalDataRequestsQuerySchema, markPersonRequestSchema, openPersonalDataRequestRequestSchema, privacyEventSchemas, settleExpiredCopiesRequestSchema, SHOWN_EXPIRED_COPIES, unfreezeContactRequestSchema } from '../index.js';

const REQUEST = '019a0000-0000-7000-8000-0000000000e1';

describe('the contracts of the requests about personal data (ADR-0191)', () => {
  it('takes a request with only what is known, and refuses what it does not declare', () => {
    const least = { kind: 'ERASURE', email: 'ana@example.test', askedOn: '2027-03-08' };
    expect(openPersonalDataRequestRequestSchema.parse(least)).toEqual(least);
    for (const wrong of [{ askedOn: '2027-02-30' }, { kind: 'FORGET' }, { identityCheck: 'PASSPORT' }, { document: 'a copy' }]) {
      expect(openPersonalDataRequestRequestSchema.safeParse({ ...least, ...wrong }).success).toBe(false);
    }
  });

  it('lists the open ones unless it is told otherwise', () => {
    expect(listPersonalDataRequestsQuerySchema.parse({})).toEqual({ state: 'OPEN' });
  });

  it('looks for what they gave unless another text is written, and marks and keeps only from closed lists', () => {
    expect(findPersonRequestSchema.parse({})).toEqual({});
    expect(findPersonRequestSchema.safeParse({ text: ' a ' }).success).toBe(false);
    expect(markPersonRequestSchema.safeParse({ contactIds: [] }).success).toBe(false); // both lists, so that nothing is forgotten by leaving one out
    expect(markPersonRequestSchema.safeParse({ contactIds: Array.from({ length: 51 }, () => REQUEST), copyAddresses: [] }).success).toBe(false);
    expect(keepTicketRequestSchema.safeParse({ reason: 'JUST_IN_CASE' }).success).toBe(false);
  });

  it('corrects a name or an address, and nothing that it does not declare (ADR-0191 §5)', () => {
    expect(correctPersonRequestSchema.parse({ contactId: REQUEST, name: ' Ana ' })).toEqual({ contactId: REQUEST, name: 'Ana' });
    for (const wrong of [{ name: 'Ana' }, { contactId: REQUEST, name: ' ' }, { contactId: REQUEST, company: 'Acme' }]) expect(correctPersonRequestSchema.safeParse(wrong).success).toBe(false);
  });

  it('confirms an erasure with what happens to the issues of Linear, from a closed list, or without it (ADR-0191 §7)', () => {
    expect(confirmErasureRequestSchema.parse({ number: ' PRI-12 ' })).toEqual({ number: 'PRI-12' });
    for (const issues of ['EMPTY', 'DELETE']) expect(confirmErasureRequestSchema.safeParse({ number: 'PRI-12', issues }).success).toBe(true);
    for (const issues of ['KEEP', '', null]) expect(confirmErasureRequestSchema.safeParse({ number: 'PRI-12', issues }).success).toBe(false);
  });

  it('settles the copies of expired tickets that are named, never all of them (ADR-0191 §7)', () => {
    const ids = (count: number) => Array.from({ length: count }, () => REQUEST);
    expect(settleExpiredCopiesRequestSchema.safeParse({ ids: ids(SHOWN_EXPIRED_COPIES) }).success).toBe(true);
    for (const wrong of [{}, { ids: [] }, { ids: ['x'] }, { ids: ids(SHOWN_EXPIRED_COPIES + 1) }]) expect(settleExpiredCopiesRequestSchema.safeParse(wrong).success).toBe(false);
  });

  it('unfreezes nobody unless the officer says that the person was told (ADR-0191 §5)', () => {
    expect(unfreezeContactRequestSchema.parse({ personTold: true })).toEqual({ personTold: true });
    for (const wrong of [{}, { personTold: false }, { personTold: 'yes' }]) expect(unfreezeContactRequestSchema.safeParse(wrong).success).toBe(false);
  });

  it('takes periods from a month to ten years, with what was read and what was confirmed', () => {
    const asked = { ticketMonths: 24, auditMonths: 120, products: [{ productId: REQUEST, ticketMonths: 1 }], expectedVersion: 0, confirmedTickets: 0 };
    expect(configureDataRetentionRequestSchema.parse(asked)).toEqual(asked);
    for (const wrong of [{ ticketMonths: 0 }, { auditMonths: 121 }, { ticketMonths: 1.5 }, { products: [{ productId: REQUEST, ticketMonths: 121 }] }, { confirmedTickets: undefined }, { expectedVersion: undefined }, { forever: true }]) {
      expect(configureDataRetentionRequestSchema.safeParse({ ...asked, ...wrong }).success).toBe(false);
    }
  });

  it.each(Object.keys(privacyEventSchemas) as (keyof typeof privacyEventSchemas)[])('never lets %s say who asked', (type) => {
    const reasons: Partial<Record<typeof type, string>> = { 'privacy.request-extended': 'COMPLEX', 'privacy.request-ticket-kept': 'LEGAL_DUTY', 'privacy.expired-copies-retried': 'DISCONNECTED', 'privacy.expired-copies-erased': 'NOT_KNOWN' };
    const kinds: Partial<Record<typeof type, string>> = { 'privacy.retention-applied': 'CONTACTS' };
    const facts = { deleted: 25, requestId: REQUEST, productId: REQUEST, ticketMonths: 24, auditMonths: 24, number: 'PRI-1', kind: kinds[type] ?? 'ERASURE', ticketId: REQUEST, textId: REQUEST, identityCheck: 'OTHER', contacts: 2, addresses: 0, startsAt: '2027-03-11T15:00:00.000Z', tickets: 2, inCopy: 0, texts: 0, context: 'ticketing', remaining: null, language: 'es', messages: 4, files: 1, withheld: 3, goingOn: 1, fields: ['NAME'], destination: 'SLACK', copies: 3, reason: reasons[type] ?? 'WITHDRAWN' };
    const declared = Object.fromEntries(Object.entries(facts).filter(([key]) => key in privacyEventSchemas[type].shape));
    expect(privacyEventSchemas[type].safeParse(declared).success).toBe(true);
    for (const leak of [{ email: 'ana@example.test' }, { name: 'Ana' }, { person: { email: 'ana@example.test' } }]) {
      expect(privacyEventSchemas[type].safeParse({ ...declared, ...leak }).success).toBe(false);
    }
  });
});
