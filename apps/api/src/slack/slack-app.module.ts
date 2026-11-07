import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection } from 'mongoose';
import type { SlackConnection } from '../installation/application/ports/slack-connection.js';
import { SLACK_CONNECTION } from '../installation/installation.tokens.js';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import { InstallationSlackApp } from './infrastructure/installation-slack-app.js';
import { InstallationSlackConnection } from './infrastructure/installation-slack-connection.js';
import { installationSlackAppModelOf, MongoInstallationSlackAppStore } from './infrastructure/persistence/installation-slack-app.store.js';
import { INSTALLATION_SLACK_APP } from './slack.tokens.js';

/**
 * The installation's Slack app (ADR-0054 §3) and whether it is connected (`SlackConnection`, ADR-0077 §8), apart from the rest of Slack: it imports nothing of
 * another context, so the installation context reads the connection (the MCP clients setting) without a module cycle (`SlackModule` imports the integration
 * settings). One instance per application: `SlackModule` imports and re-exports it.
 */
@Module({
  imports: [MongoModule, SecretSealingModule, ConfigModule.forFeature(tenancyConfig)],
  providers: [
    {
      provide: INSTALLATION_SLACK_APP,
      useFactory: (tenancy: ConfigType<typeof tenancyConfig>, directory: Connection, sealer: SecretSealer) =>
        new InstallationSlackApp({
          store: new MongoInstallationSlackAppStore(installationSlackAppModelOf(directory)),
          sealer,
          enabled: tenancy.mode === TenancyMode.SINGLE,
          logger: new NestAppLogger('SlackApp'),
        }),
      inject: [tenancyConfig.KEY, DIRECTORY_CONNECTION, SECRET_SEALER],
    },
    { provide: SLACK_CONNECTION, useFactory: (app: InstallationSlackApp): SlackConnection => new InstallationSlackConnection(app), inject: [INSTALLATION_SLACK_APP] },
  ],
  exports: [INSTALLATION_SLACK_APP, SLACK_CONNECTION],
})
export class SlackAppModule {}
