import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { RemindOfRequest } from '../../application/request-reminders.js';
import { RequestReminderTaskHandler } from './request-reminder.task-handler.js';

/** Registers the scheduled tasks of «Privacidad» before the runner starts. */
@Injectable()
export class PrivacyTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(RemindOfRequest) private readonly remind: RemindOfRequest,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new RequestReminderTaskHandler(this.remind));
  }
}
