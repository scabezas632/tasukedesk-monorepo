import { Module } from '@nestjs/common';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ConfigureAttachmentRetention, GetAttachmentRetention, OrganizationAttachmentRetention } from './application/attachment-retention.js';
import type { RetentionSettings } from './application/ports/retention-settings.js';
import { MongoRetentionSettings, RetentionSettingSchema } from './infrastructure/persistence/mongo-retention-settings.js';
import type { RetentionSettingDoc } from './infrastructure/persistence/mongo-retention-settings.js';
import { RETENTION_SETTINGS } from './installation.tokens.js';

/**
 * ADR-0072 §5: the organization's retention settings, owned by the installation context. A module of its own, importing no other context, so that ticketing
 * reads the policy through `OrganizationAttachmentRetention` while the installation pages import ticketing for the preview, without a cycle. The payload
 * contract of its event is registered with the other installation events (`IntegrationSettingsModule`).
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule],
  providers: [
    {
      provide: RETENTION_SETTINGS,
      useFactory: (models: TenantModels, tenants: TenantContext): RetentionSettings =>
        new MongoRetentionSettings(new TenantScopedCollection(models.model<RetentionSettingDoc>('RetentionSetting', RetentionSettingSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    { provide: GetAttachmentRetention, useFactory: (settings: RetentionSettings) => new GetAttachmentRetention(settings), inject: [RETENTION_SETTINGS] },
    {
      provide: ConfigureAttachmentRetention,
      useFactory: (settings: RetentionSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigureAttachmentRetention(settings, events, uow, contexts),
      inject: [RETENTION_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: OrganizationAttachmentRetention, useFactory: (settings: RetentionSettings) => new OrganizationAttachmentRetention(settings), inject: [RETENTION_SETTINGS] },
  ],
  exports: [GetAttachmentRetention, ConfigureAttachmentRetention, OrganizationAttachmentRetention],
})
export class RetentionSettingsModule {}
