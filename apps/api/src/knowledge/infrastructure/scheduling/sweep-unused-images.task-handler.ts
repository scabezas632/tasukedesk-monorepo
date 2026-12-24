import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { SWEEP_UNUSED_IMAGES_TASK, SweepUnusedArticleImages } from '../../application/sweep-unused-article-images.js';

/** The scheduler's handler of `knowledge.sweep-unused-images` (ADR-0170 §1), in the tenant of the task. A payload is a task this code never schedules. */
export class SweepUnusedImagesTaskHandler implements ScheduledTaskHandler {
  readonly type = SWEEP_UNUSED_IMAGES_TASK;

  constructor(private readonly sweep: SweepUnusedArticleImages) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length !== 0) return Promise.reject(new PermanentHandlerError('An article image sweep task with a payload', 'INVALID_PAYLOAD'));
    return this.sweep.execute(run.tenantId);
  }
}

/** Registers the scheduled tasks of the academy before the runner starts. */
@Injectable()
export class KnowledgeTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(SweepUnusedArticleImages) private readonly sweep: SweepUnusedArticleImages,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new SweepUnusedImagesTaskHandler(this.sweep));
  }
}
