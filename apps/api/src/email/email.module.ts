import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { emailEventSchemas } from '@tasuke/contracts';
import type { Connection, Model } from 'mongoose';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION, TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { MailboxAddressDirectory } from './application/ports/mailbox-address.directory.js';
import { GOOGLE_OAUTH_CLIENT, MAILBOX, MAILBOX_ADDRESS_DIRECTORY, SUPPORT_MAILBOX_MODEL, SUPPORT_MAILBOX_REPOSITORY } from './email.tokens.js';
import { GmailMailbox } from './infrastructure/gmail/gmail-mailbox.js';
import { GoogleOAuthClient } from './infrastructure/gmail/google-oauth.client.js';
import { gmailConfig } from './infrastructure/gmail.config.js';
import { mailboxAddressModelOf, MongoMailboxAddressDirectory } from './infrastructure/persistence/mongo-mailbox-address.directory.js';
import { MongoSupportMailboxRepository } from './infrastructure/persistence/mongo-support-mailbox.repository.js';
import { SupportMailboxSchema } from './infrastructure/persistence/support-mailbox.schema.js';
import type { SupportMailboxDoc } from './infrastructure/persistence/support-mailbox.schema.js';

/** Registers the payload contract of every e-mail event before the dispatcher starts (ADR-0021). */
@Injectable()
class EmailEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(emailEventSchemas)) this.schemas.register(type, schema);
  }
}

/**
 * The e-mail channel (ADR-0048): the support mailboxes of the organization, their addresses in the global directory, and the Gmail adapter of the `Mailbox`
 * port. The installation's OAuth client and Google's endpoints come from `GMAIL_*` (`gmail.config.ts`).
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, SecretSealingModule, ConfigModule.forFeature(gmailConfig)],
  providers: [
    EmailEventRegistration,
    { provide: SUPPORT_MAILBOX_MODEL, useFactory: (models: TenantModels) => models.model<SupportMailboxDoc>('SupportMailbox', SupportMailboxSchema), inject: [TENANT_MODELS] },
    {
      provide: MAILBOX_ADDRESS_DIRECTORY,
      useFactory: (directory: Connection, tenants: TenantContext) => new MongoMailboxAddressDirectory(mailboxAddressModelOf(directory), tenants),
      inject: [DIRECTORY_CONNECTION, TENANT_CONTEXT],
    },
    {
      provide: SUPPORT_MAILBOX_REPOSITORY,
      useFactory: (model: Model<SupportMailboxDoc>, writer: AggregateWriter, tenants: TenantContext, directory: MailboxAddressDirectory) =>
        new MongoSupportMailboxRepository(new TenantScopedCollection(model, tenants), writer, directory),
      inject: [SUPPORT_MAILBOX_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, MAILBOX_ADDRESS_DIRECTORY],
    },
    {
      provide: GOOGLE_OAUTH_CLIENT,
      useFactory: (config: ConfigType<typeof gmailConfig>) =>
        new GoogleOAuthClient({ clientId: config.oauth?.clientId ?? '', clientSecret: config.oauth?.clientSecret ?? '', authorizationUrl: config.endpoints.authorizationUrl, tokenUrl: config.endpoints.tokenUrl, revokeUrl: config.endpoints.revokeUrl }),
      inject: [gmailConfig.KEY],
    },
    {
      provide: MAILBOX,
      useFactory: (oauth: GoogleOAuthClient, sealer: SecretSealer, config: ConfigType<typeof gmailConfig>, clock: Clock) => new GmailMailbox({ oauth, sealer, gmailApiUrl: config.endpoints.gmailApiUrl, clock }),
      inject: [GOOGLE_OAUTH_CLIENT, SECRET_SEALER, gmailConfig.KEY, CLOCK],
    },
  ],
  exports: [SUPPORT_MAILBOX_REPOSITORY, MAILBOX_ADDRESS_DIRECTORY, MAILBOX],
})
export class EmailModule {}
