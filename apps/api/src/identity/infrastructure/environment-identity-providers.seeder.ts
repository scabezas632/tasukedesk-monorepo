import { Logger } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import { InvalidEnvironmentError } from '../../config/env.js';
import type { TenantContext } from '../../shared/infrastructure/tenancy/tenant-context.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersCommand, SyncEnvironmentIdentityProvidersError } from '../application/sync-environment-identity-providers.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../domain/identity-provider.errors.js';
import { AGENT_IDENTITY_PROVIDERS_VARIABLE, providerSettings } from './config/agent-auth.config.js';
import type { AgentIdentityProviderConfig } from './config/agent-auth.config.js';
import type { TenantSeeding } from './bootstrap-admin.seeder.js';

export interface EnvironmentSyncRunner {
  execute(command: SyncEnvironmentIdentityProvidersCommand): Promise<Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError>>;
}

/**
 * ADR-0046 §10: at boot, the providers of `AGENT_IDENTITY_PROVIDERS` become (or stay) the providers of the default tenant, managed by the environment; one the
 * variable no longer lists is disabled. The default tenant is seeded first. It runs as the system of that tenant, inside it. A failure fails the boot: an entry
 * that clashes with a provider the organization manages names the variable only (a URL could name an internal host). Logs hold counts only.
 */
export class EnvironmentIdentityProvidersSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(EnvironmentIdentityProvidersSeeder.name);

  constructor(
    private readonly providers: readonly AgentIdentityProviderConfig[],
    private readonly sync: EnvironmentSyncRunner,
    private readonly tenants: TenantContext,
    private readonly tenantId: TenantId,
    private readonly tenant: TenantSeeding,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.tenant.seed();
    const entries = this.providers.map((provider) => ({ slug: provider.name, issuer: provider.issuer, jwksUri: provider.jwksUri, ...providerSettings(provider) }));
    const result = await this.tenants.run(this.tenantId, () => this.sync.execute({ tenantId: this.tenantId, entries }));
    if (result.isErr()) {
      const error = result.unwrapErr();
      this.logger.error(`environment_identity_providers_failed code=${error.code}`);
      if (error instanceof IdentityProviderSlugTakenError || error instanceof IdentityProviderIssuerTakenError) throw new InvalidEnvironmentError([AGENT_IDENTITY_PROVIDERS_VARIABLE]);
      throw error;
    }
    const { created, updated, disabled } = result.unwrap();
    this.logger.log(`environment_identity_providers_synced created=${created} updated=${updated} disabled=${disabled}`);
  }
}
