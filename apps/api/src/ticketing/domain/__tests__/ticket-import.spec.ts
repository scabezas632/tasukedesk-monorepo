import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { importedExternalId, Ticket } from '../ticket.js';
import type { ImportRefreshInput, ImportTicketInput } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';
import { InvalidTicketDataError, TicketNotModifiableError } from '../ticketing.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const AGENT = '00000000-0000-7000-8000-0000000000e1';

const CREATED = new Date('2025-03-01T10:00:00.000Z');
const CHANGED = new Date('2025-03-04T16:30:00.000Z');
const LAST_MESSAGE = new Date('2025-03-05T08:15:00.000Z');
const IMPORTED_AT = new Date('2026-10-22T12:00:00.000Z');

const contexts = new DefaultDomainContextFactory(new FakeClock(IMPORTED_AT), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' }, correlationId: 'import-1' });

const input = (override: Partial<ImportTicketInput> = {}): ImportTicketInput => ({
  number: expectOk(TicketNumber.of('IBU', 42)),
  productId: PRODUCT,
  ownerTeamId: TEAM,
  status: { statusId: STATUS, statusCategory: StatusCategory.WAITING_CUSTOMER },
  workflowVersion: 3,
  importedFrom: 'ZENDESK',
  externalId: '12345',
  contactId: CONTACT,
  contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
  firstMessageBody: 'The invoice   of March\nis wrong',
  messageCount: 4,
  createdAt: CREATED,
  statusChangedAt: CHANGED,
  lastMessageAt: LAST_MESSAGE,
  ...override,
});

const imported = (override: Partial<ImportTicketInput> = {}): Ticket => expectOk(Ticket.import(input(override), ctx()));

// ADR-0078 §2-§5, §8: an imported ticket keeps its history (dates, status, Zendesk number) and announces itself with one event of its own.
describe('Ticket.import (a ticket brought from another help desk with its history, ADR-0078)', () => {
  it('is a product ticket in the status given, on the pinned workflow version, with the historic dates and the source system', () => {
    const ticket = imported({ assigneeId: AGENT, priority: 'HIGH', subject: '  Wrong invoice  ' });
    expect(ticket.toSnapshot()).toMatchObject({
      number: 'IBU-42',
      productId: PRODUCT,
      ownerTeamId: TEAM,
      assigneeId: AGENT,
      state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'WAITING_CUSTOMER', workflowVersion: 3 },
      priority: 'HIGH',
      topicId: null,
      source: 'EMAIL',
      importedFrom: 'ZENDESK',
      externalId: 'zendesk:12345',
      contactId: CONTACT,
      createdAt: CREATED,
      statusChangedAt: CHANGED,
      lastMessageAt: LAST_MESSAGE,
      firstResponseAt: null,
      retentionStartsAt: null,
      messageCount: 4,
      origin: null,
      subject: 'Wrong invoice',
      originalSubject: 'Wrong invoice',
      excerpt: 'The invoice of March is wrong',
      sla: null,
    });
  });

  it('records one ticket-imported event of ids, the numbers and the status category, and never ticket-opened', () => {
    const ticket = imported({ assigneeId: AGENT });
    expect(ticket.peekEvents().map((event) => [event.type, event.payload])).toEqual([
      [
        'ticketing.ticket-imported',
        {
          ticketId: ticket.id,
          number: 'IBU-42',
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          statusCategory: 'WAITING_CUSTOMER',
          workflowVersion: 3,
          contactId: CONTACT,
          assigneeId: AGENT,
          importedFrom: 'ZENDESK',
          externalId: 'zendesk:12345',
        },
      ],
    ]);
    expect(ticket.peekEvents()[0]).toMatchObject({ aggregateType: 'Ticket', aggregateId: ticket.id, productId: PRODUCT, actor: { type: 'SYSTEM' }, correlationId: 'import-1' });
  });

  it('leaves out what the source did not have: no assignee, the default priority, no subject', () => {
    expect(imported().toSnapshot()).toMatchObject({ assigneeId: null, priority: 'NORMAL', subject: null, originalSubject: null });
  });

  it('names the resolution cycle on ticket-imported when the ticket is imported SOLVED (ADR-0086 §1)', () => {
    const ticket = imported({ status: { statusId: STATUS, statusCategory: StatusCategory.SOLVED } });
    expect(ticket.toSnapshot().resolutionCycle).toBe(1);
    expect(ticket.peekEvents()[0]?.payload).toMatchObject({ statusCategory: 'SOLVED', resolutionCycle: 1 });
  });

  it.each([StatusCategory.SOLVED, StatusCategory.CLOSED])('starts the retention of a ticket imported in category %s at the import, not at its historic date (§8)', (category) => {
    const snapshot = imported({ status: { statusId: STATUS, statusCategory: category } }).toSnapshot();
    expect(snapshot.retentionStartsAt).toEqual(IMPORTED_AT);
    expect(snapshot.statusChangedAt).toEqual(CHANGED);
  });

  it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.ON_HOLD])('keeps no retention start for a ticket imported in category %s', (category) => {
    expect(imported({ status: { statusId: STATUS, statusCategory: category } }).toSnapshot().retentionStartsAt).toBeNull();
  });

  it('takes dates at the very instant of the import', () => {
    expect(imported({ createdAt: IMPORTED_AT, statusChangedAt: IMPORTED_AT, lastMessageAt: IMPORTED_AT }).toSnapshot()).toMatchObject({ createdAt: IMPORTED_AT, statusChangedAt: IMPORTED_AT });
  });

  it('keeps the source system through the store (a snapshot round trip)', () => {
    expect(Ticket.fromSnapshot(imported().toSnapshot()).toSnapshot()).toMatchObject({ source: 'EMAIL', importedFrom: 'ZENDESK', externalId: 'zendesk:12345' });
  });

  const AFTER_IMPORT = new Date(IMPORTED_AT.getTime() + 1);
  const BEFORE_CREATION = new Date(CREATED.getTime() - 1);
  it.each([
    ['a creation after the import', { createdAt: AFTER_IMPORT }, 'createdAt'],
    ['an invalid creation date', { createdAt: new Date(Number.NaN) }, 'createdAt'],
    ['a status change after the import', { statusChangedAt: AFTER_IMPORT }, 'statusChangedAt'],
    ['a status change before the creation', { statusChangedAt: BEFORE_CREATION }, 'statusChangedAt'],
    ['a last message after the import', { lastMessageAt: AFTER_IMPORT }, 'lastMessageAt'],
    ['a last message before the creation', { lastMessageAt: BEFORE_CREATION }, 'lastMessageAt'],
    ['no external id', { externalId: '   ' }, 'externalId'],
    ['an unknown source system', { importedFrom: 'FRESHDESK' }, 'importedFrom'],
    ['a triage number', { number: expectOk(TicketNumber.of('TRI', 1)) }, 'number'],
    ['a status that is not an id', { status: { statusId: 'open', statusCategory: StatusCategory.OPEN } }, 'statusId'],
    ['an unknown status category', { status: { statusId: STATUS, statusCategory: 'PENDING' as StatusCategory } }, 'statusCategory'],
    ['a workflow version below 1', { workflowVersion: 0 }, 'workflowVersion'],
    ['an assignee that is not an id', { assigneeId: 'ada@acme.example.com' }, 'assigneeId'],
    ['an unknown priority', { priority: 'CRITICAL' }, 'priority'],
    ['a subject of several lines', { subject: 'one\ntwo' }, 'subject'],
    ['no message', { messageCount: 0 }, 'messageCount'],
    ['a contact without an address: an imported ticket is answered by e-mail', { contact: { displayName: 'Jane', email: ' ', companyId: null } }, 'contact'],
  ] as const)('refuses %s', (_, override, field) => {
    const error = expectErr(Ticket.import(input(override as Partial<ImportTicketInput>), ctx()), InvalidTicketDataError);
    expect(error.field).toBe(field);
  });

  it('keeps its source number namespaced by the help desk it came from, the key of an idempotent import (§2)', () => {
    expect(importedExternalId('ZENDESK', ' 12345 ')).toBe('zendesk:12345');
    expect(importedExternalId('ZENDESK', '  ')).toBeUndefined();
    expect(importedExternalId('ZENDESK', 'jane@acme.example.com')).toBeUndefined(); // never free text: the event carries it
    expect(importedExternalId('ZENDESK', 'x'.repeat(195))).toBeUndefined(); // the prefix counts toward the 200 characters of an external id
  });

});

