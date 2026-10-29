import { beforeEach, describe, expect, it } from 'vitest';
import { FakeReplySettingsDirectory } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemorySatisfactionSurveyRepository } from '../../../../../test/in-memory/in-memory-satisfaction-survey.repository.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { NotificationPolicy } from '../../../../notifications/application/notification.policy.js';
import { NotifyAgents } from '../../../../notifications/application/notify-agents.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { SatisfactionSurveySnapshotUnavailableError } from '../../../application/satisfaction-survey-snapshot-unavailable.error.js';
import { SATISFACTION_SURVEY_PROJECTION_GRACE_MS } from '../../../application/survey-for-projection.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../../shared/kernel/satisfaction-scale.js';
import { SatisfactionSurvey } from '../../../domain/satisfaction-survey.js';
import { createSatisfactionLowRatingNotificationsHandler, SatisfactionLowRatingNotificationsHandler } from '../satisfaction-low-rating-notifications.handler.js';
import { NestAppLogger } from '../../../../shared/infrastructure/nest-app-logger.js';
import { DEFAULT_SATISFACTION_SURVEY_SETTINGS } from '../../../../shared/kernel/satisfaction-survey-settings.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const SURVEY = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const TEAM = '00000000-0000-7000-8000-0000000000d1';
const AGENT = '00000000-0000-7000-8000-00000000a001';
const EVENT = '00000000-0000-7000-8000-0000000000e1';

