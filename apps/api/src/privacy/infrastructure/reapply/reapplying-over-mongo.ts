import type { Schema } from 'mongoose';
import { RefreshCompanySuggestion } from '../../../contacts/application/refresh-company-suggestion.js';
import { StaticFreeEmailProviders } from '../../../contacts/domain/free-email-providers.js';
import { ContactsPersonDirectory } from '../../../contacts/infrastructure/person-directory.js';
import { CompanySuggestionSchema } from '../../../contacts/infrastructure/persistence/company-suggestion.schema.js';
import { CompanySchema } from '../../../contacts/infrastructure/persistence/company.schema.js';
import { ContactSchema } from '../../../contacts/infrastructure/persistence/contact.schema.js';
import { ContactsPersonalDataHolder } from '../../../contacts/infrastructure/persistence/contacts-personal-data-holder.js';
import { MongoCompanySuggestionStore } from '../../../contacts/infrastructure/persistence/mongo-company-suggestion.store.js';
import { MongoCompanyReader } from '../../../contacts/infrastructure/persistence/mongo-company.reader.js';
import { MongoCompanyRepository } from '../../../contacts/infrastructure/persistence/mongo-company.repository.js';
import { MongoContactReader } from '../../../contacts/infrastructure/persistence/mongo-contact.reader.js';
import { MongoContactRepository } from '../../../contacts/infrastructure/persistence/mongo-contact.repository.js';
import { PortalReturnSchema, PortalSessionSchema } from '../../../contacts/infrastructure/persistence/portal-session.schema.js';
import { EscalationSchema } from '../../../escalations/infrastructure/persistence/escalation.schema.js';
import { EscalationsPersonalDataHolder } from '../../../escalations/infrastructure/persistence/escalations-personal-data-holder.js';
import { ArticleReadingSchema } from '../../../knowledge/infrastructure/persistence/article-reading.schema.js';
import { CertificateSchema } from '../../../knowledge/infrastructure/persistence/certificate.schema.js';
import { ExamAttemptSchema } from '../../../knowledge/infrastructure/persistence/exam-attempt.schema.js';
import { knowledgePersonalDataHolder } from '../../../knowledge/infrastructure/persistence/knowledge-personal-data-holder.js';
import { LearningProgressSchema } from '../../../knowledge/infrastructure/persistence/learning-progress.schema.js';
import { CustomerSubscriptionSchema } from '../../../notifications/infrastructure/persistence/customer-subscription.schema.js';
import { notificationsPersonalDataHolder } from '../../../notifications/infrastructure/persistence/notifications-personal-data-holder.js';
import { StatusCatalogSchema } from '../../../products/infrastructure/persistence/status-catalog.schema.js';
import type { StatusCatalogDoc } from '../../../products/infrastructure/persistence/status-catalog.schema.js';
import { SatisfactionPersonalDataHolder } from '../../../satisfaction/infrastructure/persistence/satisfaction-personal-data-holder.js';
import { SatisfactionSurveySchema } from '../../../satisfaction/infrastructure/persistence/satisfaction-survey.schema.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import type { InstallationDatabase } from '../../../shared/infrastructure/persistence/installation-database.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { UuidV7IdGenerator } from '../../../shared/infrastructure/uuid-v7-id-generator.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { attachmentStoreOf } from '../../../ticketing/infrastructure/attachments/attachment-store.factory.js';
import type { AttachmentsConfig } from '../../../ticketing/infrastructure/attachments/attachments.config.js';
import { AttachmentSchema } from '../../../ticketing/infrastructure/persistence/attachment.schema.js';
import { CommonReplySchema } from '../../../ticketing/infrastructure/persistence/common-reply.schema.js';
import { EmailConversationSchema } from '../../../ticketing/infrastructure/persistence/email-conversation.schema.js';
import { MessageSchema } from '../../../ticketing/infrastructure/persistence/message.schema.js';
import { FieldRequestLinkSchema, MongoFieldRequestLinkStore } from '../../../ticketing/infrastructure/persistence/mongo-field-request-link.store.js';
import type { FieldRequestLinkDoc } from '../../../ticketing/infrastructure/persistence/mongo-field-request-link.store.js';
import { FieldRequestSchema } from '../../../ticketing/infrastructure/persistence/mongo-field-request.log.js';
import { MongoPersonTickets } from '../../../ticketing/infrastructure/persistence/mongo-person-tickets.js';
import { TicketActivitySchema } from '../../../ticketing/infrastructure/persistence/ticket-activity.schema.js';
import { TicketDependencySchema } from '../../../ticketing/infrastructure/persistence/ticket-dependency.schema.js';
import { TicketSchema } from '../../../ticketing/infrastructure/persistence/ticket.schema.js';
import { TicketingPersonalDataHolder } from '../../../ticketing/infrastructure/persistence/ticketing-personal-data-holder.js';
import { ZendeskImportItemSchema } from '../../../ticketing/infrastructure/persistence/zendesk-import-item.schema.js';
import { ReapplyErasures } from '../../application/erasure-reapplying.js';
import type { ErasureRegister } from '../../application/ports/erasure-register.js';
import { PersonalDataHolders } from '../../application/ports/personal-data-holder.js';
import { PersonalDataRequestSchema } from '../persistence/personal-data-request.schema.js';

