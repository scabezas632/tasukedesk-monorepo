import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { mongoConfig } from '../../../config/mongo.config.js';
import { EventDispatcherLifecycle } from '../messaging/event-dispatcher.lifecycle.js';
import { EventHandlerRegistry } from '../messaging/event-handler-registry.js';
import { EVENT_DISPATCHER, EVENT_HANDLER_REGISTRY } from '../messaging/messaging.tokens.js';
import { CommitNotifier } from '../persistence/commit-notifier.js';
import { MongoConnectionLifecycle } from '../persistence/mongo-connection.lifecycle.js';
import { COMMIT_NOTIFIER, DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../persistence/persistence.tokens.js';

const TRACE = Symbol('trace');

/** What a context module does: register its handler from `onModuleInit` (see AuditModule). */
@Injectable()
class ContextRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(TRACE) private readonly trace: string[],
  ) {}
  onModuleInit(): void {
    this.registry.register({ consumer: 'context', eventTypes: '*', handle: () => Promise.resolve() });
    this.trace.push('handler registered');
  }
}

/**
 * The real lifecycle classes of the Mongo and eventing modules over fakes that record what they are asked to do.
 * Nest runs every `onModuleInit` before any `onApplicationBootstrap`, and every `beforeApplicationShutdown`
 * before any `onApplicationShutdown`: these tests pin that the wiring relies on those phases correctly.
 */
async function boot(declaration: 'dispatcher first' | 'connection first') {
  const trace: string[] = [];
  const connection = {
    models: {},
    openUri: () => Promise.resolve(void trace.push('connection opened')),
    close: () => Promise.resolve(void trace.push('connection closed')),
  };
  const registry = new EventHandlerRegistry();
  const dispatcher = {
    start: () => {
      registry.seal(); // what the real dispatcher does
      trace.push('dispatcher started');
    },
    stop: () => Promise.resolve(void trace.push('dispatcher stopped')),
    nudge: () => undefined,
  };
  const moduleRef = await Test.createTestingModule({
    providers: [
      // Declaration order is varied on purpose: only the Nest phases, never the order of providers, may decide.
      ...(declaration === 'dispatcher first'
        ? [EventDispatcherLifecycle, ContextRegistration, MongoConnectionLifecycle]
        : [MongoConnectionLifecycle, ContextRegistration, EventDispatcherLifecycle]),
      { provide: TRACE, useValue: trace },
      { provide: MONGO_CONNECTION, useValue: connection },
      { provide: DIRECTORY_CONNECTION, useValue: { models: {} } },
      { provide: mongoConfig.KEY, useValue: { uri: 'mongodb://127.0.0.1:1/x', serverSelectionTimeoutMs: 1 } },
      { provide: EVENT_HANDLER_REGISTRY, useValue: registry },
      { provide: EVENT_DISPATCHER, useValue: dispatcher },
      { provide: COMMIT_NOTIFIER, useValue: new CommitNotifier() },
    ],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  return { app, trace, registry };
}

describe('startup and shutdown order', () => {
  it('opens the connection and registers handlers before the dispatcher starts', async () => {
    const { app, trace } = await boot('dispatcher first');
    await app.init();
    expect(trace.indexOf('dispatcher started')).toBe(2); // after both
    expect(trace.slice(0, 2).sort()).toEqual(['connection opened', 'handler registered']);
    await app.close();
  });

  it('stops the dispatcher before the connection closes', async () => {
    const { app, trace } = await boot('connection first');
    await app.init();
    trace.length = 0;
    await app.close();
    expect(trace).toEqual(['dispatcher stopped', 'connection closed']);
  });

  it('refuses a handler registered after the dispatcher started instead of silently missing events', async () => {
    const { app, registry } = await boot('dispatcher first');
    await app.init();
    expect(() => registry.register({ consumer: 'late', eventTypes: '*', handle: () => Promise.resolve() })).toThrow(/too late/);
    await app.close();
  });
});
