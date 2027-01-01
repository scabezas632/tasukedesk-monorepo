import { describe, expect, it } from 'vitest';
import type { ContactRow } from '../../application/ports/contact.reader.js';
import { ContactsReaderNames } from '../reader-names.js';

const ACME = '00000000-0000-7000-8000-0000000c0001';
const row = (id: string, displayName: string, companyId: string | null): ContactRow => ({ id, displayName, email: `${id}@acme.example.com`, companyId, knownInProductIds: [] });

/** ADR-0170 §9: what the editors of a product are told of whoever completed something in its academy. */
describe('ContactsReaderNames', () => {
  const names = new ContactsReaderNames(
    { findByIds: (ids) => Promise.resolve([row('ana', 'Ana Ruiz', ACME), row('bob', 'Bob Stone', null), row('eve', 'Eve Gone', 'gone')].filter(({ id }) => ids.includes(id))) },
    { namesOf: (ids) => Promise.resolve(new Map(ids.filter((id) => id === ACME).map((id) => [id, 'Acme']))) },
  );

  it('names each one with their company now, and never their address', async () => {
    expect([...(await names.namesOf(['ana', 'bob', 'eve', 'nobody']))]).toEqual([
      ['ana', { name: 'Ana Ruiz', company: 'Acme' }],
      ['bob', { name: 'Bob Stone', company: null }],
      ['eve', { name: 'Eve Gone', company: null }],
    ]);
    expect((await names.namesOf([])).size).toBe(0);
  });

  it('says since when the data of somebody are frozen, for whoever reads to know what to show (ADR-0191 §5)', async () => {
    const frozenAt = new Date('2027-01-09T12:00:00.000Z');
    const frozen = new ContactsReaderNames({ findByIds: () => Promise.resolve([{ ...row('ana', 'Ana Ruiz', null), frozenAt }]) }, { namesOf: () => Promise.resolve(new Map()) });
    expect([...(await frozen.namesOf(['ana']))]).toEqual([['ana', { name: 'Ana Ruiz', company: null, frozenAt }]]);
  });
});
