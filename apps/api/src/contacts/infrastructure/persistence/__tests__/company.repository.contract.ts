import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Company } from '../../../domain/company.js';
import { CompanyDomainTakenError, CompanyNameTakenError } from '../../../domain/company.errors.js';
import type { CompanyRepository } from '../../../domain/company.repository.js';
import { StaticFreeEmailProviders } from '../../../domain/free-email-providers.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface CompanyRepositoryWorld {
  readonly repository: CompanyRepository;
  reset(): Promise<void>;
}

const providers = new StaticFreeEmailProviders();

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function companyRepositoryContract(make: () => Promise<CompanyRepositoryWorld>): void {
  let world: CompanyRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aCompany = (name: string, ...domains: string[]): Company => {
    const company = expectOk(Company.create({ name }, ctx));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, ctx));
    return company;
  };
  const stored = async (company: Company): Promise<Company> => (await world.repository.findById(company.id)).unwrap();

  describe('CompanyRepository contract', () => {
    it('persists and reloads every field, domains included, with the version', async () => {
      const company = aCompany('Acme Construcciones', 'acme.example.com', 'acme-group.example.org');
      expectOk(await world.repository.save(company));
      expect((await stored(company)).toSnapshot()).toEqual({ ...company.toSnapshot(), version: 1 });
    });

    it('answers None for an unknown id', async () => {
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write, keeping the stored state', async () => {
      const company = aCompany('Acme');
      expectOk(await world.repository.save(company));
      const [a, b] = [await stored(company), await stored(company)];
      expectOk(a.addDomain('a.example.com', providers, ctx));
      expectOk(b.addDomain('b.example.com', providers, ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(company)).toSnapshot().domains).toEqual(['a.example.com']);
    });

    describe('renaming', () => {
      it('persists the new name, keeps the domains and the version moves, and the company is found by its new name only', async () => {
        const company = aCompany('Acme', 'acme.example.com');
        expectOk(await world.repository.save(company));
        const renamed = await stored(company);
        expectOk(renamed.rename('Acme Construcciones', ctx));
        expectOk(await world.repository.save(renamed));
        expect((await stored(company)).toSnapshot()).toMatchObject({ version: 2, name: 'Acme Construcciones', domains: ['acme.example.com'] });
        expect((await world.repository.findByName('acme construcciones')).unwrap().id).toBe(company.id);
        expect((await world.repository.findByName('Acme')).isNone()).toBe(true);
      });

      it('returns Err(CompanyNameTakenError) for the name of another company, however it is typed, keeping the stored one', async () => {
        const [acme, globex] = [aCompany('Acme'), aCompany('Globex')];
        expectOk(await world.repository.save(acme));
        expectOk(await world.repository.save(globex));
        const renamed = await stored(globex);
        expectOk(renamed.rename('ACME', ctx));
        expectErr(await world.repository.save(renamed), CompanyNameTakenError);
        expect((await stored(globex)).toSnapshot().name).toBe('Globex');
      });

      it('lets a company change the letter case of its own name: it does not collide with itself', async () => {
        const company = aCompany('acme');
        expectOk(await world.repository.save(company));
        const renamed = await stored(company);
        expectOk(renamed.rename('ACME', ctx));
        expectOk(await world.repository.save(renamed));
        expect((await stored(company)).toSnapshot().name).toBe('ACME');
      });

      it('frees the old name: another company may take it afterwards', async () => {
        const [acme, other] = [aCompany('Acme'), aCompany('Other')];
        expectOk(await world.repository.save(acme));
        expectOk(await world.repository.save(other));
        const renamed = await stored(acme);
        expectOk(renamed.rename('Acme Construcciones', ctx));
        expectOk(await world.repository.save(renamed));
        const taking = await stored(other);
        expectOk(taking.rename('Acme', ctx));
        expectOk(await world.repository.save(taking));
      });
    });

    describe('removing a domain', () => {
      it('persists the smaller list, and the domain no longer finds the company', async () => {
        const company = aCompany('Acme', 'acme.example.com', 'acme.example.org');
        expectOk(await world.repository.save(company));
        const loaded = await stored(company);
        expectOk(loaded.removeDomain('acme.example.com', ctx));
        expectOk(await world.repository.save(loaded));
        expect((await stored(company)).toSnapshot()).toMatchObject({ version: 2, domains: ['acme.example.org'] });
        expect((await world.repository.findByDomain('acme.example.com')).isNone()).toBe(true);
        expect((await world.repository.findByDomain('acme.example.org')).unwrap().id).toBe(company.id);
      });

      it('frees the domain: another company may own it afterwards', async () => {
        const [acme, globex] = [aCompany('Acme', 'shared.example.com'), aCompany('Globex')];
        expectOk(await world.repository.save(acme));
        expectOk(await world.repository.save(globex));
        const taking = await stored(globex);
        expectOk(taking.addDomain('shared.example.com', providers, ctx));
        expectErr(await world.repository.save(taking), CompanyDomainTakenError);
        const leaving = await stored(acme);
        expectOk(leaving.removeDomain('shared.example.com', ctx));
        expectOk(await world.repository.save(leaving));
        const retry = await stored(globex);
        expectOk(retry.addDomain('shared.example.com', providers, ctx));
        expectOk(await world.repository.save(retry));
        expect((await world.repository.findByDomain('shared.example.com')).unwrap().id).toBe(globex.id);
      });

      it('can empty the list', async () => {
        const company = aCompany('Acme', 'acme.example.com');
        expectOk(await world.repository.save(company));
        const loaded = await stored(company);
        expectOk(loaded.removeDomain('acme.example.com', ctx));
        expectOk(await world.repository.save(loaded));
        expect((await stored(company)).toSnapshot().domains).toEqual([]);
      });
    });

    describe('the domain of an e-mail address finds its company (docs/03, step 3)', () => {
      it('finds the company that owns the domain, and nobody for another domain', async () => {
        const acme = aCompany('Acme', 'acme.example.com', 'acme-group.example.org');
        expectOk(await world.repository.save(acme));
        expectOk(await world.repository.save(aCompany('Globex', 'globex.example.com')));
        expect((await world.repository.findByDomain('acme-group.example.org')).unwrap().id).toBe(acme.id);
        expect((await world.repository.findByDomain('mail.acme.example.com')).isNone()).toBe(true); // the whole domain, never a suffix
        expect((await world.repository.findByDomain('other.example.com')).isNone()).toBe(true);
      });

      it('lets many companies without a domain coexist', async () => {
        expectOk(await world.repository.save(aCompany('One')));
        expectOk(await world.repository.save(aCompany('Two')));
        expectOk(await world.repository.save(aCompany('Three')));
      });

      it('refuses a second company with the same domain, writing nothing of it', async () => {
        expectOk(await world.repository.save(aCompany('Acme', 'acme.example.com')));
        const rival = aCompany('Rival', 'acme.example.com');
        expectErr(await world.repository.save(rival), CompanyDomainTakenError);
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
      });

      it('refuses to add a domain that another company already owns, keeping the stored company as it was', async () => {
        expectOk(await world.repository.save(aCompany('Acme', 'acme.example.com')));
        const other = aCompany('Other');
        expectOk(await world.repository.save(other));
        const loaded = await stored(other);
        expectOk(loaded.addDomain('acme.example.com', providers, ctx));
        expectErr(await world.repository.save(loaded), CompanyDomainTakenError);
        expect((await stored(other)).toSnapshot().domains).toEqual([]);
      });
    });

    describe('the name of a company finds it, and is unique', () => {
      it('finds a company by its name however it is typed', async () => {
        const company = aCompany('Construcción Sur');
        expectOk(await world.repository.save(company));
        expect((await world.repository.findByName('  CONSTRUCCIÓN sur ')).unwrap().id).toBe(company.id);
        expect((await world.repository.findByName('Construccion Sur')).isNone()).toBe(true); // an accent is a real difference
      });

      it('refuses a second company with the same name, whatever the case, blanks or form of the accents', async () => {
        expectOk(await world.repository.save(aCompany('Construcción Sur')));
        for (const name of ['construcción sur', ' CONSTRUCCIÓN SUR ', 'Construcción Sur']) {
          const rival = aCompany(name);
          expectErr(await world.repository.save(rival), CompanyNameTakenError);
          expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
        }
      });
    });
  });

  describe('CompanyRepository isolation between tenants (ADR-0030 §6)', () => {
    const inOther = <T>(work: () => Promise<T>): Promise<T> => inTenant(OTHER_TENANT_ID, work);

    it('never finds or updates a company of another tenant, by id, domain or name', async () => {
      const company = aCompany('Acme', 'acme.example.com');
      expectOk(await world.repository.save(company));
      const loaded = await stored(company);
      await inOther(async () => {
        expect((await world.repository.findById(company.id)).isNone()).toBe(true);
        expect((await world.repository.findByDomain('acme.example.com')).isNone()).toBe(true); // step 3 of the resolution never crosses tenants
        expect((await world.repository.findByName('Acme')).isNone()).toBe(true);
        expectOk(loaded.rename('Stolen', ctx));
        expectErr(await world.repository.save(loaded), ConcurrencyError);
      });
      expect((await stored(company)).toSnapshot()).toMatchObject({ name: 'Acme', version: 1 });
    });

    it('keeps a name and a domain unique per tenant only: another tenant may have its own company with both', async () => {
      const here = aCompany('Acme', 'acme.example.com');
      const there = inTenant(OTHER_TENANT_ID, () => aCompany('ACME', 'acme.example.com')); // built by an actor of that tenant
      expectOk(await world.repository.save(here));
      expectOk(await inOther(() => world.repository.save(there)));
      expect((await world.repository.findByDomain('acme.example.com')).unwrap().id).toBe(here.id);
      expect((await inOther(() => world.repository.findByDomain('acme.example.com'))).unwrap().id).toBe(there.id);
      expectErr(await inOther(() => world.repository.save(aCompany('acme'))), CompanyNameTakenError);
      expectErr(await inOther(() => world.repository.save(aCompany('Rival', 'acme.example.com'))), CompanyDomainTakenError);
    });
  });
}

export { describe };
