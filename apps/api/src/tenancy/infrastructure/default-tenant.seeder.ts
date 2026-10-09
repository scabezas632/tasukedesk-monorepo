import { Logger } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import { DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG } from '../../shared/infrastructure/tenancy/default-tenant.js';
import type { EnsureTenant } from '../application/ensure-tenant.js';

/** What a seeder that needs the default tenant first waits for. */
export interface DefaultTenantSeeding {
  seed(): Promise<void>;
}

/**
 * Creates the default tenant of single mode on boot (ADR-0030), once the connection is open. Seeders whose data belongs to it (the first platform
 * admin) call `seed()` first, so the order never depends on how Nest orders the hooks of two modules; it runs once however often it is asked. A
 * failure fails the boot. Logs carry the outcome and the id only.
 */
export class DefaultTenantSeeder implements OnApplicationBootstrap, DefaultTenantSeeding {
  private readonly logger = new Logger(DefaultTenantSeeder.name);
  private seeding: Promise<void> | undefined;

  constructor(private readonly ensure: EnsureTenant) {}

  onApplicationBootstrap(): Promise<void> {
    return this.seed();
  }

  seed(): Promise<void> {
    this.seeding ??= this.run();
    return this.seeding;
  }

  private async run(): Promise<void> {
    const result = await this.ensure.execute({ id: DEFAULT_TENANT_ID, slug: DEFAULT_TENANT_SLUG });
    if (result.isErr()) {
      const error = result.unwrapErr();
      this.logger.error(`default_tenant_failed code=${error.code}`);
      throw error;
    }
    if (result.unwrap().kind === 'CREATED') this.logger.log(`default_tenant_created tenantId=${DEFAULT_TENANT_ID}`);
    else this.logger.log('default_tenant_already_present');
  }
}
