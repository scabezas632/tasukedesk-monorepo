import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { InvalidSatisfactionSurveyDataError, SATISFACTION_RATED, SATISFACTION_SURVEY_SENT, SATISFACTION_SURVEY_SKIPPED, SatisfactionSurvey } from '../satisfaction-survey.js';

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-27T12:00:00.000Z')), new FakeIdGenerator());
const ctx = () =>
  contexts.create({
    actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'csat-test' },
  });

const TICKET = '00000000-0000-4000-8000-000000000001';
const PRODUCT = '00000000-0000-4000-8000-000000000002';
const CONTACT = '00000000-0000-4000-8000-000000000003';
const TEAM = '00000000-0000-4000-8000-000000000004';
const AGENT = '00000000-0000-4000-8000-000000000005';
const REASON = '00000000-0000-4000-8000-000000000006';
const TOPIC = '00000000-0000-4000-8000-000000000007';

describe('SatisfactionSurvey (ADR-0086 §5, §9)', () => {
  const expiresAt = new Date('2026-11-10T12:00:00.000Z');

  const open = () =>
    SatisfactionSurvey.open(
      {
        ticketId: TICKET,
        productId: PRODUCT,
        contactId: CONTACT,
        resolutionCycle: 1,
        source: 'EMAIL',
        scale: SatisfactionScale.THUMBS,
        assigneeId: AGENT,
        ownerTeamId: TEAM,
        topicId: TOPIC,
        expiresAt,
      },
      ctx(),
    ).unwrap();

  it('emits survey-sent when the notice leaves', () => {
    const survey = open();
    survey.markSent(ctx());
    expect(survey.peekEvents().map((e) => e.type)).toEqual([SATISFACTION_SURVEY_SENT]);
    expect(survey.peekEvents()[0]?.payload).toMatchObject({ ticketId: TICKET, resolutionCycle: 1, assigneeId: AGENT });
  });

  it('writes survey-sent and rated in schemaVersion 2 with what the CSAT projection needs (ADR-0089 §1)', () => {
    const survey = open();
    survey.markSent(ctx());
    survey.rate({ rating: 0, reasonIds: [REASON], allowedReasons: [{ id: REASON, text: 'Slow' }], comment: null }, ctx());
    const [sent, rated] = survey.peekEvents();
    expect(sent?.schemaVersion).toBe(2);
    expect(sent?.payload).toEqual({ ticketId: TICKET, surveyId: survey.id, productId: PRODUCT, resolutionCycle: 1, assigneeId: AGENT, ownerTeamId: TEAM, scale: 'THUMBS', source: 'EMAIL', topicId: TOPIC, groupId: null, aliasId: null });
    expect(rated?.schemaVersion).toBe(2);
    expect(rated?.payload).toEqual({
      ticketId: TICKET,
      surveyId: survey.id,
      productId: PRODUCT,
      resolutionCycle: 1,
      assigneeId: AGENT,
      rating: 0,
      reasonIds: [REASON],
      hasComment: false,
      ownerTeamId: TEAM,
      scale: 'THUMBS',
      source: 'EMAIL',
      topicId: TOPIC,
      groupId: null,
      aliasId: null,
    });
    expect(survey.toSnapshot().topicId).toBe(TOPIC);
  });

  // ADR-0116 §15: the group and the alias the ticket entered through travel on every survey event, ids only, for the CSAT projection.
  const GROUP = '00000000-0000-4000-8000-000000000008';
  const ALIAS = '00000000-0000-4000-8000-000000000009';
  const entered = { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'WEB', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: null, expiresAt } as const;

  it('carries the group and the alias of the ticket on survey-sent and rated', () => {
    const survey = SatisfactionSurvey.open({ ...entered, groupId: GROUP, aliasId: ALIAS }, ctx()).unwrap();
    survey.markSent(ctx());
    survey.rate({ rating: 1, reasonIds: [], allowedReasons: [], comment: null }, ctx());
    const [sent, rated] = survey.peekEvents();
    expect(sent?.payload).toMatchObject({ groupId: GROUP, aliasId: ALIAS });
    expect(rated?.payload).toMatchObject({ groupId: GROUP, aliasId: ALIAS });
    expect(survey.toSnapshot()).toMatchObject({ groupId: GROUP, aliasId: ALIAS });
  });

  it.each([
    ['a group without an alias', { groupId: GROUP, aliasId: null }],
    ['an alias without a group', { groupId: null, aliasId: ALIAS }],
    ['a group that is not an id', { groupId: 'Mesa de Ayuda', aliasId: ALIAS }],
    ['an alias that is not an id', { groupId: GROUP, aliasId: 'Nueva Obra' }],
  ])('opens the survey with no entry for %s, so group bookkeeping never blocks it', (_, entry) => {
    const survey = SatisfactionSurvey.open({ ...entered, ...entry }, ctx()).unwrap();
    survey.markSent(ctx());
    expect(survey.peekEvents()[0]?.payload).toMatchObject({ groupId: null, aliasId: null });
    expect(survey.toSnapshot()).toMatchObject({ groupId: null, aliasId: null });
  });

  it('opens a survey without a topic when the ticket has none', () => {
    const survey = SatisfactionSurvey.open(
      { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'WEB', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: null, expiresAt },
      ctx(),
    ).unwrap();
    survey.markSent(ctx());
    expect(survey.peekEvents()[0]?.payload).toMatchObject({ topicId: null, source: 'WEB' });
  });

  it('refuses a topic that is not an id', () => {
    expectErr(
      SatisfactionSurvey.open(
        { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'WEB', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: 'nope', expiresAt },
        ctx(),
      ),
      InvalidSatisfactionSurveyDataError,
    );
  });

  it('rates until expiry and emits rated without comment text', () => {
    const survey = open();
    survey.markSent(ctx());
    survey.rate({ rating: 1, reasonIds: [], allowedReasons: [], comment: 'secret' }, ctx());
    expect(survey.toSnapshot().comment).toBe('secret');
    const rated = survey.peekEvents().find((e) => e.type === SATISFACTION_RATED);
    expect(rated?.payload).toMatchObject({ rating: 1, hasComment: true });
    expect(rated?.payload).not.toHaveProperty('comment');
  });

  it('snapshots chosen reason text at rating time', () => {
    const survey = open();
    survey.markSent(ctx());
    survey.rate({ rating: 0, reasonIds: [REASON], allowedReasons: [{ id: REASON, text: 'Slow' }], comment: null }, ctx());
    expect(survey.toSnapshot().reasons).toEqual([{ id: REASON, text: 'Slow' }]);
  });

  it('markSent is idempotent across retries and later instants', () => {
    const survey = open();
    survey.markSent(ctx());
    survey.acknowledgeEvents(survey.peekEvents());
    const later = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-27T13:00:00.000Z')), new FakeIdGenerator()).create({
      actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'csat-retry' },
    });
    survey.markSent(later);
    expect(survey.peekEvents()).toEqual([]);
    expect(survey.toSnapshot().sentAt).toEqual(new Date('2026-10-27T12:00:00.000Z'));
  });

  it('discards the reasons of a rating that is not low (ADR-0163 §7) and dedupes reason ids on a low rating', () => {
    const survey = open();
    survey.markSent(ctx());
    // The page has them on the same screen: one marked before the rating went up is still sent, hidden, and must not cost the vote, whatever it says.
    for (const reasonIds of [[REASON], ['not-a-reason']]) {
      expectOk(survey.rate({ rating: 1, reasonIds, allowedReasons: [{ id: REASON, text: 'Slow' }], comment: 'Bien' }, ctx()));
      expect(survey.toSnapshot()).toMatchObject({ rating: 1, reasonIds: [], reasons: [], comment: 'Bien' });
    }
    survey.rate({ rating: 0, reasonIds: [REASON, REASON], allowedReasons: [{ id: REASON, text: 'Slow' }], comment: '   ' }, ctx());
    expect(survey.toSnapshot()).toMatchObject({ rating: 0, reasons: [{ id: REASON, text: 'Slow' }], comment: null });
  });

  it('refuses invalid open input and skip events with bad ids or cycle', () => {
    expect(
      SatisfactionSurvey.open({ ticketId: 'bad', productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'EMAIL', scale: SatisfactionScale.THUMBS, assigneeId: AGENT, ownerTeamId: TEAM, topicId: null, expiresAt }, ctx()).unwrapErr().code,
    ).toBe('INVALID_SATISFACTION_SURVEY_DATA');
    expectErr(SatisfactionSurvey.recordSkipped({ ticketId: TICKET, productId: PRODUCT, resolutionCycle: 0, reason: 'DISABLED' }, ctx()), InvalidSatisfactionSurveyDataError);
    expectErr(SatisfactionSurvey.recordSkipped({ ticketId: 'bad', productId: PRODUCT, resolutionCycle: 1, reason: 'DISABLED' }, ctx()), InvalidSatisfactionSurveyDataError);
    const skipped = expectOk(SatisfactionSurvey.recordSkipped({ ticketId: TICKET, productId: PRODUCT, resolutionCycle: 1, reason: 'DISABLED' }, ctx()));
    expect(skipped.type).toBe(SATISFACTION_SURVEY_SKIPPED);
  });

  it('refuses a comment longer than one thousand characters', () => {
    const survey = open();
    survey.markSent(ctx());
    expect(survey.rate({ rating: 1, reasonIds: [], allowedReasons: [], comment: 'a'.repeat(1001) }, ctx()).unwrapErr().code).toBe('INVALID_SURVEY_RATING');
  });

  it('refuses rating before send or after expiry', () => {
    const survey = open();
    expect(survey.rate({ rating: 1, reasonIds: [], allowedReasons: [], comment: null }, ctx()).unwrapErr().code).toBe('SURVEY_NOT_OPEN');
    survey.markSent(ctx());
    const late = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-11T00:00:00.000Z')), new FakeIdGenerator()).create({
      actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'csat-late' },
    });
    expect(survey.rate({ rating: 1, reasonIds: [], allowedReasons: [], comment: null }, late).unwrapErr().code).toBe('SURVEY_NOT_OPEN');
  });
});
