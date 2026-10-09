import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Company } from '../../domain/company.js';
import { CompanyAdministrationNotAllowedError, CompanyNameTakenError, CompanyNotFoundError, InvalidCompanyDataError } from '../../domain/company.errors.js';
import { CompanyAdministrationPolicy } from '../company-administration.policy.js';
import { RenameCompany } from '../rename-company.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, platformAdmin: true, memberships: [], teamIds: [] };
const CONTACT_ACTOR: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADMIN_ID, productId: PRODUCT, companyScope: false };
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };
const agent = (role: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN'): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, platformAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });

describe('RenameCompany (PLATFORM_ADMIN, ADR-0032)', () => {
  let companies: InMemoryCompanyRepository;
  let rename: RenameCompany;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const seed = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });

  beforeEach(() => {
    companies = new InMemoryCompanyRepository();
    rename = new RenameCompany(companies, new CompanyAdministrationPolicy(), new InMemoryUnitOfWork(), contexts);
  });

  const aCompany = async (name: string): Promise<string> => {
    const company = expectOk(Company.create({ name }, seed));
    expectOk(await companies.save(company));
    companies.outbox.length = 0;
    return company.id;
  };
  const nameOf = async (id: string): Promise<string> => (await companies.findById(id)).unwrap().toSnapshot().name;

  it('renames the company and records the company only, stamped with the acting admin and the correlation, never the name', async () => {
    const id = await aCompany('Acme');
    expectOk(await rename.execute({ actor: PLATFORM_ADMIN, companyId: id, name: ' Acme Construcciones ', correlationId: 'corr-1' }));
    expect(await nameOf(id)).toBe('Acme Construcciones');
    expect(companies.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([['contacts.company-renamed', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { companyId: id }]]);
  });

  it('is a no-op for the name it already has: nothing is saved nor recorded', async () => {
    const id = await aCompany('Acme');
    expectOk(await rename.execute({ actor: PLATFORM_ADMIN, companyId: id, name: '  Acme ' }));
    expect(companies.outbox).toEqual([]);
    expect((await companies.findById(id)).unwrap().toSnapshot().version).toBe(1);
  });

  it('accepts a change of letter case of its own name', async () => {
    const id = await aCompany('acme');
    expectOk(await rename.execute({ actor: PLATFORM_ADMIN, companyId: id, name: 'ACME' }));
    expect(await nameOf(id)).toBe('ACME');
  });

  it('finds the company whatever the letter case of its id', async () => {
    const id = await aCompany('Acme');
    expectOk(await rename.execute({ actor: PLATFORM_ADMIN, companyId: id.toUpperCase(), name: 'Acme SA' }));
    expect(await nameOf(id)).toBe('Acme SA');
  });

  it('rejects a name another company has, however it is typed, keeping the name', async () => {
    const [acme] = [await aCompany('Acme'), await aCompany('Globex')];
    for (const name of ['globex', 'GLOBEX', ' Globex ']) expectErr(await rename.execute({ actor: PLATFORM_ADMIN, companyId: acme, name }), CompanyNameTakenError);
    expect(await nameOf(acme)).toBe('Acme');
    expect(companies.outbox).toEqual([]);
  });

  it('rejects a blank name and one over 200 characters naming the field only, and an unknown company', async () => {
    const id = await aCompany('Acme');
    for (const name of ['   ', 'x'.repeat(201)]) expect(expectErr(await rename.execute({ actor: PLATFORM_ADMIN, companyId: id, name }), InvalidCompanyDataError).field).toBe('name');
    for (const companyId of [GHOST, 'not-a-uuid']) expectErr(await rename.execute({ actor: PLATFORM_ADMIN, companyId, name: 'New' }), CompanyNotFoundError);
    expect(companies.outbox).toEqual([]);
  });

  it.each([
    ['a PRODUCT_ADMIN', agent('PRODUCT_ADMIN')],
    ['a SUPERVISOR', agent('SUPERVISOR')],
    ['an AGENT', agent('AGENT')],
    ['a contact', CONTACT_ACTOR],
    ['the system', SYSTEM],
  ])('rejects %s before anything is read, writing nothing', async (_, actor) => {
    const id = await aCompany('Acme');
    expect(expectErr(await rename.execute({ actor, companyId: id, name: 'New' }), CompanyAdministrationNotAllowedError).required).toBe('PLATFORM_ADMIN');
    expectErr(await rename.execute({ actor, companyId: GHOST, name: 'New' }), CompanyAdministrationNotAllowedError);
    expect(await nameOf(id)).toBe('Acme');
    expect(companies.outbox).toEqual([]);
  });
});
