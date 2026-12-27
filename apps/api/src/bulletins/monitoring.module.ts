import { Module } from '@nestjs/common';
import type { FactoryProvider, Type } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection } from 'mongoose';
import { IdentityModule } from '../identity/identity.module.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { MongoRateLimiter, RateLimitWindowSchema } from '../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../shared/infrastructure/mongo-rate-limiter.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { AuthenticateMonitoringKey } from './application/authenticate-monitoring-key.js';
import { ChangeMonitoringConnection, CreateMonitoringConnection, EndPreviousMonitoringKey, RevokeMonitoringConnection, RotateMonitoringKey } from './application/monitoring-administration.js';
import type { MonitoringAdministrationDeps } from './application/monitoring-administration.js';
import { GetMonitoringConnection, ListMonitoringConnections, ListMonitoringSignals } from './application/monitoring-reading.js';
import type { MonitoringReadingDeps } from './application/monitoring-reading.js';
import { MonitoringPolicy } from './application/monitoring.policy.js';
import { AddMonitoredServices, AssignMonitoredService, ListMonitoredServices, RemoveMonitoredService } from './application/monitored-services.js';
import type { MonitoredServiceDeps, MonitoredServiceReadingDeps } from './application/monitored-services.js';
import { AnnounceDraft } from './application/announce-draft.js';
import type { AlertedIncidents } from './application/ports/alerted-incidents.js';
import type { BulletinAgentNames } from './application/ports/bulletin-agent-names.js';
import type { BulletinPublishers } from './application/ports/bulletin-publishers.js';
import type { BulletinReader } from './application/ports/bulletin.reader.js';
import type { BulletinNotifier } from './application/ports/bulletin.notifier.js';
import type { MonitoredServiceReader } from './application/ports/monitored-service.reader.js';
import type { MonitoringAlerts } from './application/ports/monitoring-alerts.js';
import type { MonitoringConnectionReader } from './application/ports/monitoring-connection.reader.js';
import type { MonitoringKeySecrets } from './application/ports/monitoring-key-secrets.js';
import type { MonitoringSignals } from './application/ports/monitoring-signals.js';
import { ProcessMonitoringSignal } from './application/process-monitoring-signal.js';
import { MONITORING_SIGNALS_PER_MINUTE, ReceiveMonitoringSignal } from './application/receive-monitoring-signal.js';
import { DiscardRecoveredDraft } from './application/recovered-drafts.js';
import { BulletinsStoreModule } from './bulletins-store.module.js';
import {
  BULLETIN_AGENT_NAMES,
  BULLETIN_NOTIFIER,
  BULLETIN_PUBLISHERS,
  BULLETIN_STORE,
  MONITORED_SERVICE_STORE,
  MONITORING_ALERT_STORE,
  MONITORING_CONNECTION_STORE,
  MONITORING_DEPS,
  MONITORING_KEY_SECRETS,
  MONITORING_SIGNAL_RATE_LIMITER,
  MONITORING_SIGNAL_STORE,
  MONITORING_SIGNALS_URL,
  SERVICE_CATALOG_REPOSITORY,
} from './bulletins.tokens.js';
import type { BulletinRepository } from './domain/bulletin.repository.js';
import type { MonitoredServiceRepository } from './domain/monitored-service.repository.js';
import type { MonitoringConnectionRepository } from './domain/monitoring-connection.repository.js';
import type { ServiceCatalogRepository } from './domain/service-catalog.repository.js';
import { CryptoMonitoringKeySecrets } from './infrastructure/crypto-monitoring-key-secrets.js';
import { MonitoredServicesController } from './infrastructure/http/monitored-services.controller.js';
import { MonitoringConnectionsController } from './infrastructure/http/monitoring-connections.controller.js';
import { MONITORING_SIGNALS_PATH } from './infrastructure/http/monitoring-signal-body.js';
import { MonitoringSignalsController } from './infrastructure/http/monitoring-signals.controller.js';
import { JsonMonitoringSignalReader } from './infrastructure/json-monitoring-signal.reader.js';
import { MonitoringTaskRegistration } from './infrastructure/scheduling/monitoring-task-registration.js';

type MonitoringDeps = MonitoringAdministrationDeps & MonitoringReadingDeps & MonitoredServiceDeps & MonitoredServiceReadingDeps;
const useCase = <T>(type: Type<T> & (new (deps: MonitoringDeps) => T)): FactoryProvider<T> => ({ provide: type, useFactory: (deps: MonitoringDeps) => new type(deps), inject: [MONITORING_DEPS] });

