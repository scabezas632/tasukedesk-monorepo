import { Logger } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import type { BootstrapOutcome, BootstrapPlatformAdminCommand, BootstrapPlatformAdminError } from '../application/bootstrap-platform-admin.js';
import type { Result } from '../../shared/kernel/result.js';

export interface BootstrapRunner {
  execute(command: BootstrapPlatformAdminCommand): Promise<Result<BootstrapOutcome, BootstrapPlatformAdminError>>;
}

/**
 * Runs the first-admin bootstrap once the app is fully initialised (Mongo connected). A failure fails the boot:
 * a deployment configured to have an admin must not come up silently without one. Logs hold the outcome and the
 * agent id only (golden rule 7): never the subject, name or e-mail.
 */
export class BootstrapAdminSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(BootstrapAdminSeeder.name);

  constructor(
    private readonly config: BootstrapPlatformAdminCommand | undefined,
    private readonly bootstrap: BootstrapRunner,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config === undefined) return;
    const result = await this.bootstrap.execute(this.config);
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
        // Operator misconfiguration (the identity is linked to an agent that is not an active platform admin: a regular
        // agent, or an admin that was deactivated, and no active admin exists): booting on
        // would leave the installation without anybody able to administer it. Names variables, never values.
        this.logger.error('bootstrap_admin_identity_taken');
        throw new Error('bootstrap_admin_identity_taken: the identity set in BOOTSTRAP_ADMIN_PROVIDER and BOOTSTRAP_ADMIN_SUBJECT already belongs to an agent that is not an active platform admin (a regular agent or a deactivated admin); configure another identity or restore an admin by other means');
    }
  }
}
