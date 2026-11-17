import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryTicketActivity } from '../../../../../test/in-memory/in-memory-ticket-activity.js';
import { InMemorySatisfactionSurveyRepository } from '../../../../../test/in-memory/in-memory-satisfaction-survey.repository.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { SatisfactionSurveySnapshotUnavailableError } from '../../../application/satisfaction-survey-snapshot-unavailable.error.js';
import { SATISFACTION_SURVEY_PROJECTION_GRACE_MS } from '../../../application/survey-for-projection.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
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
  actor: { type: 'SYSTEM', id: 'satisfaction' },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

describe('SatisfactionTicketActivityHandler (ADR-0086 §8-§9, ADR-0067)', () => {
  let store: InMemoryTicketActivity;
  let surveys: InMemorySatisfactionSurveyRepository;
  let handler: SatisfactionTicketActivityHandler;
  let clock: FakeClock;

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
      groupId: null,
      aliasId: null,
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

  it('keeps each rated line to its own rating: an edit made before the line is written never lends it its reasons or comment (ADR-0086 §5)', async () => {
    const firstAt = new Date('2026-10-27T11:00:00.000Z');
    const editedAt = new Date('2026-10-27T11:30:00.000Z');
    await surveys.save(
      SatisfactionSurvey.fromSnapshot({
        id: SURVEY,
        version: 2,
        ticketId: TICKET,
        productId: PRODUCT,
        contactId: CONTACT,
        resolutionCycle: 1,
        source: 'EMAIL',
        scale: SatisfactionScale.ONE_TO_FIVE,
        assigneeId: AGENT,
        ownerTeamId: TEAM,
        topicId: null,
        groupId: null,
        aliasId: null,
        sentAt: new Date('2026-10-27T10:00:00.000Z'),
        expiresAt: new Date('2026-11-10T00:00:00.000Z'),
        rating: 5,
        reasonIds: [],
        reasons: [],
        comment: 'All good now',
        ratedAt: editedAt,
      }),
    );
    const rated = (rating: number, reasonIds: string[], hasComment: boolean, at: Date) =>
      envelope('satisfaction.rated', { ticketId: TICKET, surveyId: SURVEY, productId: PRODUCT, resolutionCycle: 1, assigneeId: AGENT, rating, reasonIds, hasComment }, at);
    await handler.handle(rated(1, [REASON], true, firstAt));
    await handler.handle({ ...rated(5, [], true, editedAt), id: '00000000-0000-7000-8000-0000000000e2' });
    expect(store.entries.map((entry) => entry.fact)).toEqual([
      { type: 'SATISFACTION_RATED', surveyId: SURVEY, resolutionCycle: 1, rating: 1, scale: 'ONE_TO_FIVE', reasonTexts: [], comment: null },
      { type: 'SATISFACTION_RATED', surveyId: SURVEY, resolutionCycle: 1, rating: 5, scale: 'ONE_TO_FIVE', reasonTexts: [], comment: 'All good now' },
    ]);
  });

  describe('when the survey read is older than the rating (a lagging read)', () => {
    const ratedAt = new Date('2026-10-27T12:00:00.000Z');
    const olderSurvey = (rated: { ratedAt: Date | null }) =>
      SatisfactionSurvey.fromSnapshot({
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
        groupId: null,
        aliasId: null,
        sentAt: new Date('2026-10-27T10:00:00.000Z'),
        expiresAt: new Date('2026-11-10T00:00:00.000Z'),
        rating: rated.ratedAt === null ? null : 1,
        reasonIds: [],
        reasons: [],
        comment: null,
        ratedAt: rated.ratedAt,
      });
    const ratedEvent = (occurredAt: Date) =>
      envelope(
        'satisfaction.rated',
        { ticketId: TICKET, surveyId: SURVEY, productId: PRODUCT, resolutionCycle: 1, assigneeId: AGENT, rating: 0, reasonIds: [REASON], hasComment: true },
        occurredAt,
      );

    it.each([
      ['not rated yet', null],
      ['rated earlier', new Date('2026-10-27T11:59:00.000Z')],
    ])('retries instead of writing the line without its details when the survey is %s', async (_, olderRatedAt) => {
      await surveys.save(olderSurvey({ ratedAt: olderRatedAt }));
      await expect(handler.handle(ratedEvent(ratedAt))).rejects.toBeInstanceOf(SatisfactionSurveySnapshotUnavailableError);
      expect(store.entries).toEqual([]);
    });

    it('writes the line without details once the grace window is over rather than retrying forever', async () => {
      await surveys.save(olderSurvey({ ratedAt: null }));
      clock.advance({ milliseconds: SATISFACTION_SURVEY_PROJECTION_GRACE_MS });
      await handler.handle(ratedEvent(ratedAt));
      expect(store.entries[0]?.fact).toEqual({
        type: 'SATISFACTION_RATED',
        surveyId: SURVEY,
        resolutionCycle: 1,
        rating: 0,
        scale: 'THUMBS',
        reasonTexts: [],
        comment: null,
      });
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
