import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK, REFRESH_COMPANY_TAGS_TASK, refreshCompanyTagsTaskOf } from '../../../application/refresh-ticket-company-tags.js';
import type { RefreshTicketCompanyTags } from '../../../application/refresh-ticket-company-tags.js';
import { COMPANY_TAGS_FOLLOW_UP_WAIT_MS, RefreshCompanyTagsFollowUpTaskHandler, RefreshCompanyTagsTaskHandler, TicketCompanyTagsHandler } from '../ticket-company-tags.handler.js';

const ID = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000f1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const MESSAGE = '00000000-0000-7000-8000-0000000000ca';
const ACME = '00000000-0000-7000-8000-0000000000d1';
const CHURN = '00000000-0000-7000-8000-0000000000a1';

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: ID, type, schemaVersion: 1, occurredAt: new Date('2026-10-30T09:00:00.000Z'), aggregateType: 'Ticket', aggregateId: TICKET, aggregateVersion: 2,
  tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'SYSTEM', id: 'test' }, correlationId: 'corr', causationId: 'cause', payload,
});

/** ADR-0091 §4: the consumer that keeps the inbox's read field `companyTagIds`; it only translates each event into a refresh of what it may have changed. */
describe('TicketCompanyTagsHandler', () => {
  const make = () => {
    const calls: string[] = [];
    const refresh = {
      ofCompany: (productId: string, companyId: string) => Promise.resolve(void calls.push(`company ${productId} ${companyId}`)),
      ofTicket: (ticketId: string) => Promise.resolve(void calls.push(`ticket ${ticketId}`)),
    } as unknown as RefreshTicketCompanyTags;
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    return { calls, scheduler, handler: new TicketCompanyTagsHandler(refresh, scheduler) };
  };

  it('listens, under a consumer name of its own, to a change of a company\'s tags and to every event that gives a ticket its product or its company', () => {
    const { handler } = make();
    expect(handler.consumer).toBe('ticketing-company-tags');
    expect([...handler.eventTypes].sort()).toEqual(['products.company-tags-changed', 'ticketing.ticket-company-changed', 'ticketing.ticket-imported', 'ticketing.ticket-opened', 'ticketing.ticket-triaged']);
  });

  // The handler runs inside the inbox transaction (`MongoInbox.runOnce`), and a unit of work inside it joins it: a walk here would be one transaction, however it is paged.
  it('schedules the walk of the company on a change of its tags and walks nothing itself, in the inbox transaction, without the set the event carried', async () => {
    const { handler, calls, scheduler } = make();
    await handler.handle(envelope('products.company-tags-changed', { companyId: ACME, productId: PRODUCT, tagIds: [CHURN] }));
    expect(calls).toEqual([]);
    expect(scheduler.tasks.map(({ type, payload, runAt, dedupeKey }) => ({ type, payload, runAt, dedupeKey }))).toEqual([
      { type: REFRESH_COMPANY_TAGS_TASK, payload: { productId: PRODUCT, companyId: ACME }, runAt: new Date('2026-10-30T09:00:00.000Z'), dedupeKey: `${REFRESH_COMPANY_TAGS_TASK}:${PRODUCT}:${ACME}` },
    ]);
  });

  it('adds one follow-up when the walk of the company is already there, maybe past its last read: the change is never lost to the dedupe key', async () => {
    const { handler, scheduler } = make();
    const event = envelope('products.company-tags-changed', { companyId: ACME, productId: PRODUCT, tagIds: [CHURN] });
    for (let i = 0; i < 3; i += 1) await handler.handle(event);
    expect(scheduler.tasks.map((task) => task.type)).toEqual([REFRESH_COMPANY_TAGS_TASK, REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['ticketing.ticket-company-changed', { ticketId: TICKET, productId: PRODUCT, from: null, to: ACME }],
    ['ticketing.ticket-triaged', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 }],
    ['ticketing.ticket-opened', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'API', contactId: CONTACT, topicId: null, messageId: MESSAGE }],
  ])('refreshes the ticket of %s', async (type, payload) => {
    const { handler, calls } = make();
    await handler.handle(envelope(type, payload));
    expect(calls).toEqual([`ticket ${TICKET}`]);
  });

  it('does not ask for a ticket opened in triage: without a product it has no company tags', async () => {
    const { handler, calls } = make();
    await handler.handle(envelope('ticketing.ticket-opened', { ticketId: TICKET, productId: null, ownerTeamId: null, statusId: null, workflowVersion: null, priority: 'NORMAL', source: 'EMAIL', contactId: CONTACT, topicId: null, messageId: MESSAGE }));
    expect(calls).toEqual([]);
  });

  it('fails for good on a payload that breaks its contract, without echoing it', async () => {
    const { handler } = make();
    const failure = handler.handle(envelope('products.company-tags-changed', { companyId: ACME, productId: PRODUCT, tagIds: ['secret tag name'] }));
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/secret/);
    await expect(handler.handle(envelope('ticketing.ticket-company-changed', { ticketId: 'ticket' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

const runOf = (type: string, payload: Record<string, unknown>): ScheduledTaskRun => ({ id: ID, type, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2026-10-30T09:00:00.000Z') });
const PAYLOADS_IT_NEVER_SCHEDULES: Array<[string, Record<string, unknown>]> = [
  ['no company', { productId: PRODUCT }],
  ['a company that is not an id', { productId: PRODUCT, companyId: 'secret company name' }],
  ['one key too many', { productId: PRODUCT, companyId: ACME, tagIds: [CHURN] }],
];

describe('RefreshCompanyTagsTaskHandler', () => {
  const clock = new FakeClock();
  const handlerAnswering = (complete: boolean) => {
    const calls: string[] = [];
    const refresh = {
      ofCompany: (productId: string, companyId: string) => {
        calls.push(`${productId} ${companyId}`);
        return Promise.resolve({ complete });
      },
    } as unknown as RefreshTicketCompanyTags;
    return { calls, handler: new RefreshCompanyTagsTaskHandler(refresh, clock) };
  };

  it('walks the company of the task and completes', async () => {
    const { handler, calls } = handlerAnswering(true);
    expect(handler.type).toBe(REFRESH_COMPANY_TAGS_TASK);
    expect(await handler.handle(runOf(REFRESH_COMPANY_TAGS_TASK, { productId: PRODUCT, companyId: ACME }))).toEqual({ kind: 'COMPLETED' });
    expect(calls).toEqual([`${PRODUCT} ${ACME}`]);
  });

  it('runs again at once, as the same task, when the tags kept changing', async () => {
    const { handler } = handlerAnswering(false);
    expect(await handler.handle(runOf(REFRESH_COMPANY_TAGS_TASK, { productId: PRODUCT, companyId: ACME }))).toEqual({ kind: 'RESCHEDULED', runAt: clock.now() });
  });

  it.each(PAYLOADS_IT_NEVER_SCHEDULES)('fails for good on a payload with %s, without echoing it', async (_, payload) => {
    const { handler, calls } = handlerAnswering(true);
    const failure = handler.handle(runOf(REFRESH_COMPANY_TAGS_TASK, payload));
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/secret/);
    expect(calls).toEqual([]);
  });
});

describe('RefreshCompanyTagsFollowUpTaskHandler', () => {
  const clock = new FakeClock();
  const make = () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    return { scheduler, handler: new RefreshCompanyTagsFollowUpTaskHandler(scheduler, clock) };
  };
  const run = runOf(REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK, { productId: PRODUCT, companyId: ACME });

  it('waits, spending no attempt, while the walk of the company is there', async () => {
    const { scheduler, handler } = make();
    expect(handler.type).toBe(REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK);
    await scheduler.schedule(refreshCompanyTagsTaskOf(PRODUCT, ACME, clock.now()));
    expect(await handler.handle(run)).toEqual({ kind: 'DEFERRED', until: new Date(clock.now().getTime() + COMPANY_TAGS_FOLLOW_UP_WAIT_MS) });
    expect(scheduler.tasks).toHaveLength(1);
  });

  it('hands over to a fresh walk once that one is gone, and never walks itself', async () => {
    const { scheduler, handler } = make();
    expect(await handler.handle(run)).toEqual({ kind: 'COMPLETED' });
    expect(scheduler.tasks.map((task) => [task.type, task.payload])).toEqual([[REFRESH_COMPANY_TAGS_TASK, { productId: PRODUCT, companyId: ACME }]]);
  });

  it.each(PAYLOADS_IT_NEVER_SCHEDULES)('fails for good on a payload with %s, without echoing it', async (_, payload) => {
    const failure = make().handler.handle(runOf(REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK, payload));
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/secret/);
  });
});
