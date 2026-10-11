import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { mongoConfig } from '../../../../config/mongo.config.js';
import { TaskOutcome } from '../../../application/scheduled-task-handler.js';
import { MongoConnectionLifecycle } from '../../persistence/mongo-connection.lifecycle.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../../persistence/persistence.tokens.js';
import { schedulerConfig } from '../scheduler.config.js';
import { SchedulerLifecycle } from '../scheduler.lifecycle.js';
import { ScheduledTaskHandlerRegistry, TaskRegistrySealedError } from '../scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULED_TASK_RUNNER } from '../scheduling.tokens.js';

const TRACE = Symbol('trace');

/** What a context module does: register its task handler from `onModuleInit`. */
@Injectable()
class ContextRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly registry: ScheduledTaskHandlerRegistry,
    @Inject(TRACE) private readonly trace: string[],
  ) {}
  onModuleInit(): void {
    this.registry.register({ type: 'test.ping', handle: () => Promise.resolve(TaskOutcome.completed()) });
    this.trace.push('handler registered');
  }
}

/** The real lifecycle of the scheduler and of the Mongo connection over fakes that record what they are asked (see lifecycle-order.spec). */
async function boot(enabled: boolean) {
  const trace: string[] = [];
  const registry = new ScheduledTaskHandlerRegistry();
  const runner = {
    start: () => {
      registry.seal(); // what the real runner does
      trace.push('runner started');
    },
    stop: () => Promise.resolve(void trace.push('runner stopped')),
  };
  const connection = { models: {}, openUri: () => Promise.resolve(void trace.push('connection opened')), close: () => Promise.resolve(void trace.push('connection closed')) };
  const moduleRef = await Test.createTestingModule({
    providers: [
      SchedulerLifecycle,
      ContextRegistration,
      MongoConnectionLifecycle,
      { provide: TRACE, useValue: trace },
      { provide: SCHEDULED_TASK_HANDLER_REGISTRY, useValue: registry },
      { provide: SCHEDULED_TASK_RUNNER, useValue: runner },
      { provide: schedulerConfig.KEY, useValue: { enabled, pollIntervalMs: 2000, concurrency: 4 } },
      { provide: MONGO_CONNECTION, useValue: connection },
      { provide: DIRECTORY_CONNECTION, useValue: { models: {} } },
      { provide: mongoConfig.KEY, useValue: { uri: 'mongodb://127.0.0.1:1/x', serverSelectionTimeoutMs: 1 } },
    ],
  }).compile();
  return { app: moduleRef.createNestApplication({ logger: false }), trace, registry };
}

describe('scheduler lifecycle', () => {
  it('starts the runner once the connection is open and every handler is registered, and stops it before the connection closes', async () => {
    const { app, trace } = await boot(true);
    await app.init();
    expect(trace.indexOf('runner started')).toBe(2);
    expect(trace.slice(0, 2).sort()).toEqual(['connection opened', 'handler registered']);

    trace.length = 0;
    await app.close();
    expect(trace).toEqual(['runner stopped', 'connection closed']);
  });

  it('never starts the runner where SCHEDULER_ENABLED=false, yet refuses a late handler the same way', async () => {
    const { app, trace, registry } = await boot(false);
    await app.init();

    expect(trace).not.toContain('runner started');
    expect(() => registry.register({ type: 'test.late', handle: () => Promise.resolve(TaskOutcome.completed()) })).toThrow(TaskRegistrySealedError);
    await app.close();
    expect(trace).not.toContain('runner stopped');
  });
});
