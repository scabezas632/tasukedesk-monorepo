import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { ForgetAffected } from '../../application/affected-customers.js';
import { RemindOfMaintenance } from '../../application/maintenance-reminders.js';
import { ForgetAffectedTaskHandler } from './forget-affected.task-handler.js';
import { MaintenanceReminderTaskHandler } from './maintenance-reminder.task-handler.js';

/** Registers the scheduled tasks of Shirase before the runner starts. */
@Injectable()
export class BulletinsTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(RemindOfMaintenance) private readonly remind: RemindOfMaintenance,
    @Inject(ForgetAffected) private readonly forget: ForgetAffected,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new MaintenanceReminderTaskHandler(this.remind));
    this.tasks.register(new ForgetAffectedTaskHandler(this.forget));
  }
}
