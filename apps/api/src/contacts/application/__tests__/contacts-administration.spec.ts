import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { FakeContactTicketPresence } from '../../../../test/fakes/fake-contact-ticket-presence.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Company } from '../../domain/company.js';
import {
  CompanyAdministrationNotAllowedError,
  CompanyDomainTakenError,
  CompanyNameTakenError,
  CompanyNotFoundError,
  FreeEmailDomainNotAllowedError,
  InvalidCompanyDataError,
} from '../../domain/company.errors.js';
import { Contact } from '../../domain/contact.js';
import { ContactAdministrationNotAllowedError, ContactFrozenError, ContactNotFoundError } from '../../domain/contact.errors.js';
import { StaticFreeEmailProviders } from '../../domain/free-email-providers.js';
import { AddCompanyDomain } from '../add-company-domain.js';
import { CompanyAdministrationPolicy } from '../company-administration.policy.js';
import { ContactAdministrationPolicy } from '../contact-administration.policy.js';
import { CreateCompany } from '../create-company.js';
import { LinkContactToCompany } from '../link-contact-to-company.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';

const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const agent = (productId: string, role: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN', tenantAdmin = false): ActorRef => ({
  type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin, memberships: [{ productId, role }], teamIds: [],
});
const CONTACT_ACTOR: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADMIN_ID, productId: PRODUCT, companyScope: false };
const SERVICE: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: ADMIN_ID, scopes: ['tickets:read'] };
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };

