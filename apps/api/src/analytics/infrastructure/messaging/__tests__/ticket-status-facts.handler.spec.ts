import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { InMemoryStatusCategoryLookup } from '../../../../../test/in-memory/in-memory-status-category.lookup.js';
import { InMemoryTicketStatusFactStore } from '../../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TicketStatusFactsHandler } from '../ticket-status-facts.handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const ORIGIN_TICKET = '00000000-0000-7000-8000-0000000000c2';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW = '00000000-0000-7000-8000-0000000000d1';
const OPEN = '00000000-0000-7000-8000-0000000000d2';
const SOLVED = '00000000-0000-7000-8000-0000000000d3';
const GHOST = '00000000-0000-7000-8000-0000000000d9';
const CONTACT = '00000000-0000-7000-8000-0000000000e1';
const MESSAGE = '00000000-0000-7000-8000-0000000000f1';
const AGENT = '00000000-0000-7000-8000-0000000000e2';
const T0 = new Date('2026-11-02T10:00:00.000Z');
const at = (hours: number): Date => new Date(T0.getTime() + hours * 3_600_000);

let counter = 0;
const envelope = (type: string, payload: Record<string, unknown>, version: number, occurredAt: Date = at(version)): EventEnvelope => {
  counter += 1;
  return {
    id: `00000000-0000-7000-8000-0000000002${counter.toString(16).padStart(2, '0')}`,
    type,
    schemaVersion: 1,
    occurredAt,
    aggregateType: 'Ticket',
    aggregateId: TICKET,
    aggregateVersion: version,
    tenantId: TEST_TENANT_ID,
    productId: PRODUCT,
    actor: { type: 'AGENT', id: AGENT },
    correlationId: 'c',
    causationId: 'c',
    payload,
  };
};

const openedBody = { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: NEW, workflowVersion: 1, priority: 'NORMAL', source: 'WEB', contactId: CONTACT, topicId: null, messageId: MESSAGE };
const opened = (version = 1, extra: Record<string, unknown> = {}) => envelope('ticketing.ticket-opened', { ...openedBody, ...extra }, version);
const openedInTriage = (version = 1) =>
  envelope('ticketing.ticket-opened', { ...openedBody, productId: null, ownerTeamId: null, statusId: null, workflowVersion: null }, version);
