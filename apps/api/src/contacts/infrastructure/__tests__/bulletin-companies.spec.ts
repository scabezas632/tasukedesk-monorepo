import { describe, expect, it } from 'vitest';
import type { CompanyListCriteria, CompanyRow } from '../../application/ports/company.reader.js';
import { ContactsBulletinCompanies } from '../bulletin-companies.js';

const ACME = '00000000-0000-7000-8000-0000000c0001';

/** ADR-0173 §2: the companies a bulletin may be for. */
describe('ContactsBulletinCompanies', () => {
  const asked: CompanyListCriteria[] = [];
  const registry: CompanyRow[] = [{ id: ACME, name: 'Acme', domains: ['acme.example.com'] }];
  const companies = new ContactsBulletinCompanies({ page: (criteria) => (asked.push(criteria), Promise.resolve(registry)), namesOf: (ids) => Promise.resolve(new Map(registry.filter(({ id }) => ids.includes(id)).map(({ id, name }) => [id, name]))) });

  it('gives them by their name only, never their domains, a page at a time', async () => {
    expect(await companies.page({ limit: 2, after: ACME })).toEqual([{ id: ACME, name: 'Acme' }]);
    expect(asked).toEqual([{ limit: 2, after: ACME }]);
    expect(await companies.namesOf([ACME, 'other'])).toEqual(new Map([[ACME, 'Acme']]));
  });
});
