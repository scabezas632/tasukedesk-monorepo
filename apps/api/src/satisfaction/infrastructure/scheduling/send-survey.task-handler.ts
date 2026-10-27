import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { SendSatisfactionSurvey } from '../../application/send-satisfaction-survey.js';
import { SEND_SATISFACTION_SURVEY_TASK } from '../../application/send-survey-task.js';

export class SendSatisfactionSurveyTaskHandler implements ScheduledTaskHandler {
  readonly type = SEND_SATISFACTION_SURVEY_TASK;

  constructor(private readonly send: SendSatisfactionSurvey) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const { ticketId: rawId, resolutionCycle } = run.payload;
    const ticketId = typeof rawId === 'string' ? canonicalUuid(rawId) : undefined;
    if (Object.keys(run.payload).length !== 2 || ticketId === undefined || !Number.isInteger(resolutionCycle) || (resolutionCycle as number) < 1) {
      return Promise.reject(new PermanentHandlerError('A satisfaction send-survey task outside its contract', 'INVALID_PAYLOAD'));
    }
    return this.send.execute({ tenantId: run.tenantId, ticketId, resolutionCycle: resolutionCycle as number, attempt: run.attempt });
  }
}
