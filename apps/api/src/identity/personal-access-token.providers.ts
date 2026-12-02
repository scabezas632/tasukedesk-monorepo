import { Logger } from '@nestjs/common';
import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import { PersonalAccessTokensSwitch } from '../installation/application/personal-access-tokens-setting.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { GLOBAL_DIRECTORY } from '../shared/infrastructure/directory/directory.tokens.js';
import type { GlobalDirectory } from '../shared/infrastructure/directory/global-directory.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import { safeErrorCode } from '../shared/infrastructure/safe-error-code.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ActorRefAssembler } from './application/actor-ref.assembler.js';
import { AuthenticatePersonalAccessToken } from './application/authenticate-personal-access-token.js';
import type { AgentRepository } from './domain/agent.repository.js';
import { CreatePersonalAccessToken } from './application/create-personal-access-token.js';
import { ListMyPersonalAccessTokens, ListPersonalAccessTokens } from './application/list-personal-access-tokens.js';
import { PersonalAccessTokenPolicy } from './application/personal-access-token.policy.js';
import type { PersonalAccessTokenReader } from './application/ports/personal-access-token.reader.js';
import type { PersonalAccessTokenSecrets } from './application/ports/personal-access-token-secrets.js';
import type { PersonalAccessTokenSwitch } from './application/ports/personal-access-token-switch.js';
import { RevokeMyPersonalAccessToken, RevokePersonalAccessToken } from './application/revoke-personal-access-token.js';
import type { PersonalAccessTokenRepository } from './domain/personal-access-token.repository.js';
import { CryptoPersonalAccessTokenSecrets } from './infrastructure/crypto-personal-access-token-secrets.js';
import { MongoPersonalAccessTokenReader } from './infrastructure/persistence/mongo-personal-access-token.reader.js';
import { MongoPersonalAccessTokenRepository } from './infrastructure/persistence/mongo-personal-access-token.repository.js';
import { PersonalAccessTokenSchema } from './infrastructure/persistence/personal-access-token.schema.js';
import type { PersonalAccessTokenDoc } from './infrastructure/persistence/personal-access-token.schema.js';
import { AGENT_REPOSITORY } from './identity.tokens.js';
import { PERSONAL_ACCESS_TOKEN_MODEL, PERSONAL_ACCESS_TOKEN_READER, PERSONAL_ACCESS_TOKEN_REPOSITORY, PERSONAL_ACCESS_TOKEN_SECRETS, PERSONAL_ACCESS_TOKEN_SWITCH } from './personal-access-token.tokens.js';

