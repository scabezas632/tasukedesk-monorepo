import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../ticket.js';
import type { TicketSnapshot } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const OTHER_STATUS = '00000000-0000-7000-8000-0000000000c2';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const MESSAGE = '00000000-0000-7000-8000-0000000000d2';

const OPENED_AT = new Date('2026-06-01T12:00:00.000Z');
const ENTERED_AT = new Date('2026-06-02T09:00:00.000Z');
const LATER = new Date('2026-06-05T15:30:00.000Z');

const contexts = new DefaultDomainContextFactory(new FakeClock(OPENED_AT), new FakeIdGenerator());
const at = (now: Date): DomainContext => ({ ...contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }), now });

const openInput = {
  productId: PRODUCT,
  ownerTeamId: TEAM,
  statusId: STATUS,
  workflowVersion: 2,
  source: 'WEB',
  contactId: CONTACT,
  contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
  firstMessageId: '00000000-0000-7000-8000-0000000000d1',
  firstMessageBody: 'Help',
} as const;

const opened = (): Ticket => expectOk(Ticket.open({ ...openInput, number: expectOk(TicketNumber.of('IBU', 7)) }, at(OPENED_AT)));

/** A product ticket as the store hands it back, in the category asked for and with the retention start given. */
const ticketIn = (category: StatusCategory, override: Partial<TicketSnapshot> = {}): Ticket =>
  Ticket.fromSnapshot({ ...opened().toSnapshot(), version: 1, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 2 }, ...override });

const retentionOf = (ticket: Ticket): Date | null => ticket.toSnapshot().retentionStartsAt;

