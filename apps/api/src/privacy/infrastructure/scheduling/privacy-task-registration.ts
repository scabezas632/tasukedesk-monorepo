import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { CLOCK } from '../../../shared/shared.tokens.js';
import { DeleteDataFile, PrepareDataFile } from '../../application/data-file-running.js';
import { RunErasure } from '../../application/erasure-running.js';
import { RemoveExternalCopy } from '../../application/external-copies-removing.js';
import { FreezeMissingTickets } from '../../application/freezing.js';
import { RemindOfRequest } from '../../application/request-reminders.js';
import { DeleteDataFileTaskHandler, PrepareDataFileTaskHandler } from './data-file.task-handlers.js';
import { ErasePersonTaskHandler } from './erase-person.task-handler.js';
import { FreezeMissingTicketsTaskHandler } from './freeze-missing-tickets.task-handler.js';
import { RemoveExternalCopyTaskHandler } from './remove-external-copy.task-handler.js';
import { RequestReminderTaskHandler } from './request-reminder.task-handler.js';

/** Registers the scheduled tasks of «Privacidad» before the runner starts. */
@Injectable()
export class PrivacyTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(RemindOfRequest) private readonly remind: RemindOfRequest,
    @Inject(RunErasure) private readonly erase: RunErasure,
    @Inject(PrepareDataFile) private readonly prepareFile: PrepareDataFile,
    @Inject(DeleteDataFile) private readonly deleteFile: DeleteDataFile,
    @Inject(FreezeMissingTickets) private readonly freezeMissing: FreezeMissingTickets,
    @Inject(RemoveExternalCopy) private readonly removeCopy: RemoveExternalCopy,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new RequestReminderTaskHandler(this.remind));
    this.tasks.register(new ErasePersonTaskHandler(this.erase));
    this.tasks.register(new PrepareDataFileTaskHandler(this.prepareFile));
    this.tasks.register(new DeleteDataFileTaskHandler(this.deleteFile));
    this.tasks.register(new FreezeMissingTicketsTaskHandler(this.freezeMissing, this.clock));
    this.tasks.register(new RemoveExternalCopyTaskHandler(this.removeCopy));
  }
}
