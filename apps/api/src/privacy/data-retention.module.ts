import { Module } from '@nestjs/common';
import type { FactoryProvider, Type } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ProductsModule } from '../products/products.module.js';
import { PRODUCT_EXISTENCE_DIRECTORY } from '../products/products.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { DELIVERED_EVENTS, EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { ConfigureDataRetention, GetDataRetention, PreviewDataRetention } from './application/data-retention.js';
import type { DataRetentionDeps } from './application/data-retention.js';
import { DeleteExpiredRecords } from './application/expired-records-deleting.js';
import { EraseExpiredTickets } from './application/expired-tickets-erasing.js';
import type { HeldBackDeps } from './application/held-back.js';
import { EraseIdleContacts } from './application/idle-contacts-erasing.js';
import type { ExpiredRecords } from './application/ports/expired-records.js';
import type { ExpiredTickets } from './application/ports/expired-tickets.js';
import type { ExternalCopySources } from './application/ports/external-copies.js';
import type { ExternalRemovals } from './application/ports/external-removals.js';
import type { IdleContacts } from './application/ports/idle-contacts.js';
import type { PersonDirectory } from './application/ports/person-directory.js';
import type { PeopleWithTickets, PersonTickets } from './application/ports/person-tickets.js';
import type { PersonalDataHolders } from './application/ports/personal-data-holder.js';
import type { PersonalDataRequestReader } from './application/ports/personal-data-request.reader.js';
import { PrivacyPolicy } from './application/privacy.policy.js';
import { ApplyRetention } from './application/retention-applying.js';
import type { DataRetentionRepository } from './domain/data-retention.repository.js';
import { ExternalCopiesModule } from './external-copies.module.js';
import { DataRetentionController } from './infrastructure/http/data-retention.controller.js';
import { RetentionTaskRegistration } from './infrastructure/scheduling/retention-task-registration.js';
import { PersonalDataHoldersModule } from './personal-data-holders.module.js';
import { PrivacyStoreModule } from './privacy-store.module.js';
import { DATA_RETENTION_DEPS, DATA_RETENTION_STORE, EXPIRED_AUDIT_ENTRIES, EXPIRED_TICKETS, EXTERNAL_COPY_SOURCES, EXTERNAL_REMOVALS, HELD_BACK_DEPS, IDLE_CONTACTS, PERSON_DIRECTORY, PERSON_TICKETS, PERSONAL_DATA_HOLDERS, PERSONAL_DATA_REQUEST_STORE } from './privacy.tokens.js';

const keeps = <T>(type: Type<T> & (new (deps: DataRetentionDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: DataRetentionDeps) => new type(deps),
  inject: [DATA_RETENTION_DEPS],
});

/** How long the organization keeps its data and the task that deletes the rest (ADR-0191 §6), «Retención de datos» in the panel: Nest wiring only. */
@Module({
  imports: [SharedModule, MongoModule, EventingModule, SchedulingModule, AuditModule, PrivacyStoreModule, ExternalCopiesModule, PersonalDataHoldersModule, IdentityModule, ProductsModule, ContactsModule, TicketStoreModule],
  controllers: [DataRetentionController],
  providers: [
    {
      provide: HELD_BACK_DEPS,
      useFactory: (requests: PersonalDataRequestReader, people: PersonDirectory, personTickets: PersonTickets): HeldBackDeps => ({ requests, people, personTickets }),
      inject: [PERSONAL_DATA_REQUEST_STORE, PERSON_DIRECTORY, PERSON_TICKETS],
    },
    {
      provide: DATA_RETENTION_DEPS,
      useFactory: (held: HeldBackDeps, retention: DataRetentionRepository, expired: ExpiredTickets, products: DataRetentionDeps['products'], scheduler: Scheduler, unitOfWork: UnitOfWork, contexts: DomainContextFactory, clock: Clock): DataRetentionDeps => ({
        ...held,
        retention,
        expired,
        products,
        policy: new PrivacyPolicy(),
        scheduler,
        unitOfWork,
        contexts,
        clock,
      }),
      inject: [HELD_BACK_DEPS, DATA_RETENTION_STORE, EXPIRED_TICKETS, PRODUCT_EXISTENCE_DIRECTORY, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK],
    },
    ...[GetDataRetention, PreviewDataRetention, ConfigureDataRetention].map((type) => keeps<unknown>(type)),
    {
      provide: EraseExpiredTickets,
      useFactory: (held: HeldBackDeps, expired: ExpiredTickets, holders: PersonalDataHolders, external: ExternalCopySources, removals: ExternalRemovals, scheduler: Scheduler, ids: IdGenerator) =>
        new EraseExpiredTickets({ ...held, expired, holders, external, removals, scheduler, ids, logger: new NestAppLogger(ApplyRetention.name) }),
      inject: [HELD_BACK_DEPS, EXPIRED_TICKETS, PERSONAL_DATA_HOLDERS, EXTERNAL_COPY_SOURCES, EXTERNAL_REMOVALS, SCHEDULER, ID_GENERATOR],
    },
    {
      provide: ApplyRetention,
      useFactory: (held: HeldBackDeps, retention: DataRetentionRepository, tickets: EraseExpiredTickets, idle: IdleContacts, personTickets: PersonTickets & PeopleWithTickets, holders: PersonalDataHolders, delivered: ExpiredRecords, trail: ExpiredRecords, events: EventRecorder, contexts: DomainContextFactory) => {
        const logger = new NestAppLogger(ApplyRetention.name);
        const steps = [
          tickets, // the first: they are what keeps a contact
          new EraseIdleContacts({ ...held, idle, personTickets, holders, logger }),
          new DeleteExpiredRecords('EVENTS', delivered),
          new DeleteExpiredRecords('AUDIT', trail),
        ];
        return new ApplyRetention({ retention, steps, events, contexts, logger });
      },
      inject: [HELD_BACK_DEPS, DATA_RETENTION_STORE, EraseExpiredTickets, IDLE_CONTACTS, PERSON_TICKETS, PERSONAL_DATA_HOLDERS, DELIVERED_EVENTS, EXPIRED_AUDIT_ENTRIES, EVENT_RECORDER, DOMAIN_CONTEXT_FACTORY],
    },
    RetentionTaskRegistration,
  ],
})
export class DataRetentionModule {}
