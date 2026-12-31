import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { attachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { erasureRegisterOver } from './infrastructure/persistence/erasure-register.factory.js';
import { ERASURE_REGISTER } from './privacy.tokens.js';

/** ADR-0191 §8: what was erased. A module of its own, without the use cases of privacy, so that the tickets, the mail and the import ask it without a cycle. */
@Module({
  imports: [MongoModule, ConfigModule.forFeature(attachmentsConfig)],
  providers: [
    {
      provide: ERASURE_REGISTER,
      useFactory: (config: ConfigType<typeof attachmentsConfig>, models: TenantModels, tenants: TenantContext) => erasureRegisterOver(config, models, tenants),
      inject: [attachmentsConfig.KEY, TENANT_MODELS, TENANT_CONTEXT],
    },
  ],
  exports: [ERASURE_REGISTER],
})
export class ErasureRegisterModule {}
