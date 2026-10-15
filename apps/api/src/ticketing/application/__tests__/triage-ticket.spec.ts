import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeProductIntakeDirectory, slaKeeper, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { ProductNotAcceptingTicketsError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { TicketNotInTriageError } from '../../domain/triage.errors.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TriageTicket } from '../triage-ticket.js';

const TRIAGE_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TRIAGE_TEAM = '00000000-0000-7000-8000-0000000000b1';
const TARGET = '00000000-0000-7000-8000-0000000000bb';
const TARGET_DESK = '00000000-0000-7000-8000-0000000000b9';
const TARGET_NEW = '00000000-0000-7000-8000-0000000000c7';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const member: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: TRIAGE_PRODUCT, role: 'AGENT' }], teamIds: [TRIAGE_TEAM] };

/**
 * `TriageTicket` (ADR-0018, ADR-0051): any agent with a team classifies a ticket that has no product into ANY product of the organization that takes tickets, whatever
 * their own memberships. The ticket gets the product's help desk as its owner, the default NEW status on the current workflow version, keeps its TRI- number and its
 * creation (the SLA counts from there), and nothing is sent to the customer (ADR-0050). It is idempotent for the same product and refuses a stale version.
 */
describe('TriageTicket', () => {
  let tickets: InMemoryTicketRepository;
  let intake: FakeProductIntakeDirectory;
  let triage: TriageTicket;
  let stored: TicketSnapshot;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: TARGET, prefix: 'OPS', ownerTeamId: TARGET_DESK, statusId: TARGET_NEW, workflowVersion: 5 });
    triage = new TriageTicket(tickets, intake, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()), slaKeeper());
    stored = aTriageTicket();
    expectOk(await tickets.save(Ticket.fromSnapshot(stored)));
    tickets.outbox.length = 0;
  });
  const current = async (): Promise<TicketSnapshot> => (await tickets.findById(stored.id)).unwrap().toSnapshot();

  it('gives the ticket a product the member has no role in, its help desk and its NEW status, and records ticket-triaged once', async () => {
    const result = expectOk(await triage.execute({ actor: member, ticketId: stored.id.toUpperCase(), productId: TARGET.toUpperCase(), expectedVersion: 1, correlationId: 'corr-9' }));
    expect(result).toEqual({ ticketId: stored.id, productId: TARGET, ownerTeamId: TARGET_DESK, statusId: TARGET_NEW, statusCategory: 'NEW' });
    expect(await current()).toMatchObject({ number: stored.number, productId: TARGET, ownerTeamId: TARGET_DESK, createdAt: stored.createdAt, state: { type: 'PRODUCT', statusId: TARGET_NEW, workflowVersion: 5 } });
    expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['ticketing.ticket-triaged', { type: 'AGENT', id: ADA }, 'corr-9']]);
  });

  it('answers the same for the same product again, writing nothing; another product is 409 TICKET_NOT_IN_TRIAGE', async () => {
    expectOk(await triage.execute({ actor: member, ticketId: stored.id, productId: TARGET }));
    tickets.outbox.length = 0;
    expect(expectOk(await triage.execute({ actor: member, ticketId: stored.id, productId: TARGET }))).toMatchObject({ productId: TARGET, ownerTeamId: TARGET_DESK });
    expectErr(await triage.execute({ actor: member, ticketId: stored.id, productId: TRIAGE_PRODUCT }), TicketNotInTriageError);
    expect([(await current()).version, tickets.outbox]).toEqual([2, []]);
  });

  it('refuses a version that is not the one stored (the ticket changed since it was read), writing nothing', async () => {
    expectErr(await triage.execute({ actor: member, ticketId: stored.id, productId: TARGET, expectedVersion: 0 }), ConcurrencyError);
    expect((await current()).state.type).toBe('PENDING_TRIAGE');
  });

  it('refuses a product that takes no tickets (unknown, inactive, without a help desk) with 409 PRODUCT_NOT_ACCEPTING_TICKETS', async () => {
    intake.withdraw(TARGET);
    expectErr(await triage.execute({ actor: member, ticketId: stored.id, productId: TARGET }), ProductNotAcceptingTicketsError);
    expectErr(await triage.execute({ actor: member, ticketId: stored.id, productId: 'not-an-id' }), ProductNotAcceptingTicketsError);
    expect(tickets.outbox).toEqual([]);
  });

  it('refuses a ticket discarded from triage', async () => {
    const discarded = aTriageTicket({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(), previous: null } });
    expectOk(await tickets.save(Ticket.fromSnapshot(discarded)));
    expect(expectErr(await triage.execute({ actor: member, ticketId: discarded.id, productId: TARGET }), TicketNotModifiableError).reason).toBe('DISCARDED');
  });

  it.each([
    ['an agent in no team', { ...member, teamIds: [] }],
    ['the administrator of the organization in no team', { ...member, tenantAdmin: true, memberships: [], teamIds: [] }],
  ] as Array<[string, ActorRef]>)('answers not found to %s, writing nothing', async (_, actor) => {
    expectErr(await triage.execute({ actor, ticketId: stored.id, productId: TARGET }), TicketNotFoundError);
    expect([(await current()).state.type, tickets.outbox]).toEqual(['PENDING_TRIAGE', []]);
  });

  it('lets any agent with a team classify, whatever the product of the team: a specialist of the target product too', async () => {
    const specialist: ActorRef = { ...member, memberships: [{ productId: TARGET, role: 'AGENT' }], teamIds: ['00000000-0000-7000-8000-0000000000b8'] };
    expect(expectOk(await triage.execute({ actor: specialist, ticketId: stored.id, productId: TARGET })).productId).toBe(TARGET);
  });

  it('answers not found for a product ticket that never was in triage, and for one that does not exist', async () => {
    const product = aTriageTicket({ number: 'OPS-7', productId: TARGET, ownerTeamId: TARGET_DESK, state: { type: 'PRODUCT', statusId: TARGET_NEW, statusCategory: 'NEW', workflowVersion: 5 } });
    expectOk(await tickets.save(Ticket.fromSnapshot(product)));
    expectErr(await triage.execute({ actor: member, ticketId: product.id, productId: TARGET }), TicketNotFoundError);
    expectErr(await triage.execute({ actor: member, ticketId: '00000000-0000-7000-8000-0000000000ff', productId: TARGET }), TicketNotFoundError);
  });

  // Review R3-idempotent-retry-500.
  it('answers a retry with the same success after the product team discarded the classified ticket, with the place it had', async () => {
    const first = expectOk(await triage.execute({ actor: member, ticketId: stored.id, productId: TARGET }));
    const classified = (await tickets.findById(stored.id)).unwrap();
    expectOk(classified.discard('SPAM', new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: member })));
    expectOk(await tickets.save(classified));
    expect(expectOk(await triage.execute({ actor: member, ticketId: stored.id, productId: TARGET }))).toEqual(first);
  });

  it('answers the same success to the loser of a race to classify into the same product (a double click), writing once', async () => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    let raced = false;
    const racing = Object.create(tickets) as InMemoryTicketRepository;
    racing.save = async (ticket) => {
      if (raced) return tickets.save(ticket);
      raced = true; // the other click lands first, between this one's read and its write
      const rival = (await tickets.findById(ticket.id)).unwrap();
      expectOk(rival.triage({ productId: TARGET, ownerTeamId: TARGET_DESK, statusId: TARGET_NEW, workflowVersion: 5 }, contexts.create({ actor: member })));
      expectOk(await tickets.save(rival));
      return tickets.save(ticket); // stale now: a ConcurrencyError
    };
    const racer = new TriageTicket(racing, intake, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, slaKeeper());
    expect(expectOk(await racer.execute({ actor: member, ticketId: stored.id, productId: TARGET }))).toMatchObject({ productId: TARGET, ownerTeamId: TARGET_DESK, statusId: TARGET_NEW });
    expect(tickets.outbox.map((e) => e.type)).toEqual(['ticketing.ticket-triaged']);
  });

  it('starts the SLA clocks of the product it goes to, counting from the creation of the ticket: the time in triage counts (ADR-0058 §8, ADR-0018)', async () => {
    const terms = new FakeSlaTermsDirectory();
    terms.configure(TARGET, slaOn());
    const clock = new FakeClock(new Date(stored.createdAt.getTime() + 30 * 60_000));
    const withSla = new TriageTicket(tickets, intake, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()), slaKeeper(terms));
    expectOk(await withSla.execute({ actor: member, ticketId: stored.id, productId: TARGET }));
    expect((await tickets.findById(stored.id)).unwrap().slaClocks?.firstResponse).toMatchObject({ state: 'RUNNING', since: stored.createdAt, dueAt: new Date(stored.createdAt.getTime() + 480 * 60_000) });
  });

  it('gives no clocks to a ticket created in triage before the product turned its SLA on, even classified after (ADR-0059 §1)', async () => {
    const terms = new FakeSlaTermsDirectory();
    terms.configure(TARGET, slaOn({ enabledAt: new Date(stored.createdAt.getTime() + 60_000) }));
    const clock = new FakeClock(new Date(stored.createdAt.getTime() + 30 * 60_000));
    const withSla = new TriageTicket(tickets, intake, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()), slaKeeper(terms));
    expectOk(await withSla.execute({ actor: member, ticketId: stored.id, productId: TARGET }));
    expect((await tickets.findById(stored.id)).unwrap().slaClocks).toBeNull();
  });
});
