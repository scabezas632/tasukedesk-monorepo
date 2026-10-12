import type { Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Connection, Model } from 'mongoose';
import { DIRECTORY_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ClaimInstallation, InstallationSetupStatus, OfferInstallationSetupCode, SetupCodeCheck } from './application/installation-setup.js';
import type { AgentByIdentityQuery } from './application/ports/agent-by-identity.query.js';
import type { SetupCodeSecrets, SetupCodeStore } from './application/ports/setup-codes.js';
import type { AgentRepository } from './domain/agent.repository.js';
import { AGENT_BY_IDENTITY_QUERY, AGENT_REPOSITORY, SETUP_CODE_CHECK, SETUP_CODE_CONFIG, SETUP_CODE_MODEL, SETUP_CODE_RATE_LIMITER, SETUP_CODE_SECRETS, SETUP_CODE_STORE } from './identity.tokens.js';
import { CryptoSetupCodeSecrets } from './infrastructure/crypto-setup-code-secrets.js';
import { SetupCodeAddressGuard } from './infrastructure/http/setup-code-address.guard.js';
import { MongoSetupCodeStore } from './infrastructure/persistence/mongo-setup-code.store.js';
import { SetupCodeSchema } from './infrastructure/persistence/setup-code.schema.js';
import type { SetupCodeDoc } from './infrastructure/persistence/setup-code.schema.js';

/** ADR-0052 §4: ten starts with a setup code per address every 15 minutes (a person mistypes a few times; a 150-bit code is not guessed). */
export const SETUP_CODE_RATE_LIMIT = { limit: 10, windowSeconds: 900, maxKeys: 10_000 } as const;

/** The first administrator of a self-hosted installation, claimed with a setup code (ADR-0052 §4), kept out of the identity module to keep it readable. */
export const INSTALLATION_SETUP_PROVIDERS: readonly Provider[] = [
  { provide: SETUP_CODE_MODEL, useFactory: (directory: Connection) => directory.model<SetupCodeDoc>('SetupCode', SetupCodeSchema), inject: [DIRECTORY_CONNECTION] },
  { provide: SETUP_CODE_STORE, useFactory: (model: Model<SetupCodeDoc>) => new MongoSetupCodeStore(model), inject: [SETUP_CODE_MODEL] },
  { provide: SETUP_CODE_SECRETS, useFactory: () => new CryptoSetupCodeSecrets() },
  { provide: SETUP_CODE_CONFIG, useValue: { offerAtBoot: true } },
  { provide: SETUP_CODE_RATE_LIMITER, useFactory: (clock: Clock) => new InMemoryRateLimiter(clock, SETUP_CODE_RATE_LIMIT), inject: [CLOCK] },
  {
    provide: SETUP_CODE_CHECK,
    // Hosted mode accepts no code: a start that brings one is refused like a wrong one.
    useFactory: (tenancy: ConfigType<typeof tenancyConfig>, codes: SetupCodeStore, secrets: SetupCodeSecrets, clock: Clock) =>
      tenancy.mode === TenancyMode.SINGLE ? new SetupCodeCheck(codes, secrets, clock) : undefined,
    inject: [tenancyConfig.KEY, SETUP_CODE_STORE, SETUP_CODE_SECRETS, CLOCK],
  },
  {
    provide: OfferInstallationSetupCode,
    useFactory: (agents: AgentRepository, codes: SetupCodeStore, secrets: SetupCodeSecrets, clock: Clock) =>
      new OfferInstallationSetupCode(agents, codes, secrets, clock, new NestAppLogger('InstallationSetup')),
    inject: [AGENT_REPOSITORY, SETUP_CODE_STORE, SETUP_CODE_SECRETS, CLOCK],
  },
  { provide: InstallationSetupStatus, useFactory: (agents: AgentRepository) => new InstallationSetupStatus(agents), inject: [AGENT_REPOSITORY] },
  {
    provide: ClaimInstallation,
    useFactory: (agents: AgentRepository, identities: AgentByIdentityQuery, codes: SetupCodeStore, unitOfWork: UnitOfWork, contexts: DomainContextFactory, clock: Clock) =>
      new ClaimInstallation(agents, identities, codes, unitOfWork, contexts, clock, new NestAppLogger('InstallationSetup')),
    inject: [AGENT_REPOSITORY, AGENT_BY_IDENTITY_QUERY, SETUP_CODE_STORE, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK],
  },
  SetupCodeAddressGuard,
];
