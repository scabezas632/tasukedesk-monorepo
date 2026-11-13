import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../ticket.js';
import type { ImportRefreshInput, ImportTicketInput, TicketSnapshot } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const OTHER_STATUS = '00000000-0000-7000-8000-0000000000c2';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const MESSAGE = '00000000-0000-7000-8000-0000000000d2';

const OPENED_AT = new Date('2026-06-01T12:00:00.000Z');
const SOLVED_AT = new Date('2026-06-02T09:00:00.000Z');
const LATER = new Date('2026-06-05T15:30:00.000Z');

const contexts = new DefaultDomainContextFactory(new FakeClock(OPENED_AT), new FakeIdGenerator());
const at = (now: Date): DomainContext => ({ ...contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }), now });

const contact = { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null };
const opened = (): Ticket =>
  expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', 7)),
        productId: PRODUCT,
        ownerTeamId: TEAM,
        statusId: STATUS,
        workflowVersion: 2,
        source: 'WEB',
        contactId: CONTACT,
        contact,
        firstMessageId: '00000000-0000-7000-8000-0000000000d1',
        firstMessageBody: 'Help',
      },
      at(OPENED_AT),
    ),
  );

/** A product ticket as the store hands it back, in the category asked for. */
const ticketIn = (category: StatusCategory, override: Partial<TicketSnapshot> = {}): Ticket =>
  Ticket.fromSnapshot({ ...opened().toSnapshot(), version: 1, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 2 }, ...override });

const solvedAtOf = (ticket: Ticket): Date | null => ticket.toSnapshot().solvedAt;

// ADR-0107 §15: the customer reads when their ticket was solved («Resuelta el 24 oct»): the instant it last ENTERED a SOLVED-category status, cleared when it leaves.
describe('solvedAt (when the ticket last entered a SOLVED-category status, ADR-0107 §15)', () => {
  it('is null for a ticket just opened in a product or in triage', () => {
    expect(solvedAtOf(opened())).toBeNull();
    const triaged = expectOk(
      Ticket.openInTriage({ number: expectOk(TicketNumber.of('TRI', 1)), source: 'EMAIL', contactId: CONTACT, contact, firstMessageId: MESSAGE, firstMessageBody: 'Hola' }, at(OPENED_AT)),
    );
    expect(solvedAtOf(triaged)).toBeNull();
  });

  it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD])('is set at the move when a ticket in category %s is solved', (from) => {
    const ticket = ticketIn(from);
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: StatusCategory.SOLVED }, at(SOLVED_AT)));
    expect(solvedAtOf(ticket)).toEqual(SOLVED_AT);
  });

  it('keeps the instant when a SOLVED ticket moves to another SOLVED status', () => {
    const ticket = ticketIn(StatusCategory.SOLVED, { solvedAt: SOLVED_AT });
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: StatusCategory.SOLVED }, at(LATER)));
    expect(solvedAtOf(ticket)).toEqual(SOLVED_AT);
  });

  it('starts at the move for a SOLVED ticket stored without the field (before the migration) that moves within SOLVED', () => {
    const ticket = ticketIn(StatusCategory.SOLVED, { solvedAt: null });
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: StatusCategory.SOLVED }, at(LATER)));
    expect(solvedAtOf(ticket)).toEqual(LATER);
  });

  it.each([StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD, StatusCategory.CLOSED])('is cleared when a SOLVED ticket moves into category %s', (to) => {
    const ticket = ticketIn(StatusCategory.SOLVED, { solvedAt: SOLVED_AT });
    expectOk(ticket.transitionTo({ statusId: OTHER_STATUS, statusCategory: to }, at(LATER)));
    expect(solvedAtOf(ticket)).toBeNull();
  });

  it('is cleared when the customer reopens a SOLVED ticket, and set anew when it is solved again', () => {
    const ticket = ticketIn(StatusCategory.SOLVED, { solvedAt: SOLVED_AT });
    expectOk(ticket.reopen({ statusId: OTHER_STATUS, statusCategory: StatusCategory.OPEN }, { messageId: MESSAGE }, at(LATER)));
    expect(solvedAtOf(ticket)).toBeNull();
    const solvedAgain = new Date(LATER.getTime() + 60_000);
    expectOk(ticket.transitionTo({ statusId: STATUS, statusCategory: StatusCategory.SOLVED }, at(solvedAgain)));
    expect(solvedAtOf(ticket)).toEqual(solvedAgain);
  });

  it('stays null when a NEW ticket is discarded and restored (only NEW tickets are discarded, ADR-0024)', () => {
    const ticket = ticketIn(StatusCategory.NEW);
    expectOk(ticket.discard('SPAM', at(SOLVED_AT)));
    expect(solvedAtOf(ticket)).toBeNull();
    expectOk(ticket.restore({ statusId: STATUS, statusCategory: StatusCategory.NEW, workflowVersion: 2 }, at(LATER)));
    expect(solvedAtOf(ticket)).toBeNull();
  });

  it('stays null after the system moves into working statuses (P18, ADR-0055 §5)', () => {
    const ticket = ticketIn(StatusCategory.OPEN, { solvedAt: SOLVED_AT });
    expect(expectOk(ticket.awaitCustomer({ statusId: OTHER_STATUS, statusCategory: StatusCategory.WAITING_CUSTOMER }, { deliveredAt: OPENED_AT, customerWroteSince: false }, at(LATER)))).toBe(true);
    expect(solvedAtOf(ticket)).toBeNull();
  });

  it('reads a snapshot without the field as none, and hands out a copy of the instant', () => {
    const legacy: Partial<TicketSnapshot> = ticketIn(StatusCategory.SOLVED).toSnapshot();
    delete legacy.solvedAt;
    expect(solvedAtOf(Ticket.fromSnapshot(legacy as TicketSnapshot))).toBeNull();
    const solved = ticketIn(StatusCategory.SOLVED, { solvedAt: SOLVED_AT });
    solved.toSnapshot().solvedAt?.setTime(0);
    expect(solvedAtOf(solved)).toEqual(SOLVED_AT);
  });
});

