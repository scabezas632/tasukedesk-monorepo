import { Module } from '@nestjs/common';
import type { FactoryProvider, Type } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { IdentityModule } from '../identity/identity.module.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ChangeMonitoringConnection, CreateMonitoringConnection, EndPreviousMonitoringKey, RevokeMonitoringConnection, RotateMonitoringKey } from './application/monitoring-administration.js';
import type { MonitoringAdministrationDeps } from './application/monitoring-administration.js';
import { GetMonitoringConnection, ListMonitoringConnections } from './application/monitoring-reading.js';
import type { MonitoringReadingDeps } from './application/monitoring-reading.js';
import { MonitoringPolicy } from './application/monitoring.policy.js';
import type { BulletinAgentNames } from './application/ports/bulletin-agent-names.js';
import type { MonitoringConnectionReader } from './application/ports/monitoring-connection.reader.js';
import type { MonitoringKeySecrets } from './application/ports/monitoring-key-secrets.js';
import { BulletinsStoreModule } from './bulletins-store.module.js';
import { BULLETIN_AGENT_NAMES, MONITORING_CONNECTION_STORE, MONITORING_DEPS, MONITORING_KEY_SECRETS, MONITORING_SIGNALS_URL } from './bulletins.tokens.js';
import type { MonitoringConnectionRepository } from './domain/monitoring-connection.repository.js';
import { CryptoMonitoringKeySecrets } from './infrastructure/crypto-monitoring-key-secrets.js';
import { MonitoringConnectionsController } from './infrastructure/http/monitoring-connections.controller.js';

type MonitoringDeps = MonitoringAdministrationDeps & MonitoringReadingDeps;
const useCase = <T>(type: Type<T> & (new (deps: MonitoringDeps) => T)): FactoryProvider<T> => ({ provide: type, useFactory: (deps: MonitoringDeps) => new type(deps), inject: [MONITORING_DEPS] });

/** The monitoring of Shirase (ADR-0173 §6): Nest wiring only. A module of its own beside `BulletinsModule`, whose stores it shares. */
@Module({
  imports: [SharedModule, MongoModule, BulletinsStoreModule, IdentityModule, ConfigModule.forFeature(apiPublicUrlConfig)],
  controllers: [MonitoringConnectionsController],
  providers: [
    { provide: MONITORING_KEY_SECRETS, useClass: CryptoMonitoringKeySecrets },
    {
      provide: MONITORING_SIGNALS_URL,
      useFactory: ({ publicUrl }: ConfigType<typeof apiPublicUrlConfig>): string | null => (publicUrl === undefined ? null : `${publicUrl}/v1/monitoring/signals`),
      inject: [apiPublicUrlConfig.KEY],
    },
    {
      provide: MONITORING_DEPS,
      useFactory: (
        connections: MonitoringConnectionRepository & MonitoringConnectionReader,
        secrets: MonitoringKeySecrets,
        agents: BulletinAgentNames,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        clock: Clock,
      ): MonitoringDeps => ({ connections, reader: connections, signals: { ignoredSince: () => Promise.resolve(new Map()) }, secrets, agents, policy: new MonitoringPolicy(), unitOfWork, contexts, clock }),
      inject: [MONITORING_CONNECTION_STORE, MONITORING_KEY_SECRETS, BULLETIN_AGENT_NAMES, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK],
    },
    ...[ListMonitoringConnections, GetMonitoringConnection, CreateMonitoringConnection, ChangeMonitoringConnection].map((type) => useCase<unknown>(type)),
    ...[RotateMonitoringKey, EndPreviousMonitoringKey, RevokeMonitoringConnection].map((type) => useCase<unknown>(type)),
  ],
})
export class MonitoringModule {}
