import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { CLOCK } from '../../../shared/shared.tokens.js';
import { ApplyRetention } from '../../application/retention-applying.js';
import { ApplyRetentionTaskHandler } from './apply-retention.task-handler.js';

/** Registers the daily task of the periods before the runner starts. */
@Injectable()
export class RetentionTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(ApplyRetention) private readonly apply: ApplyRetention,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new ApplyRetentionTaskHandler(this.apply, this.clock, new NestAppLogger(ApplyRetention.name)));
  }
}
