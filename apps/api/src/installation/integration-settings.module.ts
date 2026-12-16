import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { installationEventSchemas } from '@tasuke/contracts';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { EVENT_RECORDER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ConfigureIntegrationContent, GetIntegrationContent, IntegrationContentSwitch } from './application/integration-content.js';
import { ConfigureMcpClients, GetMcpClients, McpClientSwitch } from './application/mcp-clients.js';
import { ConfigureMcpActionsDelegation, GetMcpActionsDelegation, McpActionsDelegationSwitch } from './application/mcp-actions-delegation.js';
import { ConfigureMcpActionLimit, GetMcpActionLimit, McpActionLimitSetting } from './application/mcp-action-limit.js';
import { ConfigureMcpReplyLimit, GetMcpReplyLimit, McpReplyLimitSetting } from './application/mcp-reply-limit.js';
import { ConfigureMcpContentDelegation, GetMcpContentDelegation, McpContentDelegationSwitch } from './application/mcp-content-delegation.js';
import { ConfigurePersonalAccessTokensSetting, GetPersonalAccessTokensSetting, PersonalAccessTokensSwitch } from './application/personal-access-tokens-setting.js';
import type { IntegrationSettings, McpActionLimitSettings } from './application/ports/integration-settings.js';
import { ChangeSlackDirectMessages, GetSlackDirectMessages, SlackDirectMessagesSwitch } from './application/slack-direct-messages-setting.js';
import { IntegrationSettingSchema, MongoIntegrationSettings } from './infrastructure/persistence/mongo-integration-settings.js';
import type { IntegrationSettingDoc } from './infrastructure/persistence/mongo-integration-settings.js';
import type { SlackConnection } from './application/ports/slack-connection.js';
import { INTEGRATION_SETTINGS, SLACK_CONNECTION } from './installation.tokens.js';
import { SlackAppModule } from '../slack/slack-app.module.js';

/** Registers the payload contract of every installation event before the dispatcher starts (ADR-0021). */
@Injectable()
class InstallationEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(installationEventSchemas)) this.schemas.register(type, schema);
  }
}

