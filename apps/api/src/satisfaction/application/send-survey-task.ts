import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** ADR-0086 §1: one task per resolution cycle, deduped by ticket and cycle. */
export const SEND_SATISFACTION_SURVEY_TASK = 'satisfaction.send-survey';

export interface SendSatisfactionSurveyPayload {
  readonly ticketId: string;
  readonly resolutionCycle: number;
}

export const sendSurveyDedupeKey = (ticketId: string, resolutionCycle: number): string =>
  `${SEND_SATISFACTION_SURVEY_TASK}:${ticketId}:${resolutionCycle}`;

export const sendSurveyTaskOf = (payload: SendSatisfactionSurveyPayload, runAt: Date): ScheduleTask => ({
  type: SEND_SATISFACTION_SURVEY_TASK,
  payload: { ticketId: payload.ticketId, resolutionCycle: payload.resolutionCycle },
  runAt,
  dedupeKey: sendSurveyDedupeKey(payload.ticketId, payload.resolutionCycle),
});
