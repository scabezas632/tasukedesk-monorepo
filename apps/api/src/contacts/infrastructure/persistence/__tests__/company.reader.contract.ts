import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { CompanyReader } from '../../../application/ports/company.reader.js';
import { Company } from '../../../domain/company.js';
import type { CompanyRepository } from '../../../domain/company.repository.js';
import { StaticFreeEmailProviders } from '../../../domain/free-email-providers.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface CompanyReaderWorld {
  readonly reader: CompanyReader;
  readonly repository: CompanyRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo company reader must pass (tdd-workflow, contract tests). */
export function companyReaderContract(make: () => Promise<CompanyReaderWorld>): void {
  let world: CompanyReaderWorld;
  let ctx: DomainContext;
  const providers = new StaticFreeEmailProviders();
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });

  /** Stores a company; the ids the generator hands out grow, so each one is newer than the one before. Answers its id. */
  const seed = async (name: string, ...domains: string[]): Promise<string> => {
    const company = expectOk(Company.create({ name }, ctx));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, ctx));
    expectOk(await world.repository.save(company));
    return company.id;
  };
  const idsOf = async (criteria: { after?: string; limit: number }): Promise<string[]> => (await world.reader.page(criteria)).map((row) => row.id);

  describe('CompanyReader contract', () => {
    it('lists the companies newest first, a page at a time, each one once', async () => {
      const [a, b, c, d, e] = [await seed('A'), await seed('B'), await seed('C'), await seed('D'), await seed('E')];
      expect(await idsOf({ limit: 2 })).toEqual([e, d]);
      expect(await idsOf({ limit: 2, after: d })).toEqual([c, b]);
      expect(await idsOf({ limit: 2, after: b })).toEqual([a]);
      expect(await idsOf({ limit: 10 })).toEqual([e, d, c, b, a]);
      expect(await idsOf({ limit: 10, after: a })).toEqual([]);
    });

    it('answers the same page whatever is created between two pages: the order is the id, which no write changes', async () => {
      const [a, b, c] = [await seed('A'), await seed('B'), await seed('C')];
      expect(await idsOf({ limit: 1 })).toEqual([c]);
      await seed('Newer');
      expect(await idsOf({ limit: 5, after: c })).toEqual([b, a]);
    });

    it('says what a company is: its name and its normalized domains, and nothing else', async () => {
      const acme = await seed('Acme Construcciones', 'acme.example.com', 'acme.cl');
      const empty = await seed('Sin dominios');
      const rows = await world.reader.page({ limit: 10 });
      expect(rows).toEqual([
        { id: empty, name: 'Sin dominios', domains: [] },
        { id: acme, name: 'Acme Construcciones', domains: ['acme.example.com', 'acme.cl'] },
      ]);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['domains', 'id', 'name']);
    });

    it('answers nothing, instead of failing, for a cursor that is not an id (the store has UUIDs and would throw)', async () => {
      await seed('A');
      expect(await idsOf({ after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    describe('findById', () => {
      it('answers the row of the company, the same one the list shows', async () => {
        const id = await seed('Acme', 'acme.example.com');
        expect((await world.reader.findById(id)).unwrap()).toEqual((await world.reader.page({ limit: 1 }))[0]);
      });

      it('answers None for a company that does not exist and for text that is not an id', async () => {
        await seed('A');
        expect((await world.reader.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
        expect((await world.reader.findById('ada@example.test')).isNone()).toBe(true);
        expect((await world.reader.findById('')).isNone()).toBe(true);
      });
    });

    describe('namesOf (ADR-0057: the directory shows the name of each contact\'s company)', () => {
      it('names each company asked, once; a company that does not exist, of another tenant or a value that is not an id is left out', async () => {
        const [acme, beta] = [await seed('Acme'), await seed('Beta')];
        const there = await inTenant(OTHER_TENANT_ID, () => seed('There'));
        const names = await world.reader.namesOf([acme, beta.toUpperCase(), acme, there, '00000000-0000-7000-8000-0000000000ff', 'acme']);
        expect(Object.fromEntries(names)).toEqual({ [acme]: 'Acme', [beta]: 'Beta' });
        expect((await world.reader.namesOf([])).size).toBe(0);
      });
    });

    describe('idsByNamePrefix (ADR-0057: the directory of contacts searches by company)', () => {
      it('names the companies whose name begins with the text, without regard to letter case or surrounding blanks, newest first', async () => {
        const acme = await seed('Acme Construcciones');
        await seed('Beta');
        const acmeChile = await seed('ACME Chile');
        expect(await world.reader.idsByNamePrefix('acme', 10)).toEqual([acmeChile, acme]);
        expect(await world.reader.idsByNamePrefix('  Acme C  ', 10)).toEqual([acmeChile, acme]);
        expect(await world.reader.idsByNamePrefix('acme cons', 10)).toEqual([acme]);
        expect(await world.reader.idsByNamePrefix('construcciones', 10)).toEqual([]); // the beginning of the name, not any word of it
        expect(await world.reader.idsByNamePrefix('acme', 1)).toEqual([acmeChile]);
      });

      it('treats the text as text: characters of a regular expression match only themselves, and an empty text names none', async () => {
        const dotted = await seed('A.B (Holding)');
        await seed('AXB');
        expect(await world.reader.idsByNamePrefix('a.b (', 10)).toEqual([dotted]);
        expect(await world.reader.idsByNamePrefix('.*', 10)).toEqual([]);
        expect(await world.reader.idsByNamePrefix('   ', 10)).toEqual([]);
      });

      it('names only the companies of the tenant of the context', async () => {
        const here = await seed('Acme');
        await inTenant(OTHER_TENANT_ID, () => seed('Acme'));
        expect(await world.reader.idsByNamePrefix('acme', 10)).toEqual([here]);
      });
    });

    it('lists and finds only the companies of the tenant of the context: "all" means all in the tenant (ADR-0030 §6)', async () => {
      const here = await seed('Here');
      const there = await inTenant(OTHER_TENANT_ID, () => seed('There'));
      expect(await idsOf({ limit: 10 })).toEqual([here]);
      expect(await inTenant(OTHER_TENANT_ID, () => idsOf({ limit: 10 }))).toEqual([there]);
      expect((await world.reader.findById(there)).isNone()).toBe(true);
    });
  });
}
