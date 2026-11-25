import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Company } from '../../domain/company.js';
import { RepositoryCompanyLookup } from '../company-lookup.js';

/** ADR-0121 §6: a company named by its id or by its exact name, compared as the registry's uniqueness compares it (ADR-0032), never partially. */
describe('RepositoryCompanyLookup', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const seed = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  let companies: InMemoryCompanyRepository;
  let lookup: RepositoryCompanyLookup;
  let acme: string;

  beforeEach(async () => {
    companies = new InMemoryCompanyRepository();
    lookup = new RepositoryCompanyLookup(companies);
    const company = expectOk(Company.create({ name: 'Acme SpA' }, seed));
    expectOk(await companies.save(company));
    acme = company.id;
  });

  it('finds a company by its id, in any letter case', async () => {
    expect((await lookup.idOf(acme)).unwrap()).toBe(acme);
    expect((await lookup.idOf(acme.toUpperCase())).unwrap()).toBe(acme);
  });

  it('finds a company by its exact name, whatever the letter case and surrounding blanks', async () => {
    expect((await lookup.idOf('  acme spa ')).unwrap()).toBe(acme);
  });

  it.each([['a part of the name', 'Acme'], ['a longer name', 'Acme SpA Chile'], ['an id nobody has', '00000000-0000-7000-8000-0000000000ff'], ['nothing', '']])(
    'finds nothing for %s',
    async (_, asked) => {
      expect((await lookup.idOf(asked)).isNone()).toBe(true);
    },
  );
});
