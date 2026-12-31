import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { REQUEST_REMINDER_TASK } from '../../../application/request-reminders.js';
import type { RemindOfRequest, RemindOfRequestCommand } from '../../../application/request-reminders.js';
import { RequestReminderTaskHandler } from '../request-reminder.task-handler.js';

const [TASK, REQUEST] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000b1'];

describe('RequestReminderTaskHandler (privacy.request-reminder, ADR-0191 §1)', () => {
  const asked: RemindOfRequestCommand[] = [];
  const handler = new RequestReminderTaskHandler({ execute: (command: RemindOfRequestCommand) => Promise.resolve(void asked.push(command)) } as RemindOfRequest);
  const run = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: TASK, type: REQUEST_REMINDER_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2027-04-02T12:00:00.000Z') });

  it('reminds of the day the task was planned for, in its organization, and completes', async () => {
    expect(await handler.handle(run({ requestId: REQUEST, dueOn: '2027-04-09', daysLeft: 7 }))).toEqual({ kind: 'COMPLETED' });
    expect(asked).toEqual([{ tenantId: TEST_TENANT_ID, taskId: TASK, requestId: REQUEST, dueOn: '2027-04-09' }]);
  });

  it.each([
    ['no request', { dueOn: '2027-04-09', daysLeft: 7 }],
    ['no day', { requestId: REQUEST, dueOn: 'soon', daysLeft: 7 }],
    ['days nobody plans', { requestId: REQUEST, dueOn: '2027-04-09', daysLeft: 5 }],
    ['something else', { requestId: REQUEST, dueOn: '2027-04-09', daysLeft: 7, email: 'x' }],
  ])('fails for good a payload with %s', async (_, payload) => {
    await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
