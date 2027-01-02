import { describe, expect, it } from 'vitest';
import type { ContactRow } from '../../application/ports/contact.reader.js';
import { ContactsPersonDirectory } from '../person-directory.js';

const ACME = '00000000-0000-7000-8000-0000000c0001';
const row = (id: string, displayName: string, companyId: string | null): ContactRow => ({ id, displayName, email: `${id}@acme.example.com`, companyId, knownInProductIds: [] });
const ROWS = [row('ana', 'Ana Ruiz', ACME), row('bob', 'Bob Stone', null)];
const SINCE = new Date('2027-01-09T12:00:00.000Z');

/** ADR-0191 §1: who may be the person of a request. */
describe('ContactsPersonDirectory', () => {
  const directory = new ContactsPersonDirectory(
    {
      findByIds: (ids) => Promise.resolve(ROWS.filter(({ id }) => ids.includes(id))),
      findByEmails: (emails) => Promise.resolve(ROWS.filter(({ email }) => emails.includes(email))),
      findFrozen: ({ limit, after }) => Promise.resolve(after?.id === 'ana' ? [] : ROWS.slice(0, limit).map((found) => ({ ...found, frozenAt: SINCE }))),
      findByName: (name, limit) => Promise.resolve(ROWS.filter(({ displayName }) => displayName.startsWith(name)).slice(0, limit)),
    },
    { namesOf: (ids) => Promise.resolve(new Map(ids.filter((id) => id === ACME).map((id) => [id, 'Acme']))) },
  );
  const ana = { contactId: 'ana', displayName: 'Ana Ruiz', email: 'ana@acme.example.com', companyName: 'Acme' };
  const bob = { contactId: 'bob', displayName: 'Bob Stone', email: 'bob@acme.example.com', companyName: null };

  it('finds them by address, by name and by id, each with their company', async () => {
    expect(await directory.byEmail('ana@acme.example.com')).toEqual([ana]);
    expect(await directory.byName('Bob', 5)).toEqual([bob]);
    expect(await directory.byName('Bob', 0)).toEqual([]);
    expect(await directory.byIds(['bob', 'ana', 'nobody'])).toEqual([ana, bob]);
    expect(await directory.byIds([])).toEqual([]);
  });

  it('lists the ones whose data are frozen, each with since when (ADR-0191 §5)', async () => {
    const first = await directory.frozen({ limit: 1 });
    expect(first).toEqual([{ ...ana, frozenAt: SINCE }]);
    expect(await directory.frozen({ limit: 1, after: first[0] })).toEqual([]);
  });

  it('says which of them are frozen', async () => {
    const some = new ContactsPersonDirectory(
      { findByIds: (ids) => Promise.resolve([{ ...ROWS[0]!, frozenAt: SINCE }, ROWS[1]!].filter(({ id }) => ids.includes(id))), findByEmails: () => Promise.resolve([]), findFrozen: () => Promise.resolve([]), findByName: () => Promise.resolve([]) },
      { namesOf: () => Promise.resolve(new Map()) },
    );
    expect(await some.frozenAmong(['ana', 'bob', 'nobody'])).toEqual(['ana']);
    expect(await some.frozenAmong([])).toEqual([]);
  });
});
