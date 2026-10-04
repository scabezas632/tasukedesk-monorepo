import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { Connection, Model } from 'mongoose';
import { Schema } from 'mongoose';
import { z } from 'zod';
import type { EventHandler } from '../../../src/shared/application/event-handler.js';
import type { UnitOfWork } from '../../../src/shared/application/unit-of-work.js';
import { EventingModule } from '../../../src/shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../../../src/shared/infrastructure/messaging/event-handler-registry.js';
import { AGGREGATE_WRITER, EVENT_HANDLER_REGISTRY, EVENT_SCHEMA_REGISTRY } from '../../../src/shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../../../src/shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../../../src/shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../../../src/shared/infrastructure/persistence/mongo.module.js';
import { MONGO_CONNECTION, UNIT_OF_WORK } from '../../../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../../../src/shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../../../src/shared/shared.tokens.js';
import { SharedModule } from '../../../src/shared/shared.module.js';
import { MongoSampleRepository, SampleSchema } from './mongo-sample.repository.js';
import type { SampleDoc } from './mongo-sample.repository.js';
import { SAMPLE_CREATED, SAMPLE_RENAMED } from './sample.js';
import { CreateSamples, RenameSample } from './sample.use-cases.js';

export const SAMPLE_REPOSITORY = Symbol('SampleRepository');
export const COUNTER_MODEL = Symbol('CounterModel');

export interface CounterDoc {
  _id: string;
  n: number;
}

/**
 * A handler whose effect is NOT idempotent by itself ($inc): it is only correct because the inbox runs it
 * once per event. That is what the duplicate-delivery tests prove.
 */
export class SampleCounterHandler implements EventHandler {
  readonly consumer = 'sample-counter';
  readonly eventTypes = [SAMPLE_CREATED] as const;

  constructor(private readonly counters: Model<CounterDoc>) {}

  async handle(): Promise<void> {
    await this.counters.updateOne({ _id: 'created' }, { $inc: { n: 1 } }, { upsert: true });
  }
}

@Injectable()
class SampleRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry,
    @Inject(EVENT_HANDLER_REGISTRY) private readonly handlers: EventHandlerRegistry,
    @Inject(COUNTER_MODEL) private readonly counters: Model<CounterDoc>,
  ) {}

  onModuleInit(): void {
    this.schemas.register(SAMPLE_CREATED, z.strictObject({ sampleId: z.string(), label: z.string() }));
    this.schemas.register(SAMPLE_RENAMED, z.strictObject({ sampleId: z.string(), from: z.string(), to: z.string() }));
    this.handlers.register(new SampleCounterHandler(this.counters));
  }
}

/** Test-only context wired exactly like a real one: a module that takes the shared eventing pieces. */
@Module({
  imports: [MongoModule, EventingModule, SharedModule],
  providers: [
    { provide: COUNTER_MODEL, useFactory: (c: Connection) => c.model<CounterDoc>('Counter', new Schema<CounterDoc>({ _id: String, n: Number }, { collection: 'counters', versionKey: false })), inject: [MONGO_CONNECTION] },
    {
      provide: SAMPLE_REPOSITORY,
      useFactory: (c: Connection, writer: AggregateWriter) => new MongoSampleRepository(c.model<SampleDoc>('Sample', SampleSchema), writer),
      inject: [MONGO_CONNECTION, AGGREGATE_WRITER],
    },
    {
      provide: CreateSamples,
      useFactory: (repo: MongoSampleRepository, uow: UnitOfWork, contexts: DomainContextFactory) => new CreateSamples(repo, uow, contexts),
      inject: [SAMPLE_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RenameSample,
      useFactory: (repo: MongoSampleRepository, contexts: DomainContextFactory) => new RenameSample(repo, contexts),
      inject: [SAMPLE_REPOSITORY, DOMAIN_CONTEXT_FACTORY],
    },
    SampleRegistration,
  ],
  exports: [CreateSamples, RenameSample, SAMPLE_REPOSITORY, COUNTER_MODEL],
})
export class SampleTestModule {}
