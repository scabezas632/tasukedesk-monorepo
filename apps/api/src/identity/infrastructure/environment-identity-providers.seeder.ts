import { Logger } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import { InvalidEnvironmentError } from '../../config/env.js';
import type { TenantContext } from '../../shared/infrastructure/tenancy/tenant-context.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { EnvironmentEntry, EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersCommand, SyncEnvironmentIdentityProvidersError } from '../application/sync-environment-identity-providers.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError, InvalidIdentityProviderDataError } from '../domain/identity-provider.errors.js';
import { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { SECRET_SEALING_ACTIVE_KEY_ID_VARIABLE, SECRET_SEALING_KEYS_VARIABLE } from '../../shared/infrastructure/secrets/secret-sealing.config.js';
import { AGENT_IDENTITY_PROVIDERS_VARIABLE, isOidcProviderConfig, providerSettings } from './config/agent-auth.config.js';
import type { AgentIdentityProviderConfig } from './config/agent-auth.config.js';
import type { TenantSeeding } from './bootstrap-admin.seeder.js';

export interface EnvironmentSyncRunner {
  execute(command: SyncEnvironmentIdentityProvidersCommand): Promise<Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError>>;
}

/**
 * ADR-0046 §10: at boot, the providers of `AGENT_IDENTITY_PROVIDERS` become (or stay) the providers of the default tenant, managed by the environment; one the
 * variable no longer lists is disabled. The default tenant is seeded first. It runs as the system of that tenant, inside it. A failure fails the boot: an entry
 * that clashes with a provider the organization manages names the variable only (a URL could name an internal host). Logs hold counts only.
 *
 * F38: an OIDC or Google Workspace entry is handed over with its client secret (sealed by the use case); without a master key the boot fails naming the variables. An
 * issuer that could not be discovered is logged by slug and reason (configuration, never a URL or a secret) and does not stop the boot.
 */
export class EnvironmentIdentityProvidersSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(EnvironmentIdentityProvidersSeeder.name);

  constructor(
    private readonly providers: readonly AgentIdentityProviderConfig[],
    private readonly sync: EnvironmentSyncRunner,
    private readonly tenants: TenantContext,
    /** The default tenant; `undefined` in hosted mode (S9), which has none: the seeder does nothing (the boot refused the variables it would read). */
    private readonly tenantId: TenantId | undefined,
    private readonly tenant: TenantSeeding,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const tenantId = this.tenantId;
    if (tenantId === undefined) return;
    await this.tenant.seed();
    const entries = this.providers.map((provider): EnvironmentEntry => {
      if (!isOidcProviderConfig(provider)) {
        const { name, displayName, issuer, jwksUri, ssoUrl, accountManagementUrl } = provider;
        return {
          slug: name, ...(displayName === undefined ? {} : { displayName }), issuer, jwksUri, ...(ssoUrl === undefined ? {} : { ssoUrl }),
          ...(accountManagementUrl === undefined ? {} : { accountManagementUrl }), ...providerSettings(provider),
        };
      }
      const { name, ...settings } = provider;
      return { slug: name, ...settings };
    });
    const result = await this.tenants.run(tenantId, () => this.sync.execute({ tenantId, entries }));
    if (result.isErr()) {
      const error = result.unwrapErr();
      this.logger.error(`environment_identity_providers_failed code=${error.code}`);
      if (error instanceof SecretSealingNotConfiguredError) throw new InvalidEnvironmentError([AGENT_IDENTITY_PROVIDERS_VARIABLE, SECRET_SEALING_KEYS_VARIABLE, SECRET_SEALING_ACTIVE_KEY_ID_VARIABLE]);
      if (error instanceof IdentityProviderSlugTakenError || error instanceof IdentityProviderIssuerTakenError || error instanceof InvalidIdentityProviderDataError) {
        throw new InvalidEnvironmentError([AGENT_IDENTITY_PROVIDERS_VARIABLE]);
      }
      throw error;
    }
    const { created, updated, disabled, undiscovered } = result.unwrap();
    for (const entry of undiscovered) this.logger.warn(`environment_identity_provider_discovery_failed slug=${entry.slug} reason=${entry.reason} kept=${entry.kept} disabled=${entry.disabled}`);
    this.logger.log(`environment_identity_providers_synced created=${created} updated=${updated} disabled=${disabled}`);
  }
}