describe('company and contact administration (docs/04)', () => {
  let companies: InMemoryCompanyRepository;
  let contacts: InMemoryContactRepository;
  let createCompany: CreateCompany;
  let addDomain: AddCompanyDomain;
  let link: LinkContactToCompany;
  let presence: FakeContactTicketPresence;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const seed = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  const providers = new StaticFreeEmailProviders();

  beforeEach(() => {
    companies = new InMemoryCompanyRepository();
    contacts = new InMemoryContactRepository();
    const uow = new InMemoryUnitOfWork();
    createCompany = new CreateCompany(companies, new CompanyAdministrationPolicy(), uow, contexts);
    addDomain = new AddCompanyDomain(companies, providers, new CompanyAdministrationPolicy(), uow, contexts);
    presence = new FakeContactTicketPresence();
    link = new LinkContactToCompany(contacts, companies, new ContactAdministrationPolicy(), uow, contexts, presence);
  });

  const aCompany = async (name = 'Acme', ...domains: string[]): Promise<string> => {
    const company = expectOk(Company.create({ name }, seed));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, seed));
    expectOk(await companies.save(company));
    companies.outbox.length = 0;
    return company.id;
  };
  const aContact = async (email: string, productId?: string): Promise<string> => {
    const contact = expectOk(Contact.create({ email, displayName: 'Jane Doe', ...(productId === undefined ? {} : { identity: { productId, externalUserId: 'u-1' } }) }, seed));
    expectOk(await contacts.save(contact));
    contacts.outbox.length = 0;
    return contact.id;
  };

  // The registry of companies is shared by every product (a company writes to several), so it is not a product's
  // configuration: only a platform admin keeps it, like the other cross-product entities (products, agents, API keys).
  describe('CreateCompany and AddCompanyDomain (PLATFORM_ADMIN)', () => {
    it('creates a company, answering its id, with an event stamped with the acting admin and the correlation', async () => {
      const { companyId } = expectOk(await createCompany.execute({ actor: PLATFORM_ADMIN, name: ' Acme Construcciones ', correlationId: 'corr-1' }));
      expect((await companies.findById(companyId)).unwrap().toSnapshot()).toMatchObject({ name: 'Acme Construcciones', domains: [] });
      expect(companies.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['contacts.company-created', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { companyId }],
      ]);
    });

    it('rejects a blank name and a name another company has, writing nothing', async () => {
      expectOk(await createCompany.execute({ actor: PLATFORM_ADMIN, name: 'Acme' }));
      companies.outbox.length = 0;
      expect(expectErr(await createCompany.execute({ actor: PLATFORM_ADMIN, name: '  ' }), InvalidCompanyDataError).field).toBe('name');
      expectErr(await createCompany.execute({ actor: PLATFORM_ADMIN, name: 'ACME' }), CompanyNameTakenError);
      expect(companies.outbox).toEqual([]);
    });

    it('adds a domain to the company, in its normalized form, recording the domain', async () => {
      const companyId = await aCompany();
      expectOk(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId, domain: ' @ACME.example.com ' }));
      expect((await companies.findById(companyId)).unwrap().toSnapshot().domains).toEqual(['acme.example.com']);
      expect(companies.outbox.map((e) => [e.type, e.payload])).toEqual([['contacts.company-domain-added', { companyId, domain: 'acme.example.com' }]]);
    });

    it('is idempotent: a domain the company already has changes nothing, saves nothing and records nothing', async () => {
      const companyId = await aCompany('Acme', 'acme.example.com');
      expectOk(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId, domain: 'ACME.example.com' }));
      expect(companies.outbox).toEqual([]);
      expect((await companies.findById(companyId)).unwrap().toSnapshot().version).toBe(1);
    });

    it('rejects an unknown company, a free provider, something that is not a domain and a domain another company owns, writing nothing', async () => {
      const companyId = await aCompany();
      await aCompany('Globex', 'globex.example.com');
      expectErr(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId: GHOST, domain: 'acme.example.com' }), CompanyNotFoundError);
      expectErr(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId: 'not-a-uuid', domain: 'acme.example.com' }), CompanyNotFoundError);
      expectErr(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId, domain: 'gmail.com' }), FreeEmailDomainNotAllowedError);
      expect(expectErr(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId, domain: 'jane@acme.example.com' }), InvalidCompanyDataError).field).toBe('domain');
      expectErr(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId, domain: 'globex.example.com' }), CompanyDomainTakenError);
      expect(companies.outbox).toEqual([]);
    });

    it('finds the company whatever the letter case of its id', async () => {
      const companyId = await aCompany();
      const lettered = companyId.toUpperCase();
      expectOk(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId: lettered, domain: 'acme.example.com' }));
    });

    it.each([
      ['a PRODUCT_ADMIN', agent(PRODUCT, 'PRODUCT_ADMIN')],
      ['a SUPERVISOR', agent(PRODUCT, 'SUPERVISOR')],
      ['an agent without the platform mark', agent(PRODUCT, 'AGENT')],
      ['a contact', CONTACT_ACTOR],
      ['a service', SERVICE],
      ['the system', SYSTEM],
    ])('rejects %s on both use cases, writing nothing', async (_, actor) => {
      const companyId = await aCompany();
      expect(expectErr(await createCompany.execute({ actor, name: 'New' }), CompanyAdministrationNotAllowedError).required).toBe('TENANT_ADMIN');
      expectErr(await addDomain.execute({ actor, companyId, domain: 'acme.example.com' }), CompanyAdministrationNotAllowedError);
      expect(companies.outbox).toEqual([]);
    });

    it('tells a stranger nothing about which companies exist: the policy answers before anything is read', async () => {
      expectErr(await addDomain.execute({ actor: agent(PRODUCT, 'PRODUCT_ADMIN'), companyId: GHOST, domain: 'acme.example.com' }), CompanyAdministrationNotAllowedError);
    });
  });

  // Docs/04 does not say who links a contact to a company; the decision (ADR-0032) is the narrowest one that works: the
  // PRODUCT_ADMIN of a product in which the contact is known. A contact is known in a product once a token of it
  // identified them; one known only by e-mail becomes linkable when ticketing records which products it wrote to.
  describe('LinkContactToCompany (PRODUCT_ADMIN of a product that knows the contact)', () => {
    const admin = agent(PRODUCT, 'PRODUCT_ADMIN');

    it('links the contact to the company and records the change by ids, stamped with the acting admin', async () => {
      const [contactId, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aCompany()];
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId, correlationId: 'corr-2' }));
      expect((await contacts.findById(contactId)).unwrap().companyId).toBe(companyId);
      expect(contacts.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['contacts.contact-company-changed', { type: 'AGENT', id: ADMIN_ID }, 'corr-2', { contactId, from: null, to: companyId, reason: 'CONTACT_LINK' }],
      ]);
    });

    it('records the link made from a ticket with its own reason (ADR-0092 §1)', async () => {
      const [contactId, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aCompany()];
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId, reason: 'TICKET_LINK' }));
      expect(contacts.outbox.map((e) => e.payload)).toEqual([{ contactId, from: null, to: companyId, reason: 'TICKET_LINK' }]);
    });

    it('unlinks with null, and is idempotent', async () => {
      const [contactId, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aCompany()];
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId }));
      contacts.outbox.length = 0;
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId }));
      expect(contacts.outbox).toEqual([]);
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId: null }));
      expect((await contacts.findById(contactId)).unwrap().companyId).toBeNull();
    });

    it('does not touch a contact whose data are frozen (ADR-0191 §5), until they are not', async () => {
      const [contactId, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aCompany()];
      const contact = (await contacts.findById(contactId)).unwrap();
      contact.freeze(seed);
      expectOk(await contacts.save(contact));
      contacts.outbox.length = 0;
      expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId }), ContactFrozenError);
      expect((await contacts.findById(contactId)).unwrap().companyId).toBeNull();
      expect(contacts.outbox).toEqual([]);
      const thawed = (await contacts.findById(contactId)).unwrap();
      thawed.unfreeze(seed);
      expectOk(await contacts.save(thawed));
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId }));
    });

    it('finds the contact whatever the letter case of its id, and rejects an unknown company', async () => {
      const [contactId, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aCompany()];
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId: contactId.toUpperCase(), companyId: companyId.toUpperCase() }));
      expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId: GHOST }), CompanyNotFoundError);
      expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId: 'not-a-uuid' }), CompanyNotFoundError);
    });

    // ADR-0032 (update): a product also knows a contact that has at least one ticket in it, whoever opened it (an API key, an e-mail), not only one a token of the product identified.
    it('links a contact known only by a ticket in the product, and unlinks it', async () => {
      const [contactId, companyId] = [await aContact('john@acme.example.com'), await aCompany()];
      presence.add(contactId, PRODUCT);
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId }));
      expect((await contacts.findById(contactId)).unwrap().companyId).toBe(companyId);
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId: null }));
      expect((await contacts.findById(contactId)).unwrap().companyId).toBeNull();
    });

    it('asks the tickets only about the product the admin acts for, and only when the contact has no identity there', async () => {
      const [byToken, byTicket, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aContact('john@acme.example.com'), await aCompany()];
      presence.add(byTicket, PRODUCT);
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId: byToken, companyId }));
      expect(presence.asked).toEqual([]);
      expectOk(await link.execute({ actor: admin, productId: PRODUCT, contactId: byTicket, companyId }));
      expect(presence.asked).toEqual([{ contactId: byTicket, productId: PRODUCT }]);
    });

    it('does not take a ticket in ANOTHER product for knowing the contact', async () => {
      const [contactId, companyId] = [await aContact('john@acme.example.com'), await aCompany()];
      presence.add(contactId, OTHER_PRODUCT);
      expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId }), ContactNotFoundError);
      expect((await contacts.findById(contactId)).unwrap().companyId).toBeNull();
    });

    it('does not ask the tickets for a contact that does not exist, nor for an actor who may not administer', async () => {
      const companyId = await aCompany();
      expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId: GHOST, companyId }), ContactNotFoundError);
      expectErr(await link.execute({ actor: agent(PRODUCT, 'SUPERVISOR'), productId: PRODUCT, contactId: GHOST, companyId }), ContactAdministrationNotAllowedError);
      expect(presence.asked).toEqual([]);
    });

    it('answers "not found" for a contact that does not exist or that the product does not know, revealing nothing', async () => {
      const companyId = await aCompany();
      const byEmailOnly = await aContact('john@acme.example.com');
      const ofOtherProduct = await aContact('mary@acme.example.com', OTHER_PRODUCT);
      for (const contactId of [GHOST, 'not-a-uuid', byEmailOnly, ofOtherProduct]) {
        expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId }), ContactNotFoundError);
      }
      expect(contacts.outbox).toEqual([]);
    });

    // What the caller typed in a path or a body is not an id of anybody: the error that says it does not exist never repeats it (an address could be typed there).
    it('does not repeat what is not an id in the "not found" it answers', async () => {
      const [contactId, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aCompany()];
      const typed = 'ada@example.test';
      expect(expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId: typed, companyId }), ContactNotFoundError).message).not.toContain(typed);
      expect(expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId, companyId: typed }), CompanyNotFoundError).message).not.toContain(typed);
      expect(expectErr(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId: typed, domain: 'acme.example.com' }), CompanyNotFoundError).message).not.toContain(typed);
    });

    it('says the canonical id of a contact or a company that does not exist, whatever the spelling it was asked with', async () => {
      const companyId = await aCompany();
      const ghost = '00000000-0000-7000-8000-00000000ee0a';
      expect(expectErr(await addDomain.execute({ actor: PLATFORM_ADMIN, companyId: ghost.toUpperCase(), domain: 'acme.example.com' }), CompanyNotFoundError).message).toContain(ghost);
      expect(expectErr(await link.execute({ actor: admin, productId: PRODUCT, contactId: ghost.toUpperCase(), companyId }), ContactNotFoundError).message).toContain(ghost);
    });

    it('does not let the admin of another product reach the contact, by claiming the other product or by asking for their own', async () => {
      const [contactId, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aCompany()];
      const stranger = agent(OTHER_PRODUCT, 'PRODUCT_ADMIN');
      expectErr(await link.execute({ actor: stranger, productId: PRODUCT, contactId, companyId }), ContactAdministrationNotAllowedError); // not an admin of that product
      expectErr(await link.execute({ actor: stranger, productId: OTHER_PRODUCT, contactId, companyId }), ContactNotFoundError); // their product does not know the contact
      expect((await contacts.findById(contactId)).unwrap().companyId).toBeNull();
    });

    it.each([
      ['a SUPERVISOR of the product', agent(PRODUCT, 'SUPERVISOR')],
      ['an AGENT of the product', agent(PRODUCT, 'AGENT')],
      ['a platform admin without a membership', PLATFORM_ADMIN],
      ['a platform admin who is only a SUPERVISOR', agent(PRODUCT, 'SUPERVISOR', true)],
      ['a contact', CONTACT_ACTOR],
      ['a service', SERVICE],
      ['the system', SYSTEM],
    ])('rejects %s, writing nothing', async (_, actor) => {
      const [contactId, companyId] = [await aContact('jane@acme.example.com', PRODUCT), await aCompany()];
      expect(expectErr(await link.execute({ actor, productId: PRODUCT, contactId, companyId }), ContactAdministrationNotAllowedError).required).toBe('PRODUCT_ADMIN');
      expect(contacts.outbox).toEqual([]);
    });
  });
});
