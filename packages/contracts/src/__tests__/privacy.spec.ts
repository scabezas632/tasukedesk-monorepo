import { describe, expect, it } from 'vitest';
import { listPersonalDataRequestsQuerySchema, openPersonalDataRequestRequestSchema, privacyEventSchemas } from '../index.js';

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

  it.each(Object.keys(privacyEventSchemas) as (keyof typeof privacyEventSchemas)[])('never lets %s say who asked', (type) => {
    const facts = { requestId: REQUEST, number: 'PRI-1', kind: 'ERASURE', ticketId: null, identityCheck: 'OTHER', reason: type === 'privacy.request-extended' ? 'COMPLEX' : 'WITHDRAWN' };
    const declared = Object.fromEntries(Object.entries(facts).filter(([key]) => key in privacyEventSchemas[type].shape));
    expect(privacyEventSchemas[type].safeParse(declared).success).toBe(true);
    for (const leak of [{ email: 'ana@example.test' }, { name: 'Ana' }, { person: { email: 'ana@example.test' } }]) {
      expect(privacyEventSchemas[type].safeParse({ ...declared, ...leak }).success).toBe(false);
    }
  });
});
