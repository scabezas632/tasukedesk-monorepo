import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeContactCompanyLinker } from '../../../../test/fakes/fake-contact-company-linker.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, FakeStatusDirectory, slaKeeper, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomerCompanyLinkNotAllowedError, InvalidTicketDataError, LinkedCompanyNotFoundError, TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { LinkTicketCustomerToCompany } from '../link-ticket-customer-to-company.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const ACME = '00000000-0000-7000-8000-0000000000d1';
const GLOBEX = '00000000-0000-7000-8000-0000000000d2';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const admin = agent(ADA, 'PRODUCT_ADMIN', []);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const DISCARDED = { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T12:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } as const;
const inCategory = (statusCategory: StatusCategory) => ({ type: 'PRODUCT', statusId: STATUS, statusCategory, workflowVersion: 1 }) as const;
const TRIAGE = { type: 'PENDING_TRIAGE' } as const;
const inTriage = { state: TRIAGE, productId: null, ownerTeamId: null, sla: null } as const;

describe('LinkTicketCustomerToCompany (ADR-0041: a PRODUCT_ADMIN links the customer of a ticket, and the snapshots follow)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let linker: FakeContactCompanyLinker;
  let link: LinkTicketCustomerToCompany;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let sequence = 2000;

  /** Stores a ticket of Jane (the customer of the ticket the admin acts from) unless the test overrides something. */
  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return override.id ?? opened.id;
  };
  const companyOf = async (id: string): Promise<string | null> => (await tickets.findById(id)).unwrap().toSnapshot().contact.companyId;
  const versionOf = async (id: string): Promise<number> => (await tickets.findById(id)).unwrap().toSnapshot().version;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    linker = new FakeContactCompanyLinker();
    link = new LinkTicketCustomerToCompany(tickets, statuses, new InMemoryTicketListReader(tickets), linker, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), ids), slaKeeper());
    ticketId = await store();
  });

  it('links the customer of the ticket through the contacts port and updates the snapshot of this ticket, with ids only', async () => {
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME, correlationId: 'corr-1' }));
    expect(linker.calls).toEqual([{ actor: admin, productId: PRODUCT, contactId: JANE, companyId: ACME, correlationId: 'corr-1' }]);
    expect(await companyOf(ticketId)).toBe(ACME);
    expect(tickets.outbox.map((e) => [e.type, e.payload])).toEqual([['ticketing.ticket-company-changed', { ticketId, productId: PRODUCT, from: null, to: ACME }]]);
    expect(JSON.stringify(tickets.outbox)).not.toContain('jane@acme.example.com');
  });

  it('leaves the other open tickets of the customer alone unless asked', async () => {
    const other = await store();
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME }));
    expect(await companyOf(other)).toBeNull();
    expect(await versionOf(other)).toBe(1);
  });

  it('also updates the other OPEN tickets of the customer in the product when asked, and never a solved, closed or discarded one, another customer or another product', async () => {
    const open = [await store({ state: inCategory(StatusCategory.NEW) }), await store({ state: inCategory(StatusCategory.OPEN) }), await store({ state: inCategory(StatusCategory.WAITING_CUSTOMER) }), await store({ state: inCategory(StatusCategory.ON_HOLD) })];
    const untouched = [
      await store({ state: inCategory(StatusCategory.SOLVED) }),
      await store({ state: inCategory(StatusCategory.CLOSED) }),
      await store({ state: DISCARDED }),
      await store({ contactId: JOHN }),
      await store({ productId: OTHER_PRODUCT }),
    ];
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME, includeOtherOpenTickets: true }));
    for (const id of [ticketId, ...open]) expect(await companyOf(id), id).toBe(ACME);
    for (const id of untouched) expect(await companyOf(id), id).toBeNull();
    expect(tickets.outbox.map((e) => e.type)).toEqual(Array.from({ length: 5 }, () => 'ticketing.ticket-company-changed'));
  });

  it('walks every open ticket of the customer, however many there are, a page at a time', async () => {
    const many = [] as string[];
    for (let i = 0; i < 230; i += 1) many.push(await store({ state: inCategory(StatusCategory.OPEN) }));
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME, includeOtherOpenTickets: true }));
    for (const id of many) expect(await companyOf(id)).toBe(ACME);
  });

  it('unlinks with null: this ticket only, even when the other tickets are asked for', async () => {
    const other = await store({ contact: { companyId: ACME, displayName: 'Jane Doe', email: 'jane@acme.example.com' } });
    await tickets.save(Ticket.fromSnapshot({ ...(await tickets.findById(ticketId)).unwrap().toSnapshot(), contact: { companyId: ACME, displayName: 'Jane Doe', email: 'jane@acme.example.com' } }));
    expectOk(await link.execute({ actor: admin, ticketId, companyId: null }));
    expect(await companyOf(ticketId)).toBeNull();
    expect(await companyOf(other)).toBe(ACME);
    expect(linker.calls.map((c) => c.companyId)).toEqual([null]);
  });

  it('refuses to unlink and update other tickets in the same request: that combination means nothing', async () => {
    expect(expectErr(await link.execute({ actor: admin, ticketId, companyId: null, includeOtherOpenTickets: true }), InvalidTicketDataError).field).toBe('includeOtherOpenTickets');
    expect(linker.calls).toEqual([]);
  });

  it('writes nothing on a ticket that already has the company, though the contact is still linked', async () => {
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME }));
    tickets.outbox.length = 0;
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME }));
    expect(tickets.outbox).toEqual([]);
    expect(linker.calls).toHaveLength(2);
    expect(await versionOf(ticketId)).toBe(2);
  });

  it('links the contact from a CLOSED ticket without rewriting it', async () => {
    statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME }));
    expect(linker.calls).toHaveLength(1);
    expect(await companyOf(ticketId)).toBeNull();
  });

  it('links the contact from a DISCARDED ticket without rewriting it', async () => {
    const discarded = await store({ state: DISCARDED });
    expectOk(await link.execute({ actor: admin, ticketId: discarded, companyId: ACME }));
    expect(linker.calls).toHaveLength(1);
    expect(await companyOf(discarded)).toBeNull();
  });

  it.each<[string, ActorRef]>([
    ['an AGENT of the owner team', agent(GRACE, 'AGENT', [TEAM])],
    ['a SUPERVISOR', agent(GRACE, 'SUPERVISOR', [])],
    ['the customer who owns the ticket', customer],
  ])('refuses %s: only the PRODUCT_ADMIN of the product links, and nothing is written', async (_, actor) => {
    expectErr(await link.execute({ actor, ticketId, companyId: ACME }), CustomerCompanyLinkNotAllowedError);
    expect(linker.calls).toEqual([]);
    expect(await companyOf(ticketId)).toBeNull();
  });

  it('answers "not found" to whoever does not see the ticket, and for an id that is not one', async () => {
    expectErr(await link.execute({ actor: agent(GRACE, null, [TEAM]), ticketId, companyId: ACME }), TicketNotFoundError);
    expectErr(await link.execute({ actor: admin, ticketId: 'IBU-2001', companyId: ACME }), TicketNotFoundError);
    expect(linker.calls).toEqual([]);
  });

  // ADR-0092 §2 lets `Ticket.changeContactCompany` take a company in triage; only the system's walk by domain reaches one. A link from a ticket stays the
  // PRODUCT_ADMIN's of the ticket's product (ADR-0041), and a ticket in triage has no product: nobody links from it, and the walk never touches one.
  it('answers "not found" when the admin acts from a ticket in triage, and links nothing', async () => {
    const triage = await store(inTriage);
    expectErr(await link.execute({ actor: admin, ticketId: triage, companyId: ACME, includeOtherOpenTickets: true }), TicketNotFoundError);
    expect(linker.calls).toEqual([]);
    expect(await companyOf(triage)).toBeNull();
    expect(tickets.outbox).toEqual([]);
  });

  it('never rewrites a ticket of the customer in triage when it walks the other open tickets', async () => {
    const triage = await store(inTriage);
    const open = await store({ state: inCategory(StatusCategory.OPEN) });
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME, includeOtherOpenTickets: true }));
    expect(await companyOf(open)).toBe(ACME);
    expect(await companyOf(triage)).toBeNull();
    expect(await versionOf(triage)).toBe(1);
  });

  it('reports a company the registry does not have and writes no snapshot', async () => {
    linker.failWith(new LinkedCompanyNotFoundError());
    expectErr(await link.execute({ actor: admin, ticketId, companyId: GLOBEX, includeOtherOpenTickets: true }), LinkedCompanyNotFoundError);
    expect(await companyOf(ticketId)).toBeNull();
    expect(tickets.outbox).toEqual([]);
  });

  it('passes a concurrent change of the contact on, so the whole request can be retried', async () => {
    linker.failWith(new ConcurrencyError('Contact', JANE));
    expectErr(await link.execute({ actor: admin, ticketId, companyId: ACME }), ConcurrencyError);
    expect(tickets.outbox).toEqual([]);
  });
});

