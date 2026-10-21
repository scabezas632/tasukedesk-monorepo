import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit, Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Model } from 'mongoose';
import { ESCALATION_TICKET_READER } from '../escalations/escalations.tokens.js';
import { AGENT_ACTORS } from '../identity/identity.tokens.js';
import { TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_STATUS_DIRECTORY } from '../products/products.tokens.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { AttachmentStore } from './application/ports/attachment.store.js';
import type { EscalationGroupReader } from './application/ports/escalation-group.reader.js';
import type { ReplySettingsDirectory } from './application/ports/reply-settings.directory.js';
import type { StatusDirectory } from './application/ports/status.directory.js';
import { CancelCommonReply } from './application/cancel-common-reply.js';
import { CancelReplyDelivery } from './application/cancel-reply-delivery.js';
import { CommonReplyHolds } from './application/common-reply-holds.js';
import { GetCommonReply } from './application/get-common-reply.js';
import { ReplyToCustomer } from './application/reply-to-customer.js';
import { RunCommonReply } from './application/run-common-reply.js';
import { SendCommonReply } from './application/send-common-reply.js';
import { SettleCommonReply } from './application/settle-common-reply.js';
import { TicketAccessPolicy } from './application/ticket-access.policy.js';
import type { AttachmentRepository } from './domain/attachment.repository.js';
import type { CommonReplyRepository } from './domain/common-reply.repository.js';
import type { MessageRepository } from './domain/message.repository.js';
import type { TicketRelationRepository } from './domain/ticket-relation.repository.js';
import type { TicketRepository } from './domain/ticket.repository.js';
import { attachmentsConfig } from './infrastructure/attachments/attachments.config.js';
import { SendCommonReplyTaskHandler } from './infrastructure/common-replies/send-common-reply.task-handler.js';
import { SettleCommonReplyTaskHandler } from './infrastructure/common-replies/settle-common-reply.task-handler.js';
import { CommonReplySchema } from './infrastructure/persistence/common-reply.schema.js';
import type { CommonReplyDoc } from './infrastructure/persistence/common-reply.schema.js';
import { MongoCommonReplyRepository } from './infrastructure/persistence/mongo-common-reply.repository.js';
import {
  ATTACHMENT_REPOSITORY,
  ATTACHMENT_STORE,
  COMMON_REPLY_MODEL,
  COMMON_REPLY_REPOSITORY,
  ESCALATION_GROUP_READER,
  MESSAGE_REPOSITORY,
  TICKET_RELATION_REPOSITORY,
  TICKET_REPOSITORY,
} from './ticketing.tokens.js';

/** Registers the fan-out and the settling of the common replies (ADR-0076 §4-5) before the runner starts. */
@Injectable()
export class CommonReplyHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(RunCommonReply) private readonly run: RunCommonReply,
    @Inject(SettleCommonReply) private readonly settle: SettleCommonReply,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new SendCommonReplyTaskHandler(this.run));
    this.tasks.register(new SettleCommonReplyTaskHandler(this.settle, this.clock));
  }
}

/**
 * The common reply (ADR-0076 §3-5): its record, the command that checks and records it, and the fan-out that writes one `ReplyToCustomer` per ticket (the only
 * path to the customer, golden rule 1). Spread into `TicketingModule`.
 */