/**
 * `ReapplyErasures` over the stores of every context, built by hand and not with the modules of the application: those start the dispatcher, the scheduler and the integrations, and
 * a database that was just restored must not send anything before the people are erased from it (ADR-0191 §8). The erasers are the ones the API uses.
 */
export function reapplyingOver(database: InstallationDatabase, config: AttachmentsConfig, register: Pick<ErasureRegister, 'all' | 'reapplied'>): ReapplyErasures {
  const { tenants, unitOfWork, directory } = database;
  const models = database.tenantModels();
  const of = <T extends object>(name: string, schema: Schema<T>): TenantScopedCollection<T> => new TenantScopedCollection(models.model<T>(name, schema), tenants);

  const person = {
    tickets: of('Ticket', TicketSchema),
    messages: of('Message', MessageSchema),
    attachments: of('Attachment', AttachmentSchema),
    conversations: of('EmailConversation', EmailConversationSchema),
    dependencies: of('TicketDependency', TicketDependencySchema),
  };
  const [contacts, companies, catalogs] = [of('Contact', ContactSchema), of('Company', CompanySchema), of<StatusCatalogDoc>('StatusCatalog', StatusCatalogSchema)];
  const writer = new AggregateWriter(unitOfWork, models.model('Outbox', OutboxSchema), new OutboxMapper(new EventSchemaRegistry()), tenants); // the repositories ask for one: nothing is saved with them
  const suggestions = new RefreshCompanySuggestion(
    new MongoContactRepository(contacts, writer),
    new MongoCompanyRepository(companies, writer),
    new StaticFreeEmailProviders(),
    new MongoCompanySuggestionStore(of('CompanySuggestion', CompanySuggestionSchema)),
    new UuidV7IdGenerator(),
  );
  const closedStatusOf = async (productId: string): Promise<string | undefined> => {
    const catalog = await catalogs.findOne({ _id: toBinary(productId) });
    const closed = catalog?.statuses.find(({ category, archived }) => category === StatusCategory.CLOSED && !archived);
    return closed === undefined ? undefined : fromBinary(closed.id);
  };

  const holders = new PersonalDataHolders();
  for (const holder of [
    new TicketingPersonalDataHolder({
      ...person,
      commonReplies: of('CommonReply', CommonReplySchema),
      activity: of('TicketActivity', TicketActivitySchema),
      events: of('Outbox', OutboxSchema),
      fieldRequests: of('FieldRequest', FieldRequestSchema),
      importItems: of('ZendeskImportItem', ZendeskImportItemSchema),
      links: new MongoFieldRequestLinkStore(directory.model<FieldRequestLinkDoc>('FieldRequestLink', FieldRequestLinkSchema)),
      store: attachmentStoreOf(config, models),
      unitOfWork,
      closedStatusOf,
    }),
    new EscalationsPersonalDataHolder(of('Escalation', EscalationSchema)),
    new SatisfactionPersonalDataHolder(of('SatisfactionSurvey', SatisfactionSurveySchema)),
    knowledgePersonalDataHolder({
      readings: of('ArticleReading', ArticleReadingSchema),
      attempts: of('ExamAttempt', ExamAttemptSchema),
      progress: of('LearningProgress', LearningProgressSchema),
      certificates: of('Certificate', CertificateSchema),
    }),
    notificationsPersonalDataHolder(of('CustomerSubscription', CustomerSubscriptionSchema)),
    new ContactsPersonalDataHolder({ contacts, sessions: of('PortalSession', PortalSessionSchema), returns: of('PortalReturn', PortalReturnSchema), suggestions }),
  ])
    holders.register(holder);

  const requests = of('PersonalDataRequest', PersonalDataRequestSchema);
  const unfinished = { has: async (requestId: string) => (await requests.countDocuments({ _id: toBinary(requestId), 'run.startedAt': { $ne: null }, 'run.finishedAt': null })) > 0 };

  return new ReapplyErasures({ holders, register, unfinished, people: new ContactsPersonDirectory(new MongoContactReader(contacts), new MongoCompanyReader(companies)), personTickets: new MongoPersonTickets(person) });
}