// ADR-0078: an imported ticket keeps its history, so a SOLVED one carries the date the source says it entered that status.
describe('solvedAt of an imported ticket (ADR-0078)', () => {
  const CREATED = new Date('2025-03-01T10:00:00.000Z');
  const CHANGED = new Date('2025-03-04T16:30:00.000Z');
  const REFRESHED_CHANGE = new Date('2025-03-09T11:00:00.000Z');
  const IMPORTED_AT = new Date('2026-10-22T12:00:00.000Z');
  const importInput = (category: StatusCategory): ImportTicketInput => ({
    number: expectOk(TicketNumber.of('IBU', 42)),
    productId: PRODUCT,
    ownerTeamId: TEAM,
    status: { statusId: STATUS, statusCategory: category },
    workflowVersion: 3,
    importedFrom: 'ZENDESK',
    externalId: '12345',
    contactId: CONTACT,
    contact,
    firstMessageBody: 'The invoice is wrong',
    messageCount: 4,
    createdAt: CREATED,
    statusChangedAt: CHANGED,
    lastMessageAt: CHANGED,
  });
  const imported = (category: StatusCategory): Ticket => expectOk(Ticket.import(importInput(category), at(IMPORTED_AT)));
  const refresh = (category: StatusCategory, statusId: string): ImportRefreshInput => ({
    status: { statusId, statusCategory: category },
    priority: 'NORMAL',
    subject: null,
    statusChangedAt: REFRESHED_CHANGE,
    addedMessages: 0,
    lastMessageAt: CHANGED,
  });

  it('is the historic change of status for a ticket imported SOLVED, and null for any other category', () => {
    expect(solvedAtOf(imported(StatusCategory.SOLVED))).toEqual(CHANGED);
    for (const category of [StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.CLOSED]) expect(solvedAtOf(imported(category)), category).toBeNull();
  });

  it('follows a new pass of the import: set at the source change into SOLVED, kept within SOLVED, cleared when it leaves', () => {
    const ticket = imported(StatusCategory.OPEN);
    expectOk(ticket.refreshImport(refresh(StatusCategory.SOLVED, OTHER_STATUS), at(IMPORTED_AT)));
    expect(solvedAtOf(ticket)).toEqual(REFRESHED_CHANGE);
    expectOk(ticket.refreshImport({ ...refresh(StatusCategory.SOLVED, STATUS), statusChangedAt: new Date('2025-03-10T00:00:00.000Z') }, at(IMPORTED_AT)));
    expect(solvedAtOf(ticket)).toEqual(REFRESHED_CHANGE);
    expectOk(ticket.refreshImport(refresh(StatusCategory.OPEN, OTHER_STATUS), at(IMPORTED_AT)));
    expect(solvedAtOf(ticket)).toBeNull();
  });
});
