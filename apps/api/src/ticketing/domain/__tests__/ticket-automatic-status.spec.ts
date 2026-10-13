import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../ticket.js';
import type { TicketSnapshot } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';
import { InvalidTicketDataError } from '../ticketing.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const WAITING = '00000000-0000-7000-8000-0000000000c4';
const IN_PROGRESS = '00000000-0000-7000-8000-0000000000c3';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const AGENT = '00000000-0000-7000-8000-0000000000e1';

const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const system = (reason: string) => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason } });

/** A product ticket as the store hands it back (no events recorded), in the category asked for. */
const ticketIn = (category: StatusCategory, override: Partial<TicketSnapshot> = {}): Ticket => {
  const opened = expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', 7)),
        productId: PRODUCT,
        ownerTeamId: TEAM,
        statusId: STATUS,
        workflowVersion: 2,
        source: 'WEB',
        contactId: CONTACT,
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
        firstMessageId: '00000000-0000-7000-8000-0000000000d1',
        firstMessageBody: 'Help',
      },
      system('test'),
    ),
  );
  return Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 1, assigneeId: AGENT, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 2 }, ...override });
};
const eventsOf = (ticket: Ticket) => ticket.peekEvents().map((e) => [e.type, e.actor, e.payload]);
const DISCARDED = { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T10:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 2 } } as const;