/** ADR-0060 §5: the company of a ticket is what picks its SLA policy, so a link made from the ticket recomputes its clocks in the same unit of work. */
describe('LinkTicketCustomerToCompany and the SLA policy of the company (ADR-0060 §5)', () => {
  const PREMIUM = '00000000-0000-7000-8000-00000000f0a1';
  it('recomputes the clocks of every ticket whose company changes with the policy of the new company, and of no other ticket', async () => {
    const ids = new FakeIdGenerator();
    const clock = new FakeClock(new Date('2026-10-15T09:00:00Z'));
    const contexts = new DefaultDomainContextFactory(clock, ids);
    const tickets = new InMemoryTicketRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn());
    terms.configureCompany(PRODUCT, ACME, slaOn({ policyId: PREMIUM, targets: { ...slaOn().targets, NORMAL: { firstResponseMinutes: 60, resolutionMinutes: 240 } } }));
    const keeper = slaKeeper(terms);
    let number = 0;
    const open = async (contactId: string): Promise<string> => {
      const ticket = expectOk(
        Ticket.open(
          {
            number: expectOk(TicketNumber.of('IBU', (number += 1))),
            productId: PRODUCT,
            ownerTeamId: TEAM,
            statusId: STATUS,
            workflowVersion: 1,
            source: 'WEB',
            contactId,
            contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
            firstMessageId: ids.next(),
            firstMessageBody: 'My invoice is wrong',
          },
          contexts.create({ actor: customer }),
        ),
      );
      await keeper.start(ticket, contexts.create({ actor: customer }));
      expectOk(await tickets.save(ticket));
      return ticket.id;
    };
    const ticketId = await open(JANE);
    const other = await open(JANE);
    const someoneElse = await open(JOHN);
    clock.advance({ minutes: 30 });
    const link = new LinkTicketCustomerToCompany(tickets, statuses, new InMemoryTicketListReader(tickets), new FakeContactCompanyLinker(), new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, keeper);
    expectOk(await link.execute({ actor: admin, ticketId, companyId: ACME, includeOtherOpenTickets: true }));
    const slaOf = async (id: string) => (await tickets.findById(id)).unwrap().slaClocks;
    for (const id of [ticketId, other]) expect(await slaOf(id)).toMatchObject({ policyId: PREMIUM, firstResponse: { targetMinutes: 60, elapsedMinutes: 30 }, resolution: { targetMinutes: 240 } });
    expect(await slaOf(someoneElse)).toMatchObject({ policyId: slaOn().policyId, firstResponse: { targetMinutes: 480 } });
    expectOk(await link.execute({ actor: admin, ticketId, companyId: null })); // unlinking: the default policy, on that ticket only
    expect(await slaOf(ticketId)).toMatchObject({ policyId: slaOn().policyId, firstResponse: { targetMinutes: 480 } });
    expect(await slaOf(other)).toMatchObject({ policyId: PREMIUM });
  });
});
