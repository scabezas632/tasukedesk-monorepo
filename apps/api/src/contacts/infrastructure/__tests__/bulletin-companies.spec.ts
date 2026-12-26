import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../shared/kernel/result.js';
import type { CompanyListCriteria, CompanyRow } from '../../application/ports/company.reader.js';
import type { ContactRow } from '../../application/ports/contact.reader.js';
import { ContactsBulletinCompanies } from '../bulletin-companies.js';

const ACME = '00000000-0000-7000-8000-0000000c0001';
const row = (id: string, companyId: string | null): ContactRow => ({ id, displayName: `Name of ${id}`, email: `${id}@acme.example.com`, companyId, knownInProductIds: [] });

/** ADR-0173 §2: the companies a bulletin may be for, and the one of whoever reads it. */
describe('ContactsBulletinCompanies', () => {
  const rows = [row('ana', ACME), row('eve', null)];
  const asked: CompanyListCriteria[] = [];
  const registry: CompanyRow[] = [{ id: ACME, name: 'Acme', domains: ['acme.example.com'] }];
  const companies = new ContactsBulletinCompanies(
    { findById: (id) => Promise.resolve(rows.some((found) => found.id === id) ? Some(rows.find((found) => found.id === id) as ContactRow) : None) },
    { page: (criteria) => (asked.push(criteria), Promise.resolve(registry)), namesOf: (ids) => Promise.resolve(new Map(registry.filter(({ id }) => ids.includes(id)).map(({ id, name }) => [id, name]))) },
  );

  it('gives them by their name only, never their domains, a page at a time', async () => {
    expect(await companies.page({ limit: 2, after: ACME })).toEqual([{ id: ACME, name: 'Acme' }]);
    expect(asked).toEqual([{ limit: 2, after: ACME }]);
    expect(await companies.namesOf([ACME, 'other'])).toEqual(new Map([[ACME, 'Acme']]));
  });

  it('answers the company a contact has now, and none for whoever has none or is no longer there', async () => {
    expect([await companies.companyOf('ana'), await companies.companyOf('eve'), await companies.companyOf('nobody')]).toEqual([ACME, null, null]);
  });
});
