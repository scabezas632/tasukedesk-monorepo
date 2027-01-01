import { hostname } from 'node:os';
import { NOOP_METRICS } from '../application/metrics.js';
import type { Metrics } from '../application/metrics.js';
import { METRICS } from './metrics/metrics.tokens.js';
import { MongoOutboxGauges } from './messaging/outbox-gauges.js';
import { registerOutboxGauges } from './messaging/outbox.metrics.js';
import { Module } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { Clock } from '../kernel/clock.js';
import { CLOCK } from '../shared.tokens.js';
import { SharedModule } from '../shared.module.js';
import { EventDispatcherLifecycle } from './messaging/event-dispatcher.lifecycle.js';
import { EventHandlerRegistry } from './messaging/event-handler-registry.js';
import { DEFAULT_DISPATCHER_CONFIG, InProcessEventDispatcher, outboxLocationsOf } from './messaging/in-process-event-dispatcher.js';
import type { DispatcherConfig } from './messaging/in-process-event-dispatcher.js';
import {
  AGGREGATE_WRITER,
  DELIVERED_EVENTS,
  DISPATCHER_CONFIG,
  EVENT_DISPATCHER,
  EVENT_RECORDER,
  EVENT_HANDLER_REGISTRY,
  EVENT_SCHEMA_REGISTRY,
  INBOX,
  INBOX_MODEL,
  OUTBOX_GAUGES,
  OUTBOX_MODEL,
} from './messaging/messaging.tokens.js';
import { AggregateWriter } from './persistence/aggregate-writer.js';
import { EventSchemaRegistry } from './persistence/event-schema-registry.js';
import { InboxSchema } from './persistence/inbox.schema.js';
import type { InboxDoc } from './persistence/inbox.schema.js';
import { MongoInbox } from './persistence/mongo-inbox.js';
import { MongoExpiredRecords } from './persistence/mongo-expired-records.js';
import { MongoModule } from './persistence/mongo.module.js';
import type { MongoTransactionRunner } from './persistence/mongo-transaction-runner.js';
import { OutboxMapper } from './persistence/outbox.mapper.js';
import { deliveredBefore, OutboxSchema } from './persistence/outbox.schema.js';
import type { OutboxDoc } from './persistence/outbox.schema.js';
import { TENANT_MODELS, UNIT_OF_WORK } from './persistence/persistence.tokens.js';
import type { TenantModels } from './persistence/tenant-models.js';
import { TenantScopedCollection } from './persistence/tenant-scoped-collection.js';
import { TicketEventCounterSchema, TicketEventSequencer } from './persistence/ticket-event-sequencer.js';
import type { TicketEventCounterDoc } from './persistence/ticket-event-sequencer.js';
import { TENANT_CONTEXT } from './tenancy/tenancy.tokens.js';
import type { TenantContext } from './tenancy/tenant-context.js';
import { NestAppLogger } from './nest-app-logger.js';

/**
 * Outbox, inbox and the in-process dispatcher (ADR-0021). Contexts import this module to get the
 * `AGGREGATE_WRITER` (aggregate + events in one transaction), register the payload contract of their events in
 * `EVENT_SCHEMA_REGISTRY` and their handlers in `EVENT_HANDLER_REGISTRY` from their own `onModuleInit`.
 * Phase 2 swaps `EVENT_DISPATCHER` for the RabbitMQ relay; nothing else here changes.
 */
@Module({
  imports: [MongoModule, SharedModule],
  providers: [
    { provide: OUTBOX_MODEL, useFactory: (models: TenantModels) => models.model<OutboxDoc>('Outbox', OutboxSchema), inject: [TENANT_MODELS] },
    { provide: INBOX_MODEL, useFactory: (models: TenantModels) => models.model<InboxDoc>('Inbox', InboxSchema), inject: [TENANT_MODELS] },
    { provide: EVENT_SCHEMA_REGISTRY, useFactory: () => new EventSchemaRegistry() },
    { provide: EVENT_HANDLER_REGISTRY, useFactory: () => new EventHandlerRegistry() },
    {
      provide: AGGREGATE_WRITER,
      // D32: the events of a ticket's thread are numbered per ticket in the transaction that records them.
      useFactory: (tx: MongoTransactionRunner, outbox: Model<OutboxDoc>, schemas: EventSchemaRegistry, tenants: TenantContext, models: TenantModels) =>
        new AggregateWriter(
          tx,
          outbox,
          new OutboxMapper(schemas),
          tenants,
          new TicketEventSequencer(new TenantScopedCollection(models.model<TicketEventCounterDoc>('TicketEventCounter', TicketEventCounterSchema), tenants)),
        ),
      inject: [UNIT_OF_WORK, OUTBOX_MODEL, EVENT_SCHEMA_REGISTRY, TENANT_CONTEXT, TENANT_MODELS],
    },
    // The same writer, seen through the application port: events that changed no aggregate (`EventRecorder`).
    { provide: EVENT_RECORDER, useExisting: AGGREGATE_WRITER },
    {
      provide: INBOX,
      useFactory: (tx: MongoTransactionRunner, inbox: Model<InboxDoc>, clock: Clock) => new MongoInbox(tx, inbox, clock),
      inject: [UNIT_OF_WORK, INBOX_MODEL, CLOCK],
    },
    {
      provide: DELIVERED_EVENTS,
      useFactory: (model: Model<OutboxDoc>, tenants: TenantContext) => new MongoExpiredRecords(new TenantScopedCollection(model, tenants), deliveredBefore, { publishedAt: 1 }),
      inject: [OUTBOX_MODEL, TENANT_CONTEXT],
    },
    { provide: DISPATCHER_CONFIG, useValue: DEFAULT_DISPATCHER_CONFIG },
    {
      provide: EVENT_DISPATCHER,
      // The outbox of every tenant location (ADR-0030 §2): the loop claims from each one in turn.
      useFactory: (
        models: TenantModels,
        schemas: EventSchemaRegistry,
        handlers: EventHandlerRegistry,
        inbox: MongoInbox,
        tenants: TenantContext,
        clock: Clock,
        config: DispatcherConfig,
      ) =>
        new InProcessEventDispatcher(outboxLocationsOf(models), new OutboxMapper(schemas), handlers, inbox, tenants, clock, config, {
          workerId: `${hostname()}:${process.pid}`,
        }),
      inject: [TENANT_MODELS, EVENT_SCHEMA_REGISTRY, EVENT_HANDLER_REGISTRY, INBOX, TENANT_CONTEXT, CLOCK, DISPATCHER_CONFIG],
    },
    {
      provide: OUTBOX_GAUGES,
      // SP-14: what the dispatcher has not delivered yet, in every tenant location, read on a scrape (cached).
      useFactory: (models: TenantModels, clock: Clock, metrics: Metrics | undefined): MongoOutboxGauges => {
        const gauges = new MongoOutboxGauges(outboxLocationsOf(models), clock, new NestAppLogger('Metrics'));
        registerOutboxGauges(metrics ?? NOOP_METRICS, gauges, clock);
        return gauges;
      },
      inject: [TENANT_MODELS, CLOCK, { token: METRICS, optional: true }],
    },
    EventDispatcherLifecycle,
  ],
  exports: [AGGREGATE_WRITER, EVENT_RECORDER, EVENT_SCHEMA_REGISTRY, EVENT_HANDLER_REGISTRY, EVENT_DISPATCHER, INBOX, DELIVERED_EVENTS],
})
export class EventingModule {}
