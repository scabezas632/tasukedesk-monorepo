import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { AuditProjectionHandler } from './application/audit-projection.handler.js';
import type { AuditEntryAppender } from './application/ports/audit-entry-appender.js';
import { AUDIT_ENTRY_APPENDER, AUDIT_ENTRY_MODEL, AUDIT_ENTRY_REPOSITORY } from './audit.tokens.js';
import { AuditEntrySchema } from './infrastructure/persistence/audit-entry.schema.js';
import type { AuditEntryDoc } from './infrastructure/persistence/audit-entry.schema.js';
import { MongoAuditEntryRepository } from './infrastructure/persistence/mongo-audit-entry.repository.js';

/** Registers the audit projection as a local event handler before the dispatcher starts. */
@Injectable()
class AuditProjectionRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(AUDIT_ENTRY_APPENDER) private readonly appender: AuditEntryAppender,
  ) {}

  onModuleInit(): void {
    this.registry.register(new AuditProjectionHandler(this.appender));
  }
}

/** Audit context (ADR-0021): append-only projection of outbox events. No HTTP endpoints yet. */
@Module({
  imports: [MongoModule, EventingModule],
  providers: [
    {
      provide: AUDIT_ENTRY_MODEL,
      useFactory: (models: TenantModels) => models.model<AuditEntryDoc>('AuditEntry', AuditEntrySchema),
      inject: [TENANT_MODELS],
    },
    {
      provide: AUDIT_ENTRY_REPOSITORY,
      useFactory: (model: Model<AuditEntryDoc>) => new MongoAuditEntryRepository(model),
      inject: [AUDIT_ENTRY_MODEL],
    },
    { provide: AUDIT_ENTRY_APPENDER, useExisting: AUDIT_ENTRY_REPOSITORY },
    AuditProjectionRegistration,
  ],
  exports: [AUDIT_ENTRY_REPOSITORY],
})
export class AuditModule {}