// ADR-0072 §6: attachments of a ticket count their retention from the last time it entered SOLVED, CLOSED or the discard, and an open ticket keeps them.
describe('retentionStartsAt (when the retention of a ticket\'s attachments starts, ADR-0072 §6)', () => {
  it('is null for a ticket just opened in a product or in triage', () => {
    expect(retentionOf(opened())).toBeNull();
    const triaged = expectOk(
      Ticket.openInTriage(
        { number: expectOk(TicketNumber.of('TRI', 1)), source: 'EMAIL', contactId: CONTACT, contact: openInput.contact, firstMessageId: openInput.firstMessageId, firstMessageBody: 'Hola' },
        at(OPENED_AT),
      ),
    );
    expect(retentionOf(triaged)).toBeNull();
  });

  it.each([StatusCategory.SOLVED, StatusCategory.CLOSED])('starts when a working ticket moves into category %s', (category) => {
    const ticket = ticketIn(StatusCategory.OPEN);
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: category }, at(ENTERED_AT)));
    expect(retentionOf(ticket)).toEqual(ENTERED_AT);
  });

  it.each([StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD])('stays null when a working ticket moves into category %s', (category) => {
    const ticket = ticketIn(StatusCategory.NEW);
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: category }, at(ENTERED_AT)));
    expect(retentionOf(ticket)).toBeNull();
  });

  it.each([StatusCategory.CLOSED, StatusCategory.SOLVED])('keeps the instant it started when a SOLVED ticket moves into category %s', (category) => {
    const ticket = ticketIn(StatusCategory.SOLVED, { retentionStartsAt: ENTERED_AT });
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: category }, at(LATER)));
    expect(retentionOf(ticket)).toEqual(ENTERED_AT);
  });

  it('starts at the move for a SOLVED ticket stored without a start (before the migration) that moves into CLOSED', () => {
    const ticket = ticketIn(StatusCategory.SOLVED, { retentionStartsAt: null });
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: StatusCategory.CLOSED }, at(LATER)));
    expect(retentionOf(ticket)).toEqual(LATER);
  });

  it('stops when a SOLVED ticket goes back to work, and starts again when it is solved again', () => {
    const ticket = ticketIn(StatusCategory.SOLVED, { retentionStartsAt: ENTERED_AT });
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: StatusCategory.OPEN }, at(LATER)));
    expect(retentionOf(ticket)).toBeNull();
    const solvedAgain = new Date(LATER.getTime() + 60_000);
    expectOk(ticket.transitionTo({ statusId: STATUS, statusCategory: StatusCategory.SOLVED }, at(solvedAgain)));
    expect(retentionOf(ticket)).toEqual(solvedAgain);
  });

  it('stops when the customer reopens a SOLVED ticket (ADR-0035)', () => {
    const ticket = ticketIn(StatusCategory.SOLVED, { retentionStartsAt: ENTERED_AT });
    expectOk(ticket.reopen({ statusId: OTHER_STATUS, statusCategory: StatusCategory.OPEN }, { messageId: MESSAGE }, at(LATER)));
    expect(retentionOf(ticket)).toBeNull();
  });

  it('starts when a product ticket is discarded, and stops when it is restored', () => {
    const ticket = ticketIn(StatusCategory.NEW);
    expectOk(ticket.discard('SPAM', at(ENTERED_AT)));
    expect(retentionOf(ticket)).toEqual(ENTERED_AT);
    expectOk(ticket.restore({ statusId: STATUS, statusCategory: StatusCategory.NEW, workflowVersion: 2 }, at(LATER)));
    expect(retentionOf(ticket)).toBeNull();
  });

  it('starts when a ticket in triage is discarded, and stays null when one is classified', () => {
    const triage = () =>
      expectOk(
        Ticket.openInTriage(
          { number: expectOk(TicketNumber.of('TRI', 2)), source: 'EMAIL', contactId: CONTACT, contact: openInput.contact, firstMessageId: openInput.firstMessageId, firstMessageBody: 'Hola' },
          at(OPENED_AT),
        ),
      );
    const discarded = triage();
    expectOk(discarded.discard('NOT_SUPPORT', at(ENTERED_AT)));
    expect(retentionOf(discarded)).toEqual(ENTERED_AT);
    const classified = triage();
    expectOk(classified.triage({ productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 2 }, at(ENTERED_AT)));
    expect(retentionOf(classified)).toBeNull();
  });

  // The moves of the SYSTEM (P18 waiting for the customer and back, ADR-0055 §5 the escalation window) go through the same entry as an agent's: none of them
  // leads into SOLVED, CLOSED or the discard, so each leaves the ticket without a start, clearing one a stored ticket kept by mistake.
  it.each<[string, StatusCategory, (ticket: Ticket) => unknown]>([
    ['awaitCustomer (P18)', StatusCategory.OPEN, (t) => t.awaitCustomer({ statusId: OTHER_STATUS, statusCategory: StatusCategory.WAITING_CUSTOMER }, { deliveredAt: OPENED_AT, customerWroteSince: false }, at(LATER))],
    ['resumeForCustomer (P18)', StatusCategory.WAITING_CUSTOMER, (t) => t.resumeForCustomer({ statusId: OTHER_STATUS, statusCategory: StatusCategory.OPEN }, at(LATER))],
    ['moveForEscalations (ADR-0055 §5)', StatusCategory.OPEN, (t) => t.moveForEscalations({ statusId: OTHER_STATUS, statusCategory: StatusCategory.ON_HOLD }, at(LATER))],
  ])('keeps no start after the system move %s, like any move into a working status', (_, from, move) => {
    const ticket = ticketIn(from, { retentionStartsAt: ENTERED_AT });
    expect(expectOk(move(ticket) as never)).toBe(true);
    expect(ticket.toSnapshot()).toMatchObject({ statusChangedAt: LATER, retentionStartsAt: null });
  });

  it('reads a snapshot without the field (stored before ADR-0072) as no start, and hands out a copy of the instant', () => {
    const legacy: Partial<TicketSnapshot> = ticketIn(StatusCategory.OPEN).toSnapshot();
    delete legacy.retentionStartsAt;
    expect(retentionOf(Ticket.fromSnapshot(legacy as TicketSnapshot))).toBeNull();
    const solved = ticketIn(StatusCategory.SOLVED, { retentionStartsAt: ENTERED_AT });
    solved.toSnapshot().retentionStartsAt?.setTime(0);
    expect(retentionOf(solved)).toEqual(ENTERED_AT);
  });
});
