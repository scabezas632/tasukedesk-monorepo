import { ticketingEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket, TICKET_MOVED_TO_PRODUCT } from '../ticket.js';
import type { MovedTicketInput, TicketSnapshot } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';
import { InvalidTicketDataError, TicketNotMovableError } from '../ticketing.errors.js';

const FROM_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TO_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const FROM_TEAM = '00000000-0000-7000-8000-0000000000b1';
const TO_TEAM = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const TO_STATUS = '00000000-0000-7000-8000-0000000000c2';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const COMPANY = '00000000-0000-7000-8000-0000000000dd';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const FIRST = '00000000-0000-7000-8000-0000000000d1';
const COPIED_FIRST = '00000000-0000-7000-8000-0000000000d2';
const FROM_NOTE = '00000000-0000-7000-8000-0000000000d3';
const TO_NOTE = '00000000-0000-7000-8000-0000000000d4';

const OPENED_AT = new Date('2026-11-10T09:00:00.000Z');
const MOVED_AT = new Date('2026-11-14T12:00:00.000Z');
const ids = new FakeIdGenerator();
const contextAt = (instant: Date): DomainContext =>
  new DefaultDomainContextFactory(new FakeClock(instant), ids).create({
    actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: FROM_PRODUCT, role: 'AGENT' }], teamIds: [FROM_TEAM] },
  });

/** The origin of a move: a ticket of FROM_PRODUCT with a subject rewritten by the help desk, a priority, a company and a few messages. */
const origin = (override: Partial<TicketSnapshot> = {}): Ticket => {
  const opened = expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('ABC', 77)),
        productId: FROM_PRODUCT,
        ownerTeamId: FROM_TEAM,
        statusId: STATUS,
        workflowVersion: 3,
        source: 'EMAIL',
        priority: 'HIGH',
        topicId: TOPIC,
        contactId: CONTACT,
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: COMPANY },
        firstMessageId: FIRST,
        subject: 'Invoice is wrong',
        firstMessageBody: 'My invoice of October is wrong',
      },
      contextAt(OPENED_AT),
    ),
  );
  const snapshot = opened.toSnapshot();
  return Ticket.fromSnapshot({ ...snapshot, version: 4, subject: 'Billing: duplicated charge', messageCount: 6, tagIds: ['00000000-0000-7000-8000-0000000000f7'], assigneeId: AGENT, ...override });
};

const into = (override: Partial<MovedTicketInput> = {}): MovedTicketInput => ({
  number: expectOk(TicketNumber.of('IBU', 1042)),
  productId: TO_PRODUCT,
  ownerTeamId: TO_TEAM,
  statusId: TO_STATUS,
  workflowVersion: 7,
  firstMessageId: COPIED_FIRST,
  messageCount: 4,
  fromNoteId: FROM_NOTE,
  toNoteId: TO_NOTE,
  ...override,
});

