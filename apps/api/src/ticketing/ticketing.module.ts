import { NOOP_METRICS } from '../shared/application/metrics.js';
import { CustomerLanguage } from '../shared/kernel/reply-settings.js';
import { ErasureRegisterModule } from '../privacy/erasure-register.module.js';
import { ERASURE_REGISTER, PERSON_CONVERSATIONS } from '../privacy/privacy.tokens.js';
import { PersonalDataHoldersModule } from '../privacy/personal-data-holders.module.js';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import { commonReplyProductEraser } from './infrastructure/persistence/common-reply-product-eraser.js';
import { withTimeLimit } from '../shared/application/metrics.js';
import type { Metrics } from '../shared/application/metrics.js';
import { METRICS } from '../shared/infrastructure/metrics/metrics.tokens.js';
import { registerAttachmentStoreGauge } from './infrastructure/attachments/attachment-store.metrics.js';
import { Inject, Injectable, Module, Optional } from '@nestjs/common';
import type { OnApplicationBootstrap, OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection, Model } from 'mongoose';
import { BulletinsModule } from '../bulletins/bulletins.module.js';
import { TICKET_BULLETIN_DIRECTORY } from '../bulletins/bulletins.tokens.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { TICKET_CONTACT_COMPANY_LINKER, TICKET_CONTACT_DIRECTORY, TICKET_PARTICIPANT_CONTACTS } from '../contacts/contacts.tokens.js';
import { ContactAuthGuard } from '../contacts/infrastructure/http/contact-auth.guard.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AGENT_REPOSITORY, TICKET_AGENT_DIRECTORY, TICKET_INTERNAL_SENDER_DIRECTORY } from '../identity/identity.tokens.js';
import type { AgentRepository } from '../identity/domain/agent.repository.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { ReadinessChecks } from '../shared/application/readiness-probe.js';
import type { AttachmentStore } from './application/ports/attachment.store.js';
import { AttachmentStoreReadiness } from './infrastructure/attachments/attachment-store.probe.js';
import type { AttachmentStoreProbe } from './infrastructure/attachments/attachment-store.probe.js';
import { attachmentsConfig } from './infrastructure/attachments/attachments.config.js';
import { customerUploadsConfig } from './infrastructure/attachments/customer-uploads.config.js';
import type { CustomerUploadsConfig } from './infrastructure/attachments/customer-uploads.config.js';
import { MyAttachmentsController } from './infrastructure/http/my-attachments.controller.js';
import { UploadCustomerAttachment } from './application/upload-customer-attachment.js';
import { MongoRateLimiter, RateLimitWindowSchema } from '../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import { DIRECTORY_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { AttachmentsConfig } from './infrastructure/attachments/attachments.config.js';
import { attachmentStoreOf } from './infrastructure/attachments/attachment-store.factory.js';
import { malwareScannerConfig } from './infrastructure/attachments/malware-scanner.config.js';
import type { MalwareScannerConfig } from './infrastructure/attachments/malware-scanner.config.js';
import { malwareScannerOf } from './infrastructure/attachments/malware-scanner.factory.js';
import { MongoHeldAttachments, registerHeldAttachmentsGauge } from './infrastructure/metrics/mongo-held-attachments.gauge.js';
import { PurgePendingAttachmentsTaskHandler } from './infrastructure/attachments/purge-pending-attachments.task-handler.js';
import { MongoMessageProductStamper } from './infrastructure/persistence/mongo-message-product-stamper.js';
import { RestampMessageProductsTaskHandler } from './infrastructure/persistence/restamp-message-products.task-handler.js';
import { AttachmentSchema } from './infrastructure/persistence/attachment.schema.js';
import type { AttachmentDoc } from './infrastructure/persistence/attachment.schema.js';
import { MongoAttachmentRepository } from './infrastructure/persistence/mongo-attachment.repository.js';
import { AttachmentsController } from './infrastructure/http/attachments.controller.js';
import { AttachmentUploadInterceptor, CustomerAttachmentUploadInterceptor } from './infrastructure/http/attachment-upload.interceptor.js';
import { UploadMemoryBudget } from './infrastructure/http/upload-memory-budget.js';
import { PurgePendingAttachments } from './application/pending-attachments-purge.js';
import { RestampMessageProducts } from './application/restamp-message-products.js';
import { CopyMovedAttachments } from './application/copy-moved-attachments.js';
import { CopyMovedAttachmentsTaskHandler } from './infrastructure/attachments/copy-moved-attachments.task-handler.js';
import { ScanHeldAttachments } from './application/scan-held-attachments.js';
import { ScanHeldAttachmentsTaskHandler } from './infrastructure/attachments/scan-held-attachments.task-handler.js';
import { UploadAttachment } from './application/upload-attachment.js';
import { OpenAttachment } from './application/open-attachment.js';
import type { MalwareScanner } from './application/ports/malware.scanner.js';
import type { AttachmentRepository } from './domain/attachment.repository.js';
import { DEFAULT_ATTACHMENT_TYPES, INLINE_ATTACHMENT_TYPES } from './domain/attachment-type.js';
import { ApplyReplyDeliveredEffects } from './application/apply-reply-delivered-effects.js';
import { CancelReplyDelivery } from './application/cancel-reply-delivery.js';
import { SendReplyNow } from './application/send-reply-now.js';
import { CommonReplyHolds } from './application/common-reply-holds.js';
import { DeliverReply } from './application/deliver-reply.js';
import { ReplyToCustomer } from './application/reply-to-customer.js';
import { RecordReplyDeliveryReport } from './application/record-reply-delivery-report.js';
import { ResendReply } from './application/resend-reply.js';
import type { AgentDirectory } from './application/ports/agent.directory.js';
import type { ProductAgentDirectory } from './application/ports/product-agent.directory.js';
import type { CustomerReplyChannel } from './application/ports/customer-reply.channel.js';
import type { BulletinDirectory } from './application/ports/bulletin.directory.js';
import type { ReplySettingsDirectory } from './application/ports/reply-settings.directory.js';
import { DeliverReplyTaskHandler } from './infrastructure/delivery/deliver-reply.task-handler.js';
import { ProductSignatureImages } from './infrastructure/delivery/product-signature-images.js';
import { ReadSignatureAttachmentContent } from '../products/application/signature-attachments.js';
import type { SignatureAttachmentRepository } from '../products/domain/signature-attachment.repository.js';
import { NotConfiguredReplyChannel } from './infrastructure/delivery/not-configured-reply-channel.js';
import { SwitchableMailboxModeGate } from './infrastructure/delivery/switchable-mailbox-mode-gate.js';
import { SwitchableProductMailboxDirectory } from './infrastructure/delivery/switchable-product-mailbox-directory.js';
import { MoveTicketToProduct } from './application/move-ticket-to-product.js';
import type { ProductExistenceDirectory } from './application/ports/product-existence.directory.js';
import type { TicketGroupMembershipDirectory } from './application/ports/ticket-group-membership.directory.js';
import type { TicketAliasDirectory } from './application/ports/ticket-alias.directory.js';
import { MyAliasesController } from './infrastructure/http/my-aliases.controller.js';
import type { ErasedRecords } from './application/ports/erased-records.js';
import type { ProductMailboxDirectory } from './application/ports/product-mailbox.directory.js';
import { SwitchableReplyChannel } from './infrastructure/delivery/switchable-reply-channel.js';
import { ReplyDeliveredHandler } from './infrastructure/delivery/reply-delivered.handler.js';
import { AgentAuthGuard } from '../identity/infrastructure/http/agent-auth.guard.js';
import { ApiKeyGuard } from '../identity/infrastructure/http/api-key.guard.js';
import { ProductsModule } from '../products/products.module.js';
import { TriageController } from './infrastructure/http/triage.controller.js';
import { TRIAGE_PROVIDERS } from './triage.providers.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { SYSTEM_NOTICE_PROVIDERS } from './system-notices.providers.js';
import { FIELD_REQUEST_PROVIDERS } from './field-requests.providers.js';
import { PublicFieldRequestController } from './infrastructure/http/public-field-request.controller.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { secretSealingConfig } from '../shared/infrastructure/secrets/secret-sealing.config.js';
import { COMMON_REPLY_PROVIDERS } from './common-replies.providers.js';
import { SendSystemNotice } from './application/send-system-notice.js';
import { SendSystemNoticeTaskHandler } from './infrastructure/notices/send-system-notice.task-handler.js';
import { TICKET_CUSTOM_FIELD_FORM_DIRECTORY } from '../products/products.tokens.js';
import type { CustomFieldFormDirectory } from './application/ports/custom-field-form.directory.js';
import type { FieldRequestLink } from './application/ports/field-request-link.js';
import type { FieldRequestLog } from './application/ports/field-request.log.js';
import { ChangeMyTicketCustomFields, ChangeTicketCustomFields } from './application/change-ticket-custom-fields.js';
import { AGENT_PRODUCT_ACCESS, GROUP_MEMBERSHIP_DIRECTORY, TICKET_ALIAS_DIRECTORY, TICKET_WIDGET_ORIGIN_DIRECTORY, PRODUCT_EXISTENCE_DIRECTORY, PRODUCT_POLICY_SLA_READER, SIGNATURE_ATTACHMENT_REPOSITORY, TICKET_INTAKE_DIRECTORY, TICKET_PRODUCT_ACTIVITY_DIRECTORY, TICKET_INTERNAL_REQUEST_TARGET_DIRECTORY, TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_COMPANY_TAG_DIRECTORY, TICKET_STATUS_DIRECTORY, TICKET_TAG_DIRECTORY, TICKET_TEAM_DIRECTORY, TICKET_TOPIC_DIRECTORY, TICKET_WORKFLOW_DIRECTORY, TICKET_WORKFLOW_MIGRATION_DIRECTORY } from '../products/products.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { AGGREGATE_WRITER, EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { READINESS_PROBE, TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DataLocation, TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { CopyIntoPendingAttachment } from './application/copy-into-pending-attachment.js';
import { TicketingCannedResponseAttachmentCopier } from './infrastructure/canned-response-attachment-copier.js';
import { AddCustomerMessage } from './application/add-customer-message.js';
import { NoteSlaNotice } from './application/note-sla-notice.js';
import { SlaNoticeTasks } from './application/sla-notice-tasks.js';
import { TicketSlaKeeper } from './application/ticket-sla-keeper.js';
import { TicketSlaReadout } from './application/ticket-sla-readout.js';
import { RecomputeSlaDueInstants } from './application/recompute-sla-due-instants.js';
import { UNASSIGN_DEACTIVATED_AGENT_TASKS, UnassignDeactivatedAgentTickets } from './application/unassign-deactivated-agent-tickets.js';
import { AgentDeactivatedWorkScheduler, AgentDowngradedWorkScheduler, DeactivatedAgentFollowUpTaskHandler, DeactivatedAgentTaskHandler } from '../shared/infrastructure/messaging/deactivated-agent-work.handlers.js';
import { RecomputeSlaDueFollowUpTaskHandler, RecomputeSlaDueTaskHandler } from './infrastructure/sla/recompute-sla-due.task-handler.js';
import { SlaConfiguredHandler } from './infrastructure/sla/sla-configured.handler.js';
import { SlaNoticeTaskHandler } from './infrastructure/sla/sla-notice.task-handler.js';
import type { SlaTermsDirectory } from './application/ports/sla-terms.directory.js';
import { ProductSlaTermsDirectory } from './infrastructure/product-sla-terms.directory.js';
import type { ProductPolicySlaReader } from '../products/application/ports/product-sla.reader.js';
import { CustomerChannelCheck } from './application/customer-channel-check.js';
import type { MailboxModeGate } from './application/ports/mailbox-mode.gate.js';
import { ReceiveEmail } from './application/receive-email.js';
import { RecordAgentEmail } from './application/record-agent-email.js';
import type { InternalSenderDirectory } from './application/ports/internal-sender.directory.js';
import type { EmailConversationRepository } from './domain/email-conversation.repository.js';
import { EmailConversationSchema } from './infrastructure/persistence/email-conversation.schema.js';
import { MongoTicketMails } from './infrastructure/persistence/mongo-ticket-mails.js';
import type { EmailConversationDoc } from './infrastructure/persistence/email-conversation.schema.js';
import { MongoEmailConversationRepository } from './infrastructure/persistence/mongo-email-conversation.repository.js';
import { AddInternalNote } from './application/add-internal-note.js';
import { AssignTicket } from './application/assign-ticket.js';
import { ChangeTicketPriority } from './application/change-ticket-priority.js';
import { ChangeTicketTopic } from './application/change-ticket-topic.js';
import { ChangeTicketBulletin } from './application/change-ticket-bulletin.js';
import { ChangeTicketTags } from './application/change-ticket-tags.js';
import { CountCustomerOpenTickets } from './application/count-customer-open-tickets.js';
import { LinkTicketCustomerToCompany } from './application/link-ticket-customer-to-company.js';
import { FollowContactCompanyByDomain } from './application/follow-contact-company-by-domain.js';
import type { ContactCompanyLinker } from './application/ports/contact-company.linker.js';
import { ChangeTicketSubject } from './application/change-ticket-subject.js';
import { SetTicketSatisfactionSurveySuppressed } from './application/set-ticket-satisfaction-survey-suppressed.js';
import { DiscardTicket } from './application/discard-ticket.js';
import { GetTicket } from './application/get-ticket.js';
import { ListMyTickets } from './application/list-my-tickets.js';
import { TICKET_LIST_AGENT_NAMES } from '../identity/infrastructure/ticket-list-agent-names.js';
import { TICKET_STATUS_BOARD_DIRECTORY } from '../products/infrastructure/ticketing-status-board.directory.js';
import type { AgentNamesDirectory } from './application/ports/agent.directory.js';
import type { StatusBoardDirectory } from './application/ports/status-board.directory.js';
import { ListTicketsByIds } from './application/list-tickets-by-ids.js';
import { ListTickets } from './application/list-tickets.js';
import { OriginCustomers } from './application/origin-customers.js';
import { TicketListFilters } from './application/ticket-list-filters.js';
import { CountTickets } from './application/count-tickets.js';
import { CountTicketsByStatus } from './application/count-tickets-by-status.js';
import { OpenTicket } from './application/open-ticket.js';
import type { OpenEscalationsReader } from './application/ports/open-escalations.reader.js';
import type { EscalatedTeamsReader } from './application/ports/escalated-teams.reader.js';
import type { EscalatedTicketsReader } from './application/ports/escalated-tickets.reader.js';
import type { TicketListReader } from './application/ports/ticket-list.reader.js';
import type { ContactDirectory } from './application/ports/contact.directory.js';
import type { ProductIntakeDirectory } from './application/ports/product-intake.directory.js';
import type { ProductActivityDirectory } from './application/ports/product-activity.directory.js';
import type { StatusDirectory } from './application/ports/status.directory.js';
import type { TeamDirectory } from './application/ports/team.directory.js';
import type { TicketNumberSequence } from './application/ports/ticket-number-sequence.js';
import type { TopicDirectory } from './application/ports/topic.directory.js';
import type { TagDirectory } from './application/ports/tag.directory.js';
import type { WorkflowDirectory } from './application/ports/workflow.directory.js';
import { RestoreDiscardedTicket } from './application/restore-discarded-ticket.js';
import { SplitTicket } from './application/split-ticket.js';
import { TicketAccessPolicy } from './application/ticket-access.policy.js';
import { TransitionTicket } from './application/transition-ticket.js';
import type { MessageRepository } from './domain/message.repository.js';
import type { TicketRepository } from './domain/ticket.repository.js';
import { ContactOrAgentGuard, ServiceOrContactGuard } from './infrastructure/http/intake-guards.js';
import { MyTicketsController } from './infrastructure/http/my-tickets.controller.js';
import { RepliesController } from './infrastructure/http/replies.controller.js';
import { TicketsController } from './infrastructure/http/tickets.controller.js';
import { TicketSearchEngineController } from './infrastructure/http/ticket-search-engine.controller.js';
import { TicketMigrationsController } from './infrastructure/http/ticket-migrations.controller.js';
import { RelatedTicketsController } from './infrastructure/http/related-tickets.controller.js';
import { TicketBulkActionsController } from './infrastructure/http/ticket-bulk-actions.controller.js';
import { CommonRepliesController } from './infrastructure/http/common-replies.controller.js';
import { RelateTickets } from './application/relate-tickets.js';
import { ApplyTicketBulkAction } from './application/apply-ticket-bulk-action.js';
import { MoveTicketToCategory } from './application/move-ticket-to-category.js';
import { MoveTicketToStatus } from './application/move-ticket-to-status.js';
import { TicketingAutomationGateway } from './infrastructure/automations/ticketing-automation.gateway.js';
import { TicketingAutomationTrial } from './infrastructure/automations/ticketing-automation-trial.js';
import { TicketingAutomationTicketDirectory } from './infrastructure/automations/ticketing-automation-ticket.directory.js';
import { AUTOMATION_TICKET_DIRECTORY, AUTOMATION_TICKET_GATEWAY, AUTOMATION_TICKET_LIMIT_READER, AUTOMATION_TRIAL_TICKETS } from '../automations/automations.tokens.js';
import type { AutomationTicketLimitReader } from './application/ports/automation-ticket-limit.reader.js';
import { AutomationRuleStoreModule } from '../automations/automation-rule-store.module.js';
import type { TicketRelationDeps } from './application/relate-tickets.js';
import { UnrelateTickets } from './application/unrelate-tickets.js';
import { ListRelatedTickets } from './application/list-related-tickets.js';
import type { TicketRelationRepository } from './domain/ticket-relation.repository.js';
import { MessageSchema } from './infrastructure/persistence/message.schema.js';
import type { MessageDoc } from './infrastructure/persistence/message.schema.js';
import { MongoMessageRepository } from './infrastructure/persistence/mongo-message.repository.js';
import { MongoTicketListReader } from './infrastructure/persistence/mongo-ticket-list.reader.js';
import { MongoTicketNumberSequence } from './infrastructure/persistence/mongo-ticket-number-sequence.js';
import type { TicketSplitsReader } from './application/ports/ticket-splits.reader.js';
import { TicketCounterSchema } from './infrastructure/persistence/ticket-counter.schema.js';
import type { TicketCounterDoc } from './infrastructure/persistence/ticket-counter.schema.js';
import { TicketSchema } from './infrastructure/persistence/ticket.schema.js';
import type { TicketDoc } from './infrastructure/persistence/ticket.schema.js';
import { SystemNoticeSchema } from './infrastructure/persistence/mongo-system-notice.log.js';
import type { SystemNoticeDoc } from './infrastructure/persistence/mongo-system-notice.log.js';
import { TicketStoreModule } from './ticket-store.module.js';
import { EscalationStoreModule } from '../escalations/escalation-store.module.js';
import { ESCALATION_READ_ACCESS, ESCALATION_TICKET_READER } from '../escalations/escalations.tokens.js';
import { EscalationWindow } from './application/escalation-window.js';
import { SyncTicketWithEscalations } from './application/sync-ticket-with-escalations.js';
import { ChooseTicketSearchEngine } from './application/choose-ticket-search-engine.js';
import { GetTicketSearchEngine } from './application/get-ticket-search-engine.js';
import type { SearchIndexCatalog } from './application/ports/search-index-catalog.js';
import type { TicketSearchSettings } from './application/ports/ticket-search-settings.js';
import { MongoSearchIndexCatalog } from './infrastructure/persistence/mongo-search-index-catalog.js';
import { MongoTicketSearchSettings } from './infrastructure/persistence/mongo-ticket-search-settings.js';
import { MESSAGES_SEARCH_INDEX } from './infrastructure/persistence/message-search-index.js';
import { TICKETS_SEARCH_INDEX } from './infrastructure/persistence/ticket-search-index.js';
import { AtlasTicketSearch } from './infrastructure/persistence/atlas-ticket-search.js';
import { MongoTextTicketSearch } from './infrastructure/persistence/mongo-text-ticket-search.js';
import type { TicketSearch } from './application/ports/ticket-search.js';
import { SearchTickets } from './application/search-tickets.js';
import { TicketSearchSettingSchema } from './infrastructure/persistence/ticket-search-settings.schema.js';
import type { TicketSearchSettingDoc } from './infrastructure/persistence/ticket-search-settings.schema.js';
import { personConversations, ticketingInternalTexts, ticketingPersonalDataHolder } from './personal-data.providers.js';
import { COMMON_REPLY_MODEL, CUSTOMER_UPLOAD_RATE_LIMITER, FIELD_REQUEST_LINK, FIELD_REQUEST_LOG } from './ticketing.tokens.js';
import type { WidgetOriginDirectory } from './application/ports/widget-origin.directory.js';
import { HELD_ATTACHMENTS_GAUGE, ATTACHMENT_EXPIRY_PREVIEW, ATTACHMENT_RETENTION_READER, COMMON_REPLY_REPOSITORY, SUPPORT_ADDRESS_DIRECTORY, SYSTEM_NOTICE_CHANNEL, SYSTEM_NOTICE_LOG, MAILBOX_MODE_GATE, PRODUCT_MAILBOX_DIRECTORY, EMAIL_CONVERSATION_REPOSITORY, ATTACHMENT_MODEL, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, CUSTOMER_REPLY_CHANNEL, MALWARE_SCANNER, MESSAGE_MODEL, MESSAGE_REPOSITORY, OPEN_ESCALATIONS_READER, ESCALATED_TEAMS_READER, TICKET_COUNTER_MODEL, TICKET_LIST_READER, TICKET_MODEL, TICKET_NUMBER_SEQUENCE, TICKET_REPOSITORY, TICKET_SLA_TERMS_DIRECTORY, TICKET_ACTIVITY_MODEL, TICKET_ACTIVITY_STORE, TICKET_RELATION_MODEL, TICKET_RELATION_REPOSITORY, RELATED_TICKETS_DEPS, TICKET_DEPENDENCY_MODEL, TICKET_DEPENDENCY_REPOSITORY, TICKET_REQUESTER_AGENT_DIRECTORY, OPEN_INTERNAL_REQUEST_DEPS, TICKET_DEPENDENCY_READ_DEPS, TICKET_SEARCH_SETTINGS_MODEL, TICKET_SEARCH_SETTINGS, SEARCH_INDEX_CATALOG, TEXT_TICKET_SEARCH, ATLAS_TICKET_SEARCH, TICKET_AUTOMATION_LIMIT_READER, TICKET_SPLITS_READER, TICKET_MIGRATION_MODEL, TICKET_MIGRATION_REPOSITORY, TICKET_MAILS } from './ticketing.tokens.js';
import { TicketActivityHandler } from './infrastructure/messaging/ticket-activity.handler.js';
import { TicketCompanyDomainHandler } from './infrastructure/messaging/ticket-company-domain.handler.js';
import { RefreshCompanyTagsFollowUpTaskHandler, RefreshCompanyTagsTaskHandler, TicketCompanyTagsHandler } from './infrastructure/messaging/ticket-company-tags.handler.js';
import { RefreshTicketCompanyTags } from './application/refresh-ticket-company-tags.js';
import type { CompanyTagDirectory } from './application/ports/company-tag.directory.js';
import { MongoTicketCompanyTagsStore } from './infrastructure/persistence/mongo-ticket-company-tags.store.js';
import { MongoTicketActivityStore } from './infrastructure/persistence/mongo-ticket-activity.store.js';
import { MongoTicketStatusHistoryReader } from './infrastructure/persistence/mongo-ticket-status-history.reader.js';
import { TicketActivitySchema } from './infrastructure/persistence/ticket-activity.schema.js';
import type { TicketActivityDoc } from './infrastructure/persistence/ticket-activity.schema.js';
import { MongoTicketRelationRepository } from './infrastructure/persistence/mongo-ticket-relation.repository.js';
import { MongoOriginTicketReader } from './infrastructure/persistence/mongo-origin-ticket.reader.js';
import { MongoTicketDependencyRepository } from './infrastructure/persistence/mongo-ticket-dependency.repository.js';
import { MongoTicketMigrationRepository } from './infrastructure/persistence/mongo-ticket-migration.repository.js';
import { TicketMigrationSchema } from './infrastructure/persistence/ticket-migration.schema.js';
import type { TicketMigrationDoc } from './infrastructure/persistence/ticket-migration.schema.js';
import { TicketMigrationTaskHandler } from './infrastructure/scheduling/ticket-migration.task-handler.js';
import { GetTicketMigration } from './application/get-ticket-migration.js';
import { PreviewTicketMigration } from './application/preview-ticket-migration.js';
import { RunTicketMigration } from './application/run-ticket-migration.js';
import { StartTicketMigration } from './application/start-ticket-migration.js';
import type { WorkflowMigrationDirectory } from './application/ports/workflow-migration.directory.js';
import type { TicketMigrationRepository } from './domain/ticket-migration.repository.js';
import { ProductConfigurationPolicy } from '../shared/kernel/product-configuration.policy.js';
import { TicketDependencySchema } from './infrastructure/persistence/ticket-dependency.schema.js';
import type { TicketDependencyDoc } from './infrastructure/persistence/ticket-dependency.schema.js';
import type { TicketDependencyRepository } from './domain/ticket-dependency.repository.js';
import { IdentityRequesterAgentDirectory } from './infrastructure/identity-requester-agent.directory.js';
import { OpenInternalRequest } from './application/open-internal-request.js';
import { GetTicketDependencyOrigin } from './application/get-ticket-dependency-origin.js';
import { OpenInternalRequestAttachment } from './application/open-internal-request-attachment.js';
import { ListTicketDependencies } from './application/list-ticket-dependencies.js';
import type { ListTicketDependenciesDeps } from './application/list-ticket-dependencies.js';
import { ReplyToInternalRequest } from './application/reply-to-internal-request.js';
import { RequesterMessageWriter } from './application/requester-message-writer.js';
import type { OpenInternalRequestDeps } from './application/open-internal-request.js';
import type { InternalRequestTargetDirectory } from './application/ports/internal-request-target.directory.js';
import type { RequesterAgentDirectory } from './application/ports/requester-agent.directory.js';
import { InternalRequestsController } from './infrastructure/http/internal-requests.controller.js';
import { TicketRelationSchema } from './infrastructure/persistence/ticket-relation.schema.js';
import type { TicketRelationDoc } from './infrastructure/persistence/ticket-relation.schema.js';
import type { TicketActivityStore } from './application/ports/ticket-activity.store.js';
import type { ReadableEscalations } from './application/ports/readable-escalations.js';
import type { EscalationGroupReader } from './application/ports/escalation-group.reader.js';
import { TicketingCannedResponseTargets } from './infrastructure/canned-response-targets.js';
import { TicketingCannedResponseFiles } from './infrastructure/canned-response-files.js';
import { CANNED_RESPONSE_ATTACHMENT_COPIER, CANNED_RESPONSE_FILE_STORE, CANNED_RESPONSE_TARGET_DIRECTORY } from '../canned-responses/canned-responses.tokens.js';
import { GetTicketActivity } from './application/get-ticket-activity.js';
import { GetTicketParticipants } from './application/get-ticket-participants.js';
import { ChangeTicketParticipants } from './application/change-ticket-participants.js';
import { RecordAttachmentObtained } from './application/record-attachment-obtained.js';
import type { SupportAddressDirectory, SystemNoticeLog } from './application/ports/system-notice.log.js';
import type { ParticipantContactsDirectory } from './application/ports/participant-contacts.directory.js';

