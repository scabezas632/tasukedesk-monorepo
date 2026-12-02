import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeProductIntakeDirectory, FakeSlaTermsDirectory, FakeStatusDirectory, slaKeeper, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { ProductNotAcceptingTicketsError, TicketDiscardNotAllowedError, TicketNotFoundError, TicketNotRestorableError } from '../../domain/ticketing.errors.js';
import { RestoreDiscardedTicket } from '../restore-discarded-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const HAD = '00000000-0000-7000-8000-0000000000c1'; // the NEW status the ticket had when it was discarded
const DEFAULT_NEW = '00000000-0000-7000-8000-0000000000c2'; // the NEW status the product takes tickets in now
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const DAY = 86_400_000;
const DISCARDED_AT = new Date('2026-06-01T12:00:00.000Z');

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const customer = (contactId = JANE, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });

describe('RestoreDiscardedTicket (ADR-0024: the same people, within 30 days, back to the NEW status it had, or the default one if that was archived)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let intake: FakeProductIntakeDirectory;
  let restore: RestoreDiscardedTicket;
  let ticketId: string;
  let clock: FakeClock;
  const ids = new FakeIdGenerator();
  let sequence = 2041;

  /** A ticket discarded on the 1st of June at noon from the status HAD (workflow version 3), stored as the store hands it back. */
  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: HAD,
          workflowVersion: 3,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        new DefaultDomainContextFactory(clock, ids).create({ actor: customer() }),
      ),
    );
    const state = { type: 'DISCARDED', reason: 'SPAM', discardedAt: DISCARDED_AT, previous: { statusId: HAD, statusCategory: 'NEW', workflowVersion: 3 } } as const;
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), state, version: 0, ...override })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const run = (actor: ActorRef, id = ticketId, correlationId?: string) => restore.execute({ actor, ticketId: id, ...(correlationId === undefined ? {} : { correlationId }) });
  const stillDiscarded = async (): Promise<void> => {
    expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ version: 1, state: { type: 'DISCARDED' } });
    expect(tickets.outbox).toEqual([]);
  };
  const at = (ms: number): void => clock.advance({ milliseconds: DISCARDED_AT.getTime() + ms - clock.now().getTime() });

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-06-02T12:00:00.000Z')); // a day after the discard
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, HAD, StatusCategory.NEW);
    statuses.set(PRODUCT, DEFAULT_NEW, StatusCategory.NEW);
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: DEFAULT_NEW, workflowVersion: 5 });
    restore = new RestoreDiscardedTicket(tickets, statuses, intake, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, ids), slaKeeper());
    ticketId = await store();
  });

  describe('where it goes back to', () => {
    it('the NEW status it had, on the workflow version it ran on, when that status still takes tickets', async () => {
      expect(expectOk(await run(ada, ticketId, 'corr-1'))).toEqual({ statusId: HAD, statusCategory: 'NEW' });
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ version: 2, state: { type: 'PRODUCT', statusId: HAD, statusCategory: 'NEW', workflowVersion: 3 } }); // not the current version (5)
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['ticketing.ticket-restored', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, statusId: HAD, workflowVersion: 3 }],
      ]);
    });

    // ADR-0024: "si fue archivado, el NEW por defecto del producto". The ADR does not say which workflow version, and the default status belongs to
    // the current graph, not to the old one: a ticket put there on version 3 could not leave it. So it goes on the current version, like a ticket out of triage (ADR-0018).
    it('the default NEW status of the product, on its current workflow version, when the one it had was archived since', async () => {
      statuses.archive(PRODUCT, HAD);
      expect(expectOk(await run(ada))).toEqual({ statusId: DEFAULT_NEW, statusCategory: 'NEW' });
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot().state).toEqual({ type: 'PRODUCT', statusId: DEFAULT_NEW, statusCategory: 'NEW', workflowVersion: 5 });
    });

    it('refuses to go back to a product that takes no tickets when the status it had was archived: there is nowhere to put it', async () => {
      statuses.archive(PRODUCT, HAD);
      intake.withdraw(PRODUCT);
      expectErr(await run(ada), ProductNotAcceptingTicketsError);
      await stillDiscarded();
    });

    it('does not ask the product for anything when the status it had still takes tickets: it may go back to a product that no longer takes new ones', async () => {
      intake.withdraw(PRODUCT);
      expectOk(await run(ada));
    });
  });

  describe('the window of ADR-0024: 30 days from the discard', () => {
    it('is open on the 30th day, to the millisecond', async () => {
      at(30 * DAY);
      expectOk(await run(ada));
    });

    it('is closed a millisecond later, and the ticket stays discarded', async () => {
      at(30 * DAY + 1);
      expect(expectErr(await run(ada), TicketNotRestorableError).reason).toBe('WINDOW_EXPIRED');
      await stillDiscarded();
    });

    // The window is the ticket's own fact, so it is answered before the product is asked anything: an expired ticket whose status was archived and whose
    // product takes no tickets is expired, not "the product does not take tickets" (which would hide that no restore could ever have worked).
    it('is answered before the directories are read: expired, with its status archived and the product closed to tickets, it is still WINDOW_EXPIRED', async () => {
      at(30 * DAY + 1);
      statuses.archive(PRODUCT, HAD);
      intake.withdraw(PRODUCT);
      const askedStatuses = vi.spyOn(statuses, 'isActive');
      const askedIntake = vi.spyOn(intake, 'intakeFor');
      expect(expectErr(await run(ada), TicketNotRestorableError).reason).toBe('WINDOW_EXPIRED');
      expect([askedStatuses, askedIntake].map((spy) => spy.mock.calls.length)).toEqual([0, 0]);
      await stillDiscarded();
    });
  });

  describe('who may (golden rule 9): the members of the owner team; whoever does not see the ticket is told it does not exist', () => {
    it.each<[string, ActorRef]>([
      ['an AGENT of the owner team', ada],
      ['a SUPERVISOR in the owner team', agent(GRACE, 'SUPERVISOR', [TEAM])],
    ])('lets %s restore it', async (_, actor) => {
      expectOk(await run(actor));
    });

    it.each<[string, ActorRef]>([
      ['a SUPERVISOR outside the owner team', agent(GRACE, 'SUPERVISOR', [])],
      ['the customer who owns it', customer()],
    ])('refuses %s', async (_, actor) => {
      expectErr(await run(actor), TicketDiscardNotAllowedError);
      await stillDiscarded();
    });

    it.each<[string, ActorRef]>([
      ['another contact', customer(JOHN)],
      ['an AGENT of a specialist team', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { tenantAdmin: true })],
      ['an AGENT of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('tells %s that the ticket does not exist', async (_, actor) => {
      expectErr(await run(actor), TicketNotFoundError);
      await stillDiscarded();
    });

    it.each([['an unknown ticket', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'IBU-1042']])('does not find %s', async (_, id) => {
      expectErr(await run(ada, id), TicketNotFoundError);
    });
  });

  describe('what the ticket must be', () => {
    it('refuses a ticket that is not discarded', async () => {
      ticketId = await store({ state: { type: 'PRODUCT', statusId: HAD, statusCategory: 'NEW', workflowVersion: 3 } });
      expect(expectErr(await run(ada), TicketNotRestorableError).reason).toBe('NOT_DISCARDED');
    });

    // ADR-0095 §3: the case lives on in the ticket it was moved to; restoring the origin would make two live tickets of one case.
    it('refuses a ticket moved to another product, writing nothing', async () => {
      ticketId = await store({ state: { type: 'DISCARDED', reason: 'MOVED', discardedAt: DISCARDED_AT, previous: { statusId: HAD, statusCategory: 'OPEN', workflowVersion: 3 }, movedToTicketId: '00000000-0000-7000-8000-0000000000f9' } });
      expect(expectErr(await run(ada), TicketNotRestorableError).reason).toBe('MOVED');
      await stillDiscarded();
    });

    it('refuses to restore it twice', async () => {
      expectOk(await run(ada));
      expect(expectErr(await run(ada), TicketNotRestorableError).reason).toBe('NOT_DISCARDED');
    });

    it('hands a concurrent modification back, writing no event', async () => {
      vi.spyOn(tickets, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Ticket', ticketId)));
      expectErr(await run(ada), ConcurrencyError);
      expect(tickets.outbox).toEqual([]);
    });
  });

  it('resumes the SLA clocks it paused, with the time they counted until the discard: the time discarded does not count (ADR-0059 §4)', async () => {
    const paused = (targetMinutes: number) => ({ targetMinutes, elapsedMinutes: 60, state: 'PAUSED' as const, since: DISCARDED_AT, dueAt: null, breachedAt: null, metAt: null });
    ticketId = await store({ sla: { policyId: null, pausedForCustomerReply: false, firstResponse: paused(480), resolution: paused(1620), noticesSent: [], suspended: false, firstResponseSuspended: false } });
    const terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn());
    at(24 * 3600_000);
    const withSla = new RestoreDiscardedTicket(tickets, statuses, intake, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, ids), slaKeeper(terms));
    expectOk(await withSla.execute({ actor: ada, ticketId }));
    expect((await tickets.findById(ticketId)).unwrap().slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 60, since: clock.now(), dueAt: new Date(clock.now().getTime() + 1560 * 60_000) });
  });
});
