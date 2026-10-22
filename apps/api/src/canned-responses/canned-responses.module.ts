import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TICKET_AGENT_DIRECTORY } from '../identity/identity.tokens.js';
import { ProductsModule } from '../products/products.module.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { ArchiveCannedResponse, CreateCannedResponse, DeleteCannedResponse, RestoreCannedResponse, UpdateCannedResponse } from './application/canned-response-administration.js';
import type { CannedResponseAdministrationDeps } from './application/canned-response-administration.js';
import { GetCannedResponseHistory, ListCannedResponses, ListOfferedCannedResponses, RenderCannedResponse } from './application/canned-response-reading.js';
import type { CannedResponseReadingDeps } from './application/canned-response-reading.js';
import { CannedResponsePolicy } from './application/canned-response.policy.js';
import type { CannedResponseAgentDirectory } from './application/ports/canned-response-agent.directory.js';
import type { CannedResponseProductDirectory } from './application/ports/canned-response-product.directory.js';
import type { CannedResponseTargetDirectory } from './application/ports/canned-response-target.directory.js';
import type { CannedResponseTeamDirectory } from './application/ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from './application/ports/canned-response-topic.directory.js';
import type { CannedResponseHistory } from './application/ports/canned-response.history.js';
import { CannedResponseStoreModule } from './canned-response-store.module.js';
import {
  CANNED_RESPONSE_ADMINISTRATION_DEPS,
  CANNED_RESPONSE_HISTORY,
  CANNED_RESPONSE_PRODUCT_DIRECTORY,
  CANNED_RESPONSE_READING_DEPS,
  CANNED_RESPONSE_REPOSITORY,
  CANNED_RESPONSE_TARGET_DIRECTORY,
  CANNED_RESPONSE_TEAM_DIRECTORY,
  CANNED_RESPONSE_TOPIC_DIRECTORY,
} from './canned-responses.tokens.js';
import type { CannedResponseRepository } from './domain/canned-response.repository.js';
import { CannedResponsesController } from './infrastructure/http/canned-responses.controller.js';

const useCase = <T>(type: new (deps: CannedResponseAdministrationDeps) => T) => ({ provide: type, useFactory: (deps: CannedResponseAdministrationDeps) => new type(deps), inject: [CANNED_RESPONSE_ADMINISTRATION_DEPS] });
const readCase = <T>(type: new (deps: CannedResponseReadingDeps) => T) => ({ provide: type, useFactory: (deps: CannedResponseReadingDeps) => new type(deps), inject: [CANNED_RESPONSE_READING_DEPS] });

/**
 * The quick replies of ADR-0078: Nest wiring only. The application classes are plain TypeScript built here. What they ask of other contexts comes through ports
 * those contexts bind: products (teams, topics, a product's name), ticketing (the ticket a composer writes on), identity (the agent's name, and the agent guard) and
 * audit (a reply's history).
 */
@Module({
  imports: [SharedModule, MongoModule, CannedResponseStoreModule, ProductsModule, TicketingModule, IdentityModule, AuditModule],
  controllers: [CannedResponsesController],
  providers: [
    {
      provide: CANNED_RESPONSE_ADMINISTRATION_DEPS,
      useFactory: (
        replies: CannedResponseRepository,
        teams: CannedResponseTeamDirectory,
        topics: CannedResponseTopicDirectory,
        products: CannedResponseProductDirectory,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
      ): CannedResponseAdministrationDeps => ({
        replies,
        teams,
        topics,
        products,
        policy: new CannedResponsePolicy(),
        unitOfWork,
        contexts,
      }),
      inject: [CANNED_RESPONSE_REPOSITORY, CANNED_RESPONSE_TEAM_DIRECTORY, CANNED_RESPONSE_TOPIC_DIRECTORY, CANNED_RESPONSE_PRODUCT_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: CANNED_RESPONSE_READING_DEPS,
      useFactory: (
        replies: CannedResponseRepository,
        teams: CannedResponseTeamDirectory,
        topics: CannedResponseTopicDirectory,
        products: CannedResponseProductDirectory,
        agents: CannedResponseAgentDirectory,
        targets: CannedResponseTargetDirectory,
        history: CannedResponseHistory,
      ): CannedResponseReadingDeps => ({ replies, teams, topics, products, agents, targets, history, policy: new CannedResponsePolicy() }),
      // TICKET_AGENT_DIRECTORY: identity's display name of an agent, the same port the signature uses (ADR-0048 §8).
      inject: [CANNED_RESPONSE_REPOSITORY, CANNED_RESPONSE_TEAM_DIRECTORY, CANNED_RESPONSE_TOPIC_DIRECTORY, CANNED_RESPONSE_PRODUCT_DIRECTORY, TICKET_AGENT_DIRECTORY, CANNED_RESPONSE_TARGET_DIRECTORY, CANNED_RESPONSE_HISTORY],
    },
    useCase(CreateCannedResponse),
    useCase(UpdateCannedResponse),
    useCase(ArchiveCannedResponse),
    useCase(RestoreCannedResponse),
    useCase(DeleteCannedResponse),
    readCase(ListOfferedCannedResponses),
    readCase(RenderCannedResponse),
    readCase(ListCannedResponses),
    readCase(GetCannedResponseHistory),
  ],
  exports: [CreateCannedResponse, UpdateCannedResponse, ArchiveCannedResponse, RestoreCannedResponse, DeleteCannedResponse, ListOfferedCannedResponses, RenderCannedResponse, ListCannedResponses, GetCannedResponseHistory],
})
export class CannedResponsesModule {}
