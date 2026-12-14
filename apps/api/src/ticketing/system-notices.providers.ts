import type { AutomationNoticeTemplateDirectory } from './application/ports/automation-notice-template.directory.js';
import type { PrecreatedNoticeRuleDirectory } from './application/ports/precreated-notice-rule.directory.js';
import type { Provider } from '@nestjs/common';
import { NOOP_METRICS } from '../shared/application/metrics.js';
import type { Metrics } from '../shared/application/metrics.js';
import { METRICS } from '../shared/infrastructure/metrics/metrics.tokens.js';
import { TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_TEAM_DIRECTORY } from '../products/products.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { KeyedHasher } from '../shared/application/keyed-hasher.js';
import { KEYED_HASHER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { CustomerChannelCheck } from './application/customer-channel-check.js';
import type { ReplySettingsDirectory } from './application/ports/reply-settings.directory.js';
import type { SystemNoticeChannel } from './application/ports/system-notice.channel.js';
import type { SupportAddressDirectory, SystemNoticeLog, SystemNoticeQuota } from './application/ports/system-notice.log.js';
import type { FieldRequestLink } from './application/ports/field-request-link.js';
import type { FieldRequestLog } from './application/ports/field-request.log.js';
import type { OpenEscalationsReader } from './application/ports/open-escalations.reader.js';
import type { TeamDirectory } from './application/ports/team.directory.js';
import { NOTICE_LIMIT_PER_ADDRESS, NOTICE_LIMIT_WINDOW_MS, SendSystemNotice } from './application/send-system-notice.js';
import type { EmailConversationRepository } from './domain/email-conversation.repository.js';
import type { MessageRepository } from './domain/message.repository.js';
import type { TicketRepository } from './domain/ticket.repository.js';
import { NotConfiguredSystemNoticeChannel, SwitchableSupportAddressDirectory, SwitchableSystemNoticeChannel } from './infrastructure/notices/switchable-system-notices.js';
import { FieldRequestSchema, MongoFieldRequestLog } from './infrastructure/persistence/mongo-field-request.log.js';
import type { FieldRequestDoc } from './infrastructure/persistence/mongo-field-request.log.js';
import { MongoSystemNoticeLog, MongoSystemNoticeQuota, SystemNoticeQuotaSchema, SystemNoticeSchema } from './infrastructure/persistence/mongo-system-notice.log.js';
import type { SystemNoticeDoc, SystemNoticeQuotaDoc } from './infrastructure/persistence/mongo-system-notice.log.js';
import { TICKET_CUSTOM_FIELD_FORM_DIRECTORY } from '../products/products.tokens.js';
import type { CustomFieldFormDirectory } from './application/ports/custom-field-form.directory.js';
import { FIELD_REQUEST_LINK, FIELD_REQUEST_LOG, AUTOMATION_NOTICE_TEMPLATE_DIRECTORY, PRECREATED_NOTICE_RULE_DIRECTORY, EMAIL_CONVERSATION_REPOSITORY, MESSAGE_REPOSITORY, OPEN_ESCALATIONS_READER, SUPPORT_ADDRESS_DIRECTORY, SYSTEM_NOTICE_CHANNEL, SYSTEM_NOTICE_LOG, SYSTEM_NOTICE_QUOTA, TICKET_REPOSITORY } from './ticketing.tokens.js';

/**
 * The automatic notices of golden rule 1 (ADR-0035 §4, ADR-0050, ADR-0053), in the ticketing context: the system notice port (the e-mail context plugs its channel and its
 * mailbox addresses into the switchable defaults), the record of each notice, the per-address limit and `SendSystemNotice`, its only holder. Spread into
 * `TicketingModule`, which registers the handler of `TicketOpened` and the scheduler task.
 */
export const SYSTEM_NOTICE_PROVIDERS: Provider[] = [
  { provide: SYSTEM_NOTICE_CHANNEL, useFactory: (clock: Clock) => new SwitchableSystemNoticeChannel(new NotConfiguredSystemNoticeChannel(clock)), inject: [CLOCK] },
  { provide: SUPPORT_ADDRESS_DIRECTORY, useFactory: () => new SwitchableSupportAddressDirectory() },
  {
    provide: SYSTEM_NOTICE_LOG,
    useFactory: (models: TenantModels, tenants: TenantContext) => new MongoSystemNoticeLog(new TenantScopedCollection(models.model<SystemNoticeDoc>('SystemNotice', SystemNoticeSchema), tenants)),
    inject: [TENANT_MODELS, TENANT_CONTEXT],
  },
  {
    provide: FIELD_REQUEST_LOG,
    useFactory: (models: TenantModels, tenants: TenantContext) => new MongoFieldRequestLog(new TenantScopedCollection(models.model<FieldRequestDoc>('FieldRequest', FieldRequestSchema), tenants)),
    inject: [TENANT_MODELS, TENANT_CONTEXT],
  },
  {
    provide: SYSTEM_NOTICE_QUOTA,
    useFactory: (models: TenantModels, tenants: TenantContext, hasher: KeyedHasher) =>
      new MongoSystemNoticeQuota(new TenantScopedCollection(models.model<SystemNoticeQuotaDoc>('SystemNoticeQuota', SystemNoticeQuotaSchema), tenants), hasher, { limit: NOTICE_LIMIT_PER_ADDRESS, windowMs: NOTICE_LIMIT_WINDOW_MS }),
    inject: [TENANT_MODELS, TENANT_CONTEXT, KEYED_HASHER],
  },
  {
    provide: SendSystemNotice,
    useFactory: (
      tickets: TicketRepository,
      messages: MessageRepository,
      conversations: EmailConversationRepository,
      settings: ReplySettingsDirectory,
      teams: TeamDirectory,
      channel: SystemNoticeChannel,
      log: SystemNoticeLog,
      quota: SystemNoticeQuota,
      addresses: SupportAddressDirectory,
      channelCheck: CustomerChannelCheck,
      escalations: OpenEscalationsReader,
      events: EventRecorder,
      unitOfWork: UnitOfWork,
      contexts: DomainContextFactory,
      automationNotices: AutomationNoticeTemplateDirectory,
      precreatedRules: PrecreatedNoticeRuleDirectory,
      metrics: Metrics | undefined,
      customFields: CustomFieldFormDirectory,
      fieldRequests: FieldRequestLog,
      fieldRequestLink: FieldRequestLink,
    ) =>
      new SendSystemNotice({
        tickets, messages, conversations, settings, teams, channel, log, quota, addresses, channelCheck, escalations, automationNotices, precreatedRules, events, unitOfWork, contexts, logger: new NestAppLogger(SendSystemNotice.name), metrics: metrics ?? NOOP_METRICS, customFields, fieldRequests, fieldRequestLink,
      }),
    inject: [
      TICKET_REPOSITORY, MESSAGE_REPOSITORY, EMAIL_CONVERSATION_REPOSITORY, TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_TEAM_DIRECTORY, SYSTEM_NOTICE_CHANNEL, SYSTEM_NOTICE_LOG, SYSTEM_NOTICE_QUOTA,
      SUPPORT_ADDRESS_DIRECTORY, CustomerChannelCheck, OPEN_ESCALATIONS_READER, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AUTOMATION_NOTICE_TEMPLATE_DIRECTORY, PRECREATED_NOTICE_RULE_DIRECTORY, { token: METRICS, optional: true },
      TICKET_CUSTOM_FIELD_FORM_DIRECTORY, FIELD_REQUEST_LOG, FIELD_REQUEST_LINK,
    ],
  },
];
