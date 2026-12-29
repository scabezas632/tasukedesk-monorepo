import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { WriteGeneratedCaptions } from '../../application/caption-generation.js';
import { SWEEP_UNUSED_FILES_TASKS } from '../../application/sweep-unused-article-files.js';
import type { SweepUnusedArticleFiles } from '../../application/sweep-unused-article-files.js';
import type { ArticleFileKind } from '../../domain/article-file.js';
import { ARTICLE_FILE_SWEEPS } from '../../knowledge.tokens.js';
import { WriteCaptionsTaskHandler } from './write-captions.task-handler.js';

/** The scheduler's handler of the sweep of one kind of file (ADR-0170 §1), in the tenant of the task. A payload is a task this code never schedules. */
export class SweepUnusedFilesTaskHandler implements ScheduledTaskHandler {
  readonly type: string;

  constructor(private readonly sweep: SweepUnusedArticleFiles) {
    this.type = SWEEP_UNUSED_FILES_TASKS[sweep.kind];
  }

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    if (Object.keys(run.payload).length !== 0) return Promise.reject(new PermanentHandlerError('An article file sweep task with a payload', 'INVALID_PAYLOAD'));
    return this.sweep.execute(run.tenantId);
  }
}

/** Registers the scheduled tasks of the academy before the runner starts. */
@Injectable()
export class KnowledgeTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(ARTICLE_FILE_SWEEPS) private readonly sweeps: Readonly<Record<ArticleFileKind, SweepUnusedArticleFiles>>,
    @Inject(WriteGeneratedCaptions) private readonly captions: WriteGeneratedCaptions,
  ) {}

  onModuleInit(): void {
    for (const sweep of Object.values(this.sweeps)) this.tasks.register(new SweepUnusedFilesTaskHandler(sweep));
    this.tasks.register(new WriteCaptionsTaskHandler(this.captions));
  }
}