// ADR-0078 §2, §10: a second pass brings the comments added in the source since the first and what changed there; it announces nothing to anybody.
describe('Ticket.refreshImport (a new pass of the import over a ticket it brought before, ADR-0078)', () => {
  const OTHER_STATUS = '00000000-0000-7000-8000-0000000000c2';
  const LATER = new Date('2025-03-09T11:00:00.000Z');
  const refresh = (override: Partial<ImportRefreshInput> = {}): ImportRefreshInput => ({
    status: { statusId: STATUS, statusCategory: StatusCategory.WAITING_CUSTOMER },
    priority: 'NORMAL',
    subject: null,
    statusChangedAt: CHANGED,
    addedMessages: 0,
    lastMessageAt: LAST_MESSAGE,
    ...override,
  });
  const fresh = (override: Partial<ImportTicketInput> = {}): Ticket => {
    const ticket = imported(override);
    ticket.pullEvents();
    return ticket;
  };

  it('takes the new status (with the source date of the change), priority, subject and messages, on the workflow version it was pinned to, and records no event', () => {
    const ticket = fresh();
    const changed = expectOk(
      ticket.refreshImport(refresh({ status: { statusId: OTHER_STATUS, statusCategory: StatusCategory.OPEN }, priority: 'URGENT', subject: ' Still wrong ', statusChangedAt: LATER, addedMessages: 2, lastMessageAt: LATER }), ctx()),
    );
    expect(changed).toBe(true);
    expect(ticket.toSnapshot()).toMatchObject({
      state: { type: 'PRODUCT', statusId: OTHER_STATUS, statusCategory: 'OPEN', workflowVersion: 3 },
      priority: 'URGENT',
      subject: 'Still wrong',
      originalSubject: null,
      statusChangedAt: LATER,
      lastMessageAt: LATER,
      messageCount: 6,
      retentionStartsAt: null,
      firstResponseAt: null,
      sla: null,
    });
    expect(ticket.peekEvents()).toEqual([]);
  });

  it('changes nothing when nothing changed in the source (false)', () => {
    const ticket = fresh();
    const before = ticket.toSnapshot();
    expect(expectOk(ticket.refreshImport(refresh({ statusChangedAt: LATER }), ctx()))).toBe(false);
    expect(ticket.toSnapshot()).toEqual(before);
  });

  it('never moves the last message backwards', () => {
    const ticket = fresh();
    expectOk(ticket.refreshImport(refresh({ addedMessages: 1, lastMessageAt: CREATED }), ctx()));
    expect(ticket.toSnapshot()).toMatchObject({ lastMessageAt: LAST_MESSAGE, messageCount: 5 });
  });

  it('starts the retention at the pass that brings it into SOLVED, and clears it when it leaves (§8)', () => {
    const ticket = fresh();
    expectOk(ticket.refreshImport(refresh({ status: { statusId: OTHER_STATUS, statusCategory: StatusCategory.SOLVED }, statusChangedAt: LATER }), ctx()));
    expect(ticket.toSnapshot().retentionStartsAt).toEqual(IMPORTED_AT);
    expectOk(ticket.refreshImport(refresh({ statusChangedAt: LATER }), ctx()));
    expect(ticket.toSnapshot().retentionStartsAt).toBeNull();
  });

  it('refuses a CLOSED ticket (immutable) and a discarded one', () => {
    expect(expectErr(fresh({ status: { statusId: STATUS, statusCategory: StatusCategory.CLOSED } }).refreshImport(refresh(), ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
    const discarded = fresh({ status: { statusId: STATUS, statusCategory: StatusCategory.NEW } }); // only a NEW ticket can be discarded
    expectOk(discarded.discard('SPAM', ctx()));
    expect(expectErr(discarded.refreshImport(refresh(), ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
  });

  it.each([
    ['a status change after the pass', { statusChangedAt: new Date(IMPORTED_AT.getTime() + 1) }, 'statusChangedAt'],
    ['a status change before the creation', { statusChangedAt: new Date(CREATED.getTime() - 1) }, 'statusChangedAt'],
    ['a last message after the pass', { lastMessageAt: new Date(IMPORTED_AT.getTime() + 1) }, 'lastMessageAt'],
    ['a negative count of messages', { addedMessages: -1 }, 'messageCount'],
    ['an unknown priority', { priority: 'CRITICAL' }, 'priority'],
    ['a subject of several lines', { subject: 'one\ntwo' }, 'subject'],
    ['a status that is not an id', { status: { statusId: 'open', statusCategory: StatusCategory.OPEN } }, 'statusId'],
  ] as const)('refuses %s', (_, override, field) => {
    expect(expectErr(fresh().refreshImport(refresh(override as Partial<ImportRefreshInput>), ctx()), InvalidTicketDataError).field).toBe(field);
  });
});