const triaged = (version: number) => envelope('ticketing.ticket-triaged', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: NEW, workflowVersion: 1 }, version);
const changed = (version: number, toStatusId = OPEN, to = 'OPEN') =>
  envelope('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT, fromStatusId: NEW, toStatusId, from: 'NEW', to, workflowVersion: 1 }, version);
const reopened = (version: number) =>
  envelope('ticketing.ticket-reopened', { ticketId: TICKET, productId: PRODUCT, fromStatusId: SOLVED, toStatusId: OPEN, from: 'SOLVED', to: 'OPEN', workflowVersion: 1, messageId: MESSAGE, resolutionCycle: 1 }, version);
const discarded = (version: number, reason = 'SPAM', productId: string | null = PRODUCT) =>
  envelope('ticketing.ticket-discarded', { ticketId: TICKET, productId, reason, previousStatusId: null }, version);
const restored = (version: number) => envelope('ticketing.ticket-restored', { ticketId: TICKET, productId: PRODUCT, statusId: OPEN, workflowVersion: 1 }, version);
const imported = (version: number) =>
  envelope(
    'ticketing.ticket-imported',
    { ticketId: TICKET, number: 'IBU-1', productId: PRODUCT, ownerTeamId: TEAM, statusId: SOLVED, statusCategory: 'SOLVED', workflowVersion: 1, contactId: CONTACT, assigneeId: null, importedFrom: 'ZENDESK', externalId: 'zendesk:1' },
    version,
  );

describe('TicketStatusFactsHandler (ADR-0114 §1)', () => {
  const setup = () => {
    const store = new InMemoryTicketStatusFactStore();
    const categories = new InMemoryStatusCategoryLookup();
    categories.set(PRODUCT, NEW, 'NEW');
    categories.set(PRODUCT, OPEN, 'OPEN');
    categories.set(PRODUCT, SOLVED, 'SOLVED');
    const logger = new FakeAppLogger();
    return { store, logger, handler: new TicketStatusFactsHandler(store, categories, logger) };
  };
  const marks = (store: InMemoryTicketStatusFactStore) => store.facts[0]?.marks ?? [];

  it('keeps one fixed consumer and consumes the seven ticket status events', () => {
    const { handler } = setup();
    expect(handler.consumer).toBe('analytics-ticket-status-facts');
    expect([...handler.eventTypes].sort()).toEqual(
      [
        'ticketing.ticket-opened',
        'ticketing.ticket-triaged',
        'ticketing.ticket-status-changed',
        'ticketing.ticket-reopened',
        'ticketing.ticket-discarded',
        'ticketing.ticket-restored',
        'ticketing.ticket-imported',
      ].sort(),
    );
  });

  it('maps ticket-opened with a product to a STATUS mark whose category comes from the lookup', async () => {
    const { handler, store } = setup();
    await handler.handle(opened());
    expect(marks(store)).toEqual([{ version: 1, at: at(1), kind: 'STATUS', productId: PRODUCT, statusId: NEW, statusCategory: 'NEW', final: false }]);
    expect(store.facts[0]?.origin).toBeNull();
  });

  it('maps ticket-opened without a product to a TRIAGE mark', async () => {
    const { handler, store } = setup();
    await handler.handle(openedInTriage());
    expect(marks(store)).toEqual([{ version: 1, at: at(1), kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null, final: false }]);
  });

  it('keeps the group and the alias a ticket entered through, ids only, and none for a ticket opened without them (ADR-0116 §15)', async () => {
    const GROUP = '00000000-0000-7000-8000-0000000000a7';
    const ALIAS = '00000000-0000-7000-8000-0000000000a8';
    const entered = setup();
    await entered.handler.handle(opened(1, { groupId: GROUP, aliasId: ALIAS }));
    await entered.handler.handle(changed(2));
    expect(entered.store.facts[0]).toMatchObject({ groupId: GROUP, aliasId: ALIAS, marks: [{ version: 1 }, { version: 2 }] });
    const direct = setup();
    await direct.handler.handle(opened(1, { groupId: null, aliasId: null }));
    await direct.handler.handle(opened(1));
    expect(direct.store.facts[0]).toMatchObject({ groupId: null, aliasId: null });
  });

  it.each([
    ['a group that is not an id', { groupId: 'Portal Acme', aliasId: '00000000-0000-7000-8000-0000000000a8' }],
    ['an alias that is not an id', { groupId: '00000000-0000-7000-8000-0000000000a7', aliasId: 'Facturación' }],
    ['a group without an alias', { groupId: '00000000-0000-7000-8000-0000000000a7' }],
  ])('rejects a ticket-opened with %s as permanent INVALID_PAYLOAD, like the CSAT facts, and writes nothing', async (_, entry) => {
    const { handler, store } = setup();
    const failure = await handler.handle(opened(1, entry)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PermanentHandlerError);
    expect((failure as PermanentHandlerError).code).toBe('INVALID_PAYLOAD');
    expect((failure as PermanentHandlerError).message).not.toContain('Facturación');
    expect(store.facts).toEqual([]);
  });

  it('keeps the origin ticket of a ticket opened by a move, and no origin for another kind of origin', async () => {
    const moved = setup();
    await moved.handler.handle(opened(1, { originKind: 'MOVE', originTicketId: ORIGIN_TICKET, originMessageId: null }));
    expect(moved.store.facts[0]?.origin).toEqual({ ticketId: ORIGIN_TICKET });
    const followUp = setup();
    await followUp.handler.handle(opened(1, { originKind: 'FOLLOW_UP', originTicketId: ORIGIN_TICKET, originMessageId: null }));
    expect(followUp.store.facts[0]?.origin).toBeNull();
  });

  it('maps ticket-triaged to a STATUS mark with the looked-up category', async () => {
    const { handler, store } = setup();
    await handler.handle(triaged(2));
    expect(marks(store)).toEqual([{ version: 2, at: at(2), kind: 'STATUS', productId: PRODUCT, statusId: NEW, statusCategory: 'NEW', final: false }]);
  });

  it('maps ticket-status-changed to a STATUS mark of the target status with the category of the event', async () => {
    const { handler, store } = setup();
    await handler.handle(changed(2, GHOST, 'ON_HOLD'));
    expect(marks(store)).toEqual([{ version: 2, at: at(2), kind: 'STATUS', productId: PRODUCT, statusId: GHOST, statusCategory: 'ON_HOLD', final: false }]);
  });

  it('maps ticket-reopened to a STATUS mark of the target status in the OPEN category', async () => {
    const { handler, store } = setup();
    await handler.handle(reopened(3));
    expect(marks(store)).toEqual([{ version: 3, at: at(3), kind: 'STATUS', productId: PRODUCT, statusId: OPEN, statusCategory: 'OPEN', final: false }]);
  });

  it('maps ticket-discarded to a DISCARDED mark, final only for a MOVED discard', async () => {
    const spam = setup();
    await spam.handler.handle(discarded(2, 'SPAM'));
    expect(marks(spam.store)).toEqual([{ version: 2, at: at(2), kind: 'DISCARDED', productId: PRODUCT, statusId: null, statusCategory: null, final: false }]);
    const moved = setup();
    await moved.handler.handle(discarded(2, 'MOVED'));
    expect(marks(moved.store)[0]?.final).toBe(true);
    const triage = setup();
    await triage.handler.handle(discarded(2, 'NOT_SUPPORT', null));
    expect(marks(triage.store)[0]).toMatchObject({ kind: 'DISCARDED', productId: null, final: false });
  });

  it('maps ticket-restored to a STATUS mark with the looked-up category', async () => {
    const { handler, store } = setup();
    await handler.handle(restored(3));
    expect(marks(store)).toEqual([{ version: 3, at: at(3), kind: 'STATUS', productId: PRODUCT, statusId: OPEN, statusCategory: 'OPEN', final: false }]);
  });

  it('stores a null category and warns with ids only for a status the lookup does not know', async () => {
    const { handler, store, logger } = setup();
    await handler.handle(envelope('ticketing.ticket-restored', { ticketId: TICKET, productId: PRODUCT, statusId: GHOST, workflowVersion: 1 }, 2));
    expect(marks(store)[0]).toMatchObject({ kind: 'STATUS', statusId: GHOST, statusCategory: null });
    expect(logger.warnings).toEqual([{ event: 'ticket_status_category_unknown', fields: { ticketId: TICKET, productId: PRODUCT, statusId: GHOST } }]);
  });

  it('excludes an imported ticket whether the import is seen before or after other marks, and ignores later marks', async () => {
    const before = setup();
    await before.handler.handle(imported(1));
    await before.handler.handle(changed(2));
    expect(before.store.facts[0]).toMatchObject({ excluded: true, marks: [] });
    const after = setup();
    await after.handler.handle(opened(1));
    await after.handler.handle(imported(2));
    expect(after.store.facts[0]).toMatchObject({ excluded: true, marks: [] });
  });

  it('converges on the same row when an event is redelivered or the events arrive out of order', async () => {
    const { handler, store } = setup();
    await handler.handle(changed(2));
    await handler.handle(opened(1));
    await handler.handle(changed(2));
    expect(marks(store).map((mark) => mark.version)).toEqual([1, 2]);
  });

  it('throws a permanent INVALID_PAYLOAD without echoing the payload, and writes nothing', async () => {
    const { handler, store, logger } = setup();
    const broken = changed(2);
    const secret = 'customer@example.com';
    const failure = await handler.handle({ ...broken, payload: { ...broken.payload, note: secret } }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PermanentHandlerError);
    expect((failure as PermanentHandlerError).code).toBe('INVALID_PAYLOAD');
    expect((failure as PermanentHandlerError).message).not.toContain(secret);
    expect(store.facts).toEqual([]);
    expect(logger.warnings).toEqual([]);
  });

  it('rejects an event type it does not consume as permanent UNSUPPORTED_EVENT', async () => {
    const { handler } = setup();
    const failure = await handler.handle(envelope('ticketing.ticket-assigned', {}, 1)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PermanentHandlerError);
    expect((failure as PermanentHandlerError).code).toBe('UNSUPPORTED_EVENT');
  });
});