/** The monitoring of Shirase (ADR-0173 §6, §7): Nest wiring only. A module of its own beside `BulletinsModule`, whose stores it shares. */
@Module({
  imports: [SharedModule, MongoModule, SchedulingModule, BulletinsStoreModule, IdentityModule, NotificationsModule, ConfigModule.forFeature(apiPublicUrlConfig)],
  controllers: [MonitoringConnectionsController, MonitoringSignalsController, MonitoredServicesController],
  providers: [
    { provide: MONITORING_KEY_SECRETS, useClass: CryptoMonitoringKeySecrets },
    {
      provide: MONITORING_SIGNALS_URL,
      useFactory: ({ publicUrl }: ConfigType<typeof apiPublicUrlConfig>): string | null => (publicUrl === undefined ? null : `${publicUrl}${MONITORING_SIGNALS_PATH}`),
      inject: [apiPublicUrlConfig.KEY],
    },
    {
      provide: MONITORING_DEPS,
      useFactory: (
        connections: MonitoringConnectionRepository & MonitoringConnectionReader,
        signals: MonitoringSignals,
        services: MonitoredServiceRepository & MonitoredServiceReader,
        bulletins: BulletinReader,
        catalogs: ServiceCatalogRepository,
        secrets: MonitoringKeySecrets,
        agents: BulletinAgentNames,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        clock: Clock,
      ): MonitoringDeps => ({ connections, reader: connections, signals, services, table: services, bulletins, catalogs, secrets, agents, policy: new MonitoringPolicy(), unitOfWork, contexts, clock }),
      inject: [
        ...[MONITORING_CONNECTION_STORE, MONITORING_SIGNAL_STORE, MONITORED_SERVICE_STORE, BULLETIN_STORE, SERVICE_CATALOG_REPOSITORY],
        ...[MONITORING_KEY_SECRETS, BULLETIN_AGENT_NAMES, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK],
      ],
    },
    ...[ListMonitoringConnections, GetMonitoringConnection, ListMonitoringSignals].map((type) => useCase<unknown>(type)),
    ...[CreateMonitoringConnection, ChangeMonitoringConnection, RotateMonitoringKey, EndPreviousMonitoringKey, RevokeMonitoringConnection].map((type) => useCase<unknown>(type)),
    ...[ListMonitoredServices, AddMonitoredServices, AssignMonitoredService, RemoveMonitoredService].map((type) => useCase<unknown>(type)),
    {
      provide: AuthenticateMonitoringKey,
      useFactory: (connections: MonitoringConnectionRepository, secrets: MonitoringKeySecrets, clock: Clock) => new AuthenticateMonitoringKey(connections, secrets, clock),
      inject: [MONITORING_CONNECTION_STORE, MONITORING_KEY_SECRETS, CLOCK],
    },
    // Its windows live with those of the other shared limiters (`rate_limit_windows`, the directory database); the same schema object, so Mongoose hands back the model that exists.
    {
      provide: MONITORING_SIGNAL_RATE_LIMITER,
      useFactory: (directory: Connection, clock: Clock): RateLimiter =>
        new MongoRateLimiter(directory.model<RateLimitWindowDoc>('RateLimitWindow', RateLimitWindowSchema), clock, { name: 'monitoring-signals', limit: MONITORING_SIGNALS_PER_MINUTE, windowSeconds: 60 }),
      inject: [DIRECTORY_CONNECTION, CLOCK],
    },
    {
      provide: ReceiveMonitoringSignal,
      useFactory: (connections: MonitoringConnectionReader, signals: MonitoringSignals, scheduler: Scheduler, pace: RateLimiter, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new ReceiveMonitoringSignal({ connections, messages: new JsonMonitoringSignalReader(), signals, scheduler, pace, unitOfWork, contexts }),
      inject: [MONITORING_CONNECTION_STORE, MONITORING_SIGNAL_STORE, SCHEDULER, MONITORING_SIGNAL_RATE_LIMITER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ProcessMonitoringSignal,
      useFactory: (
        signals: MonitoringSignals,
        services: MonitoredServiceRepository,
        catalogs: ServiceCatalogRepository,
        alerts: MonitoringAlerts,
        bulletins: BulletinRepository & AlertedIncidents,
        scheduler: Scheduler,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
      ) => new ProcessMonitoringSignal({ signals, services, catalogs, alerts, bulletins, scheduler, unitOfWork, contexts }),
      inject: [MONITORING_SIGNAL_STORE, MONITORED_SERVICE_STORE, SERVICE_CATALOG_REPOSITORY, MONITORING_ALERT_STORE, BULLETIN_STORE, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: AnnounceDraft,
      useFactory: (bulletins: BulletinRepository, catalogs: ServiceCatalogRepository, publishers: BulletinPublishers, notifier: BulletinNotifier) => new AnnounceDraft({ bulletins, catalogs, publishers, notifier }),
      inject: [BULLETIN_STORE, SERVICE_CATALOG_REPOSITORY, BULLETIN_PUBLISHERS, BULLETIN_NOTIFIER],
    },
    {
      provide: DiscardRecoveredDraft,
      useFactory: (bulletins: BulletinRepository & AlertedIncidents, unitOfWork: UnitOfWork, contexts: DomainContextFactory) => new DiscardRecoveredDraft({ bulletins, unitOfWork, contexts }),
      inject: [BULLETIN_STORE, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    MonitoringTaskRegistration,
  ],
})
export class MonitoringModule {}
