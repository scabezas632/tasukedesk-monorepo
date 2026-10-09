import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Company } from '../../domain/company.js';
import { CompanyAdministrationNotAllowedError, CompanyNotFoundError, InvalidCompanyDataError } from '../../domain/company.errors.js';
import { StaticFreeEmailProviders } from '../../domain/free-email-providers.js';
import { CompanyAdministrationPolicy } from '../company-administration.policy.js';
import { RemoveCompanyDomain } from '../remove-company-domain.js';
import { ResolveContact } from '../resolve-contact.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, platformAdmin: true, memberships: [], teamIds: [] };
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'contact-authentication' };
const CONTACT_ACTOR: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADMIN_ID, productId: PRODUCT, companyScope: false };
const agent = (role: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN'): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, platformAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });

describe('RemoveCompanyDomain (PLATFORM_ADMIN, ADR-0032)', () => {
  let companies: InMemoryCompanyRepository;
  let contacts: InMemoryContactRepository;
  let remove: RemoveCompanyDomain;
  let resolve: ResolveContact;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const seed = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  const providers = new StaticFreeEmailProviders();

  beforeEach(() => {
    companies = new InMemoryCompanyRepository();
    contacts = new InMemoryContactRepository();
    const uow = new InMemoryUnitOfWork();
    remove = new RemoveCompanyDomain(companies, new CompanyAdministrationPolicy(), uow, contexts);
    resolve = new ResolveContact(contacts, companies, providers, uow, contexts, new FakeAppLogger());
  });

  const aCompany = async (name: string, ...domains: string[]): Promise<string> => {
    const company = expectOk(Company.create({ name }, seed));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, seed));
    expectOk(await companies.save(company));
    companies.outbox.length = 0;
    return company.id;
  };
  const domainsOf = async (id: string): Promise<string[]> => (await companies.findById(id)).unwrap().toSnapshot().domains;

  it('takes the domain out in any form it is typed, keeps the others, and records the company and the domain with the acting admin and the correlation', async () => {
    const id = await aCompany('Acme', 'acme.example.com', 'acme.example.org');
    expectOk(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id, domain: ' @ACME.example.com ', correlationId: 'corr-1' }));
    expect(await domainsOf(id)).toEqual(['acme.example.org']);
    expect(companies.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['contacts.company-domain-removed', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { companyId: id, domain: 'acme.example.com' }],
    ]);
  });

  it('is a no-op for a domain the company does not have (idempotent, like adding one): nothing is saved nor recorded', async () => {
    const id = await aCompany('Acme', 'acme.example.com');
    expectOk(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id, domain: 'other.example.com' }));
    expect(companies.outbox).toEqual([]);
    expect((await companies.findById(id)).unwrap().toSnapshot().version).toBe(1);
  });

  it('leaves the contacts already linked linked: the domain only found the company, the link is the contact\'s own (ADR-0032)', async () => {
    const id = await aCompany('Acme', 'acme.example.com');
    const resolved = expectOk(await resolve.execute({ actor: SYSTEM, email: 'jane@acme.example.com', displayName: 'Jane' }));
    expect(resolved.companyId).toBe(id);
    expectOk(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id, domain: 'acme.example.com' }));
    expect((await contacts.findById(resolved.contactId)).unwrap().toSnapshot().companyId).toBe(id);
    expect(expectOk(await resolve.execute({ actor: SYSTEM, email: 'jane@acme.example.com' })).companyId).toBe(id); // the same person, still in the company
  });

  it('no longer finds the company for a new address of that domain', async () => {
    const id = await aCompany('Acme', 'acme.example.com');
    expectOk(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id, domain: 'acme.example.com' }));
    expect(expectOk(await resolve.execute({ actor: SYSTEM, email: 'new.person@acme.example.com', displayName: 'New' })).companyId).toBeNull();
  });

  it('rejects an unknown company and something that is not a domain, naming the field only, writing nothing', async () => {
    const id = await aCompany('Acme', 'acme.example.com');
    for (const companyId of [GHOST, 'not-a-uuid']) expectErr(await remove.execute({ actor: PLATFORM_ADMIN, companyId, domain: 'acme.example.com' }), CompanyNotFoundError);
    expect(expectErr(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id, domain: 'jane@acme.example.com' }), InvalidCompanyDataError).field).toBe('domain');
    expect(await domainsOf(id)).toEqual(['acme.example.com']);
    expect(companies.outbox).toEqual([]);
  });

  // Two admins removing the same domain at once: the loser's versioned save is stale. The removal is idempotent, so it reads again and finds the work done.
  it('does not fail when another admin removed the same domain between the read and the save: it reads again and finds nothing to do', async () => {
    const id = await aCompany('Acme', 'acme.example.com', 'acme.example.org');
    const save = companies.save.bind(companies);
    let raced = false;
    vi.spyOn(companies, 'save').mockImplementation(async (company) => {
      if (!raced) {
        raced = true;
        const rival = (await companies.findById(id)).unwrap();
        expectOk(rival.removeDomain('acme.example.com', seed));
        expectOk(await save(rival)); // the rival wins
      }
      return save(company);
    });
    expectOk(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id, domain: 'acme.example.com' }));
    expect(await domainsOf(id)).toEqual(['acme.example.org']);
    expect(companies.outbox.map((e) => e.type)).toEqual(['contacts.company-domain-removed']); // the rival's, and only one
  });

  it('removes a different domain on top of the rival\'s change: the second read sees the new version', async () => {
    const id = await aCompany('Acme', 'acme.example.com', 'acme.example.org');
    const save = companies.save.bind(companies);
    let raced = false;
    vi.spyOn(companies, 'save').mockImplementation(async (company) => {
      if (!raced) {
        raced = true;
        const rival = (await companies.findById(id)).unwrap();
        expectOk(rival.removeDomain('acme.example.org', seed));
        expectOk(await save(rival));
      }
      return save(company);
    });
    expectOk(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id, domain: 'acme.example.com' }));
    expect(await domainsOf(id)).toEqual([]);
  });

  it('gives up with the conflict when it keeps losing, so the caller may retry (it never loops)', async () => {
    const id = await aCompany('Acme', 'acme.example.com');
    const save = vi.spyOn(companies, 'save').mockImplementation(() => Promise.resolve(Err(new ConcurrencyError('Company', id))));
    expectErr(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id, domain: 'acme.example.com' }), ConcurrencyError);
    expect(save).toHaveBeenCalledTimes(2); // the first try and one more
  });

  it('finds the company whatever the letter case of its id', async () => {
    const id = await aCompany('Acme', 'acme.example.com');
    expectOk(await remove.execute({ actor: PLATFORM_ADMIN, companyId: id.toUpperCase(), domain: 'acme.example.com' }));
    expect(await domainsOf(id)).toEqual([]);
  });

  it.each([
    ['a PRODUCT_ADMIN', agent('PRODUCT_ADMIN')],
    ['a SUPERVISOR', agent('SUPERVISOR')],
    ['an AGENT', agent('AGENT')],
    ['a contact', CONTACT_ACTOR],
    ['the system', SYSTEM],
  ])('rejects %s before anything is read, writing nothing', async (_, actor) => {
    const id = await aCompany('Acme', 'acme.example.com');
    expect(expectErr(await remove.execute({ actor, companyId: id, domain: 'acme.example.com' }), CompanyAdministrationNotAllowedError).required).toBe('PLATFORM_ADMIN');
    expectErr(await remove.execute({ actor, companyId: GHOST, domain: 'acme.example.com' }), CompanyAdministrationNotAllowedError);
    expect(await domainsOf(id)).toEqual(['acme.example.com']);
    expect(companies.outbox).toEqual([]);
  });
});