// P18: a reply that reached the customer puts the ticket in the product's WAITING_CUSTOMER status, as the system. Only from where the help desk was
// working it (NEW or OPEN): a ticket the agent parked elsewhere (ON_HOLD), already waiting, SOLVED or CLOSED stays where it is.
describe('awaitCustomer (a delivered reply: the ticket now waits for its customer)', () => {
  const DELIVERED = { deliveredAt: new Date('2026-06-01T12:05:00.000Z'), customerWroteSince: false };
  const awaitIn = (ticket: Ticket, statusId = WAITING, category: string = StatusCategory.WAITING_CUSTOMER, delivery = DELIVERED) =>
    ticket.awaitCustomer({ statusId, statusCategory: category as never }, delivery, system('reply-delivered-effects'));

  it.each([StatusCategory.NEW, StatusCategory.OPEN])('moves a ticket in category %s to the waiting status, recording the change of status as the system', (category) => {
    const ticket = ticketIn(category);
    const before = ticket.toSnapshot();
    expect(expectOk(awaitIn(ticket))).toBe(true);
    expect(ticket.toSnapshot()).toEqual({ ...before, state: { type: 'PRODUCT', statusId: WAITING, statusCategory: 'WAITING_CUSTOMER', workflowVersion: 2 } });
    expect(eventsOf(ticket)).toEqual([
      [
        'ticketing.ticket-status-changed',
        { type: 'SYSTEM', id: 'reply-delivered-effects' },
        { ticketId: ticket.id, productId: PRODUCT, fromStatusId: STATUS, toStatusId: WAITING, from: category, to: 'WAITING_CUSTOMER', workflowVersion: 2 },
      ],
    ]);
  });

  it.each([StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD, StatusCategory.SOLVED, StatusCategory.CLOSED])('leaves a ticket in category %s where it is', (category) => {
    const ticket = ticketIn(category);
    const before = ticket.toSnapshot();
    expect(expectOk(awaitIn(ticket))).toBe(false);
    expect(ticket.toSnapshot()).toEqual(before);
    expect(ticket.peekEvents()).toEqual([]);
  });

  // The effects run after the delivery: what happened on the ticket since then is newer than the reply, and wins.
  it('leaves the ticket where it is when the customer wrote after the delivery', () => {
    const ticket = ticketIn(StatusCategory.OPEN);
    expect(expectOk(awaitIn(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, { ...DELIVERED, customerWroteSince: true }))).toBe(false);
    expect(ticket.peekEvents()).toEqual([]);
  });

  it('leaves the ticket where it is when its status changed after the delivery, and moves it when the change came first', () => {
    const later = ticketIn(StatusCategory.OPEN, { statusChangedAt: new Date('2026-06-01T12:05:00.001Z') });
    expect(expectOk(awaitIn(later))).toBe(false);
    expect(later.peekEvents()).toEqual([]);
    const earlier = ticketIn(StatusCategory.OPEN, { statusChangedAt: new Date('2026-06-01T12:05:00.000Z') });
    expect(expectOk(awaitIn(earlier))).toBe(true);
  });

  it('remembers when the status last changed: opened, then each move, by an agent or by the system', () => {
    const ticket = ticketIn(StatusCategory.OPEN);
    expect(ticket.toSnapshot().statusChangedAt).toEqual(new Date('2026-06-01T12:00:00.000Z'));
    const at = (iso: string) => ({ ...system('test'), now: new Date(iso) });
    expectOk(ticket.transitionTo({ statusId: IN_PROGRESS, statusCategory: StatusCategory.OPEN }, at('2026-06-01T12:01:00.000Z')));
    expect(ticket.toSnapshot().statusChangedAt).toEqual(new Date('2026-06-01T12:01:00.000Z'));
    expectOk(ticket.transitionTo({ statusId: IN_PROGRESS, statusCategory: StatusCategory.OPEN }, at('2026-06-01T12:02:00.000Z'))); // the status it is in: no change
    expect(ticket.toSnapshot().statusChangedAt).toEqual(new Date('2026-06-01T12:01:00.000Z'));
    expectOk(ticket.awaitCustomer({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, { deliveredAt: new Date('2026-06-01T12:01:30.000Z'), customerWroteSince: false }, at('2026-06-01T12:03:00.000Z')));
    expect(ticket.toSnapshot().statusChangedAt).toEqual(new Date('2026-06-01T12:03:00.000Z'));
  });

  // The late effects of a delivery must never override a newer decision: every other way a ticket changes its status stamps the instant too.
  it('remembers it on a discard, a restore, a triage, a reopen and a resume for the customer', () => {
    const at = (iso: string) => ({ ...system('test'), now: new Date(iso) });
    const changedAt = (ticket: Ticket) => ticket.toSnapshot().statusChangedAt;

    const fresh = ticketIn(StatusCategory.NEW);
    expectOk(fresh.discard('SPAM', at('2026-06-01T12:01:00.000Z')));
    expect(changedAt(fresh)).toEqual(new Date('2026-06-01T12:01:00.000Z'));
    expectOk(fresh.restore({ statusId: STATUS, statusCategory: StatusCategory.NEW, workflowVersion: 2 }, at('2026-06-01T12:02:00.000Z')));
    expect(changedAt(fresh)).toEqual(new Date('2026-06-01T12:02:00.000Z'));

    const inTriage = ticketIn(StatusCategory.NEW, { state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
    expectOk(inTriage.triage({ productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 2 }, at('2026-06-01T12:03:00.000Z')));
    expect(changedAt(inTriage)).toEqual(new Date('2026-06-01T12:03:00.000Z'));

    const solved = ticketIn(StatusCategory.SOLVED);
    expectOk(solved.reopen({ statusId: IN_PROGRESS, statusCategory: StatusCategory.OPEN }, { messageId: '00000000-0000-7000-8000-0000000000d2' }, at('2026-06-01T12:04:00.000Z')));
    expect(changedAt(solved)).toEqual(new Date('2026-06-01T12:04:00.000Z'));

    const waiting = ticketIn(StatusCategory.WAITING_CUSTOMER);
    expect(expectOk(waiting.resumeForCustomer({ statusId: IN_PROGRESS, statusCategory: StatusCategory.OPEN }, at('2026-06-01T12:05:00.000Z')))).toBe(true);
    expect(changedAt(waiting)).toEqual(new Date('2026-06-01T12:05:00.000Z'));
  });

  it('leaves a DISCARDED ticket and one in triage where they are', () => {
    for (const ticket of [ticketIn(StatusCategory.NEW, { state: DISCARDED }), ticketIn(StatusCategory.NEW, { state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null })]) {
      expect(expectOk(awaitIn(ticket))).toBe(false);
      expect(ticket.peekEvents()).toEqual([]);
    }
  });

  it.each([
    ['a status that is not a UUID', 'esperando', StatusCategory.WAITING_CUSTOMER, 'statusId'],
    ['a SOLVED target (golden rule 6 is never skipped by the system)', WAITING, StatusCategory.SOLVED, 'statusCategory'],
    ['an OPEN target', WAITING, StatusCategory.OPEN, 'statusCategory'],
  ])('refuses %s, changing nothing', (_, statusId, category, field) => {
    const ticket = ticketIn(StatusCategory.OPEN);
    expect(expectErr(awaitIn(ticket, statusId, category), InvalidTicketDataError).field).toBe(field);
    expect(ticket.peekEvents()).toEqual([]);
  });
});

// P18: a customer who writes on a ticket that waited for them puts it back to work, in the OPEN status the product gave the REOPEN role. Only from
// WAITING_CUSTOMER: a SOLVED ticket is reopened (ADR-0035, `reopen`), and a ticket the agent parked in ON_HOLD stays parked.
describe('resumeForCustomer (a customer message on a ticket that waited for them)', () => {
  const resumeIn = (ticket: Ticket, statusId = IN_PROGRESS, category: string = StatusCategory.OPEN) =>
    ticket.resumeForCustomer({ statusId, statusCategory: category as never }, system('customer-message'));

  it('moves a WAITING_CUSTOMER ticket to the OPEN status, keeping its assignee and version, and records the change as the system', () => {
    const ticket = ticketIn(StatusCategory.WAITING_CUSTOMER);
    const before = ticket.toSnapshot();
    expect(expectOk(resumeIn(ticket))).toBe(true);
    expect(ticket.toSnapshot()).toEqual({ ...before, state: { type: 'PRODUCT', statusId: IN_PROGRESS, statusCategory: 'OPEN', workflowVersion: 2 } });
    expect(eventsOf(ticket)).toEqual([
      [
        'ticketing.ticket-status-changed',
        { type: 'SYSTEM', id: 'customer-message' },
        { ticketId: ticket.id, productId: PRODUCT, fromStatusId: STATUS, toStatusId: IN_PROGRESS, from: 'WAITING_CUSTOMER', to: 'OPEN', workflowVersion: 2 },
      ],
    ]);
  });

  it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.ON_HOLD, StatusCategory.SOLVED, StatusCategory.CLOSED])('leaves a ticket in category %s where it is', (category) => {
    const ticket = ticketIn(category);
    const before = ticket.toSnapshot();
    expect(expectOk(resumeIn(ticket))).toBe(false);
    expect(ticket.toSnapshot()).toEqual(before);
    expect(ticket.peekEvents()).toEqual([]);
  });

  it.each([
    ['a status that is not a UUID', 'en-progreso', StatusCategory.OPEN, 'statusId'],
    ['a target that is not OPEN', IN_PROGRESS, StatusCategory.SOLVED, 'statusCategory'],
  ])('refuses %s, changing nothing', (_, statusId, category, field) => {
    const ticket = ticketIn(StatusCategory.WAITING_CUSTOMER);
    expect(expectErr(resumeIn(ticket, statusId, category), InvalidTicketDataError).field).toBe(field);
    expect(ticket.peekEvents()).toEqual([]);
  });
});

// ADR-0055 §5: the escalations move the ticket in and out of internal review as the system, outside the edges of its workflow, and never into SOLVED (golden rule 6).
describe('moveForEscalations (the escalation window of the ticket opened or closed)', () => {
  const REVIEW = '00000000-0000-7000-8000-0000000000c5';
  const moveIn = (ticket: Ticket, statusId = REVIEW, category: string = StatusCategory.ON_HOLD) =>
    ticket.moveForEscalations({ statusId, statusCategory: category as never }, system('escalation-sync'));

  it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD])('moves a ticket in category %s, keeping its assignee and version, as the system', (category) => {
    const ticket = ticketIn(category);
    const before = ticket.toSnapshot();
    expect(expectOk(moveIn(ticket))).toBe(true);
    expect(ticket.toSnapshot()).toEqual({ ...before, state: { type: 'PRODUCT', statusId: REVIEW, statusCategory: 'ON_HOLD', workflowVersion: 2 }, statusChangedAt: clock.now() });
    expect(eventsOf(ticket)).toEqual([
      ['ticketing.ticket-status-changed', { type: 'SYSTEM', id: 'escalation-sync' }, { ticketId: ticket.id, productId: PRODUCT, fromStatusId: STATUS, toStatusId: REVIEW, from: category, to: 'ON_HOLD', workflowVersion: 2 }],
    ]);
  });

  it('leaves a ticket already in that status, and a SOLVED, CLOSED or discarded one, where it is', () => {
    for (const ticket of [ticketIn(StatusCategory.ON_HOLD, { state: { type: 'PRODUCT', statusId: REVIEW, statusCategory: 'ON_HOLD', workflowVersion: 2 } }), ticketIn(StatusCategory.SOLVED), ticketIn(StatusCategory.CLOSED), ticketIn(StatusCategory.NEW, { state: DISCARDED })]) {
      const before = ticket.toSnapshot();
      expect(expectOk(moveIn(ticket))).toBe(false);
      expect(ticket.toSnapshot()).toEqual(before);
      expect(ticket.peekEvents()).toEqual([]);
    }
  });

  it.each([
    ['a status that is not a UUID', 'en-revision', StatusCategory.ON_HOLD, 'statusId'],
    ['a SOLVED target (golden rule 6)', REVIEW, StatusCategory.SOLVED, 'statusCategory'],
    ['a CLOSED target', REVIEW, StatusCategory.CLOSED, 'statusCategory'],
  ])('refuses %s, changing nothing', (_, statusId, category, field) => {
    const ticket = ticketIn(StatusCategory.OPEN);
    expect(expectErr(moveIn(ticket, statusId, category), InvalidTicketDataError).field).toBe(field);
    expect(ticket.peekEvents()).toEqual([]);
  });
});
