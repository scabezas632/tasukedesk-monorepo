import { Module } from '@nestjs/common';
import type { FactoryProvider, Type } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TICKET_AGENT_DIRECTORY } from '../identity/identity.tokens.js';
import { OrganizationAttachmentRetention } from '../installation/application/attachment-retention.js';
import { RetentionSettingsModule } from '../installation/retention-settings.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';
import type { AgentTimeZoneDirectory } from '../ticketing/application/ports/agent.directory.js';
import type { AttachmentStore } from '../ticketing/application/ports/attachment.store.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { ATTACHMENT_STORE, TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import { DeleteDataFile, PrepareDataFile } from './application/data-file-running.js';
import type { DataFileRunningDeps } from './application/data-file-running.js';
import { CorrectPerson, PreviewCorrection } from './application/correcting.js';
import type { CorrectingDeps } from './application/correcting.js';
import { AskDataFile, DownloadDataFile, PreviewDisclosure, ReadInternalTexts, WriteExtract } from './application/disclosing.js';
import type { DisclosingDeps } from './application/disclosing.js';
import { EraseText, KeepTicket, LeaveText, MarkPerson, StopKeepingTicket } from './application/erasure-planning.js';
import type { ErasurePlanningDeps } from './application/erasure-planning.js';
import { PreviewErasure } from './application/erasure-preview.js';
import { CancelErasure, ConfirmErasure, RetryErasure, RunErasure, SettleExternalCopies } from './application/erasure-running.js';
import { ListExpiredCopies, RemoveExternalCopy, RetryExpiredCopies, RetryExternalCopies, SettleExpiredCopies } from './application/external-copies-removing.js';
import type { ExternalCopiesDeps } from './application/external-copies-removing.js';
import { AcceptTicket, FreezeMissingTickets, FreezePerson, ListFrozenContacts, PreviewFreeze, StopAcceptingTicket, UnfreezeContact } from './application/freezing.js';
import type { FreezingDeps } from './application/freezing.js';
import { FindPerson } from './application/person-search.js';
import { GetPersonalDataRequest, ListPersonalDataRequests } from './application/personal-data-request-reading.js';
import type { PersonalDataRequestReadingDeps } from './application/personal-data-request-reading.js';
import { AnswerPersonalDataRequest, CheckRequesterIdentity, ExtendPersonalDataRequest, OpenPersonalDataRequest, RejectPersonalDataRequest } from './application/personal-data-request-writing.js';
import type { PersonalDataRequestWritingDeps } from './application/personal-data-request-writing.js';
import type { ContactCorrector, TicketCorrector } from './application/ports/correctors.js';
import type { ErasureRegister } from './application/ports/erasure-register.js';
import type { ExternalCopySources } from './application/ports/external-copies.js';
import type { ExternalRemovals } from './application/ports/external-removals.js';
import type { ContactFreezer, TicketFreezer } from './application/ports/freezers.js';
import type { PersonConversations, PersonDataSources } from './application/ports/person-data.js';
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
import { AttachmentDataFileStore } from './infrastructure/data-file/attachment-data-file.store.js';
import { dataFile } from './infrastructure/data-file/data-file.js';
import { CorrectionsController } from './infrastructure/http/corrections.controller.js';
import { DisclosuresController } from './infrastructure/http/disclosures.controller.js';
import { ErasurePlansController } from './infrastructure/http/erasure-plans.controller.js';
import { ExpiredCopiesController } from './infrastructure/http/expired-copies.controller.js';
import { FreezesController } from './infrastructure/http/freezes.controller.js';
import { PersonalDataRequestsController } from './infrastructure/http/personal-data-requests.controller.js';
import { InstallationOrganizationFacts } from './infrastructure/organization/installation-organization-facts.js';
import { PrivacyTaskRegistration } from './infrastructure/scheduling/privacy-task-registration.js';
import { RepositoryRequestTicketDirectory } from './infrastructure/ticketing/repository-request-ticket.directory.js';
import { PersonalDataHoldersModule } from './personal-data-holders.module.js';
import { PrivacyStoreModule } from './privacy-store.module.js';
import { CONTACT_CORRECTOR, CONTACT_FREEZER, CORRECTING_DEPS, DATA_FILE_RUNNING_DEPS, DISCLOSING_DEPS, ERASURE_PLANNING_DEPS, ERASURE_REGISTER, EXTERNAL_COPIES_DEPS, EXTERNAL_COPY_SOURCES, EXTERNAL_REMOVALS, FREEZING_DEPS, PERSON_CONVERSATIONS, PERSON_DATA_SOURCES, PERSON_DIRECTORY, PERSON_TICKETS, PERSONAL_DATA_HOLDERS, PERSONAL_DATA_REQUEST_STORE, PRIVACY_AGENT_NAMES, PRIVACY_NOTIFIER, PRIVACY_OFFICERS, PRIVACY_READING_DEPS, PRIVACY_WRITING_DEPS, REQUEST_TICKET_DIRECTORY, TICKET_CORRECTOR, TICKET_FREEZER } from './privacy.tokens.js';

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
const removes = <T>(type: Type<T> & (new (deps: ExternalCopiesDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: ExternalCopiesDeps) => new type(deps),
  inject: [EXTERNAL_COPIES_DEPS],
});
const discloses = <T>(type: Type<T> & (new (deps: DisclosingDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: DisclosingDeps) => new type(deps),
  inject: [DISCLOSING_DEPS],
});
const freezes = <T>(type: Type<T> & (new (deps: FreezingDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: FreezingDeps) => new type(deps),
  inject: [FREEZING_DEPS],
});
const corrects = <T>(type: Type<T> & (new (deps: CorrectingDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: CorrectingDeps) => new type(deps),
  inject: [CORRECTING_DEPS],
});
const runsFiles = <T>(type: Type<T> & (new (deps: DataFileRunningDeps) => T)): FactoryProvider<T> => ({
  provide: type,
  useFactory: (deps: DataFileRunningDeps) => new type(deps),
  inject: [DATA_FILE_RUNNING_DEPS],
});

