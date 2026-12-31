import { Module } from '@nestjs/common';
import type { FactoryProvider, Type } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import { GetPersonalDataRequest, ListPersonalDataRequests } from './application/personal-data-request-reading.js';
import type { PersonalDataRequestReadingDeps } from './application/personal-data-request-reading.js';
import { AnswerPersonalDataRequest, CheckRequesterIdentity, ExtendPersonalDataRequest, OpenPersonalDataRequest, RejectPersonalDataRequest } from './application/personal-data-request-writing.js';
import type { PersonalDataRequestWritingDeps } from './application/personal-data-request-writing.js';
import type { PersonalDataRequestReader } from './application/ports/personal-data-request.reader.js';
import type { PrivacyAgentNames } from './application/ports/privacy-agent-names.js';
import type { RequestTicketDirectory } from './application/ports/request-ticket.directory.js';
import { PrivacyPolicy } from './application/privacy.policy.js';
import type { PersonalDataRequestRepository } from './domain/personal-data-request.repository.js';
import { PersonalDataRequestsController } from './infrastructure/http/personal-data-requests.controller.js';
import { RepositoryRequestTicketDirectory } from './infrastructure/ticketing/repository-request-ticket.directory.js';
import { PrivacyStoreModule } from './privacy-store.module.js';
import { PERSONAL_DATA_REQUEST_STORE, PRIVACY_AGENT_NAMES, PRIVACY_READING_DEPS, PRIVACY_WRITING_DEPS, REQUEST_TICKET_DIRECTORY } from './privacy.tokens.js';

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

/** The rights over personal data (ADR-0191), «Privacidad» in the panel: Nest wiring only. */
@Module({
  imports: [SharedModule, MongoModule, PrivacyStoreModule, IdentityModule, TicketStoreModule],
  controllers: [PersonalDataRequestsController],
  providers: [
    { provide: REQUEST_TICKET_DIRECTORY, useFactory: (tickets: TicketRepository) => new RepositoryRequestTicketDirectory(tickets), inject: [TICKET_REPOSITORY] },
    {
      provide: PRIVACY_WRITING_DEPS,
      useFactory: (requests: PersonalDataRequestRepository, tickets: RequestTicketDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory): PersonalDataRequestWritingDeps => ({
        requests,
        tickets,
        policy: new PrivacyPolicy(),
        unitOfWork,
        contexts,
      }),
      inject: [PERSONAL_DATA_REQUEST_STORE, REQUEST_TICKET_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: PRIVACY_READING_DEPS,
      useFactory: (reader: PersonalDataRequestReader & PersonalDataRequestRepository, agents: PrivacyAgentNames): PersonalDataRequestReadingDeps => ({ reader, agents, policy: new PrivacyPolicy() }),
      inject: [PERSONAL_DATA_REQUEST_STORE, PRIVACY_AGENT_NAMES],
    },
    ...[OpenPersonalDataRequest, CheckRequesterIdentity, ExtendPersonalDataRequest, AnswerPersonalDataRequest, RejectPersonalDataRequest].map((type) => writes<unknown>(type)),
    ...[ListPersonalDataRequests, GetPersonalDataRequest].map((type) => reads<unknown>(type)),
  ],
})
export class PrivacyModule {}