/** What the identity module provides for personal access tokens (ADR-0131), kept out of the module to keep it readable. The installation context's `IntegrationSettingsModule` must be imported by the module that spreads this. */
export const PERSONAL_ACCESS_TOKEN_PROVIDERS: readonly Provider[] = [
  { provide: PERSONAL_ACCESS_TOKEN_MODEL, useFactory: (models: TenantModels) => models.model<PersonalAccessTokenDoc>('PersonalAccessToken', PersonalAccessTokenSchema), inject: [TENANT_MODELS] },
  {
    provide: PERSONAL_ACCESS_TOKEN_REPOSITORY,
    // The token and its entry in the global directory (ADR-0030 §3), written in one unit of work.
    useFactory: (model: Model<PersonalAccessTokenDoc>, writer: AggregateWriter, tenants: TenantContext, directory: GlobalDirectory) =>
      new MongoPersonalAccessTokenRepository(new TenantScopedCollection(model, tenants), writer, directory),
    inject: [PERSONAL_ACCESS_TOKEN_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, GLOBAL_DIRECTORY],
  },
  // The read side: the lists of the agent and of the administrator (the policy of each use case decides who reads; the hash of a secret is not read).
  { provide: PERSONAL_ACCESS_TOKEN_READER, useFactory: (model: Model<PersonalAccessTokenDoc>, tenants: TenantContext) => new MongoPersonalAccessTokenReader(new TenantScopedCollection(model, tenants)), inject: [PERSONAL_ACCESS_TOKEN_MODEL, TENANT_CONTEXT] },
  { provide: PERSONAL_ACCESS_TOKEN_SECRETS, useFactory: () => new CryptoPersonalAccessTokenSecrets() },
  // ADR-0131 §4: the organization's switch, owned by the installation context and read on every creation (and, in the guard, on every authenticated call).
  { provide: PERSONAL_ACCESS_TOKEN_SWITCH, useFactory: (organizationSwitch: PersonalAccessTokensSwitch): PersonalAccessTokenSwitch => organizationSwitch, inject: [PersonalAccessTokensSwitch] },
  {
    // ADR-0131 §1, §2: what the guard asks to turn a presented token into the agent's actor.
    provide: AuthenticatePersonalAccessToken,
    useFactory: (tokens: PersonalAccessTokenRepository, secrets: PersonalAccessTokenSecrets, organizationSwitch: PersonalAccessTokenSwitch, agents: AgentRepository, assembler: ActorRefAssembler, clock: Clock) => {
      const logger = new Logger(AuthenticatePersonalAccessToken.name);
      // The error code only: a driver message can echo the query, which holds the token's prefix.
      return new AuthenticatePersonalAccessToken(tokens, secrets, organizationSwitch, agents, assembler, clock, (error) => logger.warn(`personal_access_token_last_used_failed errorCode=${safeErrorCode(error) ?? 'unknown'}`));
    },
    inject: [PERSONAL_ACCESS_TOKEN_REPOSITORY, PERSONAL_ACCESS_TOKEN_SECRETS, PERSONAL_ACCESS_TOKEN_SWITCH, AGENT_REPOSITORY, ActorRefAssembler, CLOCK],
  },
  { provide: PersonalAccessTokenPolicy, useFactory: () => new PersonalAccessTokenPolicy() },
  {
    provide: CreatePersonalAccessToken,
    useFactory: (tokens: PersonalAccessTokenRepository, secrets: PersonalAccessTokenSecrets, organizationSwitch: PersonalAccessTokenSwitch, policy: PersonalAccessTokenPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
      new CreatePersonalAccessToken(tokens, secrets, organizationSwitch, policy, uow, contexts),
    inject: [PERSONAL_ACCESS_TOKEN_REPOSITORY, PERSONAL_ACCESS_TOKEN_SECRETS, PERSONAL_ACCESS_TOKEN_SWITCH, PersonalAccessTokenPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: ListMyPersonalAccessTokens,
    useFactory: (reader: PersonalAccessTokenReader, policy: PersonalAccessTokenPolicy) => new ListMyPersonalAccessTokens(reader, policy),
    inject: [PERSONAL_ACCESS_TOKEN_READER, PersonalAccessTokenPolicy],
  },
  {
    provide: ListPersonalAccessTokens,
    useFactory: (reader: PersonalAccessTokenReader, policy: PersonalAccessTokenPolicy) => new ListPersonalAccessTokens(reader, policy),
    inject: [PERSONAL_ACCESS_TOKEN_READER, PersonalAccessTokenPolicy],
  },
  {
    provide: RevokeMyPersonalAccessToken,
    useFactory: (tokens: PersonalAccessTokenRepository, policy: PersonalAccessTokenPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new RevokeMyPersonalAccessToken(tokens, policy, uow, contexts),
    inject: [PERSONAL_ACCESS_TOKEN_REPOSITORY, PersonalAccessTokenPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: RevokePersonalAccessToken,
    useFactory: (tokens: PersonalAccessTokenRepository, policy: PersonalAccessTokenPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new RevokePersonalAccessToken(tokens, policy, uow, contexts),
    inject: [PERSONAL_ACCESS_TOKEN_REPOSITORY, PersonalAccessTokenPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
];

/** What the guard (T3) and the controllers (T4) inject from the modules that import the identity module. */
export const PERSONAL_ACCESS_TOKEN_EXPORTS = [
  AuthenticatePersonalAccessToken, CreatePersonalAccessToken, ListMyPersonalAccessTokens, RevokeMyPersonalAccessToken, ListPersonalAccessTokens, RevokePersonalAccessToken, PersonalAccessTokenPolicy,
  PERSONAL_ACCESS_TOKEN_REPOSITORY, PERSONAL_ACCESS_TOKEN_SECRETS, PERSONAL_ACCESS_TOKEN_SWITCH,
];
