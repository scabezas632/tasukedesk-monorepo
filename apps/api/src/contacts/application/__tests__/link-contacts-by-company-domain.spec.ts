import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { Err } from '../../../shared/kernel/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Company } from '../../domain/company.js';
import { Contact } from '../../domain/contact.js';
import { ContactAlreadyExistsError, InvalidContactDataError } from '../../domain/contact.errors.js';
import type { ContactIdPage } from '../../domain/contact.repository.js';
import { StaticFreeEmailProviders } from '../../domain/free-email-providers.js';
import { LinkContactsByCompanyDomain } from '../link-contacts-by-company-domain.js';
import type { LinkContactsByCompanyDomainCommand } from '../link-contacts-by-company-domain.js';

const DOMAIN = 'acme.example.com';
const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'company-domain' } as const;

/** A store whose listing is stale: it also names the contacts in `stale`, as a page read before another writer linked them would. */
class StaleListingContacts extends InMemoryContactRepository {
  readonly stale: string[] = [];

  override async idsWithoutCompanyByDomain(domain: string, page: ContactIdPage): Promise<string[]> {
    const fresh = await super.idsWithoutCompanyByDomain(domain, page);
    return page.afterId === undefined ? [...this.stale, ...fresh] : fresh;
  }
}

/** A store that refuses to save the contacts in `refused` as duplicates: they stay without company, so every listing names them again. */
class RefusingContacts extends StaleListingContacts {
  readonly refused = new Set<string>();

  override async save(contact: Contact): ReturnType<InMemoryContactRepository['save']> {
    if (this.refused.has(contact.id) && contact.companyId !== null) return Err(new ContactAlreadyExistsError('EMAIL'));
    return super.save(contact);
  }
}

