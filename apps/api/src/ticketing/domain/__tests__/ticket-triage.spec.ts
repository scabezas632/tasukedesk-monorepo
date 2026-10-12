import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../ticket.js';
import type { TicketSnapshot } from '../ticket.js';
import { InvalidTicketDataError, TicketNotDiscardableError, TicketNotModifiableError, TicketNotRestorableError } from '../ticketing.errors.js';
import { TicketNotInTriageError } from '../triage.errors.js';

const AGENT = '00000000-0000-7000-8000-0000000000e1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const INTO = { productId: PRODUCT, ownerTeamId: HELP_DESK, statusId: STATUS, workflowVersion: 4 };

const clock = new FakeClock(new Date('2026-06-02T09:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [] } });
const inTriage = (override: Partial<TicketSnapshot> = {}): Ticket => Ticket.fromSnapshot({ ...aTriageTicket(), version: 3, ...override });

/** A ticket in triage (ADR-0018): no product, owner team or status. What it takes and what it refuses until the triage team classifies it. */
describe('Ticket in triage (ADR-0018)', () => {
  it('takes a message (an internal note of the triage team), which counts and moves the last activity', () => {
    const ticket = inTriage();
    expectOk(ticket.acceptMessage(undefined, ctx()));
    expect(ticket.toSnapshot()).toMatchObject({ messageCount: 2, lastMessageAt: clock.now() });
  });

  it('is not answered in public: no owner help desk yet (golden rule 1)', () => {
    expect(expectErr(inTriage().ensureRepliable(undefined), TicketNotModifiableError).reason).toBe('PENDING_TRIAGE');
  });

  describe('discard (ADR-0024: the triage team discards spam, automatic mail and what is not support)', () => {
    it('leaves triage for DISCARDED with no place to go back to in a product, and says so in the event, ids only', () => {
      const ticket = inTriage();
      expectOk(ticket.discard('NOT_SUPPORT', ctx()));
      expect(ticket.toSnapshot().state).toEqual({ type: 'DISCARDED', reason: 'NOT_SUPPORT', discardedAt: clock.now(), previous: null });
      expect(ticket.discardInfo()).toEqual({ reason: 'NOT_SUPPORT', discardedAt: clock.now(), previous: null });
      expect(ticket.peekEvents().map((e) => [e.type, e.productId, e.payload])).toEqual([
        ['ticketing.ticket-discarded', null, { ticketId: ticket.id, productId: null, reason: 'NOT_SUPPORT', previousStatusId: null }],
      ]);
    });

    it('takes nothing once discarded, and is not discarded twice', () => {
      const ticket = inTriage();
      expectOk(ticket.discard('SPAM', ctx()));
      expect(expectErr(ticket.acceptMessage(undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      expect(expectErr(ticket.discard('SPAM', ctx()), TicketNotDiscardableError).reason).toBe('ALREADY_DISCARDED');
    });

    it('is not restored into a product: the way back to triage is not built yet', () => {
      const ticket = inTriage();
      expectOk(ticket.discard('SPAM', ctx()));
      expect(expectErr(ticket.restorable(ctx()), TicketNotRestorableError).reason).toBe('DISCARDED_FROM_TRIAGE');
      expect(expectErr(ticket.restore({ statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 }, ctx()), TicketNotRestorableError).reason).toBe('DISCARDED_FROM_TRIAGE');
    });
  });

  describe('triage (ADR-0018: TriageTicket gives it a product, its help desk and the NEW status it starts in)', () => {
    it('becomes a ticket of the product: owner help desk, default NEW status on the current workflow version; its TRI- number, priority and creation stay', () => {
      const ticket = inTriage({ priority: 'HIGH' });
      const before = ticket.toSnapshot();
      expectOk(ticket.triage(INTO, ctx()));
      expect(ticket.toSnapshot()).toMatchObject({
        number: before.number,
        productId: PRODUCT,
        ownerTeamId: HELP_DESK,
        assigneeId: null,
        priority: 'HIGH',
        createdAt: before.createdAt, // the SLA of the product counts from here: the time in triage counts (ADR-0018)
        state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 4 },
      });
      expect(ticket.peekEvents().map((e) => [e.type, e.aggregateType, e.productId, e.payload])).toEqual([
        ['ticketing.ticket-triaged', 'Ticket', PRODUCT, { ticketId: ticket.id, productId: PRODUCT, ownerTeamId: HELP_DESK, statusId: STATUS, workflowVersion: 4 }],
      ]);
      expect(JSON.stringify(ticket.peekEvents())).not.toContain(before.number); // the number is for people, never in an event
    });

    it('then works like any product ticket: a public reply is possible and it cannot be triaged again', () => {
      const ticket = inTriage();
      expectOk(ticket.triage(INTO, ctx()));
      expectOk(ticket.ensureRepliable('NEW'));
      expect(expectErr(ticket.triage(INTO, ctx()), TicketNotInTriageError).code).toBe('TICKET_NOT_IN_TRIAGE');
    });

    it('refuses a ticket discarded from triage, and a target that is not ids or not a version', () => {
      const discarded = inTriage();
      expectOk(discarded.discard('SPAM', ctx()));
      discarded.acknowledgeEvents(discarded.peekEvents());
      expect(expectErr(discarded.triage(INTO, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      for (const bad of [{ ...INTO, productId: 'iBuilder' }, { ...INTO, ownerTeamId: 'desk' }, { ...INTO, statusId: '' }, { ...INTO, workflowVersion: 0 }]) {
        const ticket = inTriage();
        expectErr(ticket.triage(bad, ctx()), InvalidTicketDataError);
        expect([ticket.toSnapshot().state.type, ticket.peekEvents()]).toEqual(['PENDING_TRIAGE', []]);
      }
    });
  });
});
