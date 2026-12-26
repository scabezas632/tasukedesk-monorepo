import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { MAINTENANCE_REMINDER_TASK } from '../../../application/maintenance-reminders.js';
import type { RemindOfMaintenance, RemindOfMaintenanceCommand } from '../../../application/maintenance-reminders.js';
import { MaintenanceReminderTaskHandler } from '../maintenance-reminder.task-handler.js';

const [TASK, BULLETIN] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000b1'];
const AT = '2026-12-04T22:00:00.000Z';

describe('MaintenanceReminderTaskHandler (bulletins.maintenance-reminder, ADR-0173 §2)', () => {
  const asked: RemindOfMaintenanceCommand[] = [];
  const handler = new MaintenanceReminderTaskHandler({ execute: (command: RemindOfMaintenanceCommand) => Promise.resolve(void asked.push(command)) } as RemindOfMaintenance);
  // A task that failed before runs later than its hour: the hour is the one of the payload.
  const run = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: TASK, type: MAINTENANCE_REMINDER_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 2, runAt: new Date('2026-12-04T22:05:00.000Z') });

  it('reminds of the hour of the task, in its organization, and completes', async () => {
    expect(await handler.handle(run({ bulletinId: BULLETIN, moment: 'START', at: AT }))).toEqual({ kind: 'COMPLETED' });
    expect(asked).toEqual([{ tenantId: TEST_TENANT_ID, taskId: TASK, bulletinId: BULLETIN, moment: 'START', at: new Date(AT) }]);
  });

  it.each([
    ['no bulletin', { moment: 'START', at: AT }],
    ['an unknown moment', { bulletinId: BULLETIN, moment: 'MIDDLE', at: AT }],
    ['no hour', { bulletinId: BULLETIN, moment: 'END', at: 'later' }],
    ['something else', { bulletinId: BULLETIN, moment: 'END', at: AT, title: 'x' }],
  ])('fails for good a payload with %s', async (_, payload) => {
    await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
