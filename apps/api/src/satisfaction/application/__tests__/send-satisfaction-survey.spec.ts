import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeReplySettingsDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemorySatisfactionSurveyRepository } from '../../../../test/in-memory/in-memory-satisfaction-survey.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { SendSystemNotice } from '../../../ticketing/application/send-system-notice.js';
import { SATISFACTION_SURVEY_SKIPPED } from '../../domain/satisfaction-survey.js';
import type { TicketSurveyContext, TicketSurveyContextReader } from '../ports/ticket-survey-context.js';
import type { SatisfactionSurveyLink } from '../ports/satisfaction-survey-link.js';
import { SendSatisfactionSurvey } from '../send-satisfaction-survey.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const TEAM = '00000000-0000-7000-8000-0000000000b1';

const baseContext = (): TicketSurveyContext => ({
  ticketId: TICKET,
  productId: PRODUCT,
  contactId: CONTACT,
  ownerTeamId: TEAM,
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
    products.set(PRODUCT, 'Acme', { satisfactionSurvey: { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, template: null } });
    const events = new InMemoryEventRecorder();
    const reader: TicketSurveyContextReader = { contextOf: async () => baseContext() };
    const send = new SendSatisfactionSurvey(reader, new InMemorySatisfactionSurveyRepository(), products, { execute: vi.fn() } as unknown as SendSystemNotice, { linkFor: () => 'https://desk.example/survey' } satisfies SatisfactionSurveyLink, events, new InMemoryUnitOfWork(), contexts);
    await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1 });
    expect(events.events.map((e) => e.type)).toEqual([SATISFACTION_SURVEY_SKIPPED]);
  });

  it('opens a survey and sends the satisfaction system notice when eligible', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const notices = { execute: vi.fn(async () => TaskOutcome.completed()) } as unknown as SendSystemNotice;
    const reader: TicketSurveyContextReader = { contextOf: async () => baseContext() };
    const send = new SendSatisfactionSurvey(reader, surveys, products, notices, { linkFor: (id) => `https://desk.example/v1/public/satisfaction-surveys/${id}` } satisfies SatisfactionSurveyLink, new InMemoryEventRecorder(), new InMemoryUnitOfWork(), contexts);
    await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1 });
    expect(notices.execute).toHaveBeenCalledOnce();
    const saved = await surveys.findByTicketAndCycle(TICKET, 1);
    expect(saved.isSome()).toBe(true);
    expect(saved.unwrap().toSnapshot().sentAt).not.toBeNull();
  });

  it('retries the system notice when a survey exists but was not sent yet', async () => {
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, template: 'Hi {{survey.link}}' },
    });
    const surveys = new InMemorySatisfactionSurveyRepository();
    const deferredUntil = new Date('2026-10-27T16:05:00.000Z');
    const notices = {
      execute: vi
        .fn()
        .mockResolvedValueOnce(TaskOutcome.deferred(deferredUntil))
        .mockResolvedValueOnce(TaskOutcome.completed()),
    } as unknown as SendSystemNotice;
    const reader: TicketSurveyContextReader = { contextOf: async () => baseContext() };
    const send = new SendSatisfactionSurvey(reader, surveys, products, notices, { linkFor: (id) => `https://desk.example/s/${id}` } satisfies SatisfactionSurveyLink, new InMemoryEventRecorder(), new InMemoryUnitOfWork(), contexts);
    expect(await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1, attempt: 1 })).toEqual(TaskOutcome.deferred(deferredUntil));
    expect(await send.execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET, resolutionCycle: 1, attempt: 2 })).toEqual(TaskOutcome.completed());
    expect(notices.execute).toHaveBeenCalledTimes(2);
    expect((await surveys.findByTicketAndCycle(TICKET, 1)).unwrap().toSnapshot().sentAt).not.toBeNull();
  });
});
