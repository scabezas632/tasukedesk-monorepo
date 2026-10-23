import { hostname } from 'node:os';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Model } from 'mongoose';
import { NOOP_METRICS } from '../../application/metrics.js';
import type { Metrics } from '../../application/metrics.js';
import type { Clock } from '../../kernel/clock.js';
import type { IdGenerator } from '../../kernel/id-generator.js';
import { CLOCK, ID_GENERATOR } from '../../shared.tokens.js';
import { SharedModule } from '../../shared.module.js';
import { MongoModule } from '../persistence/mongo.module.js';
import { TENANT_MODELS } from '../persistence/persistence.tokens.js';
import type { TenantModels } from '../persistence/tenant-models.js';
import { TenantScopedCollection } from '../persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../tenancy/tenancy.tokens.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { METRICS } from '../metrics/metrics.tokens.js';
import { MongoScheduler } from './mongo-scheduler.js';
import { ScheduledTaskSchema } from './scheduled-task.schema.js';
import type { ScheduledTaskDoc } from './scheduled-task.schema.js';
import { ScheduledTaskHandlerRegistry } from './scheduled-task-handler-registry.js';
import { DEFAULT_RUNNER_CONFIG, ScheduledTaskRunner, taskLocationsOf } from './scheduled-task-runner.js';
import type { SchedulerRunnerConfig } from './scheduled-task-runner.js';
import { schedulerConfig } from './scheduler.config.js';
import { MongoSchedulerGauges } from './scheduler-gauges.js';
import { registerSchedulerGauges } from './scheduler.metrics.js';
import { NestAppLogger } from '../nest-app-logger.js';
import { SchedulerLifecycle } from './scheduler.lifecycle.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULED_TASK_LOOKUP, SCHEDULED_TASK_MODEL, SCHEDULED_TASK_RUNNER, SCHEDULER, SCHEDULER_GAUGES, SCHEDULER_RUNNER_CONFIG } from './scheduling.tokens.js';

/**
 * The scheduler (ADR-0006): `scheduled_tasks` in every tenant location, the `Scheduler` port and the runner. A context imports this module to get `SCHEDULER`
 * and registers the handler of each of its task types in `SCHEDULED_TASK_HANDLER_REGISTRY` from its own `onModuleInit`. The runner starts with the app
 * where `SCHEDULER_ENABLED` allows it (the light profile runs it inside the API, ADR-0031).
 */
@Module({
  imports: [MongoModule, SharedModule, ConfigModule.forFeature(schedulerConfig)],
  providers: [
    { provide: SCHEDULED_TASK_MODEL, useFactory: (models: TenantModels) => models.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema), inject: [TENANT_MODELS] },
    {
      provide: SCHEDULER,
      useFactory: (tasks: Model<ScheduledTaskDoc>, tenants: TenantContext, clock: Clock, ids: IdGenerator) => new MongoScheduler(new TenantScopedCollection(tasks, tenants), clock, ids),
      inject: [SCHEDULED_TASK_MODEL, TENANT_CONTEXT, CLOCK, ID_GENERATOR],
    },
    { provide: SCHEDULED_TASK_LOOKUP, useExisting: SCHEDULER },
    { provide: SCHEDULED_TASK_HANDLER_REGISTRY, useFactory: () => new ScheduledTaskHandlerRegistry() },
    {
      provide: SCHEDULER_RUNNER_CONFIG,
      useFactory: (config: ConfigType<typeof schedulerConfig>): SchedulerRunnerConfig => ({ ...DEFAULT_RUNNER_CONFIG, pollIntervalMs: config.pollIntervalMs, concurrency: config.concurrency }),
      inject: [schedulerConfig.KEY],
    },
    {
      provide: SCHEDULED_TASK_RUNNER,
      // The tasks of every tenant location (ADR-0030 §2): the runner claims from each one in turn.
      useFactory: (models: TenantModels, registry: ScheduledTaskHandlerRegistry, tenants: TenantContext, clock: Clock, config: SchedulerRunnerConfig, metrics: Metrics | undefined) =>
        new ScheduledTaskRunner(taskLocationsOf(models), registry, tenants, clock, config, { workerId: `${hostname()}:${process.pid}` }, metrics ?? NOOP_METRICS),
      inject: [TENANT_MODELS, SCHEDULED_TASK_HANDLER_REGISTRY, TENANT_CONTEXT, CLOCK, SCHEDULER_RUNNER_CONFIG, { token: METRICS, optional: true }],
    },
    {
      provide: SCHEDULER_GAUGES,
      // SP-14: the backlog of every tenant location, read on a scrape (cached), in every process that serves metrics, whether it runs tasks or not.
      useFactory: (models: TenantModels, clock: Clock, metrics: Metrics | undefined): MongoSchedulerGauges => {
        const gauges = new MongoSchedulerGauges(taskLocationsOf(models), clock, new NestAppLogger('Metrics'));
        registerSchedulerGauges(metrics ?? NOOP_METRICS, gauges, clock);
        return gauges;
      },
      inject: [TENANT_MODELS, CLOCK, { token: METRICS, optional: true }],
    },
    SchedulerLifecycle,
  ],
  exports: [SCHEDULER, SCHEDULED_TASK_LOOKUP, SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULED_TASK_RUNNER],
})
export class SchedulingModule {}
