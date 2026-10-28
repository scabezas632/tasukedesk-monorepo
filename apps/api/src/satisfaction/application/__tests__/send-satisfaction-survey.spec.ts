import { describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeReplySettingsDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemorySatisfactionSurveyRepository } from '../../../../test/in-memory/in-memory-satisfaction-survey.repository.js';
import { InMemorySystemNoticeLog } from '../../../../test/in-memory/in-memory-system-notice.log.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { EventDispatcher } from '../../../shared/application/event-dispatcher.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { SendSystemNotice } from '../../../ticketing/application/send-system-notice.js';
import { SystemNoticeKind } from '../../../ticketing/application/system-notice.policy.js';
import { SatisfactionSurvey, SATISFACTION_SURVEY_SKIPPED } from '../../domain/satisfaction-survey.js';
import type { TicketSurveyContext } from '../ports/ticket-survey-context.js';
import type { SatisfactionSurveyLink } from '../ports/satisfaction-survey-link.js';
import { SendSatisfactionSurvey } from '../send-satisfaction-survey.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';
const baseContext = (): TicketSurveyContext => ({
  ticketId: TICKET,
  productId: PRODUCT,
  contactId: CONTACT,
  ownerTeamId: TEAM,
  topicId: null,
  assigneeId: null,
  source: 'EMAIL',
  resolutionCycle: 1,
  satisfactionSurveySuppressed: false,
  statusCategory: 'SOLVED',
  discarded: false,
  firstPublicAuthorType: 'CONTACT',
});

