import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { MongoModule } from '../persistence/mongo.module.js';
import { migrationsConfig } from './migrations.config.js';
import { MIGRATION_RUNNER } from './migrations.tokens.js';
import type { MigrationRunner } from './migration-runner.js';

/** Only the connection and the runner: the `migrate` command builds no other module, so it seeds, serves and dispatches nothing. */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), MongoModule],
})
export class MigrateCommandModule {}

/**
 * `node dist/main.js migrate` (the image's `migrate` role): runs the pending migrations and returns, for an operator who migrates as its own step before
 * starting the new version (docs/14). Starting the context opens the connection, which already runs them when `MIGRATIONS_AUTO_RUN` is on; otherwise they
 * run here. Either way they run once, and a failure rejects (the process exits non-zero).
 */
export async function runMigrateCommand(): Promise<void> {
  const context = await NestFactory.createApplicationContext(MigrateCommandModule, { abortOnError: false });
  try {
    const settings = context.get<ConfigType<typeof migrationsConfig>>(migrationsConfig.KEY);
    if (!settings.autoRun) await context.get<MigrationRunner>(MIGRATION_RUNNER).run();
  } finally {
    await context.close();
  }
}
