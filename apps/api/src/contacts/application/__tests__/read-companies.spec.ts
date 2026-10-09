import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyReader } from '../../../../test/in-memory/in-memory-company.reader.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Company } from '../../domain/company.js';
import { CompanyAdministrationNotAllowedError, CompanyNotFoundError } from '../../domain/company.errors.js';
import { StaticFreeEmailProviders } from '../../domain/free-email-providers.js';
import { CompanyAdministrationPolicy } from '../company-administration.policy.js';
import { GetCompany } from '../get-company.js';
import { ListCompanies } from '../list-companies.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', platformAdmin: true, memberships: [], teamIds: [] };
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/**
 * Reading the registry of companies (ADR-0032): it is shared by every product, so it is read by whoever keeps it, a platform admin (names and domains are not ticket content
 * nor personal data). No product role stands for it. The policy answers before the store is asked.
 */
describe('reading the companies: ListCompanies and GetCompany', () => {
  let repository: InMemoryCompanyRepository;
  let reader: InMemoryCompanyReader;
  let list: ListCompanies;
  let get: GetCompany;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;
  const providers = new StaticFreeEmailProviders();

  beforeEach(() => {
    repository = new InMemoryCompanyRepository();
    reader = new InMemoryCompanyReader(repository);
    const policy = new CompanyAdministrationPolicy();
    list = new ListCompanies(reader, policy);
    get = new GetCompany(reader, policy);
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const seed = async (name: string, ...domains: string[]): Promise<string> => {
    const company = expectOk(Company.create({ name }, ctx));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, ctx));
    expectOk(await repository.save(company));
    return company.id;
  };

  describe('who may', () => {
    // ADR-0036, ADR-0038: the registry is read by a PLATFORM_ADMIN and by any agent that holds a role in some product (a company is shared and is no personal data); only the platform admins keep it.
    it.each<[string, ActorRef]>([
      ['a PRODUCT_ADMIN of a product', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }],
      ['a PRODUCT_ADMIN among other roles', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: false, memberships: [{ productId: 'p-2', role: 'AGENT' }, { productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }],
      ['a SUPERVISOR', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], teamIds: [] }],
      ['an AGENT', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] }],
    ])('lets %s list and read the companies', async (_, actor) => {
      const id = await seed('Acme', 'acme.example.com');
      expect(expectOk(await list.execute({ actor })).items.map((row) => row.id)).toEqual([id]);
      expect(expectOk(await get.execute({ actor, companyId: id })).name).toBe('Acme');
    });

    it.each<[string, ActorRef]>([
      ['an agent without the platform mark', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: false, memberships: [], teamIds: [] }],
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: PRODUCT, companyScope: false }],
      ['a service, whatever its scopes', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('refuses %s, before the store is asked', async (_, actor) => {
      const id = await seed('Acme');
      const asked = [vi.spyOn(reader, 'page'), vi.spyOn(reader, 'findById')];
      expect(expectErr(await list.execute({ actor }), CompanyAdministrationNotAllowedError).required).toBe('ANY_PRODUCT_ROLE');
      expectErr(await get.execute({ actor, companyId: id }), CompanyAdministrationNotAllowedError);
      for (const spy of asked) expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('ListCompanies', () => {
    it('answers the companies newest first, a page at a time, with a cursor to the rest and none after the last page', async () => {
      const [a, b, c] = [await seed('A'), await seed('B'), await seed('C')];
      const first = expectOk(await list.execute({ actor: PLATFORM_ADMIN, limit: 2 }));
      expect(first.items.map((row) => row.id)).toEqual([c, b]);
      expect(first.nextCursor).toBe(encodeIdCursor(b));
      const second = expectOk(await list.execute({ actor: PLATFORM_ADMIN, limit: 2, ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }) }));
      expect(second.items.map((row) => row.id)).toEqual([a]);
      expect(second.nextCursor).toBeNull();
    });

    it('answers an empty page for a registry with no company', async () => {
      expect(expectOk(await list.execute({ actor: PLATFORM_ADMIN }))).toEqual({ items: [], nextCursor: null });
    });

    it('tells what a company is: its name and its domains', async () => {
      const id = await seed('Acme', 'acme.example.com');
      expect(expectOk(await list.execute({ actor: PLATFORM_ADMIN })).items).toEqual([{ id, name: 'Acme', domains: ['acme.example.com'] }]);
    });

    it.each([
      ['a limit of zero', { limit: 0 }, 'limit'],
      ['a limit over 100', { limit: 101 }, 'limit'],
      ['a cursor the API did not make', { cursor: 'not-a-cursor' }, 'cursor'],
    ] as const)('refuses %s naming the field and never the value', async (_, query, field) => {
      const refused = expectErr(await list.execute({ actor: PLATFORM_ADMIN, ...query }), InvalidListQueryError);
      expect(refused.field).toBe(field);
      expect(refused.message).not.toContain('not-a-cursor');
    });
  });

  describe('GetCompany', () => {
    it('answers the company to a platform admin, in any spelling of its id', async () => {
      const id = await seed('Acme', 'acme.example.com', 'acme.cl');
      expect(expectOk(await get.execute({ actor: PLATFORM_ADMIN, companyId: id.toUpperCase() }))).toEqual({ id, name: 'Acme', domains: ['acme.example.com', 'acme.cl'] });
    });

    it('answers CompanyNotFoundError for a company that does not exist or a value that is not an id, without asking the store about the latter or repeating it', async () => {
      await seed('A');
      expectErr(await get.execute({ actor: PLATFORM_ADMIN, companyId: '00000000-0000-7000-8000-0000000000ee' }), CompanyNotFoundError);
      const asked = vi.spyOn(reader, 'findById');
      const refused = expectErr(await get.execute({ actor: PLATFORM_ADMIN, companyId: 'ada@example.test' }), CompanyNotFoundError);
      expect(refused.message).not.toContain('ada@example.test');
      expect(asked).not.toHaveBeenCalled();
    });
  });
});
