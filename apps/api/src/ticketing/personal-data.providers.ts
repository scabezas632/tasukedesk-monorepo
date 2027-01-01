import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import { TICKET_CONTACT_DIRECTORY, TICKET_PARTICIPANT_CONTACTS } from '../contacts/contacts.tokens.js';
import { TICKET_INTERNAL_SENDER_DIRECTORY } from '../identity/identity.tokens.js';
import { internalTextSourceRegistration, personalDataHolderRegistration } from '../privacy/personal-data-holders.module.js';
import { PERSON_CONVERSATIONS } from '../privacy/privacy.tokens.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import type { TagCatalogRepository } from '../products/domain/tag-catalog.repository.js';
import type { TopicTreeRepository } from '../products/domain/topic-tree.repository.js';
import { PRODUCT_REPOSITORY, TAG_CATALOG_REPOSITORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TOPIC_TREE_REPOSITORY } from '../products/products.tokens.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { OutboxSchema } from '../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../shared/infrastructure/persistence/outbox.schema.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { AttachmentStore } from './application/ports/attachment.store.js';
import type { ContactDirectory } from './application/ports/contact.directory.js';
import type { CustomFieldFormDirectory } from './application/ports/custom-field-form.directory.js';
import type { InternalSenderDirectory } from './application/ports/internal-sender.directory.js';
import type { ParticipantNames } from './application/ports/participant-contacts.directory.js';
import type { AttachmentRepository } from './domain/attachment.repository.js';
import type { MessageRepository } from './domain/message.repository.js';
import type { TicketRepository } from './domain/ticket.repository.js';
import type { FieldRequestLinkStore } from './infrastructure/links/field-request-link.store.js';
import type { AttachmentDoc } from './infrastructure/persistence/attachment.schema.js';
import type { CommonReplyDoc } from './infrastructure/persistence/common-reply.schema.js';
import { EmailConversationSchema } from './infrastructure/persistence/email-conversation.schema.js';
import type { EmailConversationDoc } from './infrastructure/persistence/email-conversation.schema.js';
import type { MessageDoc } from './infrastructure/persistence/message.schema.js';
import { MongoPersonConversations } from './infrastructure/persistence/mongo-person-conversations.js';
import { FieldRequestSchema } from './infrastructure/persistence/mongo-field-request.log.js';
import type { FieldRequestDoc } from './infrastructure/persistence/mongo-field-request.log.js';
import type { TicketActivityDoc } from './infrastructure/persistence/ticket-activity.schema.js';
import type { TicketDependencyDoc } from './infrastructure/persistence/ticket-dependency.schema.js';
import type { TicketDoc } from './infrastructure/persistence/ticket.schema.js';
import { TicketingInternalTexts } from './infrastructure/persistence/ticketing-internal-texts.js';
import { TicketingPersonalDataHolder } from './infrastructure/persistence/ticketing-personal-data-holder.js';
import { ZendeskImportItemSchema } from './infrastructure/persistence/zendesk-import-item.schema.js';
import type { ZendeskImportItemDoc } from './infrastructure/persistence/zendesk-import-item.schema.js';
import { ATTACHMENT_MODEL, ATTACHMENT_STORE, COMMON_REPLY_MODEL, ATTACHMENT_REPOSITORY, FIELD_REQUEST_LINK_STORE, MESSAGE_MODEL, MESSAGE_REPOSITORY, TICKET_ACTIVITY_MODEL, TICKET_DEPENDENCY_MODEL, TICKET_MODEL, TICKET_REPOSITORY } from './ticketing.tokens.js';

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
      events: new TenantScopedCollection(models.model<OutboxDoc>('Outbox', OutboxSchema), tenants),
      fieldRequests: new TenantScopedCollection(models.model<FieldRequestDoc>('FieldRequest', FieldRequestSchema), tenants),
      importItems: new TenantScopedCollection(models.model<ZendeskImportItemDoc>('ZendeskImportItem', ZendeskImportItemSchema), tenants),
      links,
      store,
      unitOfWork,
    }),
  [TENANT_CONTEXT, TENANT_MODELS, UNIT_OF_WORK, TICKET_MODEL, MESSAGE_MODEL, ATTACHMENT_MODEL, TICKET_DEPENDENCY_MODEL, COMMON_REPLY_MODEL, TICKET_ACTIVITY_MODEL, FIELD_REQUEST_LINK_STORE, ATTACHMENT_STORE],
);

/** ADR-0191 §3: what a person wrote to the help desk. Bound here and not in `TicketStoreModule`: the forms, products and contacts it names are not that module's. */
export const personConversations: Provider = {
  provide: PERSON_CONVERSATIONS,
  useFactory: (
    tenants: TenantContext,
    models: TenantModels,
    tickets: Model<TicketDoc>,
    messages: Model<MessageDoc>,
    ticketRepository: TicketRepository,
    messageRepository: MessageRepository,
    attachments: AttachmentRepository,
    store: AttachmentStore,
    forms: CustomFieldFormDirectory,
    products: ProductRepository,
    topics: TopicTreeRepository,
    contacts: ContactDirectory,
    participants: ParticipantNames,
    agents: InternalSenderDirectory,
  ) =>
    new MongoPersonConversations({
      tickets: new TenantScopedCollection(tickets, tenants),
      messages: new TenantScopedCollection(messages, tenants),
      conversations: new TenantScopedCollection(models.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema), tenants),
      ticketRepository,
      messageRepository,
      attachments,
      store,
      tenants,
      forms,
      products,
      topics,
      contacts,
      participants,
      agents,
    }),
  inject: [
    TENANT_CONTEXT, TENANT_MODELS, TICKET_MODEL, MESSAGE_MODEL, TICKET_REPOSITORY, MESSAGE_REPOSITORY, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, TICKET_CUSTOM_FIELD_FORM_DIRECTORY,
    PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY, TICKET_CONTACT_DIRECTORY, TICKET_PARTICIPANT_CONTACTS, TICKET_INTERNAL_SENDER_DIRECTORY,
  ],
};

/** ADR-0191 §3: what the team kept among themselves of a ticket, which only the officer reads. */
export const ticketingInternalTexts: Provider = internalTextSourceRegistration(
  'ticketing',
  (ticketRepository: TicketRepository, messageRepository: MessageRepository, attachments: AttachmentRepository, forms: CustomFieldFormDirectory, tagCatalogs: TagCatalogRepository) =>
    new TicketingInternalTexts({ ticketRepository, messageRepository, attachments, forms, tagCatalogs }),
  [TICKET_REPOSITORY, MESSAGE_REPOSITORY, ATTACHMENT_REPOSITORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TAG_CATALOG_REPOSITORY],
);
