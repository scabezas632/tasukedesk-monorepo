import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../shared/kernel/result.js';
import type { ContactRow } from '../../application/ports/contact.reader.js';
import { ContactsCompanyPeople } from '../company-people.js';

const ACME = '00000000-0000-7000-8000-0000000c0001';
const row = (id: string, companyId: string | null): ContactRow => ({ id, displayName: `Name of ${id}`, email: `${id}@acme.example.com`, companyId, knownInProductIds: [] });

/** ADR-0170 §10: who belongs to the company of whoever follows its training. */
describe('ContactsCompanyPeople', () => {
  const rows = [row('ana', ACME), row('bob', ACME), row('eve', null)];
  const asked: string[] = [];
  const people = new ContactsCompanyPeople({
    findById: (id) => Promise.resolve(rows.some((found) => found.id === id) ? Some(rows.find((found) => found.id === id) as ContactRow) : None),
    namesInCompany: (companyId) => (asked.push(companyId), Promise.resolve(new Map(rows.filter((found) => found.companyId === companyId).map(({ id, displayName }) => [id, displayName])))),
  });

  it('names those of the company the person has now, themselves included, and never their address', async () => {
    expect(await people.colleaguesOf('ana')).toEqual(new Map([['ana', 'Name of ana'], ['bob', 'Name of bob']]));
  });

  it('names whoever asks although their data are frozen, and the store leaves them out for everybody else (ADR-0191 §5)', async () => {
    const frozen = { ...row('ana', ACME), frozenAt: new Date() };
    const withAna = new ContactsCompanyPeople({ findById: () => Promise.resolve(Some(frozen)), namesInCompany: () => Promise.resolve(new Map([['bob', 'Name of bob']])) });
    expect(await withAna.colleaguesOf('ana')).toEqual(new Map([['bob', 'Name of bob'], ['ana', 'Name of ana']]));
  });

  it('names nobody for whoever has no company, or is no longer there, without asking who has none', async () => {
    asked.length = 0;
    expect([await people.colleaguesOf('eve'), await people.colleaguesOf('nobody')]).toEqual([new Map(), new Map()]);
    expect(asked).toEqual([]);
  });
});