/** The rights over personal data (ADR-0191), «Privacidad» in the panel: Nest wiring only. */
@Module({
  imports: [SharedModule, MongoModule, EventingModule, SchedulingModule, PrivacyStoreModule, ExternalCopiesModule, PersonalDataHoldersModule, ErasureRegisterModule, IdentityModule, NotificationsModule, ContactsModule, TicketStoreModule, TicketingModule, TenancyModule, RetentionSettingsModule],
  controllers: [PersonalDataRequestsController, ErasurePlansController, DisclosuresController, FreezesController, CorrectionsController, ExpiredCopiesController],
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
      useFactory: (reader: PersonalDataRequestReader & PersonalDataRequestRepository, removals: ExternalRemovals, agents: PrivacyAgentNames): PersonalDataRequestReadingDeps => ({ reader, removals, agents, policy: new PrivacyPolicy() }),
      inject: [PERSONAL_DATA_REQUEST_STORE, EXTERNAL_REMOVALS, PRIVACY_AGENT_NAMES],
    },
    {
      provide: ERASURE_PLANNING_DEPS,
      useFactory: (writing: PersonalDataRequestWritingDeps, people: PersonDirectory, personTickets: PersonTickets, external: ExternalCopySources, removals: ExternalRemovals, scheduler: Scheduler): ErasurePlanningDeps => ({ ...writing, people, personTickets, external, removals, scheduler }),
      inject: [PRIVACY_WRITING_DEPS, PERSON_DIRECTORY, PERSON_TICKETS, EXTERNAL_COPY_SOURCES, EXTERNAL_REMOVALS, SCHEDULER],
    },
    {
      provide: EXTERNAL_COPIES_DEPS,
      useFactory: (planning: ErasurePlanningDeps, events: EventRecorder): ExternalCopiesDeps => ({ ...planning, events, logger: new NestAppLogger(RemoveExternalCopy.name) }),
      inject: [ERASURE_PLANNING_DEPS, EVENT_RECORDER],
    },
    {
      provide: FREEZING_DEPS,
      useFactory: (planning: ErasurePlanningDeps, openRequests: PersonalDataRequestReader, contactFreezer: ContactFreezer, ticketFreezer: TicketFreezer): FreezingDeps => ({
        ...planning,
        openRequests,
        contactFreezer,
        ticketFreezer,
      }),
      inject: [ERASURE_PLANNING_DEPS, PERSONAL_DATA_REQUEST_STORE, CONTACT_FREEZER, TICKET_FREEZER],
    },
    {
      provide: CORRECTING_DEPS,
      useFactory: (planning: ErasurePlanningDeps, contactCorrector: ContactCorrector, ticketCorrector: TicketCorrector): CorrectingDeps => ({ ...planning, contactCorrector, ticketCorrector }),
      inject: [ERASURE_PLANNING_DEPS, CONTACT_CORRECTOR, TICKET_CORRECTOR],
    },
    {
      provide: DISCLOSING_DEPS,
      useFactory: (planning: ErasurePlanningDeps, sources: PersonDataSources, attachments: AttachmentStore, tenants: TenantContext): DisclosingDeps => ({ ...planning, sources, files: new AttachmentDataFileStore(attachments, tenants) }),
      inject: [ERASURE_PLANNING_DEPS, PERSON_DATA_SOURCES, ATTACHMENT_STORE, TENANT_CONTEXT],
    },
    {
      provide: DATA_FILE_RUNNING_DEPS,
      useFactory: (disclosing: DisclosingDeps, conversations: PersonConversations, organizations: TenantRepository, agents: AgentTimeZoneDirectory, retention: OrganizationAttachmentRetention, tenants: TenantContext): DataFileRunningDeps => ({
        ...disclosing,
        conversations,
        organization: new InstallationOrganizationFacts(organizations, agents, retention, tenants),
        writer: { write: dataFile },
        logger: new NestAppLogger(PrepareDataFile.name),
      }),
      inject: [DISCLOSING_DEPS, PERSON_CONVERSATIONS, TENANT_REPOSITORY, TICKET_AGENT_DIRECTORY, OrganizationAttachmentRetention, TENANT_CONTEXT],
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
    ...[RemoveExternalCopy, RetryExternalCopies, ListExpiredCopies, RetryExpiredCopies, SettleExpiredCopies].map((type) => removes<unknown>(type)),
    ...[PreviewFreeze, FreezePerson, AcceptTicket, StopAcceptingTicket, ListFrozenContacts, UnfreezeContact, FreezeMissingTickets].map((type) => freezes<unknown>(type)),
    ...[PreviewCorrection, CorrectPerson].map((type) => corrects<unknown>(type)),
    ...[PreviewDisclosure, ReadInternalTexts, WriteExtract, AskDataFile, DownloadDataFile].map((type) => discloses<unknown>(type)),
    ...[PrepareDataFile, DeleteDataFile].map((type) => runsFiles<unknown>(type)),
    ...[ListPersonalDataRequests, GetPersonalDataRequest].map((type) => reads<unknown>(type)),
  ],
})
export class PrivacyModule {}
