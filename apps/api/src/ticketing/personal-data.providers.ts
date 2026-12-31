import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import { personalDataHolderRegistration } from '../privacy/personal-data-holders.module.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { AttachmentStore } from './application/ports/attachment.store.js';
import type { FieldRequestLinkStore } from './infrastructure/links/field-request-link.store.js';
import type { AttachmentDoc } from './infrastructure/persistence/attachment.schema.js';
import type { CommonReplyDoc } from './infrastructure/persistence/common-reply.schema.js';
import { EmailConversationSchema } from './infrastructure/persistence/email-conversation.schema.js';
import type { EmailConversationDoc } from './infrastructure/persistence/email-conversation.schema.js';
import type { MessageDoc } from './infrastructure/persistence/message.schema.js';
import { FieldRequestSchema } from './infrastructure/persistence/mongo-field-request.log.js';
import type { FieldRequestDoc } from './infrastructure/persistence/mongo-field-request.log.js';
import type { TicketActivityDoc } from './infrastructure/persistence/ticket-activity.schema.js';
import type { TicketDependencyDoc } from './infrastructure/persistence/ticket-dependency.schema.js';
import type { TicketDoc } from './infrastructure/persistence/ticket.schema.js';
import { TicketingPersonalDataHolder } from './infrastructure/persistence/ticketing-personal-data-holder.js';
import { ZendeskImportItemSchema } from './infrastructure/persistence/zendesk-import-item.schema.js';
import type { ZendeskImportItemDoc } from './infrastructure/persistence/zendesk-import-item.schema.js';
import { ATTACHMENT_MODEL, ATTACHMENT_STORE, COMMON_REPLY_MODEL, FIELD_REQUEST_LINK_STORE, MESSAGE_MODEL, TICKET_ACTIVITY_MODEL, TICKET_DEPENDENCY_MODEL, TICKET_MODEL } from './ticketing.tokens.js';

/** ADR-0191 §4: who erases a person from the tickets. The items of a Zendesk import are read here, and not from its module, so that a person is erased with the import off too. */
export const ticketingPersonalDataHolder: Provider = personalDataHolderRegistration(
  'ticketing',
  (
    tenants: TenantContext,
    models: TenantModels,
    unitOfWork: UnitOfWork,
    tickets: Model<TicketDoc>,
    messages: Model<MessageDoc>,
    attachments: Model<AttachmentDoc>,
    dependencies: Model<TicketDependencyDoc>,
    commonReplies: Model<CommonReplyDoc>,
    activity: Model<TicketActivityDoc>,
    links: FieldRequestLinkStore,
    store: AttachmentStore,
  ) =>
    new TicketingPersonalDataHolder({
      tickets: new TenantScopedCollection(tickets, tenants),
      messages: new TenantScopedCollection(messages, tenants),
      attachments: new TenantScopedCollection(attachments, tenants),
      conversations: new TenantScopedCollection(models.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema), tenants),
      dependencies: new TenantScopedCollection(dependencies, tenants),
      commonReplies: new TenantScopedCollection(commonReplies, tenants),
      activity: new TenantScopedCollection(activity, tenants),
      fieldRequests: new TenantScopedCollection(models.model<FieldRequestDoc>('FieldRequest', FieldRequestSchema), tenants),
      importItems: new TenantScopedCollection(models.model<ZendeskImportItemDoc>('ZendeskImportItem', ZendeskImportItemSchema), tenants),
      links,
      store,
      unitOfWork,
    }),
  [TENANT_CONTEXT, TENANT_MODELS, UNIT_OF_WORK, TICKET_MODEL, MESSAGE_MODEL, ATTACHMENT_MODEL, TICKET_DEPENDENCY_MODEL, COMMON_REPLY_MODEL, TICKET_ACTIVITY_MODEL, FIELD_REQUEST_LINK_STORE, ATTACHMENT_STORE],
);
