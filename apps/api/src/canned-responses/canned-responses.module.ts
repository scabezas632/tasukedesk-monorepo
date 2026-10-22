import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ArchiveCannedResponse, CreateCannedResponse, DeleteCannedResponse, RestoreCannedResponse, UpdateCannedResponse } from './application/canned-response-administration.js';
import type { CannedResponseAdministrationDeps } from './application/canned-response-administration.js';
import { CannedResponsePolicy } from './application/canned-response.policy.js';
import type { CannedResponseTeamDirectory } from './application/ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from './application/ports/canned-response-topic.directory.js';
import { CannedResponseStoreModule } from './canned-response-store.module.js';
import { CANNED_RESPONSE_ADMINISTRATION_DEPS, CANNED_RESPONSE_REPOSITORY, CANNED_RESPONSE_TEAM_DIRECTORY, CANNED_RESPONSE_TOPIC_DIRECTORY } from './canned-responses.tokens.js';
import type { CannedResponseRepository } from './domain/canned-response.repository.js';

const useCase = <T>(type: new (deps: CannedResponseAdministrationDeps) => T) => ({ provide: type, useFactory: (deps: CannedResponseAdministrationDeps) => new type(deps), inject: [CANNED_RESPONSE_ADMINISTRATION_DEPS] });


/** The quick replies of ADR-0078: Nest wiring only. The application classes are plain TypeScript built here; the HTTP controller comes with the list (T5). */
@Module({
  imports: [SharedModule, MongoModule, CannedResponseStoreModule, ProductsModule],
  providers: [
    {
      provide: CANNED_RESPONSE_ADMINISTRATION_DEPS,
      useFactory: (replies: CannedResponseRepository, teams: CannedResponseTeamDirectory, topics: CannedResponseTopicDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory): CannedResponseAdministrationDeps => ({
        replies,
        teams,
        topics,
        policy: new CannedResponsePolicy(),
        unitOfWork,
        contexts,
      }),
      inject: [CANNED_RESPONSE_REPOSITORY, CANNED_RESPONSE_TEAM_DIRECTORY, CANNED_RESPONSE_TOPIC_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    useCase(CreateCannedResponse),
    useCase(UpdateCannedResponse),
    useCase(ArchiveCannedResponse),
    useCase(RestoreCannedResponse),
    useCase(DeleteCannedResponse),
  ],
  exports: [CreateCannedResponse, UpdateCannedResponse, ArchiveCannedResponse, RestoreCannedResponse, DeleteCannedResponse],
})
export class CannedResponsesModule {}