import { OrganizationAttachmentRetention } from '../installation/application/attachment-retention.js';
import type { AttachmentExpiryPreview } from '../installation/application/ports/attachment-expiry-preview.js';
import { RetentionSettingsModule } from '../installation/retention-settings.module.js';
import { ExpirableAttachmentsCounter, ExpireAttachments } from './application/attachment-expiry.js';
import type { CommonReplyRepository } from './domain/common-reply.repository.js';
import { AttachmentRetentionConfiguredHandler } from './infrastructure/attachments/attachment-retention-configured.handler.js';
import { ExpireAttachmentsTaskHandler } from './infrastructure/attachments/expire-attachments.task-handler.js';
import type { AttachmentRetentionReader } from './application/ports/attachment-retention.reader.js';
import { TicketingAttachmentExpiryPreview } from './infrastructure/attachment-expiry-preview.js';
import { InstallationAttachmentRetentionReader } from './infrastructure/installation-attachment-retention.reader.js';
import { FollowEscalationTurn } from './application/follow-escalation-turn.js';
import { TrackTicketDependency } from './application/track-ticket-dependency.js';
import { FollowOriginTicket } from './application/follow-origin-ticket.js';
import { OriginTicketLifecycleHandler } from './infrastructure/messaging/origin-ticket-lifecycle.handler.js';
import { EscalationTurnHandler } from './infrastructure/messaging/escalation-turn.handler.js';
import { TicketDependencyLifecycleHandler } from './infrastructure/messaging/ticket-dependency-lifecycle.handler.js';
import { InternalRequestNotificationsHandler } from './infrastructure/messaging/internal-request-notifications.handler.js';
import { NotifyAgents } from '../notifications/application/notify-agents.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
/**
 * Registers the reply delivery (ADR-0008): the scheduler's handler of `ticketing.deliver-reply` and the consumer of `ticketing.reply-delivered`, whose
 * effects follow the delivery only (golden rule 4). Both before the runner and the dispatcher start. It also puts the attachment store in the readiness of
 * the API (P10) and probes it once at boot, without holding the boot: a store that fails keeps readiness at 503 and says which permission is missing.
 */