export const COMMON_REPLY_PROVIDERS: Provider[] = [
  { provide: COMMON_REPLY_MODEL, useFactory: (models: TenantModels) => models.model<CommonReplyDoc>('CommonReply', CommonReplySchema), inject: [TENANT_MODELS] },
  {
    provide: COMMON_REPLY_REPOSITORY,
    useFactory: (model: Model<CommonReplyDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoCommonReplyRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [COMMON_REPLY_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  { provide: ESCALATION_GROUP_READER, useExisting: ESCALATION_TICKET_READER },
  {
    provide: SendCommonReply,
    useFactory: (
      tickets: TicketRepository,
      relations: TicketRelationRepository,
      escalationGroups: EscalationGroupReader,
      statuses: StatusDirectory,
      access: TicketAccessPolicy,
      attachments: AttachmentRepository,
      config: ConfigType<typeof attachmentsConfig>,
      replies: CommonReplyRepository,
      scheduler: Scheduler,
      unitOfWork: UnitOfWork,
      contexts: DomainContextFactory,
    ) => new SendCommonReply({ tickets, relations, escalationGroups, statuses, access, attachments, limits: config.limits, replies, scheduler, unitOfWork, contexts }),
    inject: [
      TICKET_REPOSITORY,
      TICKET_RELATION_REPOSITORY,
      ESCALATION_GROUP_READER,
      TICKET_STATUS_DIRECTORY,
      TicketAccessPolicy,
      ATTACHMENT_REPOSITORY,
      attachmentsConfig.KEY,
      COMMON_REPLY_REPOSITORY,
      SCHEDULER,
      UNIT_OF_WORK,
      DOMAIN_CONTEXT_FACTORY,
    ],
  },
  {
    provide: RunCommonReply,
    useFactory: (
      replies: CommonReplyRepository,
      reply: ReplyToCustomer,
      actors: AgentActors,
      messages: MessageRepository,
      settings: ReplySettingsDirectory,
      attachments: AttachmentRepository,
      store: AttachmentStore,
      config: ConfigType<typeof attachmentsConfig>,
      scheduler: Scheduler,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ) => new RunCommonReply({ replies, reply, actors, messages, settings, attachments, store, limits: config.limits, scheduler, unitOfWork, clock, logger: new NestAppLogger(RunCommonReply.name) }),
    inject: [
      COMMON_REPLY_REPOSITORY,
      ReplyToCustomer,
      AGENT_ACTORS,
      MESSAGE_REPOSITORY,
      TICKET_REPLY_SETTINGS_DIRECTORY,
      ATTACHMENT_REPOSITORY,
      ATTACHMENT_STORE,
      attachmentsConfig.KEY,
      SCHEDULER,
      UNIT_OF_WORK,
      CLOCK,
    ],
  },
  {
    provide: GetCommonReply,
    useFactory: (replies: CommonReplyRepository, messages: MessageRepository) => new GetCommonReply({ replies, messages }),
    inject: [COMMON_REPLY_REPOSITORY, MESSAGE_REPOSITORY],
  },
  {
    provide: CancelCommonReply,
    useFactory: (replies: CommonReplyRepository, messages: MessageRepository, cancelReply: CancelReplyDelivery, scheduler: Scheduler, unitOfWork: UnitOfWork, clock: Clock) =>
      new CancelCommonReply({ replies, messages, cancelReply, scheduler, unitOfWork, clock, logger: new NestAppLogger(CancelCommonReply.name) }),
    inject: [COMMON_REPLY_REPOSITORY, MESSAGE_REPOSITORY, CancelReplyDelivery, SCHEDULER, UNIT_OF_WORK, CLOCK],
  },
  {
    provide: SettleCommonReply,
    useFactory: (replies: CommonReplyRepository, messages: MessageRepository, scheduler: Scheduler, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
      new SettleCommonReply({ replies, messages, scheduler, unitOfWork, contexts, logger: new NestAppLogger(SettleCommonReply.name) }),
    inject: [COMMON_REPLY_REPOSITORY, MESSAGE_REPOSITORY, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: CommonReplyHolds,
    useFactory: (replies: CommonReplyRepository, messages: MessageRepository, scheduler: Scheduler, unitOfWork: UnitOfWork) =>
      new CommonReplyHolds({ replies, messages, scheduler, unitOfWork, logger: new NestAppLogger(CommonReplyHolds.name) }),
    inject: [COMMON_REPLY_REPOSITORY, MESSAGE_REPOSITORY, SCHEDULER, UNIT_OF_WORK],
  },
  CommonReplyHandlerRegistration,
];