/**
 * ADR-0070 §8, ADR-0103 §6, ADR-0104 §7, ADR-0131 §4: the organization's integration settings (the message content, the MCP clients, the MCP content delegation, the MCP actions delegation, the MCP reply limit, the MCP action limit, the personal access tokens switch), owned by the installation context. A module of its own so that an integration (Slack) reads the
 * switch through `IntegrationContentSwitch` without importing the installation pages and what they need.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, SlackAppModule],
  providers: [
    InstallationEventRegistration,
    {
      provide: INTEGRATION_SETTINGS,
      useFactory: (models: TenantModels, tenants: TenantContext): IntegrationSettings & McpActionLimitSettings =>
        new MongoIntegrationSettings(new TenantScopedCollection(models.model<IntegrationSettingDoc>('IntegrationSetting', IntegrationSettingSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    { provide: GetIntegrationContent, useFactory: (settings: IntegrationSettings) => new GetIntegrationContent(settings), inject: [INTEGRATION_SETTINGS] },
    {
      provide: ConfigureIntegrationContent,
      useFactory: (settings: IntegrationSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigureIntegrationContent(settings, events, uow, contexts),
      inject: [INTEGRATION_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: IntegrationContentSwitch, useFactory: (settings: IntegrationSettings) => new IntegrationContentSwitch(settings), inject: [INTEGRATION_SETTINGS] },
    { provide: McpClientSwitch, useFactory: (settings: IntegrationSettings) => new McpClientSwitch(settings), inject: [INTEGRATION_SETTINGS] },
    { provide: GetMcpClients, useFactory: (settings: IntegrationSettings, slack: SlackConnection) => new GetMcpClients(settings, slack), inject: [INTEGRATION_SETTINGS, SLACK_CONNECTION] },
    {
      provide: ConfigureMcpClients,
      useFactory: (settings: IntegrationSettings, slack: SlackConnection, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigureMcpClients(settings, slack, events, uow, contexts),
      inject: [INTEGRATION_SETTINGS, SLACK_CONNECTION, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0104 §7: whether a PRODUCT_ADMIN may turn the MCP content of their products on and off (read by the products context through its switch).
    { provide: GetMcpContentDelegation, useFactory: (settings: IntegrationSettings) => new GetMcpContentDelegation(settings), inject: [INTEGRATION_SETTINGS] },
    {
      provide: ConfigureMcpContentDelegation,
      useFactory: (settings: IntegrationSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigureMcpContentDelegation(settings, events, uow, contexts),
      inject: [INTEGRATION_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: McpContentDelegationSwitch, useFactory: (settings: IntegrationSettings) => new McpContentDelegationSwitch(settings), inject: [INTEGRATION_SETTINGS] },
    // ADR-0153 §5: whether a PRODUCT_ADMIN may turn the MCP actions of their products on and off (read by the products context through its switch).
    { provide: GetMcpActionsDelegation, useFactory: (settings: IntegrationSettings) => new GetMcpActionsDelegation(settings), inject: [INTEGRATION_SETTINGS] },
    {
      provide: ConfigureMcpActionsDelegation,
      useFactory: (settings: IntegrationSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigureMcpActionsDelegation(settings, events, uow, contexts),
      inject: [INTEGRATION_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: McpActionsDelegationSwitch, useFactory: (settings: IntegrationSettings) => new McpActionsDelegationSwitch(settings), inject: [INTEGRATION_SETTINGS] },
    // ADR-0153 §7: the maximum of replies per agent per hour (read by the MCP context through its setting).
    { provide: GetMcpReplyLimit, useFactory: (settings: IntegrationSettings) => new GetMcpReplyLimit(settings), inject: [INTEGRATION_SETTINGS] },
    {
      provide: ConfigureMcpReplyLimit,
      useFactory: (settings: IntegrationSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigureMcpReplyLimit(settings, events, uow, contexts),
      inject: [INTEGRATION_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: McpReplyLimitSetting, useFactory: (settings: IntegrationSettings) => new McpReplyLimitSetting(settings), inject: [INTEGRATION_SETTINGS] },
    // ADR-0156 §10: the maximum of modifications per agent per hour, apart from the reply limit (read by the MCP context through its setting).
    { provide: GetMcpActionLimit, useFactory: (settings: McpActionLimitSettings) => new GetMcpActionLimit(settings), inject: [INTEGRATION_SETTINGS] },
    {
      provide: ConfigureMcpActionLimit,
      useFactory: (settings: McpActionLimitSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigureMcpActionLimit(settings, events, uow, contexts),
      inject: [INTEGRATION_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: McpActionLimitSetting, useFactory: (settings: McpActionLimitSettings) => new McpActionLimitSetting(settings), inject: [INTEGRATION_SETTINGS] },
    // ADR-0131 §4: whether the organization lets its agents create personal access tokens (read by the identity context through its switch).
    { provide: GetPersonalAccessTokensSetting, useFactory: (settings: IntegrationSettings) => new GetPersonalAccessTokensSetting(settings), inject: [INTEGRATION_SETTINGS] },
    {
      provide: ConfigurePersonalAccessTokensSetting,
      useFactory: (settings: IntegrationSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigurePersonalAccessTokensSetting(settings, events, uow, contexts),
      inject: [INTEGRATION_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: PersonalAccessTokensSwitch, useFactory: (settings: IntegrationSettings) => new PersonalAccessTokensSwitch(settings), inject: [INTEGRATION_SETTINGS] },
    // ADR-0140 §5: whether the organization turned on the direct messages of Slack (read by the Slack context through its switch).
    { provide: GetSlackDirectMessages, useFactory: (settings: IntegrationSettings) => new GetSlackDirectMessages(settings), inject: [INTEGRATION_SETTINGS] },
    {
      provide: ChangeSlackDirectMessages,
      useFactory: (settings: IntegrationSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ChangeSlackDirectMessages(settings, events, uow, contexts),
      inject: [INTEGRATION_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: SlackDirectMessagesSwitch, useFactory: (settings: IntegrationSettings) => new SlackDirectMessagesSwitch(settings), inject: [INTEGRATION_SETTINGS] },
  ],
  exports: [
    GetIntegrationContent, ConfigureIntegrationContent, IntegrationContentSwitch, GetMcpClients, ConfigureMcpClients, McpClientSwitch,
    GetMcpContentDelegation, ConfigureMcpContentDelegation, McpContentDelegationSwitch,
    GetMcpActionsDelegation, ConfigureMcpActionsDelegation, McpActionsDelegationSwitch, GetMcpReplyLimit, ConfigureMcpReplyLimit, McpReplyLimitSetting,
    GetMcpActionLimit, ConfigureMcpActionLimit, McpActionLimitSetting,
    GetPersonalAccessTokensSetting, ConfigurePersonalAccessTokensSetting, PersonalAccessTokensSwitch,
    GetSlackDirectMessages, ChangeSlackDirectMessages, SlackDirectMessagesSwitch,
  ],
})
export class IntegrationSettingsModule {}