describe('SendSatisfactionSurvey (ADR-0086 §4)', () => {
  const clock = new FakeClock(new Date('2026-10-27T16:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  it('records survey-skipped when the product survey is disabled', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', { satisfactionSurvey: { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', template: null } });
    const events = new InMemoryEventRecorder();
    const send = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve(baseContext()) },
      new InMemorySatisfactionSurveyRepository(),
      products,
      { execute: vi.fn() } as unknown as SendSystemNotice,
      new InMemorySystemNoticeLog(),
      { canIssue: true, linkFor: () => Promise.resolve('https://desk.example/survey') } satisfies SatisfactionSurveyLink,
      events,
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
    );
    await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1 });
    expect(events.events.map((e) => e.type)).toEqual([SATISFACTION_SURVEY_SKIPPED]);
  });

  it('opens a survey with the topic of the ticket and marks it sent only when the notice record is SENT', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const noticeLog = new InMemorySystemNoticeLog();
    const notices = {
      execute: vi.fn(async (run: { surveyId?: string }) => {
        const surveyId = run.surveyId as string;
        const record = await noticeLog.open({ id: ids.next(), ticketId: TICKET, kind: SystemNoticeKind.SATISFACTION_SURVEY, productId: PRODUCT, at: clock.now(), windowKey: surveyId });
        await noticeLog.settle(record.id, { status: 'SENT', at: clock.now() });
        return TaskOutcome.completed();
      }),
    };
    const send = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve({ ...baseContext(), topicId: TOPIC }) },
      surveys,
      products,
      notices as unknown as SendSystemNotice,
      noticeLog,
      { canIssue: true, linkFor: ({ surveyId }) => Promise.resolve(`https://desk.example/v1/public/satisfaction-surveys/${surveyId}`) } satisfies SatisfactionSurveyLink,
      new InMemoryEventRecorder(),
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
    );
    await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1 });
    expect(notices.execute).toHaveBeenCalledOnce();
    const saved = await surveys.findByTicketAndCycle(TICKET, 1);
    expect(saved.isSome()).toBe(true);
    expect(saved.unwrap().toSnapshot().sentAt).not.toBeNull();
    expect(saved.unwrap().toSnapshot().topicId).toBe(TOPIC); // ADR-0089 §1: the CSAT projection breaks down by topic
  });

  it.each([
    ['skipped', { status: 'SKIPPED' as const, reason: 'DISABLED' as const }],
    ['failed', { status: 'FAILED' as const, reason: 'RECIPIENT_REJECTED' as const }],
  ])('does not mark sent when the notice settled as %s, and ends the task recording survey-skipped (ADR-0086 §4)', async (_, settled) => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const noticeLog = new InMemorySystemNoticeLog();
    const notices = {
      execute: vi.fn(async (run: { surveyId?: string }) => {
        const surveyId = run.surveyId as string;
        const record = await noticeLog.open({ id: ids.next(), ticketId: TICKET, kind: SystemNoticeKind.SATISFACTION_SURVEY, productId: PRODUCT, at: clock.now(), windowKey: surveyId });
        await noticeLog.settle(record.id, { ...settled, at: clock.now() });
        return TaskOutcome.completed();
      }),
    } as unknown as SendSystemNotice;
    const events = new InMemoryEventRecorder();
    const wired = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve(baseContext()) },
      surveys,
      products,
      notices,
      noticeLog,
      { canIssue: true, linkFor: ({ surveyId }) => Promise.resolve(`https://desk.example/s/${surveyId}`) } satisfies SatisfactionSurveyLink,
      events,
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
    );
    const outcome = await wired.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1 });
    expect(outcome).toEqual(TaskOutcome.completed());
    expect((await surveys.findByTicketAndCycle(TICKET, 1)).unwrap().toSnapshot().sentAt).toBeNull();
    expect(events.events.map((e) => [e.type, (e.payload as { reason: string }).reason])).toEqual([[SATISFACTION_SURVEY_SKIPPED, 'NOTICE_NOT_SENT']]);
  });

  it('marks sent on retry when the survey exists and the notice record is already SENT', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const noticeLog = new InMemorySystemNoticeLog();
    const opened = SatisfactionSurvey.open(
      { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'EMAIL', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: null, expiresAt: new Date('2026-11-27T16:00:00.000Z') },
      contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
    );
    const survey = opened.unwrap();
    await surveys.save(survey);
    const record = await noticeLog.open({ id: ids.next(), ticketId: TICKET, kind: SystemNoticeKind.SATISFACTION_SURVEY, productId: PRODUCT, at: clock.now(), windowKey: survey.id });
    await noticeLog.settle(record.id, { status: 'SENT', at: clock.now() });
    const notices = { execute: vi.fn() };
    const send = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve(baseContext()) },
      surveys,
      products,
      notices as unknown as SendSystemNotice,
      noticeLog,
      { canIssue: true, linkFor: () => Promise.resolve('https://desk.example/s') } satisfies SatisfactionSurveyLink,
      new InMemoryEventRecorder(),
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
    );
    expect(await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1, attempt: 2 })).toEqual(TaskOutcome.completed());
    expect(notices.execute).not.toHaveBeenCalled();
    expect((await surveys.findByTicketAndCycle(TICKET, 1)).unwrap().toSnapshot().sentAt).not.toBeNull();
  });

  it('retries the task when the notice stays pending after send and drain', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const noticeLog = new InMemorySystemNoticeLog();
    const notices = {
      execute: vi.fn(async (run: { surveyId?: string }) => {
        await noticeLog.open({ id: ids.next(), ticketId: TICKET, kind: SystemNoticeKind.SATISFACTION_SURVEY, productId: PRODUCT, at: clock.now(), windowKey: run.surveyId as string });
        return TaskOutcome.completed();
      }),
    } as unknown as SendSystemNotice;
    const send = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve(baseContext()) },
      surveys,
      products,
      notices,
      noticeLog,
      { canIssue: true, linkFor: ({ surveyId }) => Promise.resolve(`https://desk.example/s/${surveyId}`) } satisfies SatisfactionSurveyLink,
      new InMemoryEventRecorder(),
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
      { drain: () => Promise.resolve(0) } as EventDispatcher & { drain: () => Promise<number> },
    );
    expect(await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1 })).toEqual(TaskOutcome.retry());
    expect((await surveys.findByTicketAndCycle(TICKET, 1)).unwrap().toSnapshot().sentAt).toBeNull();
  });

  it('retries the system notice when a survey exists but was not sent yet', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const deferredUntil = new Date('2026-10-27T16:05:00.000Z');
    const noticeLog = new InMemorySystemNoticeLog();
    const notices = {
      execute: vi
        .fn()
        .mockResolvedValueOnce(TaskOutcome.deferred(deferredUntil))
        .mockImplementationOnce(async (run: { surveyId?: string }) => {
          const surveyId = run.surveyId as string;
          const record = await noticeLog.open({ id: ids.next(), ticketId: TICKET, kind: SystemNoticeKind.SATISFACTION_SURVEY, productId: PRODUCT, at: clock.now(), windowKey: surveyId });
          await noticeLog.settle(record.id, { status: 'SENT', at: clock.now() });
          return TaskOutcome.completed();
        }),
    };
    const send = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve(baseContext()) },
      surveys,
      products,
      notices as unknown as SendSystemNotice,
      noticeLog,
      { canIssue: true, linkFor: ({ surveyId }) => Promise.resolve(`https://desk.example/s/${surveyId}`) } satisfies SatisfactionSurveyLink,
      new InMemoryEventRecorder(),
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
    );
    expect(await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1, attempt: 1 })).toEqual(TaskOutcome.deferred(deferredUntil));
    expect(await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1, attempt: 2 })).toEqual(TaskOutcome.completed());
    expect(notices.execute).toHaveBeenCalledTimes(2);
    expect((await surveys.findByTicketAndCycle(TICKET, 1)).unwrap().toSnapshot().sentAt).not.toBeNull();
  });

  it('records survey-skipped when a signed link cannot be built', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', template: 'Hi {{survey.link}}' },
    });
    const events = new InMemoryEventRecorder();
    const send = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve(baseContext()) },
      new InMemorySatisfactionSurveyRepository(),
      products,
      { execute: vi.fn() } as unknown as SendSystemNotice,
      new InMemorySystemNoticeLog(),
      { canIssue: false, linkFor: () => Promise.resolve(undefined) } satisfies SatisfactionSurveyLink,
      events,
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
    );
    await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1 });
    expect(events.events.map((e) => e.type)).toEqual([SATISFACTION_SURVEY_SKIPPED]);
    expect((events.events[0]?.payload as { reason: string }).reason).toBe('SURVEY_LINK_UNAVAILABLE');
  });
});
