import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { parsePublicUrlEnv } from '../config/public-url.config.js';
import { gmailConfig } from '../email/infrastructure/gmail.config.js';
import { IdentityModule } from '../identity/identity.module.js';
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
import { INSTALLATION_ADDRESSES, INSTALLATION_DIAGNOSIS, INSTALLATION_RATE_LIMITER } from './installation.tokens.js';

/** Reads of the «Instalación» page per administrator and minute: a reload or two per check, far beyond what a person does; the diagnosis itself is cached. */
const STATUS_READS_PER_MINUTE = 20;

/**
 * The settings of a self-hosted installation (ADR-0052 §5): its «Instalación» page. Single mode only (`SingleModeGuard`); the organization's administrator only (the use
 * cases). The diagnosis is the one of `doctor`, run in this process on the API's own environment.
 */
@Module({
  imports: [SharedModule, IdentityModule, ConfigModule.forFeature(tenancyConfig), ConfigModule.forFeature(gmailConfig)],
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
  ],
})
export class InstallationModule {}
