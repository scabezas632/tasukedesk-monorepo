import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { ProcessMonitoringSignal } from '../../application/process-monitoring-signal.js';
import { ProcessMonitoringSignalTaskHandler } from './process-monitoring-signal.task-handler.js';

/** Registers the scheduled tasks of the monitoring before the runner starts. */
@Injectable()
export class MonitoringTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(ProcessMonitoringSignal) private readonly processSignal: ProcessMonitoringSignal,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new ProcessMonitoringSignalTaskHandler(this.processSignal));
  }
}
