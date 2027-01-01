import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { freezeTicket } from '../../../../test/support/frozen-data.js';
import { expectOk } from '../../../../test/support/result.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import { inTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Company } from '../../../contacts/domain/company.js';
import { Contact } from '../../../contacts/domain/contact.js';
import { Product } from '../../../products/domain/product.js';
import { StatusCatalog } from '../../../products/domain/status-catalog.js';
import { TopicTree } from '../../../products/domain/topic-tree.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { StoreTicketFacts } from '../store-ticket-facts.reader.js';

const AGENT = '00000000-0000-7000-8000-0000000000a1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const COMPANY = '00000000-0000-7000-8000-0000000000c1';
const TOPIC = '00000000-0000-7000-8000-0000000000t1';
const TEAM = '00000000-0000-7000-8000-0000000000d1';
const SNAPSHOT_EMAIL = 'jane.canary@acme.example.com';
const CURRENT_EMAIL = 'jane@new-acme.example.com';

const run = <T>(work: () => Promise<T>): Promise<T> => inTenant(TEST_TENANT_ID, work);

/**
 * ADR-0103 §1, ADR-0077 §3: the facts of a ticket that a client outside the panel may read, from the ticketing, products and contacts stores: names instead of ids, the
 * working subject with the contact's exact e-mail replaced, and nothing else a person wrote.
 */
