import { Module } from '@nestjs/common';
import type { FactoryProvider, Type } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import { EraseText, KeepTicket, LeaveText, MarkPerson, StopKeepingTicket } from './application/erasure-planning.js';
import type { ErasurePlanningDeps } from './application/erasure-planning.js';
import { PreviewErasure } from './application/erasure-preview.js';
import { CancelErasure, ConfirmErasure, RetryErasure, RunErasure, SettleExternalCopies } from './application/erasure-running.js';
import { FindPerson } from './application/person-search.js';
import { GetPersonalDataRequest, ListPersonalDataRequests } from './application/personal-data-request-reading.js';
import type { PersonalDataRequestReadingDeps } from './application/personal-data-request-reading.js';
import { AnswerPersonalDataRequest, CheckRequesterIdentity, ExtendPersonalDataRequest, OpenPersonalDataRequest, RejectPersonalDataRequest } from './application/personal-data-request-writing.js';
import type { PersonalDataRequestWritingDeps } from './application/personal-data-request-writing.js';
import type { ErasureRegister } from './application/ports/erasure-register.js';
import type { ExternalCopySources } from './application/ports/external-copies.js';
import type { PersonDirectory } from './application/ports/person-directory.js';
import type { PersonTickets } from './application/ports/person-tickets.js';
import type { PersonalDataHolders } from './application/ports/personal-data-holder.js';
import type { PersonalDataRequestReader } from './application/ports/personal-data-request.reader.js';
import type { PrivacyAgentNames } from './application/ports/privacy-agent-names.js';
import type { PrivacyOfficers } from './application/ports/privacy-officers.js';
import type { PrivacyNotifier } from './application/ports/privacy.notifier.js';
import type { RequestTicketDirectory } from './application/ports/request-ticket.directory.js';
import { PrivacyPolicy } from './application/privacy.policy.js';
import { RemindOfRequest } from './application/request-reminders.js';
import type { PersonalDataRequestRepository } from './domain/personal-data-request.repository.js';
import { ErasureRegisterModule } from './erasure-register.module.js';
import { ExternalCopiesModule } from './external-copies.module.js';
import { ErasurePlansController } from './infrastructure/http/erasure-plans.controller.js';
import { PersonalDataRequestsController } from './infrastructure/http/personal-data-requests.controller.js';
import { PrivacyTaskRegistration } from './infrastructure/scheduling/privacy-task-registration.js';
import { RepositoryRequestTicketDirectory } from './infrastructure/ticketing/repository-request-ticket.directory.js';
import { PersonalDataHoldersModule } from './personal-data-holders.module.js';
import { PrivacyStoreModule } from './privacy-store.module.js';
import { ERASURE_PLANNING_DEPS, ERASURE_REGISTER, EXTERNAL_COPY_SOURCES, PERSON_DIRECTORY, PERSON_TICKETS, PERSONAL_DATA_HOLDERS, PERSONAL_DATA_REQUEST_STORE, PRIVACY_AGENT_NAMES, PRIVACY_NOTIFIER, PRIVACY_OFFICERS, PRIVACY_READING_DEPS, PRIVACY_WRITING_DEPS, REQUEST_TICKET_DIRECTORY } from './privacy.tokens.js';

const writes = <T>(type: Type<T> & (new (deps: PersonalDataRequestWritingDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: PersonalDataRequestWritingDeps) => new type(deps),
  inject: [PRIVACY_WRITING_DEPS],
});
const reads = <T>(type: Type<T> & (new (deps: PersonalDataRequestReadingDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: PersonalDataRequestReadingDeps) => new type(deps),
  inject: [PRIVACY_READING_DEPS],
});
const plans = <T>(type: Type<T> & (new (deps: ErasurePlanningDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: ErasurePlanningDeps) => new type(deps),
  inject: [ERASURE_PLANNING_DEPS],
});

/** The rights over personal data (ADR-0191), «Privacidad» in the panel: Nest wiring only. */
@Module({
  imports: [SharedModule, MongoModule, SchedulingModule, PrivacyStoreModule, ExternalCopiesModule, PersonalDataHoldersModule, ErasureRegisterModule, IdentityModule, NotificationsModule, ContactsModule, TicketStoreModule],
  controllers: [PersonalDataRequestsController, ErasurePlansController],
  providers: [
    { provide: REQUEST_TICKET_DIRECTORY, useFactory: (tickets: TicketRepository) => new RepositoryRequestTicketDirectory(tickets), inject: [TICKET_REPOSITORY] },
    {
      provide: PRIVACY_WRITING_DEPS,
      useFactory: (requests: PersonalDataRequestRepository, tickets: RequestTicketDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory, scheduler: Scheduler): PersonalDataRequestWritingDeps => ({
        requests,
        tickets,
        policy: new PrivacyPolicy(),
        unitOfWork,
        contexts,
        scheduler,
      }),
      inject: [PERSONAL_DATA_REQUEST_STORE, REQUEST_TICKET_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, SCHEDULER],
    },
    {
      provide: PRIVACY_READING_DEPS,
      useFactory: (reader: PersonalDataRequestReader & PersonalDataRequestRepository, agents: PrivacyAgentNames): PersonalDataRequestReadingDeps => ({ reader, agents, policy: new PrivacyPolicy() }),
      inject: [PERSONAL_DATA_REQUEST_STORE, PRIVACY_AGENT_NAMES],
    },
    {
      provide: ERASURE_PLANNING_DEPS,
      useFactory: (writing: PersonalDataRequestWritingDeps, people: PersonDirectory, personTickets: PersonTickets, external: ExternalCopySources, scheduler: Scheduler): ErasurePlanningDeps => ({ ...writing, people, personTickets, external, scheduler }),
      inject: [PRIVACY_WRITING_DEPS, PERSON_DIRECTORY, PERSON_TICKETS, EXTERNAL_COPY_SOURCES, SCHEDULER],
    },
    {
      provide: RemindOfRequest,
      useFactory: (requests: PersonalDataRequestRepository, officers: PrivacyOfficers, notifier: PrivacyNotifier) => new RemindOfRequest({ requests, officers, notifier }),
      inject: [PERSONAL_DATA_REQUEST_STORE, PRIVACY_OFFICERS, PRIVACY_NOTIFIER],
    },
    {
      provide: RunErasure,
      useFactory: (planning: ErasurePlanningDeps, holders: PersonalDataHolders, register: ErasureRegister, officers: PrivacyOfficers, notifier: PrivacyNotifier) => new RunErasure({ ...planning, holders, register, officers, notifier, logger: new NestAppLogger(RunErasure.name) }),
      inject: [ERASURE_PLANNING_DEPS, PERSONAL_DATA_HOLDERS, ERASURE_REGISTER, PRIVACY_OFFICERS, PRIVACY_NOTIFIER],
    },
    PrivacyTaskRegistration,
    ...[OpenPersonalDataRequest, CheckRequesterIdentity, ExtendPersonalDataRequest, AnswerPersonalDataRequest, RejectPersonalDataRequest].map((type) => writes<unknown>(type)),
    ...[FindPerson, MarkPerson, KeepTicket, StopKeepingTicket, EraseText, LeaveText, PreviewErasure, ConfirmErasure, CancelErasure, RetryErasure, SettleExternalCopies].map((type) => plans<unknown>(type)),
    ...[ListPersonalDataRequests, GetPersonalDataRequest].map((type) => reads<unknown>(type)),
  ],
})
export class PrivacyModule {}