// ADR-0095 §4: the new ticket of a move is opened in the destination like a split's, with the case's facts carried over from the origin.
describe('Ticket.openMovedFrom (the new ticket of a move to another product, ADR-0095 §4, §8)', () => {
  it('opens in the destination, NEW, unassigned, untagged, with the origin MOVE and the case facts of the origin: contact, company, source, priority, subjects and excerpt', () => {
    const from = origin();
    const moved = expectOk(Ticket.openMovedFrom(from, into(), contextAt(MOVED_AT)));
    const snapshot = moved.toSnapshot();
    expect(snapshot).toMatchObject({
      version: 0,
      number: 'IBU-1042',
      productId: TO_PRODUCT,
      ownerTeamId: TO_TEAM,
      assigneeId: null,
      state: { type: 'PRODUCT', statusId: TO_STATUS, statusCategory: 'NEW', workflowVersion: 7 },
      priority: 'HIGH',
      topicId: null, // the origin's topic is of its product's catalog
      source: 'EMAIL',
      externalId: null, // the intake key is the origin's
      contactId: CONTACT,
      contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: COMPANY },
      createdAt: MOVED_AT,
      firstResponseAt: null, // a copied reply is no delivery
      lastMessageAt: MOVED_AT,
      messageCount: 4,
      origin: { kind: 'MOVE', ticketId: from.id },
      subject: 'Billing: duplicated charge',
      originalSubject: 'Invoice is wrong',
      excerpt: from.toSnapshot().excerpt,
      sla: null, // the use case starts its clocks with the destination's policy
      tagIds: [],
      resolutionCycle: 0,
    });
    expect(snapshot.id).not.toBe(from.id);
  });

  it('takes an active topic of the destination when the use case gives one', () => {
    expect(expectOk(Ticket.openMovedFrom(origin(), into({ topicId: TOPIC }), contextAt(MOVED_AT))).toSnapshot().topicId).toBe(TOPIC);
  });

  it('records ticket-opened with the origin MOVE, then ticket-moved-to-product with the two tickets, the two products and the two notes of the reason, ids only', () => {
    const from = origin();
    const moved = expectOk(Ticket.openMovedFrom(from, into(), contextAt(MOVED_AT)));
    const events = moved.peekEvents();
    expect(events.map((event) => event.type)).toEqual(['ticketing.ticket-opened', TICKET_MOVED_TO_PRODUCT]);
    expect(events[0]?.payload).toMatchObject({ ticketId: moved.id, productId: TO_PRODUCT, messageId: COPIED_FIRST, originKind: 'MOVE', originTicketId: from.id, originMessageId: null, topicId: null });
    expect(events[1]?.payload).toEqual({ fromTicketId: from.id, toTicketId: moved.id, fromProductId: FROM_PRODUCT, toProductId: TO_PRODUCT, fromNoteId: FROM_NOTE, toNoteId: TO_NOTE });
    expect(events[1]).toMatchObject({ aggregateType: 'Ticket', aggregateId: moved.id, productId: TO_PRODUCT }); // the destination's rules react to it (ADR-0095 §6)
    for (const event of events) expect(ticketingEventSchemas[event.type as keyof typeof ticketingEventSchemas].safeParse(event.payload).success).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/Jane|acme|Invoice|Billing|October/); // golden rule 7
  });

  // ADR-0116 §13: the alias stays the record of how the case came in, even when it points to another product; the customer keeps reading its label.
  it('inherits the group, the alias and the stored label of the origin, and names the group and the alias in ticket-opened', () => {
    const GROUP = '00000000-0000-7000-8000-0000000000a5';
    const ALIAS = '00000000-0000-7000-8000-0000000000a6';
    const moved = expectOk(Ticket.openMovedFrom(origin({ groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Facturación' }), into(), contextAt(MOVED_AT)));
    expect(moved.entry).toEqual({ groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Facturación' });
    expect(moved.peekEvents()[0]?.payload).toMatchObject({ groupId: GROUP, aliasId: ALIAS });
  });

  it('inherits no group from an origin that did not enter through one', () => {
    expect(expectOk(Ticket.openMovedFrom(origin(), into(), contextAt(MOVED_AT))).toSnapshot()).toMatchObject({ groupId: null, aliasId: null, aliasLabel: null });
  });

  // ADR-0173 §5: an incident brings tickets of several products, so the case goes on being about it in the destination.
  it('stays linked to the bulletin of the origin, and says so in the new ticket', () => {
    const INCIDENT = '00000000-0000-7000-8000-00000000b001';
    const moved = expectOk(Ticket.openMovedFrom(origin({ bulletinId: INCIDENT }), into(), contextAt(MOVED_AT)));
    expect(moved.bulletinId).toBe(INCIDENT);
    expect(moved.peekEvents().map((event) => event.type)).toEqual(['ticketing.ticket-opened', 'ticketing.ticket-bulletin-changed', TICKET_MOVED_TO_PRODUCT]);
    expect(moved.peekEvents()[1]?.payload).toEqual({ ticketId: moved.id, productId: TO_PRODUCT, bulletinId: INCIDENT, previousBulletinId: null });
    expect(expectOk(Ticket.openMovedFrom(origin(), into(), contextAt(MOVED_AT))).bulletinId).toBeNull();
  });

  // ADR-0118 §11: the new ticket inherits the system context of the case (where it was opened and the customer's technical data).
  it('inherits the system context of the origin, and none from an origin without one', () => {
    const systemContext = { sourcePage: { url: 'https://app.example.com/obras/12', title: null }, browser: 'Chrome 131', os: null, viewport: null, language: 'es-CL', widgetVersion: null };
    expect(expectOk(Ticket.openMovedFrom(origin({ systemContext }), into(), contextAt(MOVED_AT))).systemContext).toEqual(systemContext);
    expect(expectOk(Ticket.openMovedFrom(origin(), into(), contextAt(MOVED_AT))).systemContext).toBeNull();
  });

  it('opens with the custom field values the move carries (ADR-0118 §11), never naming them in an event', () => {
    const customFields = [{ fieldId: '00000000-0000-7000-8000-00000000e001', key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Canary obra Las Condes' }] as const;
    const moved = expectOk(Ticket.openMovedFrom(origin(), into({ customFields }), contextAt(MOVED_AT)));
    expect(moved.customFields).toEqual(customFields);
    expect(JSON.stringify(moved.peekEvents())).not.toContain('Canary');
    expect(expectOk(Ticket.openMovedFrom(origin(), into(), contextAt(MOVED_AT))).customFields).toEqual([]);
  });

  it('keeps a missing original subject as missing', () => {
    const moved = expectOk(Ticket.openMovedFrom(origin({ subject: null, originalSubject: null }), into(), contextAt(MOVED_AT)));
    expect(moved.toSnapshot()).toMatchObject({ subject: null, originalSubject: null });
  });

  it.each([
    ['its own product', { productId: FROM_PRODUCT }, 'productId'],
    ['a message count below one', { messageCount: 0 }, 'messageCount'],
    ['a note of the reason that is not an id', { fromNoteId: 'note-1' }, 'messageId'],
    ['the same note in both tickets', { toNoteId: FROM_NOTE }, 'messageId'],
    ['a triage number', { number: expectOk(TicketNumber.of('TRI', 5)) }, 'number'],
  ])('refuses %s, recording nothing', (_, override, field) => {
    expect(expectErr(Ticket.openMovedFrom(origin(), into(override), contextAt(MOVED_AT)), InvalidTicketDataError).field).toBe(field);
  });

  it('refuses an origin in triage, which has no product to move from', () => {
    const triage = origin({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
    expect(expectErr(Ticket.openMovedFrom(triage, into(), contextAt(MOVED_AT)), InvalidTicketDataError).field).toBe('origin');
  });
});

describe('Ticket.movable (ADR-0095 §2: only open work moves)', () => {
  it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD])('accepts a ticket in a status of category %s, changing nothing', (statusCategory) => {
    const ticket = origin({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory, workflowVersion: 3 } });
    const before = ticket.toSnapshot();
    expectOk(ticket.movable());
    expect(ticket.toSnapshot()).toEqual(before);
  });

  it.each([
    ['SOLVED', { type: 'PRODUCT', statusId: STATUS, statusCategory: 'SOLVED', workflowVersion: 3 } as const],
    ['CLOSED', { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 3 } as const],
    ['PENDING_TRIAGE', { type: 'PENDING_TRIAGE' } as const],
    ['DISCARDED', { type: 'DISCARDED', reason: 'SPAM', discardedAt: OPENED_AT, previous: null } as const],
  ])('refuses %s with that reason', (reason, state) => {
    expect(expectErr(origin({ state }).movable(), TicketNotMovableError).reason).toBe(reason);
  });
});
