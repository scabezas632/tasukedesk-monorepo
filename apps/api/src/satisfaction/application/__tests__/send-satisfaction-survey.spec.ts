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
const GROUP = '00000000-0000-7000-8000-0000000000f2';
const ALIAS = '00000000-0000-7000-8000-0000000000f3';
const COMPANY = '00000000-0000-7000-8000-0000000000a1';
const OTHER_COMPANY = '00000000-0000-7000-8000-0000000000a2';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000f2';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000e2';
const baseContext = (): TicketSurveyContext => ({
  ticketId: TICKET,
  productId: PRODUCT,
  contactId: CONTACT,
  companyId: null,
  ownerTeamId: TEAM,
  topicId: null,
  groupId: null,
  aliasId: null,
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
    products.set(PRODUCT, 'Acme', { satisfactionSurvey: { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: null } });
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
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' },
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
      { contextOf: () => Promise.resolve({ ...baseContext(), topicId: TOPIC, groupId: GROUP, aliasId: ALIAS }) },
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
    expect(saved.unwrap().toSnapshot()).toMatchObject({ groupId: GROUP, aliasId: ALIAS }); // ADR-0116 §15: and filters by group and alias
  });

  it.each([
    ['skipped', { status: 'SKIPPED' as const, reason: 'DISABLED' as const }],
    ['failed', { status: 'FAILED' as const, reason: 'RECIPIENT_REJECTED' as const }],
  ])('does not mark sent when the notice settled as %s, and ends the task recording survey-skipped (ADR-0086 §4)', async (_, settled) => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' },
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
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' },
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

  it.each([
    ['the ticket was reopened', { statusCategory: 'OPEN' as const }, true],
    ['the ticket was discarded', { discarded: true }, true],
    ['surveys were suppressed on the ticket', { satisfactionSurveySuppressed: true }, true],
    ['the product turned surveys off', {}, false],
  ])('marks a survey sent on retry when its notice already left, even if %s meanwhile', async (_, change, enabled) => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const noticeLog = new InMemorySystemNoticeLog();
    const survey = SatisfactionSurvey.open(
      { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'EMAIL', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: null, expiresAt: new Date('2026-11-27T16:00:00.000Z') },
      contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
    ).unwrap();
    await surveys.save(survey);
    const record = await noticeLog.open({ id: ids.next(), ticketId: TICKET, kind: SystemNoticeKind.SATISFACTION_SURVEY, productId: PRODUCT, at: clock.now(), windowKey: survey.id });
    await noticeLog.settle(record.id, { status: 'SENT', at: clock.now() });
    const notices = { execute: vi.fn() };
    const events = new InMemoryEventRecorder();
    const send = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve({ ...baseContext(), ...change }) },
      surveys,
      products,
      notices as unknown as SendSystemNotice,
      noticeLog,
      { canIssue: true, linkFor: () => Promise.resolve('https://desk.example/s') } satisfies SatisfactionSurveyLink,
      events,
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
    );
    expect(await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1, attempt: 2 })).toEqual(TaskOutcome.completed());
    expect(notices.execute).not.toHaveBeenCalled();
    expect(events.events.map((e) => e.type)).not.toContain(SATISFACTION_SURVEY_SKIPPED);
    expect((await surveys.findByTicketAndCycle(TICKET, 1)).unwrap().toSnapshot().sentAt).not.toBeNull();
  });

  it.each([
    ['the ticket was reopened', { statusCategory: 'OPEN' as const }, true],
    ['the ticket was discarded', { discarded: true }, true],
    ['the product turned surveys off', {}, false],
  ])('ends the task of a survey already sent without a skip when %s afterwards', async (_, change, enabled) => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const survey = SatisfactionSurvey.open(
      { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'EMAIL', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: null, expiresAt: new Date('2026-11-27T16:00:00.000Z') },
      contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
    ).unwrap();
    survey.markSent(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    await surveys.save(survey);
    const notices = { execute: vi.fn() };
    const events = new InMemoryEventRecorder();
    const send = new SendSatisfactionSurvey(
      { contextOf: () => Promise.resolve({ ...baseContext(), ...change }) },
      surveys,
      products,
      notices as unknown as SendSystemNotice,
      new InMemorySystemNoticeLog(),
      { canIssue: true, linkFor: () => Promise.resolve('https://desk.example/s') } satisfies SatisfactionSurveyLink,
      events,
      new InMemoryUnitOfWork(),
      contexts,
      new FakeAppLogger(),
    );
    expect(await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1, attempt: 2 })).toEqual(TaskOutcome.completed());
    expect(notices.execute).not.toHaveBeenCalled();
    expect(events.events).toEqual([]);
  });

  it('retries the task when the notice stays pending after send and drain', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' },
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
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' },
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
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' },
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

  describe('the exclusion list of the product (ADR-0086 §11)', () => {
    const enabled = { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'Hi {{survey.link}}' } as const;
    const run = async (context: Partial<TicketSurveyContext>, lists: { excludedCompanyIds?: string[]; excludedTopicIds?: string[]; frequencyCapDays?: number }, surveys = new InMemorySatisfactionSurveyRepository()) => {
      const products = new FakeReplySettingsDirectory();
      products.set(PRODUCT, 'Acme', { satisfactionSurvey: { ...enabled, excludedCompanyIds: [], excludedTopicIds: [], ...lists } });
      const events = new InMemoryEventRecorder();
      const notices = { execute: vi.fn(() => Promise.resolve(TaskOutcome.completed())) };
      const send = new SendSatisfactionSurvey(
        { contextOf: () => Promise.resolve({ ...baseContext(), ...context }) },
        surveys,
        products,
        notices as unknown as SendSystemNotice,
        new InMemorySystemNoticeLog(),
        { canIssue: true, linkFor: ({ surveyId }) => Promise.resolve(`https://desk.example/s/${surveyId}`) } satisfies SatisfactionSurveyLink,
        events,
        new InMemoryUnitOfWork(),
        contexts,
        new FakeAppLogger(),
      );
      await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1 });
      const skipped = events.events.filter((e) => e.type === SATISFACTION_SURVEY_SKIPPED).map((e) => (e.payload as { reason: string }).reason);
      return { skipped, noticeSent: notices.execute.mock.calls.length > 0, payloads: events.events.map((e) => e.payload) };
    };

    // ADR-0086 §4, ADR-0110 §2: the survey goes by e-mail only, so a ticket of another channel, an internal request included, is never surveyed.
    it.each(['WEB', 'API', 'INTERNAL'] as const)('skips the survey of a %s ticket with CHANNEL_WITHOUT_SURVEY, sending nothing', async (source) => {
      expect(await run({ source }, {})).toMatchObject({ skipped: ['CHANNEL_WITHOUT_SURVEY'], noticeSent: false });
    });

    it('skips the survey with EXCLUDED_COMPANY when the company of the contact is on the list, opening no survey', async () => {
      const surveys = new InMemorySatisfactionSurveyRepository();
      const outcome = await run({ companyId: COMPANY }, { excludedCompanyIds: [OTHER_COMPANY, COMPANY] }, surveys);
      expect(outcome).toMatchObject({ skipped: ['EXCLUDED_COMPANY'], noticeSent: false });
      expect(outcome.payloads).toEqual([{ ticketId: TICKET, productId: PRODUCT, resolutionCycle: 1, reason: 'EXCLUDED_COMPANY' }]); // ids only, never the contact
      expect((await surveys.findByTicketAndCycle(TICKET, 1)).isNone()).toBe(true);
    });

    it('skips the survey with EXCLUDED_TOPIC when the topic of the ticket is on the list', async () => {
      expect(await run({ topicId: TOPIC }, { excludedTopicIds: [TOPIC] })).toMatchObject({ skipped: ['EXCLUDED_TOPIC'], noticeSent: false });
    });

    it('names the company when both the company and the topic are on the list', async () => {
      expect((await run({ companyId: COMPANY, topicId: TOPIC }, { excludedCompanyIds: [COMPANY], excludedTopicIds: [TOPIC] })).skipped).toEqual(['EXCLUDED_COMPANY']);
    });

    it('keeps sending a survey already opened for the cycle when the list names it later, since its notice may have left', async () => {
      const surveys = new InMemorySatisfactionSurveyRepository();
      const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const opened = SatisfactionSurvey.open(
        { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'EMAIL', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: TOPIC, expiresAt: new Date('2026-11-27T16:00:00.000Z') },
        system,
      ).unwrap();
      await surveys.save(opened);
      expect(await run({ companyId: COMPANY, topicId: TOPIC }, { excludedCompanyIds: [COMPANY], excludedTopicIds: [TOPIC] }, surveys)).toMatchObject({ skipped: [], noticeSent: true });
    });

    it('checks the exclusion list before the frequency cap', async () => {
      const surveys = new InMemorySatisfactionSurveyRepository();
      const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const earlier = SatisfactionSurvey.open(
        { ticketId: OTHER_TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'EMAIL', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: null, expiresAt: new Date('2026-11-27T16:00:00.000Z') },
        system,
      ).unwrap();
      earlier.markSent(system);
      await surveys.save(earlier);
      expect((await run({ topicId: OTHER_TOPIC }, { excludedTopicIds: [TOPIC], frequencyCapDays: 7 }, surveys)).skipped).toEqual(['FREQUENCY_CAP']); // the cap is live
      expect((await run({ topicId: TOPIC }, { excludedTopicIds: [TOPIC], frequencyCapDays: 7 }, surveys)).skipped).toEqual(['EXCLUDED_TOPIC']);
    });

    it.each<[string, Partial<TicketSurveyContext>]>([
      ['a ticket whose contact has no company and that has no topic', { companyId: null, topicId: null }],
      ['a ticket whose company and topic are not on the list', { companyId: OTHER_COMPANY, topicId: OTHER_TOPIC }],
    ])('sends the survey for %s', async (_, context) => {
      expect(await run(context, { excludedCompanyIds: [COMPANY], excludedTopicIds: [TOPIC] })).toMatchObject({ skipped: [], noticeSent: true });
    });
  });
});
