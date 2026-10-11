import type { MigrationsConfig } from './migrations.config.js';

/**
 * The migrations step of the boot, which the connection lifecycle runs once the connection is open (MongoModule wires it): the runner when
 * `MIGRATIONS_AUTO_RUN` is on, nothing otherwise (the operator runs `migrate` as its own step, docs/14).
 */
export class BootMigrations {
  constructor(
    private readonly runner: { run(): Promise<unknown> },
    private readonly settings: Pick<MigrationsConfig, 'autoRun'>,
  ) {}

  async run(): Promise<void> {
    if (this.settings.autoRun) await this.runner.run();
  }
}
