import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../shared/kernel/result.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { SatisfactionSurveySnapshotUnavailableError } from '../satisfaction-survey-snapshot-unavailable.error.js';
import { SATISFACTION_SURVEY_PROJECTION_GRACE_MS, surveyForProjection } from '../survey-for-projection.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { SatisfactionSurvey } from '../../domain/satisfaction-survey.js';

const SURVEY_ID = '00000000-0000-7000-8000-0000000000c1';
const AT = new Date('2026-10-27T12:00:00.000Z');

const survey = (): SatisfactionSurvey =>
  SatisfactionSurvey.fromSnapshot({
    id: SURVEY_ID,
    version: 1,
    ticketId: '00000000-0000-7000-8000-0000000000b1',
    productId: '00000000-0000-7000-8000-0000000000aa',
    contactId: '00000000-0000-7000-8000-0000000000c9',
    resolutionCycle: 1,
    source: 'EMAIL',
    scale: SatisfactionScale.THUMBS,
    assigneeId: null,
    ownerTeamId: '00000000-0000-7000-8000-0000000000d1',
    topicId: null,
    groupId: null,
    aliasId: null,
    sentAt: AT,
    expiresAt: new Date('2026-11-10T00:00:00.000Z'),
    rating: 0,
    reasonIds: [],
    reasons: [],
    comment: null,
    ratedAt: AT,
  });

describe('surveyForProjection', () => {
  it('returns the survey when it exists', () => {
    const s = survey();
    expect(surveyForProjection(Some(s), SURVEY_ID, AT, AT, 'activity')).toBe(s);
  });

  it('retries a recent event when the snapshot is missing', () => {
    expect(() => surveyForProjection(None, SURVEY_ID, AT, AT, 'activity')).toThrow(SatisfactionSurveySnapshotUnavailableError);
  });

  it('retries until one millisecond before the grace window ends', () => {
    const now = new Date(AT.getTime() + SATISFACTION_SURVEY_PROJECTION_GRACE_MS - 1);
    expect(() => surveyForProjection(None, SURVEY_ID, AT, now, 'activity')).toThrow(SatisfactionSurveySnapshotUnavailableError);
  });

  it('retries when occurredAt is after now (clock skew)', () => {
    const futureOccurredAt = new Date(AT.getTime() + 60_000);
    expect(() => surveyForProjection(None, SURVEY_ID, futureOccurredAt, AT, 'activity')).toThrow(SatisfactionSurveySnapshotUnavailableError);
  });

  it('fails permanently for activity after the grace window', () => {
    const later = new Date(AT.getTime() + SATISFACTION_SURVEY_PROJECTION_GRACE_MS);
    expect(() => surveyForProjection(None, SURVEY_ID, AT, later, 'activity')).toThrow(PermanentHandlerError);
  });

  it('skips the bell after the grace window', () => {
    const later = new Date(AT.getTime() + SATISFACTION_SURVEY_PROJECTION_GRACE_MS);
    expect(surveyForProjection(None, SURVEY_ID, AT, later, 'bell')).toBeNull();
  });
});
