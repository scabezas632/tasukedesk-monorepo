import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeReplySettingsDirectory } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { Ticket } from '../../../../ticketing/domain/ticket.js';
import { TicketNumber } from '../../../../ticketing/domain/ticket-number.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { SEND_SATISFACTION_SURVEY_TASK, sendSurveyDedupeKey } from '../../../application/send-survey-task.js';
import { ScheduleSatisfactionSurveyHandler } from '../schedule-satisfaction-survey.handler.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { SatisfactionScale } from '../../../../shared/kernel/satisfaction-scale.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const NEXT = '00000000-0000-7000-8000-0000000000e2';

describe('ScheduleSatisfactionSurveyHandler (ADR-0086 §1)', () => {
  const clock = new FakeClock(new Date('2026-10-27T15:00:00.000Z'));
  const ctx = () => new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  it('schedules send-survey when a ticket enters SOLVED and cancels on reopen', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: {
        enabled: true,
        delayHours: 24,
        frequencyCapDays: 7,
        scale: SatisfactionScale.THUMBS,
        lowRatingReasons: [],
        lowRatingBellEnabled: true,
        reportMinimumRole: 'PRODUCT_ADMIN',
        excludedCompanyIds: [],
        excludedTopicIds: [],
        template: 'Rate: {{survey.link}}',
      },
    });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('ACM', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: CONTACT,
          contact: { companyId: null, displayName: 'Jane', email: 'jane@example.com' },
          firstMessageId: MESSAGE,
          firstMessageBody: 'Help please',
        },
        ctx(),
      ),
    );
    expectOk(opened.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.SOLVED }, ctx()));
    const handler = new ScheduleSatisfactionSurveyHandler(scheduler, products);
    const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
      id: '00000000-0000-7000-8000-0000000000a9',
      type,
      schemaVersion: 1,
      occurredAt: clock.now(),
      aggregateType: 'Ticket',
      aggregateId: opened.id,
      aggregateVersion: 2,
      tenantId: TEST_TENANT_ID,
      productId: PRODUCT,
      actor: { type: 'SYSTEM', id: 'test' },
      correlationId: 'corr',
      causationId: 'corr',
      payload,
    });
    await handler.handle(
      envelope('ticketing.ticket-status-changed', {
        ticketId: opened.id,
        productId: PRODUCT,
        fromStatusId: STATUS,
        toStatusId: NEXT,
        from: 'NEW',
        to: 'SOLVED',
        workflowVersion: 1,
        resolutionCycle: 1,
      }),
    );
    const tasks = scheduler.pending();
    expect(tasks[0]).toMatchObject({ type: SEND_SATISFACTION_SURVEY_TASK, payload: { ticketId: opened.id, resolutionCycle: 1 } });
    expect(tasks[0]?.runAt).toEqual(new Date('2026-10-28T15:00:00.000Z'));
    await handler.handle(
      envelope('ticketing.ticket-reopened', {
        ticketId: opened.id,
        productId: PRODUCT,
        fromStatusId: NEXT,
        toStatusId: STATUS,
        from: 'SOLVED',
        to: 'OPEN',
        workflowVersion: 1,
        messageId: MESSAGE,
        resolutionCycle: 1,
      }),
    );
    expect(scheduler.tasks.some((t) => t.dedupeKey === sendSurveyDedupeKey(opened.id, 1) && t.status === 'CANCELLED')).toBe(true);
  });

  it('cancels by the resolution cycle named on reopen, not the ticket current cycle', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', { satisfactionSurvey: { enabled: true, delayHours: 1, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'x {{survey.link}}' } });
    const handler = new ScheduleSatisfactionSurveyHandler(scheduler, products);
    const base = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
      id: '00000000-0000-7000-8000-0000000000a9',
      type,
      schemaVersion: 1,
      occurredAt: clock.now(),
      aggregateType: 'Ticket',
      aggregateId: TICKET,
      aggregateVersion: 2,
      tenantId: TEST_TENANT_ID,
      productId: PRODUCT,
      actor: { type: 'SYSTEM', id: 'test' },
      correlationId: 'corr',
      causationId: 'corr',
      payload,
    });
    await handler.handle(base('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT, fromStatusId: STATUS, toStatusId: NEXT, from: 'NEW', to: 'SOLVED', workflowVersion: 1, resolutionCycle: 1 }));
    await handler.handle(base('ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT, fromStatusId: STATUS, toStatusId: NEXT, from: 'OPEN', to: 'SOLVED', workflowVersion: 1, resolutionCycle: 2 }));
    await handler.handle(base('ticketing.ticket-reopened', { ticketId: TICKET, productId: PRODUCT, fromStatusId: NEXT, toStatusId: STATUS, from: 'SOLVED', to: 'OPEN', workflowVersion: 1, messageId: MESSAGE, resolutionCycle: 1 }));
    expect(scheduler.tasks.some((t) => t.dedupeKey === sendSurveyDedupeKey(TICKET, 1) && t.status === 'CANCELLED')).toBe(true);
    expect(scheduler.pending().some((t) => t.dedupeKey === sendSurveyDedupeKey(TICKET, 2))).toBe(true);
  });

  it('schedules only when the ticket ENTERS SOLVED: a move within SOLVED schedules nothing, even when it names a cycle', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', { satisfactionSurvey: { enabled: true, delayHours: 1, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'x {{survey.link}}' } });
    const handler = new ScheduleSatisfactionSurveyHandler(scheduler, products);
    const moved = (payload: Record<string, unknown>): EventEnvelope => ({
      id: '00000000-0000-7000-8000-0000000000a9',
      type: 'ticketing.ticket-status-changed',
      schemaVersion: 1,
      occurredAt: clock.now(),
      aggregateType: 'Ticket',
      aggregateId: TICKET,
      aggregateVersion: 2,
      tenantId: TEST_TENANT_ID,
      productId: PRODUCT,
      actor: { type: 'SYSTEM', id: 'test' },
      correlationId: 'corr',
      causationId: 'corr',
      payload: { ticketId: TICKET, productId: PRODUCT, fromStatusId: STATUS, toStatusId: NEXT, workflowVersion: 1, ...payload },
    });
    // an event written before the fix could name the cycle on a move within SOLVED; one written after it names none
    await handler.handle(moved({ from: 'SOLVED', to: 'SOLVED', resolutionCycle: 3 }));
    await handler.handle(moved({ from: 'SOLVED', to: 'SOLVED' }));
    expect(scheduler.tasks).toEqual([]);
    await handler.handle(moved({ from: 'OPEN', to: 'SOLVED', resolutionCycle: 4 }));
    expect(scheduler.pending()).toEqual([expect.objectContaining({ type: SEND_SATISFACTION_SURVEY_TASK, payload: { ticketId: TICKET, resolutionCycle: 4 } })]);
  });
});