const envelope = (payload: Record<string, unknown>, occurredAt: Date = new Date('2026-10-27T12:00:00.000Z')): EventEnvelope => ({
  id: EVENT,
  type: 'satisfaction.rated',
  schemaVersion: 1,
  occurredAt,
  aggregateType: 'SatisfactionSurvey',
  aggregateId: SURVEY,
  aggregateVersion: 2,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'SYSTEM', id: 'satisfaction' },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

describe('SatisfactionLowRatingNotificationsHandler (ADR-0086 §7)', () => {
  let store: InMemoryAgentNotifications;
  let tickets: FakeNotifiedTickets;
  let products: FakeReplySettingsDirectory;
  let surveys: InMemorySatisfactionSurveyRepository;
  let handler: SatisfactionLowRatingNotificationsHandler;
  let surveyId: string;
  let clock: FakeClock;
  let logger: FakeAppLogger;
  const ctx = () => new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  const ratedPayload = (): Record<string, unknown> => ({
    ticketId: TICKET,
    surveyId,
    productId: PRODUCT,
    resolutionCycle: 1,
    assigneeId: AGENT,
    rating: 0,
    reasonIds: [],
    hasComment: false,
  });

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-10-27T12:00:00.000Z'));
    logger = new FakeAppLogger();
    store = new InMemoryAgentNotifications();
    tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-9', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: AGENT });
    products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Portal', { satisfactionSurvey: { ...DEFAULT_SATISFACTION_SURVEY_SETTINGS, lowRatingBellEnabled: true } });
    surveys = new InMemorySatisfactionSurveyRepository();
    const survey = SatisfactionSurvey.open(
      {
        ticketId: TICKET,
        productId: PRODUCT,
        contactId: CONTACT,
        resolutionCycle: 1,
        source: 'EMAIL',
        scale: SatisfactionScale.THUMBS,
        assigneeId: AGENT,
        ownerTeamId: TEAM,
        topicId: null,
        expiresAt: new Date('2026-11-10T00:00:00.000Z'),
      },
      ctx(),
    ).unwrap();
    survey.markSent(ctx());
    await surveys.save(survey);
    surveyId = survey.toSnapshot().id;
    handler = new SatisfactionLowRatingNotificationsHandler(
      new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock, ids: new FakeIdGenerator() }),
      products,
      surveys,
      clock,
      logger,
    );
  });

  it('notifies the assignee at send time with the rating only', async () => {
    await handler.handle(envelope(ratedPayload()));
    expect(store.all()).toEqual([expect.objectContaining({ recipientId: AGENT, kind: 'SATISFACTION_LOW_RATING', satisfactionRating: 0, satisfactionScale: 'THUMBS', ticketNumber: 'IBU-9' })]);
  });

  it('tells only the agent attributed at send time: not the ticket\'s current assignee nor its owner team (ADR-0086 §7)', async () => {
    const reassignedTo = '00000000-0000-7000-8000-00000000a002';
    tickets.add({ id: TICKET, number: 'IBU-9', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: reassignedTo });
    const asked: string[] = [];
    const supervisors = {
      supervisorsOf: (teamId: string) => {
        asked.push(teamId);
        return Promise.resolve(['00000000-0000-7000-8000-00000000a003']);
      },
    };
    const withTeam = new SatisfactionLowRatingNotificationsHandler(
      new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock, ids: new FakeIdGenerator(), supervisors }),
      products,
      surveys,
      clock,
      logger,
    );
    await withTeam.handle(envelope(ratedPayload()));
    expect(store.all().map((notice) => notice.recipientId)).toEqual([AGENT]);
    expect(asked).toEqual([]);
  });

  it('tells the assignee once per survey: sending the optional reasons re-rates but does not notify again', async () => {
    await handler.handle(envelope(ratedPayload()));
    await handler.handle({ ...envelope({ ...ratedPayload(), reasonIds: ['00000000-0000-7000-8000-0000000000f2'] }), id: '00000000-0000-7000-8000-0000000000e2' });
    await handler.handle({ ...envelope(ratedPayload()), id: '00000000-0000-7000-8000-0000000000e3' });
    expect(store.all()).toHaveLength(1);
  });

  it('tells the assignee again for the survey of a new resolution cycle', async () => {
    const first = (await surveys.findById(surveyId)).unwrap().toSnapshot();
    const next = SatisfactionSurvey.fromSnapshot({ ...first, id: '00000000-0000-7000-8000-0000000000c2', resolutionCycle: 2 });
    await surveys.save(next);
    await handler.handle(envelope(ratedPayload()));
    await handler.handle({ ...envelope({ ...ratedPayload(), surveyId: next.toSnapshot().id, resolutionCycle: 2 }), id: '00000000-0000-7000-8000-0000000000e2' });
    expect(store.all()).toHaveLength(2);
  });

  it('tells nobody when the bell is off, the rating is not low, or there is no assignee', async () => {
    products.set(PRODUCT, 'Portal', { satisfactionSurvey: { ...DEFAULT_SATISFACTION_SURVEY_SETTINGS, lowRatingBellEnabled: false } });
    await handler.handle(envelope(ratedPayload()));
    expect(store.all()).toEqual([]);
    products.set(PRODUCT, 'Portal', { satisfactionSurvey: { ...DEFAULT_SATISFACTION_SURVEY_SETTINGS, lowRatingBellEnabled: true } });
    await handler.handle(envelope({ ...ratedPayload(), rating: 1 }));
    expect(store.all()).toEqual([]);
    await handler.handle(envelope({ ...ratedPayload(), assigneeId: null }));
    expect(store.all()).toEqual([]);
  });

  it('skips the bell when the survey is still missing after the grace window', async () => {
    const staleAt = new Date(clock.now().getTime() - SATISFACTION_SURVEY_PROJECTION_GRACE_MS - 1);
    const empty = new InMemorySatisfactionSurveyRepository();
    const skipLogger = new FakeAppLogger();
    const skip = new SatisfactionLowRatingNotificationsHandler(
      new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock, ids: new FakeIdGenerator() }),
      products,
      empty,
      clock,
      skipLogger,
    );
    await skip.handle(envelope(ratedPayload(), staleAt));
    expect(store.all()).toEqual([]);
    expect(skipLogger.warnings).toEqual([{ event: 'satisfaction_low_rating_survey_missing', fields: { surveyId } }]);
  });

  it('retries when the survey is not readable yet', async () => {
    const empty = new InMemorySatisfactionSurveyRepository();
    const retryLogger = new FakeAppLogger();
    const retry = new SatisfactionLowRatingNotificationsHandler(
      new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock, ids: new FakeIdGenerator() }),
      products,
      empty,
      clock,
      retryLogger,
    );
    await expect(retry.handle(envelope(ratedPayload(), clock.now()))).rejects.toBeInstanceOf(SatisfactionSurveySnapshotUnavailableError);
    expect(store.all()).toEqual([]);
    expect(retryLogger.warnings).toEqual([]);
  });

  it('builds through the module factory and handles a low rating', async () => {
    const factoryStore = new InMemoryAgentNotifications();
    const built = createSatisfactionLowRatingNotificationsHandler(
      new NotifyAgents({ notifications: factoryStore, tickets, policy: new NotificationPolicy(), clock, ids: new FakeIdGenerator() }),
      products,
      surveys,
      clock,
      new NestAppLogger(SatisfactionLowRatingNotificationsHandler.name),
    );
    expect(built.consumer).toBe('notifications-satisfaction');
    await built.handle(envelope(ratedPayload()));
    expect(factoryStore.all()).toEqual([expect.objectContaining({ recipientId: AGENT, kind: 'SATISFACTION_LOW_RATING', satisfactionRating: 0, satisfactionScale: 'THUMBS', ticketNumber: 'IBU-9' })]);
  });

  it('rejects a payload that breaks the contract', async () => {
    await expect(handler.handle(envelope({ ticketId: TICKET }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