/** ADR-0092 §1: adding a domain to a company links the contacts of that exact domain that have no company, one contact at a time, as the system. */
describe('LinkContactsByCompanyDomain', () => {
  let companies: InMemoryCompanyRepository;
  let contacts: RefusingContacts;
  let logger: FakeAppLogger;
  let link: LinkContactsByCompanyDomain;
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-29T10:00:00.000Z')), new FakeIdGenerator());
  const seed = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  const providers = new StaticFreeEmailProviders();

  const aCompany = async (name: string, ...domains: string[]): Promise<string> => {
    const company = expectOk(Company.create({ name }, seed));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, seed));
    expectOk(await companies.save(company));
    return company.id;
  };
  const aContact = async (email: string, companyId: string | null = null): Promise<string> => {
    const contact = expectOk(Contact.create({ email, displayName: 'Jane Doe' }, seed));
    if (companyId !== null) expectOk(contact.changeCompany(companyId, 'CONTACT_LINK', seed));
    expectOk(await contacts.save(contact));
    return contact.id;
  };
  const companyOf = async (contactId: string): Promise<string | null> => (await contacts.findById(contactId)).unwrap().companyId;
  const changes = () => contacts.outbox.filter((e) => e.type === 'contacts.contact-company-changed');
  const command = (companyId: string, override: Partial<LinkContactsByCompanyDomainCommand> = {}): LinkContactsByCompanyDomainCommand => ({
    actor: system, companyId, domain: DOMAIN, correlationId: 'corr', causationId: 'cause', ...override,
  });

  beforeEach(() => {
    companies = new InMemoryCompanyRepository();
    contacts = new RefusingContacts();
    logger = new FakeAppLogger();
    link = new LinkContactsByCompanyDomain(contacts, companies, new InMemoryUnitOfWork(), contexts, logger, 2);
  });

  it('links every contact of the exact domain without company, each with its own event that says DOMAIN_ADDED, as the system', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    const jane = await aContact(`jane@${DOMAIN}`);
    const john = await aContact(`JOHN@ACME.Example.com`);
    contacts.outbox.length = 0;

    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 2 });

    expect(await companyOf(jane)).toBe(acme);
    expect(await companyOf(john)).toBe(acme);
    expect(changes().map((e) => [e.aggregateId, e.payload, e.actor, e.correlationId, e.causationId]).sort()).toEqual(
      [jane, john].sort().map((id) => [id, { contactId: id, from: null, to: acme, reason: 'DOMAIN_ADDED' }, { type: 'SYSTEM', id: 'company-domain' }, 'corr', 'cause']),
    );
  });

  it('logs the company, its domain and how many contacts it linked, never an address', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    await aContact(`jane@${DOMAIN}`);
    expectOk(await link.execute(command(acme)));
    expect(logger.infos).toEqual([{ event: 'contacts_linked_by_company_domain', fields: { companyId: acme, domain: DOMAIN, linked: 1 } }]);
    expect(JSON.stringify(logger.lines())).not.toContain('jane');
  });

  it('leaves alone a contact that already has a company, a subdomain and a domain that only ends like it', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    const other = await aCompany('Other', 'other.example.org');
    const taken = await aContact(`taken@${DOMAIN}`, other);
    const sub = await aContact(`sub@eu.${DOMAIN}`);
    const suffix = await aContact(`suffix@not${DOMAIN}`);
    contacts.outbox.length = 0;

    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 0 });

    expect(await companyOf(taken)).toBe(other);
    expect(await companyOf(sub)).toBeNull();
    expect(await companyOf(suffix)).toBeNull();
    expect(changes()).toEqual([]);
  });

  it('leaves alone a contact whose data are frozen (ADR-0191 §5)', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    const jane = await aContact(`jane@${DOMAIN}`);
    const frozen = (await contacts.findById(jane)).unwrap();
    frozen.freeze(contexts.create({ actor: system }));
    expectOk(await contacts.save(frozen));
    contacts.outbox.length = 0;

    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 0 });

    expect(await companyOf(jane)).toBeNull();
    expect(contacts.outbox).toEqual([]);
  });

  it('walks more than one page', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    const ids = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((name) => aContact(`${name}@${DOMAIN}`)));
    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 5 });
    for (const id of ids) expect(await companyOf(id)).toBe(acme);
  });

  it('moves the cursor past a full page of contacts it skipped, which stay in the listing, and ends', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    const skipped = await Promise.all(['a', 'b'].map((name) => aContact(`${name}@${DOMAIN}`)));
    const linkable = await Promise.all(['c', 'd', 'e'].map((name) => aContact(`${name}@${DOMAIN}`)));
    for (const id of skipped) contacts.refused.add(id); // the first page (size 2) is made of them alone
    const pages: Array<string | undefined> = [];
    const listing = contacts.idsWithoutCompanyByDomain.bind(contacts);
    contacts.idsWithoutCompanyByDomain = async (domain, page) => {
      pages.push(page.afterId);
      return listing(domain, page);
    };

    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 3 });

    for (const id of linkable) expect(await companyOf(id)).toBe(acme);
    for (const id of skipped) expect(await companyOf(id)).toBeNull();
    expect(pages).toEqual([undefined, skipped[1], linkable[1]]); // past the page it skipped, then on until a short page
    expect(logger.warnings.map((line) => line.event)).toEqual(['contact_domain_link_skipped', 'contact_domain_link_skipped']);
  });

  it('logs, by ids and the code, a contact whose change of company the aggregate refused, and goes on', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    const refused = await aContact(`refused@${DOMAIN}`);
    const linked = await aContact(`linked@${DOMAIN}`);
    const load = contacts.findById.bind(contacts);
    contacts.findById = async (id) => {
      const found = await load(id);
      if (id === refused) found.unwrap().changeCompany = () => Err(new InvalidContactDataError('companyId'));
      return found;
    };

    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 1 });

    expect(await companyOf(linked)).toBe(acme);
    expect(logger.warnings).toEqual([{ event: 'contact_domain_link_skipped', fields: { code: 'INVALID_CONTACT_DATA', contactId: refused, companyId: acme } }]);
  });

  it('is idempotent: the same event again links nobody and records nothing', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    await aContact(`jane@${DOMAIN}`);
    expectOk(await link.execute(command(acme)));
    const recorded = contacts.outbox.length;
    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 0 });
    expect(contacts.outbox).toHaveLength(recorded);
  });

  it('re-checks on load: a listed contact that another writer linked meanwhile keeps its company', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    const other = await aCompany('Other', 'other.example.org');
    const raced = await aContact(`raced@${DOMAIN}`, other);
    const moved = await aContact('moved@elsewhere.example.net');
    contacts.stale.push(raced, moved, '00000000-0000-7000-8000-0000000000e9'); // also one that no longer exists
    contacts.outbox.length = 0;

    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 0 });

    expect(await companyOf(raced)).toBe(other);
    expect(await companyOf(moved)).toBeNull();
    expect(changes()).toEqual([]);
  });

  it('links nobody when the domain was removed, or moved to another company, before the event was processed', async () => {
    const acme = await aCompany('Acme');
    const jane = await aContact(`jane@${DOMAIN}`);
    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 0 });

    const other = await aCompany('Other', DOMAIN);
    expect(expectOk(await link.execute(command(acme)))).toEqual({ linked: 0 });
    expect(await companyOf(jane)).toBeNull();

    expect(expectOk(await link.execute(command(other)))).toEqual({ linked: 1 });
    expect(await companyOf(jane)).toBe(other);
  });

  it('links nobody for a company or a domain that does not exist or is not valid', async () => {
    await aContact(`jane@${DOMAIN}`);
    expect(expectOk(await link.execute(command('00000000-0000-7000-8000-0000000000e9')))).toEqual({ linked: 0 });
    expect(expectOk(await link.execute(command('not-an-id', { domain: 'not a domain' })))).toEqual({ linked: 0 });
    expect(changes()).toEqual([]);
  });

  it('finds the owner by any spelling of the domain and the company id', async () => {
    const acme = await aCompany('Acme', DOMAIN);
    const jane = await aContact(`jane@${DOMAIN}`);
    expect(expectOk(await link.execute(command(acme.toUpperCase(), { domain: 'ACME.example.COM' })))).toEqual({ linked: 1 });
    expect(await companyOf(jane)).toBe(acme);
  });
});