@Injectable()
class TicketingHandlerRegistration implements OnModuleInit, OnApplicationBootstrap {
  private readonly storeReadiness: AttachmentStoreReadiness;

  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(DeliverReply) private readonly deliver: DeliverReply,
    @Inject(ApplyReplyDeliveredEffects) private readonly effects: ApplyReplyDeliveredEffects,
    @Inject(PurgePendingAttachments) private readonly purge: PurgePendingAttachments,
    @Inject(RestampMessageProducts) private readonly restamp: RestampMessageProducts,
    @Inject(ExpireAttachments) private readonly expiry: ExpireAttachments,
    @Inject(CopyMovedAttachments) private readonly copyMoved: CopyMovedAttachments,
    @Inject(ScanHeldAttachments) private readonly scanHeld: ScanHeldAttachments,
    @Inject(SendSystemNotice) private readonly notices: SendSystemNotice,
    @Inject(RecomputeSlaDueInstants) private readonly slaRecompute: RecomputeSlaDueInstants,
    @Inject(UnassignDeactivatedAgentTickets) private readonly unassignDeactivated: UnassignDeactivatedAgentTickets,
    @Inject(RunTicketMigration) private readonly runMigration: RunTicketMigration,
    @Inject(NoteSlaNotice) private readonly slaNotice: NoteSlaNotice,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    @Inject(READINESS_PROBE) private readonly readiness: ReadinessChecks,
    @Inject(ATTACHMENT_STORE) store: AttachmentStore & AttachmentStoreProbe,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(TICKET_ACTIVITY_STORE) private readonly activity: TicketActivityStore,
    @Inject(FollowContactCompanyByDomain) private readonly followDomain: FollowContactCompanyByDomain,
    @Inject(RefreshTicketCompanyTags) private readonly companyTags: RefreshTicketCompanyTags,
    @Inject(TrackTicketDependency) private readonly trackDependency: TrackTicketDependency,
    @Inject(FollowOriginTicket) private readonly followOrigin: FollowOriginTicket,
    @Inject(FollowEscalationTurn) private readonly escalationTurn: FollowEscalationTurn,
    @Inject(TICKET_DEPENDENCY_REPOSITORY) private readonly dependencies: TicketDependencyRepository,
    @Inject(NotifyAgents) private readonly notify: NotifyAgents,
    @Optional() @Inject(METRICS) metrics?: Metrics,
  ) {
    this.storeReadiness = new AttachmentStoreReadiness(store, clock, new NestAppLogger('AttachmentStore'));
    registerAttachmentStoreGauge(metrics ?? NOOP_METRICS, this.storeReadiness);
  }

  onModuleInit(): void {
    this.tasks.register(new DeliverReplyTaskHandler(this.deliver));
    this.events.register(new ReplyDeliveredHandler(this.effects));
    this.tasks.register(new PurgePendingAttachmentsTaskHandler(this.purge));
    // ADR-0104 §6: the messages a replica of the previous version wrote without their product during the rolling update, stamped later.
    this.tasks.register(new RestampMessageProductsTaskHandler(this.restamp));
    // ADR-0072 §7, §10: the daily expiry of the files whose retention ran out, brought forward when the retention is saved.
    this.tasks.register(new ExpireAttachmentsTaskHandler(this.expiry));
    this.events.register(new AttachmentRetentionConfiguredHandler(this.scheduler));
    // ADR-0095 §4: the bytes of the files a move copied into the new ticket.
    this.tasks.register(new CopyMovedAttachmentsTaskHandler(this.copyMoved));
    // ADR-0193 §3: the files of the e-mails and the imports that entered while the antivirus did not answer.
    this.tasks.register(new ScanHeldAttachmentsTaskHandler(this.scanHeld));
    // ADR-0035 §3-4, ADR-0085 §3: the task sends a notice through the system notice port. The acknowledgement and the escalation notice are no longer
    // scheduled (their pre-created rules send them, ADR-0085 §9); one scheduled before the deploy still runs here.
    this.tasks.register(new SendSystemNoticeTaskHandler(this.notices));
    // ADR-0059 §3: a change of a product's calendar moves the due instants of its running SLA clocks, in the background.
    this.events.register(new SlaConfiguredHandler(this.scheduler));
    this.tasks.register(new RecomputeSlaDueTaskHandler(this.slaRecompute, this.clock));
    this.tasks.register(new RecomputeSlaDueFollowUpTaskHandler(this.scheduler, this.clock));
    // ADR-0065: a deactivated agent's tickets are unassigned in the background, per agent, by the system.
    this.events.register(new AgentDeactivatedWorkScheduler('ticketing-deactivated-agent-unassignment', UNASSIGN_DEACTIVATED_AGENT_TASKS, this.scheduler));
    // ADR-0121 §4: so are an agent's tickets in a product where it was downgraded to VIEWER (the same task, scoped to the product).
    this.events.register(new AgentDowngradedWorkScheduler('ticketing-downgraded-agent-unassignment', UNASSIGN_DEACTIVATED_AGENT_TASKS, this.scheduler));
    this.tasks.register(new DeactivatedAgentTaskHandler(UNASSIGN_DEACTIVATED_AGENT_TASKS, this.unassignDeactivated, this.clock));
    this.tasks.register(new DeactivatedAgentFollowUpTaskHandler(UNASSIGN_DEACTIVATED_AGENT_TASKS, this.scheduler, this.clock));
    // ADR-0142 §5: the pass of a product's tickets to the current version of its workflow, in the background.
    this.tasks.register(new TicketMigrationTaskHandler(this.runMigration, this.clock));
    // ADR-0058 §5: the at-risk and breach notices of a clock, checked again against the ticket when they are due.
    this.tasks.register(new SlaNoticeTaskHandler(this.slaNotice));
    // ADR-0067 §6: the history of each ticket, projected from the outbox.
    this.events.register(new TicketActivityHandler(this.activity));
    // ADR-0092 §2: a contact linked by domain takes its tickets without a company along, as the system.
    this.events.register(new TicketCompanyDomainHandler(this.followDomain));
    // ADR-0091 §4: the inbox's read field of the company tags, kept from the outbox.
    this.events.register(new TicketCompanyTagsHandler(this.companyTags, this.scheduler));
    this.tasks.register(new RefreshCompanyTagsTaskHandler(this.companyTags, this.clock));
    this.tasks.register(new RefreshCompanyTagsFollowUpTaskHandler(this.scheduler, this.clock));
    // ADR-0110 §3, §5: a dependency follows its dependent ticket, and its interlocutor hears that it was resolved or replied.
    this.events.register(new TicketDependencyLifecycleHandler(this.trackDependency));
    this.events.register(new OriginTicketLifecycleHandler(this.followOrigin));
    this.events.register(new InternalRequestNotificationsHandler(this.notify, this.dependencies));
    // ADR-0125 §3: an escalation that starts or stops waiting for the help desk gives the turn of its tickets' windows.
    this.events.register(new EscalationTurnHandler(this.escalationTurn));
    this.readiness.register(this.storeReadiness);
  }

  onApplicationBootstrap(): void {
    this.storeReadiness.check().catch(() => undefined); // logged by the readiness itself; the readiness route keeps asking
  }
}

/** ADR-0082 §6 phase B: the Atlas Search indexes a search reads, which choosing Atlas ensures and which must all be ready before Atlas answers. */
const ATLAS_SEARCH_INDEXES = [TICKETS_SEARCH_INDEX, MESSAGES_SEARCH_INDEX] as const;

