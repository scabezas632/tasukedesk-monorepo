import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryTicketActivity } from '../../../../../test/in-memory/in-memory-ticket-activity.js';
import { InMemorySatisfactionSurveyRepository } from '../../../../../test/in-memory/in-memory-satisfaction-survey.repository.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { SatisfactionSurveySnapshotUnavailableError } from '../../../application/satisfaction-survey-snapshot-unavailable.error.js';
import { SATISFACTION_SURVEY_PROJECTION_GRACE_MS } from '../../../application/survey-for-projection.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { SatisfactionScale } from '../../../../shared/kernel/satisfaction-scale.js';
import { SatisfactionSurvey } from '../../../domain/satisfaction-survey.js';
import { SatisfactionTicketActivityHandler } from '../satisfaction-ticket-activity.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const SURVEY = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const TEAM = '00000000-0000-7000-8000-0000000000d1';
const AGENT = '00000000-0000-7000-8000-00000000a001';
const EVENT = '00000000-0000-7000-8000-0000000000e1';
const REASON = '00000000-0000-7000-8000-0000000000f2';

const envelope = (type: string, payload: Record<string, unknown>, occurredAt: Date = new Date('2026-10-27T12:00:00.000Z')): EventEnvelope => ({
  id: EVENT,
  type,
  schemaVersion: 1,
  occurredAt,
  aggregateType: 'SatisfactionSurvey',
  aggregateId: SURVEY,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'SYSTEM', id: null },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

describe('SatisfactionTicketActivityHandler (ADR-0086 §8-§9, ADR-0067)', () => {
  let store: InMemoryTicketActivity;
  let surveys: InMemorySatisfactionSurveyRepository;
  let handler: SatisfactionTicketActivityHandler;
  let clock: FakeClock;
  const ctx = () => new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-27T12:00:00.000Z'));
    store = new InMemoryTicketActivity();
    surveys = new InMemorySatisfactionSurveyRepository();
    handler = new SatisfactionTicketActivityHandler(store, surveys, clock);
  });

  it('listens on its own consumer for sent, skipped and rated', () => {
    expect(handler.consumer).toBe('ticket-activity-satisfaction');
    expect(handler.eventTypes).toEqual(['satisfaction.survey-sent', 'satisfaction.survey-skipped', 'satisfaction.rated']);
  });

  it('records survey sent with assignee at send time', async () => {
    await handler.handle(
      envelope('satisfaction.survey-sent', {
        ticketId: TICKET,
        surveyId: SURVEY,
        productId: PRODUCT,
        resolutionCycle: 2,
        assigneeId: AGENT,
        ownerTeamId: TEAM,
      }),
    );
    expect(store.entries).toEqual([
      expect.objectContaining({
        ticketId: TICKET,
        fact: { type: 'SATISFACTION_SURVEY_SENT', surveyId: SURVEY, resolutionCycle: 2, assigneeId: AGENT },
      }),
    ]);
  });

  it('records skip reason without enriching from the survey', async () => {
    await handler.handle(envelope('satisfaction.survey-skipped', { ticketId: TICKET, productId: PRODUCT, resolutionCycle: 1, reason: 'FREQUENCY_CAP' }));
    expect(store.entries[0]?.fact).toEqual({ type: 'SATISFACTION_SURVEY_SKIPPED', resolutionCycle: 1, reason: 'FREQUENCY_CAP' });
  });

  it('enriches rated facts with reason text and comment from the saved survey', async () => {
    const at = clock.now();
    const survey = SatisfactionSurvey.fromSnapshot({
      id: SURVEY,
      version: 1,
      ticketId: TICKET,
      productId: PRODUCT,
      contactId: CONTACT,
      resolutionCycle: 1,
      source: 'EMAIL',
      scale: SatisfactionScale.THUMBS,
      assigneeId: AGENT,
      ownerTeamId: TEAM,
      topicId: null,
      sentAt: at,
      expiresAt: new Date('2026-11-10T00:00:00.000Z'),
      rating: 0,
      reasonIds: [REASON],
      reasons: [{ id: REASON, text: 'Slow reply' }],
      comment: 'Took too long',
      ratedAt: at,
    });
    await surveys.save(survey);
    await handler.handle(
      envelope('satisfaction.rated', {
        ticketId: TICKET,
        surveyId: SURVEY,
        productId: PRODUCT,
        resolutionCycle: 1,
        assigneeId: AGENT,
        rating: 0,
        reasonIds: [REASON],
        hasComment: true,
      }),
    );
    expect(store.entries[0]?.fact).toEqual({
      type: 'SATISFACTION_RATED',
      surveyId: SURVEY,
      resolutionCycle: 1,
      rating: 0,
      scale: 'THUMBS',
      reasonTexts: ['Slow reply'],
      comment: 'Took too long',
    });
  });

  it('fails permanently when the survey is still missing after the grace window', async () => {
    const staleAt = new Date(clock.now().getTime() - SATISFACTION_SURVEY_PROJECTION_GRACE_MS - 1);
    await expect(
      handler.handle(
        envelope(
          'satisfaction.rated',
          {
            ticketId: TICKET,
            surveyId: SURVEY,
            productId: PRODUCT,
            resolutionCycle: 1,
            assigneeId: AGENT,
            rating: 0,
            reasonIds: [],
            hasComment: false,
          },
          staleAt,
        ),
      ),
    ).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(store.entries).toEqual([]);
  });

  it('retries when the survey is not readable yet instead of writing a fabricated rated line', async () => {
    await expect(
      handler.handle(
        envelope(
          'satisfaction.rated',
          {
            ticketId: TICKET,
            surveyId: SURVEY,
            productId: PRODUCT,
            resolutionCycle: 1,
            assigneeId: AGENT,
            rating: 0,
            reasonIds: [],
            hasComment: false,
          },
          clock.now(),
        ),
      ),
    ).rejects.toBeInstanceOf(SatisfactionSurveySnapshotUnavailableError);
    expect(store.entries).toEqual([]);
  });

  it('rejects a rated payload that breaks the contract', async () => {
    await expect(handler.handle(envelope('satisfaction.rated', { ticketId: TICKET }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
