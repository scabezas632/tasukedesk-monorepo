import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuditModule } from '../audit/audit.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TICKET_AGENT_DIRECTORY } from '../identity/identity.tokens.js';
import { ProductsModule } from '../products/products.module.js';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import type { Model } from 'mongoose';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { CannedResponseProductEraser } from './infrastructure/canned-response-product-eraser.js';
import type { CannedResponseAttachmentDoc } from './infrastructure/persistence/canned-response-attachment.schema.js';
import type { CannedResponseDoc } from './infrastructure/persistence/canned-response.schema.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { attachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import type { AttachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { AttachmentUploadInterceptor } from '../ticketing/infrastructure/http/attachment-upload.interceptor.js';
import { ticketingCannedResponseInlineImages } from '../ticketing/infrastructure/canned-response-attachment-copier.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { AddCannedResponseAttachment, OpenCannedResponseAttachment, RemoveCannedResponseAttachment } from './application/canned-response-attachments.js';
import { ArchiveCannedResponse, CreateCannedResponse, DeleteCannedResponse, RestoreCannedResponse, UpdateCannedResponse } from './application/canned-response-administration.js';
import type { CannedResponseAdministrationDeps } from './application/canned-response-administration.js';
import { GetCannedResponseHistory, ListCannedResponses, ListOfferedCannedResponses, RenderCannedResponse } from './application/canned-response-reading.js';
import type { CannedResponseReadingDeps } from './application/canned-response-reading.js';
import { CannedResponsePolicy } from './application/canned-response.policy.js';
import type { CannedResponseAgentDirectory } from './application/ports/canned-response-agent.directory.js';
import type { CannedResponseAttachmentCopier } from './application/ports/canned-response-attachment.copier.js';
import type { CannedResponseFileStore } from './application/ports/canned-response-file.store.js';
import type { CannedResponseProductDirectory } from './application/ports/canned-response-product.directory.js';
import type { CannedResponseTargetDirectory } from './application/ports/canned-response-target.directory.js';
import type { CannedResponseTeamDirectory } from './application/ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from './application/ports/canned-response-topic.directory.js';
import type { CannedResponseHistory } from './application/ports/canned-response.history.js';
import { CannedResponseStoreModule } from './canned-response-store.module.js';
import {
  CANNED_RESPONSE_ADMINISTRATION_DEPS,
  CANNED_RESPONSE_ATTACHMENT_COPIER,
  CANNED_RESPONSE_ATTACHMENT_MODEL,
  CANNED_RESPONSE_ATTACHMENT_REPOSITORY,
  CANNED_RESPONSE_FILE_STORE,
  CANNED_RESPONSE_HISTORY,
  CANNED_RESPONSE_MODEL,
  CANNED_RESPONSE_PRODUCT_DIRECTORY,
  CANNED_RESPONSE_READING_DEPS,
  CANNED_RESPONSE_REPOSITORY,
  CANNED_RESPONSE_TARGET_DIRECTORY,
  CANNED_RESPONSE_TEAM_DIRECTORY,
  CANNED_RESPONSE_TOPIC_DIRECTORY,
} from './canned-responses.tokens.js';
import type { CannedResponseAttachmentRepository } from './domain/canned-response-attachment.repository.js';
import type { CannedResponseRepository } from './domain/canned-response.repository.js';
import { CannedResponsesController } from './infrastructure/http/canned-responses.controller.js';

const useCase = <T>(type: new (deps: CannedResponseAdministrationDeps) => T) => ({ provide: type, useFactory: (deps: CannedResponseAdministrationDeps) => new type(deps), inject: [CANNED_RESPONSE_ADMINISTRATION_DEPS] });
const readCase = <T>(type: new (deps: CannedResponseReadingDeps) => T) => ({ provide: type, useFactory: (deps: CannedResponseReadingDeps) => new type(deps), inject: [CANNED_RESPONSE_READING_DEPS] });

/**
 * The quick replies of ADR-0080: Nest wiring only. The application classes are plain TypeScript built here. What they ask of other contexts comes through ports
 * those contexts bind: products (teams, topics, a product's name), ticketing (the ticket a composer writes on), identity (the agent's name, and the agent guard) and
 * audit (a reply's history).
 */
