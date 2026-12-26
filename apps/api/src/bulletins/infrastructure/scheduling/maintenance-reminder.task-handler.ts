import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { MAINTENANCE_REMINDER_TASK, RemindOfMaintenance } from '../../application/maintenance-reminders.js';

/** The scheduler's handler of an hour of a maintenance (ADR-0173 §2). A payload of any other shape is a task this code never schedules: it fails for good, and is never echoed. */
export class MaintenanceReminderTaskHandler implements ScheduledTaskHandler {
  readonly type = MAINTENANCE_REMINDER_TASK;

  constructor(private readonly remind: RemindOfMaintenance) {}

  async handle({ id, tenantId, payload }: ScheduledTaskRun): Promise<TaskOutcome> {
    const bulletinId = typeof payload['bulletinId'] === 'string' ? canonicalUuid(payload['bulletinId']) : undefined;
    const { moment } = payload;
    const at = new Date(typeof payload['at'] === 'string' ? payload['at'] : NaN);
    if (Object.keys(payload).length !== 3 || bulletinId === undefined || (moment !== 'START' && moment !== 'END') || Number.isNaN(at.getTime())) {
      throw new PermanentHandlerError('A maintenance reminder task without a bulletin, a moment and its hour', 'INVALID_PAYLOAD');
    }
    await this.remind.execute({ tenantId, taskId: id, bulletinId, moment, at });
    return TaskOutcome.completed();
  }
}

/** Registers the scheduled task of Shirase before the runner starts. */
@Injectable()
export class BulletinsTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(RemindOfMaintenance) private readonly remind: RemindOfMaintenance,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new MaintenanceReminderTaskHandler(this.remind));
  }
}