describe('StoreTicketFacts', () => {
  let tickets: InMemoryTicketRepository;
  let products: InMemoryProductRepository;
  let statuses: InMemoryStatusCatalogRepository;
  let topics: InMemoryTopicTreeRepository;
  let companies: InMemoryCompanyRepository;
  let contacts: InMemoryContactRepository;
  let facts: StoreTicketFacts;
  let productId: string;
  let STATUS: string;
  let statusName: string;
  const names = new Map<string, string>([[AGENT, 'Ana Agente']]);
  const agents = { displayNameOf: (id: string): Promise<Option<string>> => Promise.resolve(names.has(id) ? Some(names.get(id) as string) : None) };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    products = new InMemoryProductRepository();
    statuses = new InMemoryStatusCatalogRepository();
    topics = new InMemoryTopicTreeRepository();
    companies = new InMemoryCompanyRepository();
    contacts = new InMemoryContactRepository();
    facts = new StoreTicketFacts({ tickets, products, statuses, topics, companies, contacts, agents });
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: true, memberships: [], teamIds: [] },
    });
    const product = expectOk(Product.create({ name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' }, ctx));
    productId = product.id;
    await run(async () => {
      expectOk(await products.save(product));
      const { catalog } = StatusCatalog.seed(productId, ctx);
      const onHold = catalog.toSnapshot().statuses.find((status) => status.category === 'ON_HOLD');
      STATUS = onHold?.id ?? '';
      statusName = onHold?.name ?? '';
      expect(statusName).not.toBe('');
      expectOk(await statuses.save(catalog));
      expectOk(await topics.save(TopicTree.fromSnapshot({ id: productId, version: 0, topics: [{ id: TOPIC, parentTopicId: null, name: 'Facturas', archived: false }] })));
      expectOk(await companies.save(Company.fromSnapshot({ id: COMPANY, version: 0, name: 'Acme', domains: [] })));
      expectOk(await contacts.save(Contact.fromSnapshot({ id: CONTACT, version: 0, email: CURRENT_EMAIL, displayName: 'Jane Doe', companyId: COMPANY, identities: [], bouncedAddress: null, bounceClearedAt: null, lastActivityAt: null })));
    });
  });

  const aProductTicket = (override: Partial<TicketSnapshot> = {}): TicketSnapshot =>
    aTriageTicket({
      number: 'BIL-7',
      productId,
      ownerTeamId: TEAM,
      assigneeId: AGENT,
      state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'ON_HOLD', workflowVersion: 1 },
      topicId: TOPIC,
      contactId: CONTACT,
      contact: { companyId: COMPANY, displayName: 'Jane Doe', email: SNAPSHOT_EMAIL },
      subject: `Factura duplicada, escribir a ${SNAPSHOT_EMAIL.toUpperCase()} o ${CURRENT_EMAIL}; soporte@acme.example.com`,
      originalSubject: 'CANARY original subject',
      excerpt: 'CANARY excerpt of the first message',
      ...override,
    });
  const stored = async (snapshot: TicketSnapshot): Promise<TicketSnapshot> => {
    await run(() => tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot;
  };

  it('reads the names of what the ticket points at, and the working subject with the exact e-mails of its contact replaced', async () => {
    const ticket = await stored(aProductTicket());

    const read = await run(() => facts.factsOf(ticket.id));

    expect(read.isSome() && read.unwrap()).toEqual({
      ticketId: ticket.id,
      number: 'BIL-7',
      productName: 'Billing',
      subject: "Factura duplicada, escribir a [customer's e-mail] o [customer's e-mail]; soporte@acme.example.com",
      contactName: 'Jane Doe',
      companyName: 'Acme',
      statusName,
      topicName: 'Facturas',
      assigneeName: 'Ana Agente',
    });
    expect(JSON.stringify(read)).not.toMatch(/CANARY|jane\.canary|new-acme/iu);
  });

  it('replaces the exact e-mails of its contact in the contact and company names too (golden rule 7: a sender may use the address as the name)', async () => {
    await run(async () => expectOk(await companies.save(Company.fromSnapshot({ id: COMPANY, version: 1, name: `Acme <${CURRENT_EMAIL}>`, domains: [] }))));
    const ticket = await stored(aProductTicket({ contact: { companyId: COMPANY, displayName: SNAPSHOT_EMAIL.toUpperCase(), email: SNAPSHOT_EMAIL } }));

    const read = await run(() => facts.factsOf(ticket.id));

    expect(read.isSome() && read.unwrap()).toMatchObject({ contactName: "[customer's e-mail]", companyName: "Acme <[customer's e-mail]>" });
    expect(JSON.stringify(read)).not.toMatch(/jane\.canary|new-acme/iu);
  });

  it('never falls back on the excerpt of the first message: no working subject reads as none', async () => {
    const ticket = await stored(aProductTicket({ subject: null }));

    const read = await run(() => facts.factsOf(ticket.id));

    expect(read.isSome() && read.unwrap().subject).toBeNull();
  });

  it('leaves out a name it cannot find', async () => {
    const ticket = await stored(aProductTicket({ assigneeId: '00000000-0000-7000-8000-0000000000a9', topicId: null, contact: { companyId: null, displayName: 'Jane Doe', email: SNAPSHOT_EMAIL } }));

    const read = await run(() => facts.factsOf(ticket.id));

    expect(read.isSome() && read.unwrap()).toMatchObject({ assigneeName: null, topicName: null, companyName: null });
  });

  it('reads the status a discarded ticket had', async () => {
    const ticket = await stored(
      aProductTicket({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-02T00:00:00Z'), previous: { statusId: STATUS, statusCategory: 'ON_HOLD', workflowVersion: 1 } } }),
    );

    const read = await run(() => facts.factsOf(ticket.id));

    expect(read.isSome() && read.unwrap().statusName).toBe(statusName);
  });

  it('finds a ticket by its exact number, and nothing for a number nobody has', async () => {
    const ticket = await stored(aProductTicket());

    const found = await run(() => facts.idOfNumber('BIL-7'));
    expect(found.isSome() && found.unwrap()).toBe(ticket.id);
    expect((await run(() => facts.idOfNumber('BIL-8'))).isNone()).toBe(true);
    expect((await run(() => facts.factsOf('00000000-0000-7000-8000-0000000000ff'))).isNone()).toBe(true);
  });

  // ADR-0128 §3: the names the groups of a count are labelled with, from the same sources as the rows.
  describe('labelsOf (ADR-0128 §3)', () => {
    const OTHER_AGENT = '00000000-0000-7000-8000-0000000000a2';

    it('names the products by prefix and name, the statuses and topics of the product they were asked with, and the agents by display name', async () => {
      const labels = await run(() =>
        facts.labelsOf({ productIds: [productId], statuses: [{ productId, statusId: STATUS }], topics: [{ productId, topicId: TOPIC }], agentIds: [AGENT] }),
      );
      expect(labels.products.get(productId)).toEqual({ prefix: 'BIL', name: 'Billing' });
      expect(labels.statuses.get(STATUS)).toBe(statusName);
      expect(labels.topics.get(TOPIC)).toBe('Facturas');
      expect(labels.agents.get(AGENT)).toBe('Ana Agente');
    });

    it('leaves out what it cannot find, never fails for it, and never names an e-mail', async () => {
      const gone = '00000000-0000-7000-8000-0000000000f1';
      const labels = await run(() =>
        facts.labelsOf({
          productIds: [gone],
          statuses: [{ productId: gone, statusId: STATUS }, { productId, statusId: gone }],
          topics: [{ productId: gone, topicId: TOPIC }, { productId, topicId: gone }],
          agentIds: [OTHER_AGENT, 'ana@example.test'],
        }),
      );
      expect([labels.products.size, labels.statuses.size, labels.topics.size, labels.agents.size]).toEqual([0, 0, 0, 0]);
    });

    it('answers nothing for an empty batch, and reads each product once however many ids it holds', async () => {
      const empty = await run(() => facts.labelsOf({}));
      expect([empty.products.size, empty.statuses.size, empty.topics.size, empty.agents.size]).toEqual([0, 0, 0, 0]);
      const twice = await run(() => facts.labelsOf({ productIds: [productId, productId], agentIds: [AGENT, AGENT] }));
      expect([twice.products.size, twice.agents.size]).toEqual([1, 1]);
    });
  });

  // ADR-0191 §5: only tools outside the panel read these facts, so a ticket whose data are frozen does not exist for them, whoever asks.
  it('finds no ticket whose data are frozen, by its number nor by its id', async () => {
    const ticket = await stored(aProductTicket());
    expect((await run(() => facts.idOfNumber('BIL-7'))).isSome()).toBe(true);
    await run(() => freezeTicket(tickets, ticket.id));

    expect((await run(() => facts.idOfNumber('BIL-7'))).isNone()).toBe(true);
    expect((await run(() => facts.factsOf(ticket.id))).isNone()).toBe(true);
  });
});
