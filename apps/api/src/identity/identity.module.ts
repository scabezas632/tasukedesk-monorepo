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
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ActorRefAssembler } from './application/actor-ref.assembler.js';
import { AgentAdministrationPolicy } from './application/agent-administration.policy.js';
import { BootstrapPlatformAdmin } from './application/bootstrap-platform-admin.js';
import { DeactivateAgent } from './application/deactivate-agent.js';
import { GrantProductRole } from './application/grant-product-role.js';
import { LinkAgentIdentity } from './application/link-agent-identity.js';
import type { TeamMembershipReader } from './application/ports/team-membership.reader.js';
import { RegisterAgent } from './application/register-agent.js';
import { RevokeProductRole } from './application/revoke-product-role.js';
import { SetPlatformAdmin } from './application/set-platform-admin.js';
import type { AgentRepository } from './domain/agent.repository.js';
import { AGENT_BY_IDENTITY_QUERY, AGENT_MODEL, AGENT_REPOSITORY, TEAM_MEMBERSHIP_READER } from './identity.tokens.js';
import { BootstrapAdminSeeder } from './infrastructure/bootstrap-admin.seeder.js';
import { bootstrapAdminConfig } from './infrastructure/config/bootstrap-admin.config.js';
import { EmptyTeamMembershipReader } from './infrastructure/empty-team-membership.reader.js';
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
 * Identity context (ADR-0017): agents, their identities, roles and the platform admin mark. No HTTP endpoints yet:
 * the use cases are exported for the admin endpoints and the guards of the next slices, which also take
 * `AGENT_BY_IDENTITY_QUERY` and `ActorRefAssembler`. Slice 5 replaces `TEAM_MEMBERSHIP_READER`.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, ConfigModule.forFeature(bootstrapAdminConfig)],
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
    IdentityEventRegistration,
  ],
  exports: [
    ...ADMINISTRATION_USE_CASES,
    ActorRefAssembler,
    BootstrapPlatformAdmin,
    AGENT_BY_IDENTITY_QUERY,
    AGENT_REPOSITORY,
    AgentAdministrationPolicy,
  ],
})
export class IdentityModule {}