/**
 * Ticketing context (docs/03, docs/04, ADR-0018, ADR-0025): tickets and their messages, and the use cases of the first slice of the
 * core: `OpenTicket` (idempotent, from the widget or an API key), `AddCustomerMessage`, `AddInternalNote`, `AssignTicket` and the
 * query `GetTicket`, with `POST /v1/tickets`, `GET /v1/tickets/:id`, `POST /v1/tickets/:id/messages` and `POST /v1/tickets/:id/notes`.
 * No outbound customer reply: `ReplyToCustomer` is Phase 2, so nothing here reaches a customer channel (golden rule 1). Moving a
 * ticket between statuses, triage, discarding and listings come next.
 *
 * It asks the products context (intake, topics, status categories, teams) and the contacts context (the contact an API caller
 * names) through the ports in `application/ports`, bound here to the adapters each of them provides; it never imports their domains.
 * The tickets store is `TicketStoreModule`, a module of its own so that products can ask which teams own tickets without a cycle.
 * The guards of the three kinds of caller are provided here, because Nest builds a guard named in `@UseGuards` in the module of its
 * controller and the two that choose between mechanisms (`ServiceOrContactGuard`, `ContactOrAgentGuard`) inject them.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, SchedulingModule, SecretSealingModule, ProductsModule, ProductErasureModule, PersonalDataHoldersModule, ErasureRegisterModule, ContactsModule, IdentityModule, BulletinsModule, TicketStoreModule, EscalationStoreModule, RetentionSettingsModule, AutomationRuleStoreModule, NotificationsModule, ConfigModule.forFeature(attachmentsConfig), ConfigModule.forFeature(customerUploadsConfig), ConfigModule.forFeature(malwareScannerConfig), ConfigModule.forFeature(secretSealingConfig), ConfigModule.forFeature(apiPublicUrlConfig)],
  controllers: [TicketsController, MyTicketsController, MyAliasesController, MyAttachmentsController, RepliesController, AttachmentsController, TriageController, RelatedTicketsController, InternalRequestsController, CommonRepliesController, TicketBulkActionsController, TicketSearchEngineController, TicketMigrationsController, PublicFieldRequestController],
  providers: [
    // ADR-0115 §3: a deleted product takes its common replies with it (none without tickets).
    productEraserRegistration('ticketing.common-replies', (tenants: TenantContext, replies: Model<object>) => commonReplyProductEraser(new TenantScopedCollection(replies, tenants)), [TENANT_CONTEXT, COMMON_REPLY_MODEL]),
    ticketingPersonalDataHolder,
    ticketingInternalTexts,
    personConversations,
    // The history of each ticket (ADR-0067 §6).
    { provide: TICKET_ACTIVITY_MODEL, useFactory: (models: TenantModels) => models.model<TicketActivityDoc>('TicketActivity', TicketActivitySchema), inject: [TENANT_MODELS] },
    {
      provide: TICKET_ACTIVITY_STORE,
      useFactory: (model: Model<TicketActivityDoc>, tenants: TenantContext) => new MongoTicketActivityStore(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_ACTIVITY_MODEL, TENANT_CONTEXT],
    },
    // Tickets related without an escalation (ADR-0076 §1).
    { provide: TICKET_RELATION_MODEL, useFactory: (models: TenantModels) => models.model<TicketRelationDoc>('TicketRelation', TicketRelationSchema), inject: [TENANT_MODELS] },
    {
      provide: TICKET_RELATION_REPOSITORY,
      useFactory: (model: Model<TicketRelationDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoTicketRelationRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [TICKET_RELATION_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    {
      provide: RELATED_TICKETS_DEPS,
      useFactory: (tickets: TicketRepository, relations: TicketRelationRepository, statuses: StatusDirectory, access: TicketAccessPolicy, unitOfWork: UnitOfWork, contexts: DomainContextFactory): TicketRelationDeps =>
        ({ tickets, relations, statuses, access, unitOfWork, contexts }),
      inject: [TICKET_REPOSITORY, TICKET_RELATION_REPOSITORY, TICKET_STATUS_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: RelateTickets, useFactory: (deps: TicketRelationDeps) => new RelateTickets(deps), inject: [RELATED_TICKETS_DEPS] },
    // Internal requests to another product and the dependency they open (ADR-0110 §2, §3).
    { provide: TICKET_DEPENDENCY_MODEL, useFactory: (models: TenantModels) => models.model<TicketDependencyDoc>('TicketDependency', TicketDependencySchema), inject: [TENANT_MODELS] },
    {
      provide: TICKET_DEPENDENCY_REPOSITORY,
      useFactory: (model: Model<TicketDependencyDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoTicketDependencyRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [TICKET_DEPENDENCY_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // ADR-0142: the passes of tickets to the current version of a workflow, and the use cases around them.
    { provide: TICKET_MIGRATION_MODEL, useFactory: (models: TenantModels) => models.model<TicketMigrationDoc>('TicketMigration', TicketMigrationSchema), inject: [TENANT_MODELS] },
    {
      provide: TICKET_MIGRATION_REPOSITORY,
      useFactory: (model: Model<TicketMigrationDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoTicketMigrationRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [TICKET_MIGRATION_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    {
      provide: PreviewTicketMigration,
      useFactory: (directory: WorkflowMigrationDirectory, tickets: TicketRepository, migrations: TicketMigrationRepository) => new PreviewTicketMigration(new ProductConfigurationPolicy(), directory, tickets, migrations),
      inject: [TICKET_WORKFLOW_MIGRATION_DIRECTORY, TICKET_REPOSITORY, TICKET_MIGRATION_REPOSITORY],
    },
    {
      provide: StartTicketMigration,
      useFactory: (directory: WorkflowMigrationDirectory, tickets: TicketRepository, migrations: TicketMigrationRepository, scheduler: Scheduler, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new StartTicketMigration(new ProductConfigurationPolicy(), directory, tickets, migrations, scheduler, unitOfWork, contexts),
      inject: [TICKET_WORKFLOW_MIGRATION_DIRECTORY, TICKET_REPOSITORY, TICKET_MIGRATION_REPOSITORY, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: GetTicketMigration,
      useFactory: (migrations: TicketMigrationRepository, tickets: TicketRepository) => new GetTicketMigration(new ProductConfigurationPolicy(), migrations, tickets),
      inject: [TICKET_MIGRATION_REPOSITORY, TICKET_REPOSITORY],
    },
    {
      provide: RunTicketMigration,
      useFactory: (migrations: TicketMigrationRepository, tickets: TicketRepository, directory: WorkflowMigrationDirectory, escalations: OpenEscalationsReader, sla: TicketSlaKeeper, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new RunTicketMigration({ migrations, tickets, directory, escalations, sla, unitOfWork, contexts, logger: new NestAppLogger(RunTicketMigration.name) }),
      inject: [TICKET_MIGRATION_REPOSITORY, TICKET_REPOSITORY, TICKET_WORKFLOW_MIGRATION_DIRECTORY, OPEN_ESCALATIONS_READER, TicketSlaKeeper, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: TICKET_REQUESTER_AGENT_DIRECTORY, useFactory: (agents: AgentRepository) => new IdentityRequesterAgentDirectory(agents), inject: [AGENT_REPOSITORY] },
    {
      provide: OPEN_INTERNAL_REQUEST_DEPS,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        dependencies: TicketDependencyRepository,
        access: TicketAccessPolicy,
        statuses: StatusDirectory,
        targets: InternalRequestTargetDirectory,
        intake: ProductIntakeDirectory,
        topics: TopicDirectory,
        requesters: RequesterAgentDirectory,
        contacts: ContactDirectory,
        numbers: TicketNumberSequence,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        sla: TicketSlaKeeper,
        attachments: AttachmentRepository,
        scheduler: Scheduler,
        customFields: CustomFieldFormDirectory,
      ): OpenInternalRequestDeps => ({ tickets, messages, dependencies, access, statuses, targets, intake, topics, requesters, contacts, numbers, unitOfWork, contexts, sla, attachments, scheduler, customFields }),
      inject: [
        TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_DEPENDENCY_REPOSITORY, TicketAccessPolicy, TICKET_STATUS_DIRECTORY, TICKET_INTERNAL_REQUEST_TARGET_DIRECTORY, TICKET_INTAKE_DIRECTORY,
        TICKET_TOPIC_DIRECTORY, TICKET_REQUESTER_AGENT_DIRECTORY, TICKET_CONTACT_DIRECTORY, TICKET_NUMBER_SEQUENCE, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper,
        ATTACHMENT_REPOSITORY, SCHEDULER, TICKET_CUSTOM_FIELD_FORM_DIRECTORY,
      ],
    },
    { provide: OpenInternalRequest, useFactory: (deps: OpenInternalRequestDeps) => new OpenInternalRequest(deps), inject: [OPEN_INTERNAL_REQUEST_DEPS] },
    // ADR-0110 §4, §5: what each side reads of an internal request, and the interlocutor's message to the other product (as its requester, never to the customer).
    {
      provide: TICKET_DEPENDENCY_READ_DEPS,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, dependencies: TicketDependencyRepository, access: TicketAccessPolicy, agents: AgentDirectory, settings: ReplySettingsDirectory, attachments: AttachmentRepository): ListTicketDependenciesDeps => ({
        tickets,
        messages,
        attachments,
        dependencies,
        access,
        agents,
        productNameOf: async (productId) => (await settings.replySettingsFor(productId)).map((product) => product.productName).unwrapOr(''),
      }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_DEPENDENCY_REPOSITORY, TicketAccessPolicy, TICKET_AGENT_DIRECTORY, TICKET_REPLY_SETTINGS_DIRECTORY, ATTACHMENT_REPOSITORY],
    },
    { provide: ListTicketDependencies, useFactory: (deps: ListTicketDependenciesDeps) => new ListTicketDependencies(deps), inject: [TICKET_DEPENDENCY_READ_DEPS] },
    { provide: GetTicketDependencyOrigin, useFactory: (deps: ListTicketDependenciesDeps) => new GetTicketDependencyOrigin(deps), inject: [TICKET_DEPENDENCY_READ_DEPS] },
    {
      provide: ReplyToInternalRequest,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        dependencies: TicketDependencyRepository,
        statuses: StatusDirectory,
        access: TicketAccessPolicy,
        workflows: WorkflowDirectory,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        sla: TicketSlaKeeper,
      ) =>
        new ReplyToInternalRequest({
          tickets,
          dependencies,
          statuses,
          access,
          writer: new RequesterMessageWriter({ tickets, messages, statuses, workflows, unitOfWork, logger: new NestAppLogger(ReplyToInternalRequest.name), sla }),
          unitOfWork,
          contexts,
        }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_DEPENDENCY_REPOSITORY, TICKET_STATUS_DIRECTORY, TicketAccessPolicy, TICKET_WORKFLOW_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper],
    },
    { provide: UnrelateTickets, useFactory: (deps: TicketRelationDeps) => new UnrelateTickets(deps), inject: [RELATED_TICKETS_DEPS] },
    { provide: ListRelatedTickets, useFactory: (deps: TicketRelationDeps) => new ListRelatedTickets(deps), inject: [RELATED_TICKETS_DEPS] },
    // Attachments (ADR-0049, P10).
    { provide: ATTACHMENT_MODEL, useFactory: (models: TenantModels) => models.model<AttachmentDoc>('Attachment', AttachmentSchema), inject: [TENANT_MODELS] },
    {
      provide: ATTACHMENT_REPOSITORY,
      useFactory: (model: Model<AttachmentDoc>, tenants: TenantContext) => new MongoAttachmentRepository(new TenantScopedCollection(model, tenants)),
      inject: [ATTACHMENT_MODEL, TENANT_CONTEXT],
    },
    {
      provide: MALWARE_SCANNER,
      useFactory: (config: MalwareScannerConfig, metrics: Metrics | undefined) => malwareScannerOf(config, { metrics: metrics ?? NOOP_METRICS, logger: new NestAppLogger('Antivirus') }),
      inject: [malwareScannerConfig.KEY, { token: METRICS, optional: true }],
    },
    {
      provide: HELD_ATTACHMENTS_GAUGE,
      // ADR-0193 §7: the files the antivirus holds, of every tenant location, read on a scrape (cached).
      useFactory: (models: TenantModels, clock: Clock, metrics: Metrics | undefined): MongoHeldAttachments<DataLocation> => {
        const held = new MongoHeldAttachments(() => models.locations(), (location) => models.modelAt<AttachmentDoc>(location, 'Attachment'), new NestAppLogger('Metrics'));
        registerHeldAttachmentsGauge(metrics ?? NOOP_METRICS, held, clock);
        return held;
      },
      // After the model provider: the registry knows the model by then.
      inject: [TENANT_MODELS, CLOCK, { token: METRICS, optional: true }, ATTACHMENT_MODEL],
    },
    {
      provide: UploadAttachment,
      useFactory: (tickets: TicketRepository, access: TicketAccessPolicy, attachments: AttachmentRepository, store: AttachmentStore, scanner: MalwareScanner, scheduler: Scheduler, contexts: DomainContextFactory, config: AttachmentsConfig) =>
        new UploadAttachment({ tickets, access, attachments, store, scanner, scheduler, contexts, limits: config.limits, allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, ...config.extraTypes] }),
      inject: [TICKET_REPOSITORY, TicketAccessPolicy, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, MALWARE_SCANNER, SCHEDULER, DOMAIN_CONTEXT_FACTORY, attachmentsConfig.KEY],
    },
    // ADR-0111 §3: the windows live in the directory database with the other shared limiters (`rate_limit_windows`); the same schema object, so Mongoose hands
    // back the model another module may have compiled on that connection already.
    {
      provide: CUSTOMER_UPLOAD_RATE_LIMITER,
      useFactory: (directory: Connection, clock: Clock, config: CustomerUploadsConfig): RateLimiter =>
        new MongoRateLimiter(directory.model<RateLimitWindowDoc>('RateLimitWindow', RateLimitWindowSchema), clock, { name: 'customer-uploads', ...config.rateLimit }),
      inject: [DIRECTORY_CONNECTION, CLOCK, customerUploadsConfig.KEY],
    },
    {
      provide: UploadCustomerAttachment,
      useFactory: (attachments: AttachmentRepository, store: AttachmentStore, scanner: MalwareScanner, scheduler: Scheduler, contexts: DomainContextFactory, config: AttachmentsConfig, rateLimiter: RateLimiter, uploads: CustomerUploadsConfig) =>
        new UploadCustomerAttachment({
          attachments,
          store,
          scanner,
          scheduler,
          contexts,
          limits: config.limits,
          allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, ...config.extraTypes],
          rateLimiter,
          maxPendingPerContact: uploads.maxPendingPerContact,
        }),
      inject: [ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, MALWARE_SCANNER, SCHEDULER, DOMAIN_CONTEXT_FACTORY, attachmentsConfig.KEY, CUSTOMER_UPLOAD_RATE_LIMITER, customerUploadsConfig.KEY],
    },
    {
      provide: RestampMessageProducts,
      useFactory: (messages: Model<MessageDoc>, tickets: Model<TicketDoc>, tenants: TenantContext, clock: Clock) =>
        new RestampMessageProducts({
          stamper: new MongoMessageProductStamper(new TenantScopedCollection(messages, tenants), new TenantScopedCollection(tickets, tenants)),
          clock,
          logger: new NestAppLogger(RestampMessageProducts.name),
        }),
      inject: [MESSAGE_MODEL, TICKET_MODEL, TENANT_CONTEXT, CLOCK],
    },
    {
      provide: PurgePendingAttachments,
      useFactory: (attachments: AttachmentRepository, store: AttachmentStore, clock: Clock) => new PurgePendingAttachments({ attachments, store, clock, logger: new NestAppLogger(PurgePendingAttachments.name) }),
      inject: [ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, CLOCK],
    },
    {
      provide: CopyMovedAttachments,
      useFactory: (attachments: AttachmentRepository, store: AttachmentStore, clock: Clock) => new CopyMovedAttachments({ attachments, store, clock, logger: new NestAppLogger(CopyMovedAttachments.name) }),
      inject: [ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, CLOCK],
    },
    {
      provide: ScanHeldAttachments,
      useFactory: (attachments: AttachmentRepository, store: AttachmentStore, scanner: MalwareScanner, clock: Clock) => new ScanHeldAttachments({ attachments, store, scanner, clock, logger: new NestAppLogger(ScanHeldAttachments.name) }),
      inject: [ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, MALWARE_SCANNER, CLOCK],
    },
    {
      provide: OpenAttachment,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, attachments: AttachmentRepository, store: AttachmentStore, access: TicketAccessPolicy, escalatedTeams: EscalatedTeamsReader, groups: TicketGroupMembershipDirectory, forms: CustomFieldFormDirectory) =>
        new OpenAttachment({ tickets, messages, attachments, store, access, escalatedTeams, groups, forms }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, TicketAccessPolicy, ESCALATED_TEAMS_READER, GROUP_MEMBERSHIP_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY],
    },
    {
      provide: OpenInternalRequestAttachment,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, dependencies: TicketDependencyRepository, attachments: AttachmentRepository, store: AttachmentStore, access: TicketAccessPolicy) =>
        new OpenInternalRequestAttachment({ tickets, messages, dependencies, attachments, store, access }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_DEPENDENCY_REPOSITORY, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, TicketAccessPolicy],
    },
    AttachmentUploadInterceptor,
    CustomerAttachmentUploadInterceptor,
    // ADR-0162 §4: one for the uploads of the widget and the page of the missing fields, which share the memory of the process.
    { provide: UploadMemoryBudget, useFactory: () => new UploadMemoryBudget() },
    // ADR-0072 §5, §7, §10: one count of the expirable files for the preview and the expiry, and the retention policy read from the installation context.
    {
      provide: ExpirableAttachmentsCounter,
      useFactory: (tickets: TicketRepository, attachments: AttachmentRepository) => new ExpirableAttachmentsCounter(tickets, attachments),
      inject: [TICKET_REPOSITORY, ATTACHMENT_REPOSITORY],
    },
    { provide: ATTACHMENT_EXPIRY_PREVIEW, useFactory: (counter: ExpirableAttachmentsCounter): AttachmentExpiryPreview => new TicketingAttachmentExpiryPreview(counter), inject: [ExpirableAttachmentsCounter] },
    {
      provide: ExpireAttachments,
      useFactory: (
        tickets: TicketRepository, attachments: AttachmentRepository, messages: MessageRepository, commonReplies: CommonReplyRepository, store: AttachmentStore, retention: AttachmentRetentionReader, events: EventRecorder, unitOfWork: UnitOfWork,
        contexts: DomainContextFactory, metrics?: Metrics,
      ) => new ExpireAttachments({ tickets, attachments, messages, commonReplies, store, retention, events, unitOfWork, contexts, logger: new NestAppLogger(ExpireAttachments.name), metrics: metrics ?? NOOP_METRICS }),
      inject: [TICKET_REPOSITORY, ATTACHMENT_REPOSITORY, MESSAGE_REPOSITORY, COMMON_REPLY_REPOSITORY, ATTACHMENT_STORE, ATTACHMENT_RETENTION_READER, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, { token: METRICS, optional: true }],
    },
    {
      provide: ATTACHMENT_RETENTION_READER,
      useFactory: (retention: OrganizationAttachmentRetention, tenants: TenantContext): AttachmentRetentionReader => new InstallationAttachmentRetentionReader(retention, tenants),
      inject: [OrganizationAttachmentRetention, TENANT_CONTEXT],
    },
    { provide: ATTACHMENT_STORE, useFactory: (config: ConfigType<typeof attachmentsConfig>, models: TenantModels) => attachmentStoreOf(config, models), inject: [attachmentsConfig.KEY, TENANT_MODELS] },
    { provide: MESSAGE_MODEL, useFactory: (models: TenantModels) => models.model<MessageDoc>('Message', MessageSchema), inject: [TENANT_MODELS] },
    {
      provide: MESSAGE_REPOSITORY,
      // ADR-0104 §6: with the tickets, whose product a new message is stamped with.
      useFactory: (model: Model<MessageDoc>, writer: AggregateWriter, tenants: TenantContext, tickets: Model<TicketDoc>) =>
        new MongoMessageRepository(new TenantScopedCollection(model, tenants), writer, new TenantScopedCollection(tickets, tenants)),
      inject: [MESSAGE_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, TICKET_MODEL],
    },
    { provide: TICKET_COUNTER_MODEL, useFactory: (models: TenantModels) => models.model<TicketCounterDoc>('TicketCounter', TicketCounterSchema), inject: [TENANT_MODELS] },
    {
      provide: TICKET_NUMBER_SEQUENCE,
      useFactory: (model: Model<TicketCounterDoc>, tenants: TenantContext) => new MongoTicketNumberSequence(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_COUNTER_MODEL, TENANT_CONTEXT],
    },
    { provide: TicketAccessPolicy, useFactory: () => new TicketAccessPolicy() },
    { provide: TICKET_SLA_TERMS_DIRECTORY, useFactory: (reader: ProductPolicySlaReader) => new ProductSlaTermsDirectory(reader), inject: [PRODUCT_POLICY_SLA_READER] },
    { provide: SlaNoticeTasks, useFactory: (scheduler: Scheduler) => new SlaNoticeTasks(scheduler), inject: [SCHEDULER] },
    {
      provide: TicketSlaKeeper,
      useFactory: (terms: SlaTermsDirectory, notices: SlaNoticeTasks) => new TicketSlaKeeper(terms, new NestAppLogger(TicketSlaKeeper.name), notices),
      inject: [TICKET_SLA_TERMS_DIRECTORY, SlaNoticeTasks],
    },
    {
      provide: RecomputeSlaDueInstants,
      useFactory: (tickets: TicketRepository, terms: SlaTermsDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory, notices: SlaNoticeTasks, activity: Model<TicketActivityDoc>, tenants: TenantContext) =>
        new RecomputeSlaDueInstants({ tickets, terms, unitOfWork, contexts, notices, history: new MongoTicketStatusHistoryReader(new TenantScopedCollection(activity, tenants)), logger: new NestAppLogger(RecomputeSlaDueInstants.name) }),
      inject: [TICKET_REPOSITORY, TICKET_SLA_TERMS_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, SlaNoticeTasks, TICKET_ACTIVITY_MODEL, TENANT_CONTEXT],
    },
    {
      provide: UnassignDeactivatedAgentTickets,
      useFactory: (tickets: TicketRepository, agents: ProductAgentDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new UnassignDeactivatedAgentTickets({ tickets, agents, unitOfWork, contexts, logger: new NestAppLogger(UnassignDeactivatedAgentTickets.name) }),
      inject: [TICKET_REPOSITORY, AGENT_PRODUCT_ACCESS, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: NoteSlaNotice,
      useFactory: (tickets: TicketRepository, terms: SlaTermsDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory) => new NoteSlaNotice({ tickets, terms, unitOfWork, contexts }),
      inject: [TICKET_REPOSITORY, TICKET_SLA_TERMS_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: OpenTicket,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        numbers: TicketNumberSequence,
        intake: ProductIntakeDirectory,
        topics: TopicDirectory,
        contacts: ContactDirectory,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
        sla: TicketSlaKeeper,
        aliases: TicketAliasDirectory,
        origins: WidgetOriginDirectory,
        forms: CustomFieldFormDirectory,
        bulletins: BulletinDirectory,
        attachments: AttachmentRepository,
        config: AttachmentsConfig,
      ) => new OpenTicket(tickets, messages, numbers, intake, topics, contacts, uow, contexts, sla, aliases, origins, forms, bulletins, { attachments, limits: config.limits }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_NUMBER_SEQUENCE, TICKET_INTAKE_DIRECTORY, TICKET_TOPIC_DIRECTORY, TICKET_CONTACT_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper, TICKET_ALIAS_DIRECTORY, TICKET_WIDGET_ORIGIN_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TICKET_BULLETIN_DIRECTORY, ATTACHMENT_REPOSITORY, attachmentsConfig.KEY],
    },
    {
      provide: AddInternalNote,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        statuses: StatusDirectory,
        policy: TicketAccessPolicy,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
        attachments: AttachmentRepository,
        config: AttachmentsConfig,
      ) => new AddInternalNote(tickets, messages, statuses, policy, uow, contexts, { attachments, limits: config.limits }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_STATUS_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ATTACHMENT_REPOSITORY, attachmentsConfig.KEY],
    },
    {
      provide: AddCustomerMessage,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        statuses: StatusDirectory,
        policy: TicketAccessPolicy,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
        workflows: WorkflowDirectory,
        intake: ProductIntakeDirectory,
        numbers: TicketNumberSequence,
        contacts: ContactDirectory,
        scheduler: Scheduler,
        sla: TicketSlaKeeper,
        attachments: AttachmentRepository,
        config: AttachmentsConfig,
        groups: TicketGroupMembershipDirectory,
      ) => new AddCustomerMessage(tickets, messages, statuses, policy, uow, contexts, workflows, new NestAppLogger(AddCustomerMessage.name), { intake, numbers, contacts, scheduler }, sla, { attachments, limits: config.limits }, groups),
      inject: [
        TICKET_REPOSITORY,
        MESSAGE_REPOSITORY,
        TICKET_STATUS_DIRECTORY,
        TicketAccessPolicy,
        UNIT_OF_WORK,
        DOMAIN_CONTEXT_FACTORY,
        TICKET_WORKFLOW_DIRECTORY,
        TICKET_INTAKE_DIRECTORY,
        TICKET_NUMBER_SEQUENCE,
        TICKET_CONTACT_DIRECTORY,
        SCHEDULER,
        TicketSlaKeeper,
        ATTACHMENT_REPOSITORY,
        attachmentsConfig.KEY,
        GROUP_MEMBERSHIP_DIRECTORY,
      ],
    },
    {
      provide: SplitTicket,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        policy: TicketAccessPolicy,
        intake: ProductIntakeDirectory,
        numbers: TicketNumberSequence,
        contacts: ContactDirectory,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
        sla: TicketSlaKeeper,
        products: ProductExistenceDirectory,
        topics: TopicDirectory,
        mailboxes: ProductMailboxDirectory,
        attachments: AttachmentRepository,
        scheduler: Scheduler,
        conversations: EmailConversationRepository,
        groups: TicketGroupMembershipDirectory,
        customFields: CustomFieldFormDirectory,
      ) => new SplitTicket(tickets, messages, policy, intake, numbers, contacts, uow, contexts, sla, { products, topics, mailboxes, attachments, scheduler, conversations, groups, customFields }), // ADR-0095 §10, ADR-0116 §13, ADR-0118 §11
      inject: [
        TICKET_REPOSITORY, MESSAGE_REPOSITORY, TicketAccessPolicy, TICKET_INTAKE_DIRECTORY, TICKET_NUMBER_SEQUENCE, TICKET_CONTACT_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper,
        PRODUCT_EXISTENCE_DIRECTORY, TICKET_TOPIC_DIRECTORY, PRODUCT_MAILBOX_DIRECTORY, ATTACHMENT_REPOSITORY, SCHEDULER, EMAIL_CONVERSATION_REPOSITORY, GROUP_MEMBERSHIP_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY,
      ],
    },
    {
      provide: AssignTicket,
      // ADR-0063 §3: whether the assignee is an active agent of the product is identity's to answer, through the adapter products already asks (`AgentProductAccessQuery`).
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, agents: ProductAgentDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new AssignTicket(tickets, statuses, agents, policy, uow, contexts),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, AGENT_PRODUCT_ACCESS, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ChangeTicketSubject,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new ChangeTicketSubject(tickets, statuses, policy, uow, contexts),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: SetTicketSatisfactionSurveySuppressed,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new SetTicketSatisfactionSurveySuppressed(tickets, statuses, policy, uow, contexts),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ChangeTicketPriority,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory, sla: TicketSlaKeeper) =>
        new ChangeTicketPriority(tickets, statuses, policy, uow, contexts, sla),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper],
    },
    {
      provide: ChangeTicketTopic,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, topics: TopicDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new ChangeTicketTopic(tickets, statuses, topics, policy, uow, contexts),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_TOPIC_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ChangeTicketBulletin,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, bulletins: BulletinDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new ChangeTicketBulletin(tickets, statuses, bulletins, policy, uow, contexts),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_BULLETIN_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      // ADR-0118 §10: the custom field values of a ticket, by an agent of its product and by its customer; the form comes from the products context.
      provide: ChangeTicketCustomFields,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, forms: CustomFieldFormDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory, attachments: AttachmentRepository, messages: MessageRepository, config: AttachmentsConfig) =>
        new ChangeTicketCustomFields(tickets, statuses, forms, policy, uow, contexts, { attachments, limits: config.limits }, messages),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ATTACHMENT_REPOSITORY, MESSAGE_REPOSITORY, attachmentsConfig.KEY],
    },
    {
      provide: ChangeMyTicketCustomFields,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, forms: CustomFieldFormDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory, groups: TicketGroupMembershipDirectory, attachments: AttachmentRepository, config: AttachmentsConfig) =>
        new ChangeMyTicketCustomFields(tickets, statuses, forms, policy, uow, contexts, groups, { attachments, limits: config.limits }),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, GROUP_MEMBERSHIP_DIRECTORY, ATTACHMENT_REPOSITORY, attachmentsConfig.KEY],
    },
    {
            provide: ChangeTicketTags,
      useFactory: (tickets: TicketRepository, tags: TagDirectory, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new ChangeTicketTags(tickets, tags, policy, uow, contexts),
      inject: [TICKET_REPOSITORY, TICKET_TAG_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: LinkTicketCustomerToCompany,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, reader: TicketListReader, linker: ContactCompanyLinker, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory, sla: TicketSlaKeeper) =>
        new LinkTicketCustomerToCompany(tickets, statuses, reader, linker, policy, uow, contexts, sla),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_LIST_READER, TICKET_CONTACT_COMPANY_LINKER, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper],
    },
    {
      provide: FollowContactCompanyByDomain,
      useFactory: (tickets: TicketRepository, statuses: StatusDirectory, uow: UnitOfWork, contexts: DomainContextFactory, sla: TicketSlaKeeper) =>
        new FollowContactCompanyByDomain(tickets, statuses, uow, contexts, sla, new NestAppLogger(FollowContactCompanyByDomain.name)),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper],
    },
    {
      provide: CountCustomerOpenTickets,
      useFactory: (tickets: TicketRepository, reader: TicketListReader, policy: TicketAccessPolicy) => new CountCustomerOpenTickets(tickets, reader, policy),
      inject: [TICKET_REPOSITORY, TICKET_LIST_READER, TicketAccessPolicy],
    },
    // ADR-0082 §2: the organization's search engine and the Atlas Search index of the tickets (HTTP is the engine setting controller's).
    { provide: TICKET_SEARCH_SETTINGS_MODEL, useFactory: (models: TenantModels) => models.model<TicketSearchSettingDoc>('TicketSearchSetting', TicketSearchSettingSchema), inject: [TENANT_MODELS] },
    {
      provide: TICKET_SEARCH_SETTINGS,
      useFactory: (model: Model<TicketSearchSettingDoc>, tenants: TenantContext): TicketSearchSettings => new MongoTicketSearchSettings(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_SEARCH_SETTINGS_MODEL, TENANT_CONTEXT],
    },
    {
      // ADR-0082 §6 phase B: each Atlas Search index on its own collection.
      provide: SEARCH_INDEX_CATALOG,
      useFactory: (tickets: Model<TicketDoc>, messages: Model<MessageDoc>): SearchIndexCatalog => new MongoSearchIndexCatalog(tickets, messages),
      inject: [TICKET_MODEL, MESSAGE_MODEL],
    },
    {
      provide: GetTicketSearchEngine,
      useFactory: (settings: TicketSearchSettings, catalog: SearchIndexCatalog) => new GetTicketSearchEngine(settings, catalog, ATLAS_SEARCH_INDEXES),
      inject: [TICKET_SEARCH_SETTINGS, SEARCH_INDEX_CATALOG],
    },
    {
      provide: ChooseTicketSearchEngine,
      useFactory: (settings: TicketSearchSettings, catalog: SearchIndexCatalog, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory, metrics: Metrics | undefined) =>
        new ChooseTicketSearchEngine(settings, catalog, ATLAS_SEARCH_INDEXES, events, uow, contexts, new NestAppLogger(ChooseTicketSearchEngine.name), metrics ?? NOOP_METRICS),
      inject: [TICKET_SEARCH_SETTINGS, SEARCH_INDEX_CATALOG, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, { token: METRICS, optional: true }],
    },
    {
      // ADR-0091 §4: the read field `companyTagIds` of the tickets, kept from the outbox with the tags the products context holds for each company.
      provide: RefreshTicketCompanyTags,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext, directory: CompanyTagDirectory, uow: UnitOfWork) =>
        new RefreshTicketCompanyTags(new MongoTicketCompanyTagsStore(new TenantScopedCollection(model, tenants)), directory, uow, new NestAppLogger(RefreshTicketCompanyTags.name)),
      inject: [TICKET_MODEL, TENANT_CONTEXT, TICKET_COMPANY_TAG_DIRECTORY, UNIT_OF_WORK],
    },
    {
      provide: TICKET_LIST_READER,
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext) => new MongoTicketListReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    {
      // ADR-0147: who the internal requests of a page are about, for the list, the search and the detail of an agent.
      provide: OriginCustomers,
      useFactory: (tickets: Model<TicketDoc>, dependencies: Model<TicketDependencyDoc>, tenants: TenantContext, access: TicketAccessPolicy) =>
        new OriginCustomers(new MongoOriginTicketReader(new TenantScopedCollection(tickets, tenants), new TenantScopedCollection(dependencies, tenants)), access),
      inject: [TICKET_MODEL, TICKET_DEPENDENCY_MODEL, TENANT_CONTEXT, TicketAccessPolicy],
    },
    {
      provide: ListTickets,
      // ADR-0161 §5, §9: the order by status, assignee and custom field resolves statuses, names and options through ports of its own.
      useFactory: (reader: TicketListReader, filters: TicketListFilters, sla: TicketSlaReadout, originCustomers: OriginCustomers, agentNames: AgentNamesDirectory, statuses: StatusBoardDirectory, customFields: CustomFieldFormDirectory) =>
        new ListTickets(reader, filters, sla, originCustomers, { agentNames, statuses, customFields }),
      inject: [TICKET_LIST_READER, TicketListFilters, TicketSlaReadout, OriginCustomers, TICKET_LIST_AGENT_NAMES, TICKET_STATUS_BOARD_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY],
    },
    {
      // ADR-0192 §6: the rows of the tickets behind a figure of a report, for `analytics`.
      provide: ListTicketsByIds,
      useFactory: (reader: TicketListReader, filters: TicketListFilters, sla: TicketSlaReadout, originCustomers: OriginCustomers) => new ListTicketsByIds({ reader, filters, sla, originCustomers }),
      inject: [TICKET_LIST_READER, TicketListFilters, TicketSlaReadout, OriginCustomers],
    },
    {
      // ADR-0064 §5: the totals of the columns of the board, with the list's scope and filters.
      provide: CountTicketsByStatus,
      useFactory: (reader: TicketListReader, filters: TicketListFilters, statuses: StatusDirectory) => new CountTicketsByStatus(reader, filters, statuses),
      inject: [TICKET_LIST_READER, TicketListFilters, TICKET_STATUS_DIRECTORY],
    },
    {
      // ADR-0128 §3: the exact counts of `count_tickets`, by a dimension or by period, with the list's scope and filters.
      provide: CountTickets,
      useFactory: (reader: TicketListReader, filters: TicketListFilters) => new CountTickets(reader, filters),
      inject: [TICKET_LIST_READER, TicketListFilters],
    },
    {
      // ADR-0064 §5: the scope and the filters of the agents' list, shared by the list and the counts of the board.
      provide: TicketListFilters,
      // ADR-0118 §10: the product's custom field catalog checks the clauses of a filter by custom field value.
      useFactory: (topics: TopicDirectory, policy: TicketAccessPolicy, escalations: EscalatedTicketsReader, statuses: StatusDirectory, sla: TicketSlaReadout, customFields: CustomFieldFormDirectory) =>
        new TicketListFilters(topics, policy, escalations, statuses, sla, customFields),
      inject: [TICKET_TOPIC_DIRECTORY, TicketAccessPolicy, ESCALATED_TEAMS_READER, TICKET_STATUS_DIRECTORY, TicketSlaReadout, TICKET_CUSTOM_FIELD_FORM_DIRECTORY],
    },
    { provide: TicketSlaReadout, useFactory: (terms: SlaTermsDirectory, clock: Clock) => new TicketSlaReadout(terms, clock), inject: [TICKET_SLA_TERMS_DIRECTORY, CLOCK] },
    // ADR-0082 §1, §3, §5: the two engines behind the search, and the search of the agents (HTTP is T6's).
    {
      provide: TEXT_TICKET_SEARCH,
      useFactory: (tickets: Model<TicketDoc>, messages: Model<MessageDoc>, tenants: TenantContext): TicketSearch => new MongoTextTicketSearch(new TenantScopedCollection(tickets, tenants), new TenantScopedCollection(messages, tenants)),
      inject: [TICKET_MODEL, MESSAGE_MODEL, TENANT_CONTEXT],
    },
    {
      provide: ATLAS_TICKET_SEARCH,
      useFactory: (tickets: Model<TicketDoc>, messages: Model<MessageDoc>, tenants: TenantContext): TicketSearch => new AtlasTicketSearch(new TenantScopedCollection(tickets, tenants), new TenantScopedCollection(messages, tenants)),
      inject: [TICKET_MODEL, MESSAGE_MODEL, TENANT_CONTEXT],
    },
    {
      provide: SearchTickets,
      useFactory: (
        reader: TicketListReader,
        filters: TicketListFilters,
        sla: TicketSlaReadout,
        settings: TicketSearchSettings,
        catalog: SearchIndexCatalog,
        text: TicketSearch,
        atlas: TicketSearch,
        clock: Clock,
        metrics: Metrics | undefined,
        originCustomers: OriginCustomers,
      ) =>
        new SearchTickets({
          reader,
          filters,
          sla,
          originCustomers,
          settings,
          catalog,
          indexes: ATLAS_SEARCH_INDEXES,
          engines: { text, atlas },
          clock,
          logger: new NestAppLogger(SearchTickets.name),
          metrics: metrics ?? NOOP_METRICS,
          timeLimit: withTimeLimit,
        }),
      inject: [TICKET_LIST_READER, TicketListFilters, TicketSlaReadout, TICKET_SEARCH_SETTINGS, SEARCH_INDEX_CATALOG, TEXT_TICKET_SEARCH, ATLAS_TICKET_SEARCH, CLOCK, { token: METRICS, optional: true }, OriginCustomers],
    },
    {
      provide: ListMyTickets,
      useFactory: (reader: TicketListReader, statuses: StatusDirectory, groups: TicketGroupMembershipDirectory) => new ListMyTickets(reader, statuses, groups),
      inject: [TICKET_LIST_READER, TICKET_STATUS_DIRECTORY, GROUP_MEMBERSHIP_DIRECTORY],
    },
    // Golden rule 6 and ADR-0053 §4: the real reader of the escalations context; ADR-0055 §6: the teams that read a ticket through an escalation.
    { provide: OPEN_ESCALATIONS_READER, useExisting: ESCALATION_TICKET_READER },
    // The escalations' ticket reader implements both `EscalatedTeamsReader` and `EscalatedTicketsReader` (B8: the history asks it by team).
    { provide: ESCALATED_TEAMS_READER, useExisting: ESCALATION_TICKET_READER },
    // ADR-0055 §5: the ticket's side of an escalation, which the escalations context calls inside the unit of work of each command.
    {
      provide: EscalationWindow,
      useFactory: (
        statuses: StatusDirectory,
        workflows: WorkflowDirectory,
        dependencies: TicketDependencyRepository,
        tickets: TicketRepository,
        escalations: OpenEscalationsReader,
        unitOfWork: UnitOfWork,
        sla: TicketSlaKeeper,
      ) => new EscalationWindow({ statuses, workflows, dependencies, tickets, escalations, unitOfWork, logger: new NestAppLogger(EscalationWindow.name), sla }),
      inject: [TICKET_STATUS_DIRECTORY, TICKET_WORKFLOW_DIRECTORY, TICKET_DEPENDENCY_REPOSITORY, TICKET_REPOSITORY, OPEN_ESCALATIONS_READER, UNIT_OF_WORK, TicketSlaKeeper],
    },
    {
      provide: SyncTicketWithEscalations,
      useFactory: (tickets: TicketRepository, access: TicketAccessPolicy, unitOfWork: UnitOfWork, window: EscalationWindow) => new SyncTicketWithEscalations({ tickets, access, unitOfWork, window }),
      inject: [TICKET_REPOSITORY, TicketAccessPolicy, UNIT_OF_WORK, EscalationWindow],
    },
    {
      provide: TransitionTicket,
      useFactory: (
        tickets: TicketRepository,
        workflows: WorkflowDirectory,
        escalations: OpenEscalationsReader,
        policy: TicketAccessPolicy,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
        sla: TicketSlaKeeper,
        dependencies: TicketDependencyRepository,
      ) => new TransitionTicket(tickets, workflows, escalations, policy, uow, contexts, sla, dependencies),
      inject: [TICKET_REPOSITORY, TICKET_WORKFLOW_DIRECTORY, OPEN_ESCALATIONS_READER, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper, TICKET_DEPENDENCY_REPOSITORY],
    },
    {
      provide: TrackTicketDependency,
      useFactory: (dependencies: TicketDependencyRepository, tickets: TicketRepository, uow: UnitOfWork, contexts: DomainContextFactory, escalations: OpenEscalationsReader, window: EscalationWindow) =>
        new TrackTicketDependency(dependencies, tickets, uow, contexts, escalations, window),
      inject: [TICKET_DEPENDENCY_REPOSITORY, TICKET_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, OPEN_ESCALATIONS_READER, EscalationWindow],
    },
    {
      provide: FollowOriginTicket,
      useFactory: (dependencies: TicketDependencyRepository, tickets: TicketRepository, uow: UnitOfWork, contexts: DomainContextFactory) => new FollowOriginTicket(dependencies, tickets, uow, contexts),
      inject: [TICKET_DEPENDENCY_REPOSITORY, TICKET_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: FollowEscalationTurn,
      useFactory: (tickets: TicketRepository, uow: UnitOfWork, contexts: DomainContextFactory, escalations: OpenEscalationsReader, window: EscalationWindow) =>
        new FollowEscalationTurn(tickets, uow, contexts, escalations, window),
      inject: [TICKET_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, OPEN_ESCALATIONS_READER, EscalationWindow],
    },
    {
      provide: DiscardTicket,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, policy: TicketAccessPolicy, uow: UnitOfWork, contexts: DomainContextFactory, sla: TicketSlaKeeper) =>
        new DiscardTicket(tickets, messages, policy, uow, contexts, sla),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper],
    },
    {
      // ADR-0095: discards the origin as MOVED and opens the linked ticket in the destination, in one unit of work.
      provide: MoveTicketToProduct,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        conversations: EmailConversationRepository,
        commonReplies: CommonReplyRepository,
        attachments: AttachmentRepository,
        access: TicketAccessPolicy,
        products: ProductExistenceDirectory,
        intake: ProductIntakeDirectory,
        topics: TopicDirectory,
        mailboxes: ProductMailboxDirectory,
        escalations: OpenEscalationsReader,
        numbers: TicketNumberSequence,
        scheduler: Scheduler,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        sla: TicketSlaKeeper,
        groups: TicketGroupMembershipDirectory,
        customFields: CustomFieldFormDirectory,
      ) => new MoveTicketToProduct({ tickets, messages, conversations, commonReplies, attachments, access, products, intake, topics, mailboxes, escalations, numbers, scheduler, unitOfWork, contexts, sla, groups, customFields }),
      inject: [
        TICKET_REPOSITORY, MESSAGE_REPOSITORY, EMAIL_CONVERSATION_REPOSITORY, COMMON_REPLY_REPOSITORY, ATTACHMENT_REPOSITORY, TicketAccessPolicy, PRODUCT_EXISTENCE_DIRECTORY, TICKET_INTAKE_DIRECTORY,
        TICKET_TOPIC_DIRECTORY, PRODUCT_MAILBOX_DIRECTORY, OPEN_ESCALATIONS_READER, TICKET_NUMBER_SEQUENCE, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper, GROUP_MEMBERSHIP_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY,
      ],
    },
    {
      provide: RestoreDiscardedTicket,
      useFactory: (
        tickets: TicketRepository,
        statuses: StatusDirectory,
        intake: ProductIntakeDirectory,
        policy: TicketAccessPolicy,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
        sla: TicketSlaKeeper,
      ) => new RestoreDiscardedTicket(tickets, statuses, intake, policy, uow, contexts, sla),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_INTAKE_DIRECTORY, TicketAccessPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper],
    },
    // ADR-0084: a bulk action runs the use cases of the single changes, one ticket at a time.
    // ADR-0148 §2: the tickets the administration of the rules names, only to who reads them.
    {
      provide: AUTOMATION_TICKET_DIRECTORY,
      useFactory: (tickets: TicketRepository, access: TicketAccessPolicy) => new TicketingAutomationTicketDirectory(tickets, access),
      inject: [TICKET_REPOSITORY, TicketAccessPolicy],
    },
    // ADR-0085 §2-§3: the facts of a ticket a rule reads and the changes it makes, through the use cases of the change by hand (ADR-0091 §5: its tags too).
    {
      provide: AUTOMATION_TICKET_GATEWAY,
      useFactory: (
        tickets: TicketRepository,
        statuses: StatusDirectory,
        workflows: WorkflowDirectory,
        access: TicketAccessPolicy,
        sla: TicketSlaReadout,
        assign: AssignTicket,
        changePriority: ChangeTicketPriority,
        changeTopic: ChangeTicketTopic,
        transition: TransitionTicket,
        addNote: AddInternalNote,
        settings: ReplySettingsDirectory,
        scheduler: Scheduler,
        clock: Clock,
        changeTags: ChangeTicketTags,
        tags: TagDirectory,
        companyTags: CompanyTagDirectory,
        customFields: CustomFieldFormDirectory,
      ) =>
        new TicketingAutomationGateway({
          tickets,
          sla,
          assign,
          changePriority,
          changeTopic,
          moveToCategory: new MoveTicketToCategory({ tickets, statuses, workflows, access, transition }),
          moveToStatus: new MoveTicketToStatus({ tickets, access, transition }),
          addNote,
          changeTags,
          tags,
          companyTags,
          customFields,
          customerLanguageOf: async (productId) => (await settings.replySettingsFor(productId)).map((product) => product.customerLanguage).unwrapOr(CustomerLanguage.ES),
          productNameOf: async (productId) => (await settings.replySettingsFor(productId)).map((product) => product.productName).unwrapOr(''),
          access,
          scheduler,
          clock,
        }),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_WORKFLOW_DIRECTORY, TicketAccessPolicy, TicketSlaReadout, AssignTicket, ChangeTicketPriority, ChangeTicketTopic, TransitionTicket, AddInternalNote, TICKET_REPLY_SETTINGS_DIRECTORY, SCHEDULER, CLOCK, ChangeTicketTags, TICKET_TAG_DIRECTORY, TICKET_COMPANY_TAG_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY],
    },
    // ADR-0148 §5: the same for the trial of a rule: the stores are only read, and what its actions write stays in the trial.
    {
      provide: AUTOMATION_TRIAL_TICKETS,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        conversations: EmailConversationRepository,
        dependencies: TicketDependencyRepository,
        notices: SystemNoticeLog,
        addresses: SupportAddressDirectory,
        channelCheck: CustomerChannelCheck,
        statuses: StatusDirectory,
        workflows: WorkflowDirectory,
        escalations: OpenEscalationsReader,
        agents: ProductAgentDirectory,
        topics: TopicDirectory,
        tags: TagDirectory,
        companyTags: CompanyTagDirectory,
        customFields: CustomFieldFormDirectory,
        settings: ReplySettingsDirectory,
        slaTerms: SlaTermsDirectory,
        access: TicketAccessPolicy,
        clock: Clock,
        contexts: DomainContextFactory,
        fieldRequests: FieldRequestLog,
        fieldRequestLink: FieldRequestLink,
      ) =>
        new TicketingAutomationTrial({
          tickets, messages, conversations, dependencies, notices, addresses, channelCheck, statuses, workflows, escalations, agents, topics, tags, companyTags, customFields, settings, slaTerms, access, clock, contexts, fieldRequests, fieldRequestLink,
        }),
      inject: [
        TICKET_REPOSITORY, MESSAGE_REPOSITORY, EMAIL_CONVERSATION_REPOSITORY, TICKET_DEPENDENCY_REPOSITORY, SYSTEM_NOTICE_LOG, SUPPORT_ADDRESS_DIRECTORY, CustomerChannelCheck, TICKET_STATUS_DIRECTORY,
        TICKET_WORKFLOW_DIRECTORY, OPEN_ESCALATIONS_READER, AGENT_PRODUCT_ACCESS, TICKET_TOPIC_DIRECTORY, TICKET_TAG_DIRECTORY, TICKET_COMPANY_TAG_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY,
        TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_SLA_TERMS_DIRECTORY, TicketAccessPolicy, CLOCK, DOMAIN_CONTEXT_FACTORY, FIELD_REQUEST_LOG, FIELD_REQUEST_LINK,
      ],
    },
    {
      provide: ApplyTicketBulkAction,
      useFactory: (
        tickets: TicketRepository,
        statuses: StatusDirectory,
        workflows: WorkflowDirectory,
        access: TicketAccessPolicy,
        assign: AssignTicket,
        changePriority: ChangeTicketPriority,
        changeTopic: ChangeTicketTopic,
        changeBulletin: ChangeTicketBulletin,
        transition: TransitionTicket,
        relate: RelateTickets,
        discard: DiscardTicket,
        restore: RestoreDiscardedTicket,
      ) =>
        new ApplyTicketBulkAction({ tickets, statuses, workflows, access, logger: new NestAppLogger(ApplyTicketBulkAction.name), assign, changePriority, changeTopic, changeBulletin, transition, relate, discard, restore }),
      inject: [TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_WORKFLOW_DIRECTORY, TicketAccessPolicy, AssignTicket, ChangeTicketPriority, ChangeTicketTopic, ChangeTicketBulletin, TransitionTicket, RelateTickets, DiscardTicket, RestoreDiscardedTicket],
    },
    { provide: TICKET_AUTOMATION_LIMIT_READER, useExisting: AUTOMATION_TICKET_LIMIT_READER },
    // ADR-0095 §10: the ticket store also reads the splits of a ticket. The TICKET_REPOSITORY factory (TicketStoreModule) returns
    // `TicketRepository & TicketSplitsReader`, so this alias cannot point at a store without `splitsOf` and still compile.
    { provide: TICKET_SPLITS_READER, useExisting: TICKET_REPOSITORY },
    {
      provide: GetTicket,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        statuses: StatusDirectory,
        policy: TicketAccessPolicy,
        attachments: AttachmentRepository,
        channelCheck: CustomerChannelCheck,
        escalatedTeams: EscalatedTeamsReader,
        sla: TicketSlaReadout,
        contacts: ContactDirectory,
        automationLimit: AutomationTicketLimitReader,
        settings: ReplySettingsDirectory,
        splits: TicketSplitsReader,
        groups: TicketGroupMembershipDirectory,
        forms: CustomFieldFormDirectory,
        originCustomers: OriginCustomers,
      ) => new GetTicket(tickets, messages, statuses, policy, attachments, channelCheck, new NestAppLogger(GetTicket.name), escalatedTeams, sla, contacts, automationLimit, settings, splits, groups, forms, originCustomers),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_STATUS_DIRECTORY, TicketAccessPolicy, ATTACHMENT_REPOSITORY, CustomerChannelCheck, ESCALATED_TEAMS_READER, TicketSlaReadout, TICKET_CONTACT_DIRECTORY, TICKET_AUTOMATION_LIMIT_READER, TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_SPLITS_READER, GROUP_MEMBERSHIP_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, OriginCustomers],
    },
    {
      // ADR-0067 §4, §7: the history of a ticket, read with the rule of GetTicket and, for the facts of an escalation, the rule of the escalations of a ticket.
      provide: GetTicketActivity,
      useFactory: (tickets: TicketRepository, access: TicketAccessPolicy, activity: TicketActivityStore, escalations: ReadableEscalations, escalatedTeams: EscalatedTeamsReader) =>
        new GetTicketActivity({ tickets, access, activity, escalations, escalatedTeams }),
      inject: [TICKET_REPOSITORY, TicketAccessPolicy, TICKET_ACTIVITY_STORE, ESCALATION_READ_ACCESS, ESCALATED_TEAMS_READER],
    },
    {
      // ADR-0127: who a reply goes in copy to, read with the rule of GetTicket; the addresses for the owner help desk only (ADR-0057 §3).
      provide: GetTicketParticipants,
      useFactory: (tickets: TicketRepository, access: TicketAccessPolicy, conversations: EmailConversationRepository, contacts: ParticipantContactsDirectory, escalatedTeams: EscalatedTeamsReader) =>
        new GetTicketParticipants({ tickets, access, conversations, contacts, escalatedTeams, logger: new NestAppLogger(GetTicketParticipants.name) }),
      inject: [TICKET_REPOSITORY, TicketAccessPolicy, EMAIL_CONVERSATION_REPOSITORY, TICKET_PARTICIPANT_CONTACTS, ESCALATED_TEAMS_READER],
    },
    {
      // ADR-0157 §6: the fact in the history of a file an MCP client obtained; the `get_attachment` tool calls it with the first page.
      provide: RecordAttachmentObtained,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, attachments: AttachmentRepository, events: EventRecorder, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new RecordAttachmentObtained({ tickets, messages, attachments, events, unitOfWork, contexts }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, ATTACHMENT_REPOSITORY, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      // ADR-0141: the help desk adds and removes who is in copy on an e-mail ticket; answers the read above.
      provide: ChangeTicketParticipants,
      useFactory: (
        tickets: TicketRepository,
        access: TicketAccessPolicy,
        conversations: EmailConversationRepository,
        supportAddresses: SupportAddressDirectory,
        participants: GetTicketParticipants,
        events: EventRecorder,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        escalatedTeams: EscalatedTeamsReader,
      ) => new ChangeTicketParticipants({ tickets, access, conversations, supportAddresses, participants, events, unitOfWork, contexts, escalatedTeams }),
      inject: [TICKET_REPOSITORY, TicketAccessPolicy, EMAIL_CONVERSATION_REPOSITORY, SUPPORT_ADDRESS_DIRECTORY, GetTicketParticipants, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ESCALATED_TEAMS_READER],
    },
    // Replies to the customer (ADR-0008, ADR-0048, golden rules 1, 2 and 4).
    // The e-mail adapter plugs its channel in when its module starts (ADR-0048 §8); until then replies to e-mail tickets wait.
    { provide: MAILBOX_MODE_GATE, useFactory: () => new SwitchableMailboxModeGate() },
    { provide: PRODUCT_MAILBOX_DIRECTORY, useFactory: () => new SwitchableProductMailboxDirectory() }, // ADR-0095 §2: closed until the e-mail context plugs in
    // ADR-0191 §7: what the e-mail context reads to remove the mail of an erased ticket.
    {
      provide: TICKET_MAILS,
      useFactory: (models: TenantModels, tenants: TenantContext) =>
        new MongoTicketMails({
          tickets: new TenantScopedCollection(models.model<TicketDoc>('Ticket', TicketSchema), tenants),
          messages: new TenantScopedCollection(models.model<MessageDoc>('Message', MessageSchema), tenants),
          conversations: new TenantScopedCollection(models.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema), tenants),
          notices: new TenantScopedCollection(models.model<SystemNoticeDoc>('SystemNotice', SystemNoticeSchema), tenants),
        }),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      provide: CustomerChannelCheck,
      useFactory: (gate: MailboxModeGate, conversations: EmailConversationRepository) => new CustomerChannelCheck(gate, conversations),
      inject: [MAILBOX_MODE_GATE, EMAIL_CONVERSATION_REPOSITORY],
    },
    { provide: CUSTOMER_REPLY_CHANNEL, useFactory: (clock: Clock) => new SwitchableReplyChannel(new NotConfiguredReplyChannel(clock)), inject: [CLOCK] },
    {
      provide: ReplyToCustomer,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        statuses: StatusDirectory,
        access: TicketAccessPolicy,
        settings: ReplySettingsDirectory,
        teams: TeamDirectory,
        agents: AgentDirectory,
        scheduler: Scheduler,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        attachments: AttachmentRepository,
        config: AttachmentsConfig,
        channelCheck: CustomerChannelCheck,
        escalations: OpenEscalationsReader,
        conversations: EmailConversationRepository,
        supportAddresses: SupportAddressDirectory,
        fieldRequestLink: FieldRequestLink,
      ) => new ReplyToCustomer({ tickets, messages, statuses, access, settings, teams, agents, scheduler, unitOfWork, contexts, attachments, limits: config.limits, channelCheck, escalations, conversations, supportAddresses, fieldRequestLink }),
      inject: [
        TICKET_REPOSITORY,
        MESSAGE_REPOSITORY,
        TICKET_STATUS_DIRECTORY,
        TicketAccessPolicy,
        TICKET_REPLY_SETTINGS_DIRECTORY,
        TICKET_TEAM_DIRECTORY,
        TICKET_AGENT_DIRECTORY,
        SCHEDULER,
        UNIT_OF_WORK,
        DOMAIN_CONTEXT_FACTORY,
        ATTACHMENT_REPOSITORY,
        attachmentsConfig.KEY,
        CustomerChannelCheck,
        OPEN_ESCALATIONS_READER,
        EMAIL_CONVERSATION_REPOSITORY,
        SUPPORT_ADDRESS_DIRECTORY,
        FIELD_REQUEST_LINK,
      ],
    },
    {
      provide: CancelReplyDelivery,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, access: TicketAccessPolicy, scheduler: Scheduler, unitOfWork: UnitOfWork, contexts: DomainContextFactory, attachments: AttachmentRepository) =>
        new CancelReplyDelivery({ tickets, messages, access, scheduler, unitOfWork, contexts, attachments }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TicketAccessPolicy, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ATTACHMENT_REPOSITORY],
    },
    {
      provide: SendReplyNow,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, access: TicketAccessPolicy, scheduler: Scheduler, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new SendReplyNow({ tickets, messages, access, scheduler, unitOfWork, contexts }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TicketAccessPolicy, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ResendReply,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, statuses: StatusDirectory, access: TicketAccessPolicy, scheduler: Scheduler, unitOfWork: UnitOfWork, contexts: DomainContextFactory, channelCheck: CustomerChannelCheck) =>
        new ResendReply({ tickets, messages, statuses, access, scheduler, unitOfWork, contexts, channelCheck }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_STATUS_DIRECTORY, TicketAccessPolicy, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CustomerChannelCheck],
    },
    {
      provide: DeliverReply,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        channel: CustomerReplyChannel,
        contexts: DomainContextFactory,
        attachments: AttachmentRepository,
        store: AttachmentStore,
        conversations: EmailConversationRepository,
        channelCheck: CustomerChannelCheck,
        metrics: Metrics | undefined,
        holds: CommonReplyHolds,
        signatureFiles: SignatureAttachmentRepository,
        scanner: MalwareScanner,
        config: AttachmentsConfig,
        supportAddresses: SupportAddressDirectory,
        participantContacts: ParticipantContactsDirectory,
        customFields: CustomFieldFormDirectory,
        fieldRequestLog: FieldRequestLog,
        fieldRequestLink: FieldRequestLink,
      ) => {
        // ADR-0087 §7: the images of a markdown signature, read with the products context's own use case (ProductsHttpModule builds the rest of them; it imports this module).
        const signatureImages = new ProductSignatureImages(new ReadSignatureAttachmentContent({ files: signatureFiles, fileStore: new TicketingCannedResponseFiles(store, scanner, config.limits, INLINE_ATTACHMENT_TYPES) }));
        return new DeliverReply({ tickets, messages, channel, contexts, logger: new NestAppLogger(DeliverReply.name), attachments, store, conversations, channelCheck, metrics: metrics ?? NOOP_METRICS, holds, signatureImages, supportAddresses, participantContacts, fieldRequests: { customFields, log: fieldRequestLog, link: fieldRequestLink } });
      },
      inject: [
        TICKET_REPOSITORY, MESSAGE_REPOSITORY, CUSTOMER_REPLY_CHANNEL, DOMAIN_CONTEXT_FACTORY, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, EMAIL_CONVERSATION_REPOSITORY, CustomerChannelCheck,
        { token: METRICS, optional: true },
        CommonReplyHolds,
        SIGNATURE_ATTACHMENT_REPOSITORY,
        MALWARE_SCANNER,
        attachmentsConfig.KEY,
        SUPPORT_ADDRESS_DIRECTORY,
        TICKET_PARTICIPANT_CONTACTS,
        TICKET_CUSTOM_FIELD_FORM_DIRECTORY,
        FIELD_REQUEST_LOG,
        FIELD_REQUEST_LINK,
      ],
    },
    {
      provide: ApplyReplyDeliveredEffects,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        statuses: StatusDirectory,
        workflows: WorkflowDirectory,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        sla: TicketSlaKeeper,
        escalations: OpenEscalationsReader,
        conversations: EmailConversationRepository,
        events: EventRecorder,
      ) => new ApplyReplyDeliveredEffects({ tickets, messages, statuses, workflows, unitOfWork, contexts, sla, escalations, conversations, events, logger: new NestAppLogger(ApplyReplyDeliveredEffects.name) }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_WORKFLOW_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TicketSlaKeeper, OPEN_ESCALATIONS_READER, EMAIL_CONVERSATION_REPOSITORY, EVENT_RECORDER],
    },
    // ADR-0061 §4: the e-mail context reads a delivery report and correlates it with a reply; this use case moves the reply.
    {
      provide: RecordReplyDeliveryReport,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new RecordReplyDeliveryReport({ tickets, messages, unitOfWork, contexts, logger: new NestAppLogger(RecordReplyDeliveryReport.name) }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    // The e-mail channel's way in (ADR-0048 §3-7): the e-mail context reads and decides, this use case writes.
    {
      provide: EMAIL_CONVERSATION_REPOSITORY,
      useFactory: (models: TenantModels, tenants: TenantContext) => new MongoEmailConversationRepository(new TenantScopedCollection(models.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    // ADR-0150: the e-mail of an active agent in a ticket's thread, recorded as a delivered reply or a note (never sent).
    {
      provide: RecordAgentEmail,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, conversations: EmailConversationRepository, statuses: StatusDirectory, internalSenders: InternalSenderDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new RecordAgentEmail({ tickets, messages, conversations, statuses, internalSenders, unitOfWork, contexts }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, EMAIL_CONVERSATION_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_INTERNAL_SENDER_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ReceiveEmail,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        conversations: EmailConversationRepository,
        intake: ProductIntakeDirectory,
        numbers: TicketNumberSequence,
        contacts: ContactDirectory,
        internalSenders: InternalSenderDirectory,
        addCustomerMessage: AddCustomerMessage,
        recordAgentEmail: RecordAgentEmail,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        attachments: AttachmentRepository,
        store: AttachmentStore,
        scanner: MalwareScanner,
        config: AttachmentsConfig,
        sla: TicketSlaKeeper,
        scheduler: Scheduler,
        activity: ProductActivityDirectory,
        erased: ErasedRecords,
      ) =>
        new ReceiveEmail({
          tickets, messages, conversations, intake, activity, numbers, contacts, internalSenders, addCustomerMessage, recordAgentEmail, unitOfWork, contexts, logger: new NestAppLogger(ReceiveEmail.name), sla, erased,
          files: { attachments, store, scanner, scheduler, limits: config.limits, allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, ...config.extraTypes] },
        }),
      inject: [
        TICKET_REPOSITORY, MESSAGE_REPOSITORY, EMAIL_CONVERSATION_REPOSITORY, TICKET_INTAKE_DIRECTORY, TICKET_NUMBER_SEQUENCE, TICKET_CONTACT_DIRECTORY, TICKET_INTERNAL_SENDER_DIRECTORY,
        AddCustomerMessage, RecordAgentEmail, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, MALWARE_SCANNER, attachmentsConfig.KEY, TicketSlaKeeper, SCHEDULER,
        TICKET_PRODUCT_ACTIVITY_DIRECTORY, ERASURE_REGISTER,
      ],
    },
    // ADR-0080 §5: the ticket a quick reply composer writes on, for the canned-responses context.
    {
      provide: CANNED_RESPONSE_TARGET_DIRECTORY,
      useFactory: (tickets: TicketRepository, access: TicketAccessPolicy, escalations: ReadableEscalations, groups: EscalationGroupReader, customFields: CustomFieldFormDirectory, settings: ReplySettingsDirectory) =>
        new TicketingCannedResponseTargets(tickets, access, escalations, groups, customFields, async (productId) => (await settings.replySettingsFor(productId)).map((product) => product.customerLanguage).unwrapOr(CustomerLanguage.ES)),
      inject: [TICKET_REPOSITORY, TicketAccessPolicy, ESCALATION_READ_ACCESS, ESCALATION_TICKET_READER, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TICKET_REPLY_SETTINGS_DIRECTORY],
    },
    // ADR-0080 §7: a quick reply's own files, checked by the rules of ADR-0049 and kept in the same attachment store.
    {
      provide: CANNED_RESPONSE_FILE_STORE,
      useFactory: (store: AttachmentStore, scanner: MalwareScanner, config: AttachmentsConfig) => new TicketingCannedResponseFiles(store, scanner, config.limits, [...DEFAULT_ATTACHMENT_TYPES, ...config.extraTypes]),
      inject: [ATTACHMENT_STORE, MALWARE_SCANNER, attachmentsConfig.KEY],
    },
    // ADR-0080 §7: inserting a quick reply copies its files into pending uploads of the ticket, the copy the common reply makes too (ADR-0076 §4).
    {
      provide: CopyIntoPendingAttachment,
      useFactory: (attachments: AttachmentRepository, store: AttachmentStore, scheduler: Scheduler, config: AttachmentsConfig, clock: Clock, unitOfWork: UnitOfWork) =>
        new CopyIntoPendingAttachment({ attachments, store, scheduler, limits: config.limits, clock, unitOfWork }),
      inject: [ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, SCHEDULER, attachmentsConfig.KEY, CLOCK, UNIT_OF_WORK],
    },
    {
      provide: CANNED_RESPONSE_ATTACHMENT_COPIER,
      useFactory: (tickets: TicketRepository, access: TicketAccessPolicy, copier: CopyIntoPendingAttachment, ids: IdGenerator) => new TicketingCannedResponseAttachmentCopier(tickets, access, copier, ids),
      inject: [TICKET_REPOSITORY, TicketAccessPolicy, CopyIntoPendingAttachment, ID_GENERATOR],
    },
    TicketingHandlerRegistration,
    ApiKeyGuard,
    ContactAuthGuard,
    AgentAuthGuard,
    ServiceOrContactGuard,
    ContactOrAgentGuard,
    ...TRIAGE_PROVIDERS,
    ...SYSTEM_NOTICE_PROVIDERS,
    ...FIELD_REQUEST_PROVIDERS,
    ...COMMON_REPLY_PROVIDERS,
  ],
  // ATTACHMENT_REPOSITORY: the Slack threads list the names of a message's files (ADR-0070 §2), never the files.
  // TICKET_NUMBER_SEQUENCE, ATTACHMENT_STORE, MALWARE_SCANNER, OPEN_ESCALATIONS_READER: the import command builds `ImportHistoricalTicket` with them (ADR-0078, ZendeskImportModule).
  exports: [TICKET_MAILS, PERSON_CONVERSATIONS, ListTicketsByIds, OpenAttachment, RecordAttachmentObtained, PreviewTicketMigration, StartTicketMigration, GetTicketMigration, TICKET_ACTIVITY_STORE, AUTOMATION_TICKET_GATEWAY, AUTOMATION_TICKET_DIRECTORY, AUTOMATION_TRIAL_TICKETS, TICKET_NUMBER_SEQUENCE, ATTACHMENT_STORE, MALWARE_SCANNER, OPEN_ESCALATIONS_READER, CANNED_RESPONSE_TARGET_DIRECTORY, CANNED_RESPONSE_FILE_STORE, CANNED_RESPONSE_ATTACHMENT_COPIER, TICKET_RELATION_MODEL, ATTACHMENT_EXPIRY_PREVIEW, ATTACHMENT_RETENTION_READER, SyncTicketWithEscalations, ReceiveEmail, RecordReplyDeliveryReport, MESSAGE_REPOSITORY, ATTACHMENT_REPOSITORY, EMAIL_CONVERSATION_REPOSITORY, CUSTOMER_REPLY_CHANNEL, MAILBOX_MODE_GATE, PRODUCT_MAILBOX_DIRECTORY, SYSTEM_NOTICE_CHANNEL, SYSTEM_NOTICE_LOG, SUPPORT_ADDRESS_DIRECTORY, SendSystemNotice, OpenTicket, AddCustomerMessage, AddInternalNote, ReplyToCustomer, CancelReplyDelivery, SendReplyNow, ResendReply, SplitTicket, AssignTicket, ChangeTicketSubject, ChangeTicketPriority, ChangeTicketTopic, ChangeTicketTags, ChangeTicketCustomFields, LinkTicketCustomerToCompany, CountCustomerOpenTickets, TransitionTicket, DiscardTicket, RestoreDiscardedTicket, MoveTicketToProduct, ListTickets, CountTicketsByStatus, CountTickets, GetTicket, ListRelatedTickets, GetTicketSearchEngine, ChooseTicketSearchEngine, SearchTickets],
})
export class TicketingModule {}
