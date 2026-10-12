import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { parsePublicUrlEnv } from '../config/public-url.config.js';
import { gmailConfig } from '../email/infrastructure/gmail.config.js';
import { EmailModule } from '../email/email.module.js';
import { SUPPORT_MAILBOX_REPOSITORY } from '../email/email.tokens.js';
import type { SupportMailboxRepository } from '../email/domain/support-mailbox.repository.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ListAgents } from '../identity/application/list-agents.js';
import { ListIdentityProviders } from '../identity/application/list-identity-providers.js';
import type { TeamMembershipReader } from '../identity/application/ports/team-membership.reader.js';
import type { AgentRepository } from '../identity/domain/agent.repository.js';
import { AGENT_REPOSITORY } from '../identity/identity.tokens.js';
import { ListProducts } from '../products/application/list-products.js';
import { ProductsModule } from '../products/products.module.js';
import { TEAM_MEMBERSHIP_DIRECTORY } from '../products/products.tokens.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import { DismissFirstSteps, GetFirstSteps } from './application/first-steps.js';
import type { FirstStepsDismissal, FirstStepsFacts } from './application/ports/first-steps.js';
import { OrganizationFirstStepsFacts } from './infrastructure/organization-first-steps-facts.js';
import { InstallationSettingSchema, MongoFirstStepsDismissal } from './infrastructure/persistence/mongo-first-steps-dismissal.js';
import type { InstallationSettingDoc } from './infrastructure/persistence/mongo-first-steps-dismissal.js';
import { SharedModule } from '../shared/shared.module.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { tenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { Clock } from '../shared/kernel/clock.js';
import { CLOCK } from '../shared/shared.tokens.js';
import { CachedInstallationDiagnosis, GetInstallationStatus } from './application/get-installation-status.js';
import type { InstallationDiagnosis } from './application/ports/installation-diagnosis.js';
import { DoctorInstallationDiagnosis } from './infrastructure/doctor-installation-diagnosis.js';
import { InstallationSettingsController } from './infrastructure/http/installation-settings.controller.js';
import { SingleModeGuard } from './infrastructure/http/single-mode.guard.js';
import { installationAddressesOf } from './infrastructure/installation-addresses.js';
import { FIRST_STEPS_DISMISSAL, FIRST_STEPS_FACTS, INSTALLATION_ADDRESSES, INSTALLATION_DIAGNOSIS, INSTALLATION_RATE_LIMITER } from './installation.tokens.js';

/** Reads of the «Instalación» page per administrator and minute: a reload or two per check, far beyond what a person does; the diagnosis itself is cached. */
const STATUS_READS_PER_MINUTE = 20;

/**
 * The settings of a self-hosted installation (ADR-0052 §5): its «Instalación» page. Single mode only (`SingleModeGuard`); the organization's administrator only (the use
 * cases). The diagnosis is the one of `doctor`, run in this process on the API's own environment.
 */
@Module({
  imports: [SharedModule, IdentityModule, ProductsModule, EmailModule, ConfigModule.forFeature(tenancyConfig), ConfigModule.forFeature(gmailConfig)],
  controllers: [InstallationSettingsController],
  providers: [
    SingleModeGuard,
    { provide: INSTALLATION_DIAGNOSIS, useFactory: (): InstallationDiagnosis => new DoctorInstallationDiagnosis(process.env) },
    { provide: INSTALLATION_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, { limit: STATUS_READS_PER_MINUTE, windowSeconds: 60, maxKeys: 1000 }), inject: [CLOCK] },
    {
      provide: INSTALLATION_ADDRESSES,
      useFactory: (gmail: ConfigType<typeof gmailConfig>) => installationAddressesOf(parsePublicUrlEnv(process.env), gmail.oauth),
      inject: [gmailConfig.KEY],
    },
    {
      provide: GetInstallationStatus,
      useFactory: (diagnosis: InstallationDiagnosis, clock: Clock, limiter: RateLimiter) => new GetInstallationStatus(new CachedInstallationDiagnosis(diagnosis, clock), limiter),
      inject: [INSTALLATION_DIAGNOSIS, CLOCK, INSTALLATION_RATE_LIMITER],
    },
    // SP-13d: the first steps, each read through the context that owns it.
    {
      provide: FIRST_STEPS_FACTS,
      useFactory: (listProducts: ListProducts, listAgents: ListAgents, listProviders: ListIdentityProviders, mailboxes: SupportMailboxRepository, teams: TeamMembershipReader, agents: AgentRepository): FirstStepsFacts =>
        new OrganizationFirstStepsFacts({ listProducts, listAgents, listProviders, mailboxes, teams, agents }),
      inject: [ListProducts, ListAgents, ListIdentityProviders, SUPPORT_MAILBOX_REPOSITORY, TEAM_MEMBERSHIP_DIRECTORY, AGENT_REPOSITORY],
    },
    {
      provide: FIRST_STEPS_DISMISSAL,
      useFactory: (models: TenantModels, tenants: TenantContext): FirstStepsDismissal =>
        new MongoFirstStepsDismissal(new TenantScopedCollection(models.model<InstallationSettingDoc>('InstallationSetting', InstallationSettingSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    { provide: GetFirstSteps, useFactory: (facts: FirstStepsFacts, dismissal: FirstStepsDismissal) => new GetFirstSteps(facts, dismissal), inject: [FIRST_STEPS_FACTS, FIRST_STEPS_DISMISSAL] },
    { provide: DismissFirstSteps, useFactory: (dismissal: FirstStepsDismissal, clock: Clock) => new DismissFirstSteps(dismissal, clock), inject: [FIRST_STEPS_DISMISSAL, CLOCK] },
  ],
})
export class InstallationModule {}
