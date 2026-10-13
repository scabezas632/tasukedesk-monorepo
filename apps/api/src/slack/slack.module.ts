import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection } from 'mongoose';
import { IdentityModule } from '../identity/identity.module.js';
import { AgentAuthGuard } from '../identity/infrastructure/http/agent-auth.guard.js';
import { SingleModeGuard } from '../installation/infrastructure/http/single-mode.guard.js';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { SlackTokenVerifier } from './application/ports/slack-app.js';
import { ConnectSlackApp, DisconnectSlackApp, GetSlackApp } from './application/slack-app.js';
import { SlackAppController } from './infrastructure/http/slack-app.controller.js';
import { InstallationSlackApp } from './infrastructure/installation-slack-app.js';
import { installationSlackAppModelOf, MongoInstallationSlackAppStore } from './infrastructure/persistence/installation-slack-app.store.js';
import { slackConfig } from './infrastructure/slack.config.js';
import { WebApiSlackTokenVerifier } from './infrastructure/web-api/slack-token-verifier.js';
import { SlackWebClients } from './infrastructure/web-api/slack-web-clients.js';
import { AcknowledgeOnlySink } from './application/acknowledge-only.sink.js';
import type { SlackEnvelopeSink } from './application/ports/slack-envelope.js';
import { MongoSlackConnectionLease } from './infrastructure/socket/mongo-slack-connection-lease.js';
import { SlackConnectionLifecycle } from './infrastructure/socket/slack-connection.lifecycle.js';
import { SlackConnectionSupervisor } from './infrastructure/socket/slack-connection.supervisor.js';
import { SocketModeOpener } from './infrastructure/socket/socket-mode.opener.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { INSTALLATION_SLACK_APP, SLACK_CONNECTION_SUPERVISOR, SLACK_ENVELOPE_SINK, SLACK_TOKEN_VERIFIER, SLACK_WEB_CLIENTS } from './slack.tokens.js';

/**
 * Slack, an optional integration of the agents (ADR-0037, ADR-0054): the installation's own app, its two tokens saved sealed from the «Instalación» page. An
 * installation without them runs without Slack: nothing here is required by any use case of another context.
 */
@Module({
  imports: [MongoModule, SharedModule, SecretSealingModule, IdentityModule, ConfigModule.forFeature(slackConfig), ConfigModule.forFeature(tenancyConfig)],
  controllers: [SlackAppController],
  providers: [
    AgentAuthGuard,
    SingleModeGuard,
    {
      provide: INSTALLATION_SLACK_APP,
      useFactory: (tenancy: ConfigType<typeof tenancyConfig>, directory: Connection, sealer: SecretSealer) =>
        new InstallationSlackApp({ store: new MongoInstallationSlackAppStore(installationSlackAppModelOf(directory)), sealer, enabled: tenancy.mode === TenancyMode.SINGLE }),
      inject: [tenancyConfig.KEY, DIRECTORY_CONNECTION, SECRET_SEALER],
    },
    { provide: SLACK_WEB_CLIENTS, useFactory: (config: ConfigType<typeof slackConfig>) => new SlackWebClients({ apiUrl: config.apiUrl, timeoutMs: config.timeoutMs }), inject: [slackConfig.KEY] },
    { provide: SLACK_TOKEN_VERIFIER, useFactory: (clients: SlackWebClients): SlackTokenVerifier => new WebApiSlackTokenVerifier(clients), inject: [SLACK_WEB_CLIENTS] },
    { provide: GetSlackApp, useFactory: (app: InstallationSlackApp) => new GetSlackApp(app), inject: [INSTALLATION_SLACK_APP] },
    {
      provide: ConnectSlackApp,
      useFactory: (app: InstallationSlackApp, verifier: SlackTokenVerifier, clock: Clock) => new ConnectSlackApp(app, verifier, clock),
      inject: [INSTALLATION_SLACK_APP, SLACK_TOKEN_VERIFIER, CLOCK],
    },
    { provide: DisconnectSlackApp, useFactory: (app: InstallationSlackApp) => new DisconnectSlackApp(app), inject: [INSTALLATION_SLACK_APP] },
    // ADR-0054 §4: one Socket Mode connection per installation, in the replica that holds the lease. SP-18 only acknowledges what comes in.
    { provide: SLACK_ENVELOPE_SINK, useFactory: (): SlackEnvelopeSink => new AcknowledgeOnlySink() },
    {
      provide: SLACK_CONNECTION_SUPERVISOR,
      useFactory: (app: InstallationSlackApp, directory: Connection, sink: SlackEnvelopeSink, clock: Clock, config: ConfigType<typeof slackConfig>) => {
        const logger = new NestAppLogger('SlackConnection');
        return new SlackConnectionSupervisor(app, new MongoSlackConnectionLease(directory), new SocketModeOpener({ apiUrl: config.apiUrl, logger }), sink, clock, logger, {
          holderId: `${hostname()}:${process.pid}:${randomUUID()}`,
        });
      },
      inject: [INSTALLATION_SLACK_APP, DIRECTORY_CONNECTION, SLACK_ENVELOPE_SINK, CLOCK, slackConfig.KEY],
    },
    SlackConnectionLifecycle,
  ],
  exports: [INSTALLATION_SLACK_APP],
})
export class SlackModule {}
