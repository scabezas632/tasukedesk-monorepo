import { describe, expect, it } from 'vitest';
import { InMemoryCsatSurveyFactStore } from '../../../../../test/in-memory/in-memory-csat-survey-fact.store.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { CsatSurveyFactsHandler } from '../csat-survey-facts.handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const SURVEY = '00000000-0000-7000-8000-0000000000c2';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const TOPIC = '00000000-0000-7000-8000-0000000000b5';
const REASON = '00000000-0000-7000-8000-0000000000d1';
const SENT_AT = new Date('2026-10-20T10:00:00.000Z');
const RATED_AT = new Date('2026-10-20T12:00:00.000Z');

let eventCounter = 0;
const envelope = (type: string, payload: Record<string, unknown>, meta: Partial<EventEnvelope> = {}): EventEnvelope => {
  eventCounter += 1;
  return {
    id: `00000000-0000-7000-8000-0000000001${eventCounter.toString(16).padStart(2, '0')}`,
    type,
    schemaVersion: 2,
    occurredAt: SENT_AT,
    aggregateType: 'SatisfactionSurvey',
    aggregateId: SURVEY,
    aggregateVersion: 2,
    tenantId: TEST_TENANT_ID,
    productId: PRODUCT,
    actor: { type: 'SYSTEM', id: 'satisfaction-survey' },
    correlationId: 'c',
    causationId: 'c',
    payload,
    ...meta,
  };
};

const sentV1 = { ticketId: TICKET, surveyId: SURVEY, productId: PRODUCT, resolutionCycle: 1, assigneeId: AGENT, ownerTeamId: TEAM };
const sentV2 = { ...sentV1, scale: 'ONE_TO_FIVE', source: 'WEB', topicId: TOPIC };
const ratedV1 = { ticketId: TICKET, surveyId: SURVEY, productId: PRODUCT, resolutionCycle: 1, assigneeId: AGENT, rating: 2, reasonIds: [REASON], hasComment: true };
const ratedV2 = { ...ratedV1, ownerTeamId: TEAM, scale: 'ONE_TO_FIVE', source: 'WEB', topicId: TOPIC };

const sent = (payload: Record<string, unknown> = sentV2, meta: Partial<EventEnvelope> = {}) => envelope('satisfaction.survey-sent', payload, meta);
const rated = (payload: Record<string, unknown> = ratedV2, meta: Partial<EventEnvelope> = {}) =>
  envelope('satisfaction.rated', payload, { occurredAt: RATED_AT, aggregateVersion: 3, ...meta });

const expected = {
  surveyId: SURVEY,
  productId: PRODUCT,
  ticketId: TICKET,
  resolutionCycle: 1,
  sentAt: SENT_AT,
  scale: 'ONE_TO_FIVE',
  source: 'WEB',
  assigneeId: AGENT,
  ownerTeamId: TEAM,
  topicId: TOPIC,
  groupId: null,
  aliasId: null,
  rating: 2,
  ratedAt: RATED_AT,
  reasonIds: [REASON],
  ratingVersion: 3,
};

describe('CsatSurveyFactsHandler (ADR-0089 §1)', () => {
  const setup = () => {
    const store = new InMemoryCsatSurveyFactStore();
    return { store, handler: new CsatSurveyFactsHandler(store) };
  };

  it('consumes the sending and the rating of a survey, never the skip (a skipped survey is not sent)', () => {
    const { handler } = setup();
    expect(handler.consumer).toBe('analytics-csat-survey-facts');
    expect(handler.eventTypes).toEqual(['satisfaction.survey-sent', 'satisfaction.rated']);
  });

  it('projects a v2 sending and its rating into one row; a redelivery changes nothing', async () => {
    const { store, handler } = setup();
    const events = [sent(), rated()];
    for (const event of [...events, ...events]) await handler.handle(event);
    expect(store.facts).toEqual([expected]);
  });

  it('keeps a rating that arrives before its sending', async () => {
    const { store, handler } = setup();
    await handler.handle(rated());
    expect(store.facts).toEqual([{ ...expected, sentAt: null }]);
    await handler.handle(sent());
    expect(store.facts).toEqual([expected]);
  });

  it('ignores a stale rating: the last one by survey version wins', async () => {
    const { store, handler } = setup();
    await handler.handle(sent());
    await handler.handle(rated({ ...ratedV2, rating: 5, reasonIds: [] }, { aggregateVersion: 5, occurredAt: new Date('2026-10-20T14:00:00.000Z') }));
    await handler.handle(rated()); // version 3, delivered late
    expect(store.facts).toEqual([{ ...expected, rating: 5, reasonIds: [], ratingVersion: 5, ratedAt: new Date('2026-10-20T14:00:00.000Z') }]);
  });

  it('accepts schemaVersion 1 events: the facts they lack stay as stored (the backfill wrote them) or null', async () => {
    const { store, handler } = setup();
    await handler.handle(sent(sentV1, { schemaVersion: 1 }));
    await handler.handle(rated(ratedV1, { schemaVersion: 1 }));
    expect(store.facts).toEqual([{ ...expected, scale: null, source: null, topicId: null }]);

    const seeded = setup();
    await seeded.handler.handle(sent());
    await seeded.handler.handle(rated(ratedV1, { schemaVersion: 1, aggregateVersion: 4 }));
    expect(seeded.store.facts).toEqual([{ ...expected, ratingVersion: 4 }]);
  });

  it('projects the group and the alias the ticket entered through, ids only (ADR-0116 §15)', async () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f1';
    const ALIAS = '00000000-0000-7000-8000-0000000000f2';
    const { store, handler } = setup();
    await handler.handle(sent({ ...sentV2, groupId: GROUP, aliasId: ALIAS }));
    await handler.handle(rated({ ...ratedV2, groupId: GROUP, aliasId: ALIAS }));
    expect(store.facts).toEqual([{ ...expected, groupId: GROUP, aliasId: ALIAS }]);
    await expect(handler.handle(sent({ ...sentV2, groupId: GROUP, aliasId: 'Nueva Obra' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });

  it('fails for good on a payload that breaks its contract or an event it does not consume', async () => {
    const { handler } = setup();
    await expect(handler.handle(sent({ ...sentV2, scale: 'STARS' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(handler.handle(envelope('satisfaction.survey-skipped', { ticketId: TICKET, productId: PRODUCT, resolutionCycle: 1, reason: 'DISABLED' }))).rejects.toBeInstanceOf(
      PermanentHandlerError,
    );
  });
});
