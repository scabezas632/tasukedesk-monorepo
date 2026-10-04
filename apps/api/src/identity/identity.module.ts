import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { identityEventSchemas } from '@tasuke/contracts';
import type { Connection, Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { MONGO_CONNECTION, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import { ActorRefAssembler } from './application/actor-ref.assembler.js';
import { AgentAdministrationPolicy } from './application/agent-administration.policy.js';
import { BootstrapPlatformAdmin } from './application/bootstrap-platform-admin.js';
import { DeactivateAgent } from './application/deactivate-agent.js';
import { ExchangeAgentToken } from './application/exchange-agent-token.js';
import { GrantProductRole } from './application/grant-product-role.js';
import { LinkAgentIdentity } from './application/link-agent-identity.js';
import type { AgentByIdentityQuery } from './application/ports/agent-by-identity.query.js';
import type { AgentTokenIssuer, ExternalTokenVerifier } from './application/ports/agent-tokens.js';
import type { TeamMembershipReader } from './application/ports/team-membership.reader.js';
import { RegisterAgent } from './application/register-agent.js';
import { RevokeProductRole } from './application/revoke-product-role.js';
import { SetPlatformAdmin } from './application/set-platform-admin.js';
import type { AgentRepository } from './domain/agent.repository.js';
import { AGENT_BY_IDENTITY_QUERY, AGENT_MODEL, AGENT_REPOSITORY, AGENT_TOKENS, EXTERNAL_TOKEN_VERIFIER, TEAM_MEMBERSHIP_READER } from './identity.tokens.js';
import { API_KEY_EXPORTS, API_KEY_PROVIDERS } from './api-key.providers.js';
import { createAgentTokens, createExternalTokenVerifier } from './infrastructure/agent-auth.factories.js';
import { BootstrapAdminSeeder } from './infrastructure/bootstrap-admin.seeder.js';
import { agentAuthConfig } from './infrastructure/config/agent-auth.config.js';
import { bootstrapAdminConfig } from './infrastructure/config/bootstrap-admin.config.js';
import { EmptyTeamMembershipReader } from './infrastructure/empty-team-membership.reader.js';
import { AuthController } from './infrastructure/http/auth.controller.js';
import { AgentSchema } from './infrastructure/persistence/agent.schema.js';
import type { AgentDoc } from './infrastructure/persistence/agent.schema.js';
import { MongoAgentRepository } from './infrastructure/persistence/mongo-agent.repository.js';

/** Registers the payload contract of every identity event before the dispatcher starts (ADR-0021). */
@Injectable()
class IdentityEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(identityEventSchemas)) this.schemas.register(type, schema);
  }
}

type AdministrationUseCase = typeof RegisterAgent | typeof LinkAgentIdentity | typeof GrantProductRole | typeof RevokeProductRole | typeof SetPlatformAdmin | typeof DeactivateAgent;
const ADMINISTRATION_USE_CASES: readonly AdministrationUseCase[] = [RegisterAgent, LinkAgentIdentity, GrantProductRole, RevokeProductRole, SetPlatformAdmin, DeactivateAgent];

/**
 * Identity context (ADR-0017): agents, their identities, roles and the platform admin mark, plus agent
 * authentication (ADR-0016): `POST /v1/auth/exchange` and `AgentAuthGuard` (`@CurrentActor()`), and service API keys
 * (`ApiKeyGuard`, `@RequireScopes()`, create/revoke use cases). Modules that use a guard import this one. The
 * use cases are exported for the admin endpoints of the next slices. Slice 5 replaces `TEAM_MEMBERSHIP_READER`.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, ConfigModule.forFeature(bootstrapAdminConfig), ConfigModule.forFeature(agentAuthConfig)],
  controllers: [AuthController],
  providers: [
    { provide: AGENT_MODEL, useFactory: (connection: Connection) => connection.model<AgentDoc>('Agent', AgentSchema), inject: [MONGO_CONNECTION] },
    {
      provide: AGENT_REPOSITORY,
      useFactory: (model: Model<AgentDoc>, writer: AggregateWriter) => new MongoAgentRepository(model, writer),
      inject: [AGENT_MODEL, AGGREGATE_WRITER],
    },
    { provide: AGENT_BY_IDENTITY_QUERY, useExisting: AGENT_REPOSITORY },
    { provide: TEAM_MEMBERSHIP_READER, useFactory: () => new EmptyTeamMembershipReader() },
    { provide: AgentAdministrationPolicy, useFactory: () => new AgentAdministrationPolicy() },
    ...ADMINISTRATION_USE_CASES.map((useCase) => ({
      provide: useCase,
      useFactory: (agents: AgentRepository, policy: AgentAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new useCase(agents, policy, uow, contexts),
      inject: [AGENT_REPOSITORY, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    })),
    {
      provide: ActorRefAssembler,
      useFactory: (teams: TeamMembershipReader) => new ActorRefAssembler(teams),
      inject: [TEAM_MEMBERSHIP_READER],
    },
    {
      provide: BootstrapPlatformAdmin,
      useFactory: (agents: AgentRepository, uow: UnitOfWork, contexts: DomainContextFactory) => new BootstrapPlatformAdmin(agents, uow, contexts),
      inject: [AGENT_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: BootstrapAdminSeeder,
      useFactory: (config: ConfigType<typeof bootstrapAdminConfig>, bootstrap: BootstrapPlatformAdmin) => new BootstrapAdminSeeder(config.admin, bootstrap),
      inject: [bootstrapAdminConfig.KEY, BootstrapPlatformAdmin],
    },
    {
      provide: AGENT_TOKENS,
      useFactory: (config: ConfigType<typeof agentAuthConfig>, clock: Clock, ids: IdGenerator) => createAgentTokens(config, clock, ids),
      inject: [agentAuthConfig.KEY, CLOCK, ID_GENERATOR],
    },
    {
      provide: EXTERNAL_TOKEN_VERIFIER,
      useFactory: (config: ConfigType<typeof agentAuthConfig>, clock: Clock) => createExternalTokenVerifier(config, clock),
      inject: [agentAuthConfig.KEY, CLOCK],
    },
    {
      provide: ExchangeAgentToken,
      useFactory: (verifier: ExternalTokenVerifier | undefined, agents: AgentByIdentityQuery, tokens: AgentTokenIssuer | undefined) => new ExchangeAgentToken(verifier, agents, tokens),
      inject: [EXTERNAL_TOKEN_VERIFIER, AGENT_BY_IDENTITY_QUERY, AGENT_TOKENS],
    },
    ...API_KEY_PROVIDERS,
    IdentityEventRegistration,
  ],
  exports: [
    ...ADMINISTRATION_USE_CASES,
    ActorRefAssembler,
    AGENT_TOKENS, // what `AgentAuthGuard` injects in the module that uses it
    BootstrapPlatformAdmin,
    AGENT_BY_IDENTITY_QUERY,
    AGENT_REPOSITORY,
    AgentAdministrationPolicy,
    ...API_KEY_EXPORTS, // what `ApiKeyGuard` injects in the module that uses it, and the use cases
  ],
})
export class IdentityModule {}
