/** The survey aggregate is not readable yet (projection ordering); the outbox consumer should retry. */
export class SatisfactionSurveySnapshotUnavailableError extends Error {
  readonly code = 'SATISFACTION_SURVEY_SNAPSHOT_UNAVAILABLE';

  constructor(readonly surveyId: string) {
    super('The satisfaction survey is not available for projection yet');
  }
}
