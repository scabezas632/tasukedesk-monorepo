import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { CANNED_RESPONSE_HISTORY } from '../canned-responses/canned-responses.tokens.js';
import { EXPIRED_AUDIT_ENTRIES } from '../privacy/privacy.tokens.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoExpiredRecords } from '../shared/infrastructure/persistence/mongo-expired-records.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { AuditProjectionHandler } from './application/audit-projection.handler.js';
import type { AuditEntryAppender } from './application/ports/audit-entry-appender.js';
import { AUDIT_ENTRY_APPENDER, AUDIT_ENTRY_MODEL, AUDIT_ENTRY_REPOSITORY } from './audit.tokens.js';
import { AuditCannedResponseHistory } from './infrastructure/canned-response-history.js';
import { AuditEntrySchema, occurredBefore } from './infrastructure/persistence/audit-entry.schema.js';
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

/** Audit context (ADR-0021): append-only projection of outbox events. No HTTP endpoints of its own: a quick reply's history reads it through a port (ADR-0080 §10). */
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
    // ADR-0080 §10: the history of a quick reply is a read of its audit entries.
    {
      provide: CANNED_RESPONSE_HISTORY,
      useFactory: (model: Model<AuditEntryDoc>, tenants: TenantContext) => new AuditCannedResponseHistory(new TenantScopedCollection(model, tenants)),
      inject: [AUDIT_ENTRY_MODEL, TENANT_CONTEXT],
    },
    // ADR-0191 §6: what the daily task of the periods deletes of the trail.
    {
      provide: EXPIRED_AUDIT_ENTRIES,
      useFactory: (model: Model<AuditEntryDoc>, tenants: TenantContext) => new MongoExpiredRecords(new TenantScopedCollection(model, tenants), occurredBefore, { occurredAt: 1 }),
      inject: [AUDIT_ENTRY_MODEL, TENANT_CONTEXT],
    },
    AuditProjectionRegistration,
  ],
  exports: [AUDIT_ENTRY_REPOSITORY, CANNED_RESPONSE_HISTORY, EXPIRED_AUDIT_ENTRIES],
})
export class AuditModule {}