@Module({
  // attachmentsConfig: the limits of an outbound reply (ADR-0049 §2) are a quick reply's too (ADR-0080 §7), and the upload interceptor reads the per-file one.
  imports: [SharedModule, MongoModule, CannedResponseStoreModule, ProductsModule, ProductErasureModule, TicketingModule, IdentityModule, AuditModule, ConfigModule.forFeature(attachmentsConfig)],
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
        files: CannedResponseAttachmentRepository,
        fileStore: CannedResponseFileStore,
        config: AttachmentsConfig,
      ): CannedResponseAdministrationDeps => ({
        replies,
        teams,
        topics,
        products,
        policy: new CannedResponsePolicy(),
        unitOfWork,
        contexts,
        files,
        fileStore,
        fileLimits: { maxFiles: config.limits.maxFilesPerMessage, maxTotalBytes: config.limits.maxOutboundMessageBytes },
        inlineImages: ticketingCannedResponseInlineImages,
        logger: new NestAppLogger('CannedResponses'),
      }),
      inject: [
        CANNED_RESPONSE_REPOSITORY, CANNED_RESPONSE_TEAM_DIRECTORY, CANNED_RESPONSE_TOPIC_DIRECTORY, CANNED_RESPONSE_PRODUCT_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY,
        CANNED_RESPONSE_ATTACHMENT_REPOSITORY, CANNED_RESPONSE_FILE_STORE, attachmentsConfig.KEY,
      ],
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
        files: CannedResponseAttachmentRepository,
        copier: CannedResponseAttachmentCopier,
      ): CannedResponseReadingDeps => ({ replies, teams, topics, products, agents, targets, history, policy: new CannedResponsePolicy(), files, copier }),
      // TICKET_AGENT_DIRECTORY: identity's display name of an agent, the same port the signature uses (ADR-0048 §8).
      inject: [CANNED_RESPONSE_REPOSITORY, CANNED_RESPONSE_TEAM_DIRECTORY, CANNED_RESPONSE_TOPIC_DIRECTORY, CANNED_RESPONSE_PRODUCT_DIRECTORY, TICKET_AGENT_DIRECTORY, CANNED_RESPONSE_TARGET_DIRECTORY, CANNED_RESPONSE_HISTORY, CANNED_RESPONSE_ATTACHMENT_REPOSITORY, CANNED_RESPONSE_ATTACHMENT_COPIER],
    },
    useCase(CreateCannedResponse),
    useCase(UpdateCannedResponse),
    useCase(ArchiveCannedResponse),
    useCase(RestoreCannedResponse),
    useCase(DeleteCannedResponse),
    useCase(AddCannedResponseAttachment),
    useCase(RemoveCannedResponseAttachment),
    useCase(OpenCannedResponseAttachment),
    AttachmentUploadInterceptor,
    readCase(ListOfferedCannedResponses),
    readCase(RenderCannedResponse),
    readCase(ListCannedResponses),
    readCase(GetCannedResponseHistory),
    // ADR-0114 §3: a deleted product takes its quick replies with it, their files included (registered here: the file store is bound by ticketing).
    productEraserRegistration(
      'canned-responses',
      (tenants: TenantContext, replies: Model<CannedResponseDoc>, files: Model<CannedResponseAttachmentDoc>, fileStore: CannedResponseFileStore) =>
        new CannedResponseProductEraser(new TenantScopedCollection(replies, tenants), new TenantScopedCollection(files, tenants), fileStore, new NestAppLogger(CannedResponseProductEraser.name)),
      [TENANT_CONTEXT, CANNED_RESPONSE_MODEL, CANNED_RESPONSE_ATTACHMENT_MODEL, CANNED_RESPONSE_FILE_STORE],
    ),
  ],
  exports: [AddCannedResponseAttachment, RemoveCannedResponseAttachment, OpenCannedResponseAttachment, CreateCannedResponse, UpdateCannedResponse, ArchiveCannedResponse, RestoreCannedResponse, DeleteCannedResponse, ListOfferedCannedResponses, RenderCannedResponse, ListCannedResponses, GetCannedResponseHistory],
})
export class CannedResponsesModule {}
