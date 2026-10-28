import { PermanentHandlerError } from '../../shared/application/permanent-handler-error.js';
import type { Option } from '../../shared/kernel/result.js';
import type { SatisfactionSurvey } from '../domain/satisfaction-survey.js';
import { SatisfactionSurveySnapshotUnavailableError } from './satisfaction-survey-snapshot-unavailable.error.js';

/** ponytail: ordering grace only; surveys are not deleted in v1 — after this, consumers stop retrying a missing snapshot. */
export const SATISFACTION_SURVEY_PROJECTION_GRACE_MS = 15 * 60 * 1000;

export type SurveyProjectionKind = 'activity' | 'bell';

/**
 * Loads the survey for an outbox consumer. Recent events retry when the aggregate is not readable yet; stale events finish without inventing data
 * (activity: permanent failure; bell: skip the notice).
 */
export function surveyForProjection(found: Option<SatisfactionSurvey>, surveyId: string, eventOccurredAt: Date, now: Date, kind: 'activity'): SatisfactionSurvey;
export function surveyForProjection(found: Option<SatisfactionSurvey>, surveyId: string, eventOccurredAt: Date, now: Date, kind: 'bell'): SatisfactionSurvey | null;
export function surveyForProjection(
  found: Option<SatisfactionSurvey>,
  surveyId: string,
  eventOccurredAt: Date,
  now: Date,
  kind: SurveyProjectionKind,
): SatisfactionSurvey | null {
  if (found.isSome()) return found.unwrap();
  const stale = now.getTime() - eventOccurredAt.getTime() >= SATISFACTION_SURVEY_PROJECTION_GRACE_MS;
  if (!stale) throw new SatisfactionSurveySnapshotUnavailableError(surveyId);
  if (kind === 'bell') return null;
  throw new PermanentHandlerError('The satisfaction survey no longer exists for projection', 'SATISFACTION_SURVEY_NOT_FOUND');
}
