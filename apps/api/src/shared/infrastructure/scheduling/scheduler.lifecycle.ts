import { Inject, Injectable } from '@nestjs/common';
import type { BeforeApplicationShutdown, OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { schedulerConfig } from './scheduler.config.js';
import type { ScheduledTaskHandlerRegistry } from './scheduled-task-handler-registry.js';
import type { ScheduledTaskRunner } from './scheduled-task-runner.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULED_TASK_RUNNER } from './scheduling.tokens.js';

/**
 * Starts the runner after every module initialised (every context registered its handlers, Mongo is connected) and stops it before connections close, where
 * `SCHEDULER_ENABLED` lets this process run tasks (ADR-0031: the light profile runs them inside the API). Where it does not, the registry is sealed all the
 * same, so a late registration fails the boot in every role.
 */
@Injectable()
export class SchedulerLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private started = false;

  constructor(
    @Inject(SCHEDULED_TASK_RUNNER) private readonly runner: Pick<ScheduledTaskRunner, 'start' | 'stop'>,
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly registry: ScheduledTaskHandlerRegistry,
    @Inject(schedulerConfig.KEY) private readonly config: ConfigType<typeof schedulerConfig>,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.enabled) {
      this.registry.seal();
      return;
    }
    this.runner.start();
    this.started = true;
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.started) await this.runner.stop();
  }
}
