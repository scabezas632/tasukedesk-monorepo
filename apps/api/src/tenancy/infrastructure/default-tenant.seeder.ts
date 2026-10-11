import { Logger } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import { DEFAULT_TENANT_ID } from '../../shared/infrastructure/tenancy/default-tenant.js';
import { TenancyMode } from '../../shared/infrastructure/tenancy/tenancy.config.js';
import type { EnsureDefaultTenant } from '../application/ensure-default-tenant.js';

/** What a seeder that needs the default tenant first waits for. */
export interface DefaultTenantSeeding {
  seed(): Promise<void>;
}

/**
 * Creates the default tenant of single mode on boot (ADR-0030), once the connection is open. Seeders whose data belongs to it (the first platform
 * admin) call `seed()` first, so the order never depends on how Nest orders the hooks of two modules; it runs once however often it is asked. A
 * failure fails the boot. Logs carry the outcome and the id only. Hosted mode (S9) has no default tenant: nothing is created, and the seeders that need it are
 * built without a tenant and do nothing.
 */
export class DefaultTenantSeeder implements OnApplicationBootstrap, DefaultTenantSeeding {
  private readonly logger = new Logger(DefaultTenantSeeder.name);
  private seeding: Promise<void> | undefined;

  constructor(
    private readonly ensure: EnsureDefaultTenant,
    private readonly mode: TenancyMode = TenancyMode.SINGLE,
  ) {}

  onApplicationBootstrap(): Promise<void> {
    return this.seed();
  }

  seed(): Promise<void> {
    if (this.mode === TenancyMode.HOSTED) return Promise.resolve();
    this.seeding ??= this.run();
    return this.seeding;
  }

  private async run(): Promise<void> {
    const result = await this.ensure.execute();
    if (result.isErr()) {
      const error = result.unwrapErr();
      this.logger.error(`default_tenant_failed code=${error.code}`);
      throw error;
    }
    if (result.unwrap().kind === 'CREATED') this.logger.log(`default_tenant_created tenantId=${DEFAULT_TENANT_ID}`);
    else this.logger.log('default_tenant_already_present');
  }
}
