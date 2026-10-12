import { Logger } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import type { BootstrapOutcome, BootstrapTenantAdminCommand, BootstrapTenantAdminError } from '../application/bootstrap-tenant-admin.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { TenantContext } from '../../shared/infrastructure/tenancy/tenant-context.js';

/** What the operator configures (`BOOTSTRAP_ADMIN_*`): the command without its tenant, which the seeder adds. */
export type BootstrapAdminConfig = Omit<BootstrapTenantAdminCommand, 'tenantId'>;

/** The seeding of the tenant the admin belongs to (the tenancy context's seeder), awaited before anything else. */
export interface TenantSeeding {
  seed(): Promise<void>;
}

/** ADR-0052 §4: offers the setup code of an organization without an administrator (`OfferInstallationSetupCode`). */
export interface SetupCodeOffer {
  execute(tenantId: TenantId): Promise<unknown>;
}

export interface BootstrapRunner {
  execute(command: BootstrapTenantAdminCommand): Promise<Result<BootstrapOutcome, BootstrapTenantAdminError>>;
}

/**
 * Runs the first-admin bootstrap once the app is fully initialised (Mongo connected). A failure fails the boot:
 * a deployment configured to have an admin must not come up silently without one. Logs hold the outcome and the
 * agent id only (golden rule 7): never the subject, name or e-mail. It runs as the system of its tenant and inside it (ADR-0030): a seeder is not a
 * request, so no guard stamps a tenant for it. The tenant is seeded first: an admin never exists without the organization it belongs to.
 */
export class BootstrapAdminSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(BootstrapAdminSeeder.name);

  constructor(
    private readonly config: BootstrapAdminConfig | undefined,
    private readonly bootstrap: BootstrapRunner,
    private readonly tenants: TenantContext,
    /** The default tenant; `undefined` in hosted mode (S9), which has none: the seeder does nothing (the boot refused the variables it would read). */
    private readonly tenantId: TenantId | undefined,
    private readonly tenant: TenantSeeding,
    /** ADR-0052 §4: without `BOOTSTRAP_ADMIN_*`, the first administrator is claimed with a setup code offered here. Left out: none is offered. */
    private readonly setupCode?: SetupCodeOffer,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const tenantId = this.tenantId;
    if (tenantId === undefined) return;
    await this.tenant.seed();
    const config = this.config;
    if (config === undefined) {
      const offer = this.setupCode;
      if (offer !== undefined) await this.tenants.run(tenantId, () => offer.execute(tenantId));
      return;
    }
    const result = await this.tenants.run(tenantId, () => this.bootstrap.execute({ ...config, tenantId }));
    if (result.isErr()) {
      const error = result.unwrapErr();
      this.logger.error(`bootstrap_admin_failed code=${error.code}`);
      throw error;
    }
    const outcome = result.unwrap();
    switch (outcome.kind) {
      case 'CREATED':
        this.logger.log(`bootstrap_admin_created agentId=${outcome.agentId}`);
        break;
      case 'ALREADY_PRESENT':
        this.logger.log('bootstrap_admin_already_present');
        break;
      case 'IDENTITY_TAKEN':
        // Operator misconfiguration (the identity is linked to an agent that is not an active tenant admin: a regular
        // agent, or an admin that was deactivated, and no active admin exists): booting on
        // would leave the installation without anybody able to administer it. Names variables, never values.
        this.logger.error('bootstrap_admin_identity_taken');
        throw new Error('bootstrap_admin_identity_taken: the identity set in BOOTSTRAP_ADMIN_PROVIDER and BOOTSTRAP_ADMIN_SUBJECT already belongs to an agent that is not an active tenant admin (a regular agent or a deactivated admin); configure another identity or restore an admin by other means');
    }
  }
}
