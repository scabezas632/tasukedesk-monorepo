import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { AnnounceDraft } from '../../application/announce-draft.js';
import { ProcessMonitoringSignal } from '../../application/process-monitoring-signal.js';
import { DiscardRecoveredDraft } from '../../application/recovered-drafts.js';
import { AnnounceDraftTaskHandler } from './announce-draft.task-handler.js';
import { DiscardRecoveredDraftTaskHandler } from './discard-recovered-draft.task-handler.js';
import { ProcessMonitoringSignalTaskHandler } from './process-monitoring-signal.task-handler.js';

/** Registers the scheduled tasks of the monitoring before the runner starts. */
@Injectable()
export class MonitoringTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(ProcessMonitoringSignal) private readonly processSignal: ProcessMonitoringSignal,
    @Inject(AnnounceDraft) private readonly announce: AnnounceDraft,
    @Inject(DiscardRecoveredDraft) private readonly discard: DiscardRecoveredDraft,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new ProcessMonitoringSignalTaskHandler(this.processSignal));
    this.tasks.register(new AnnounceDraftTaskHandler(this.announce));
    this.tasks.register(new DiscardRecoveredDraftTaskHandler(this.discard));
  }
}
