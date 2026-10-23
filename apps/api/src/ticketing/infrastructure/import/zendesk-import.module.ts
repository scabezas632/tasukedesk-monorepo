import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { Model } from 'mongoose';
import type { ContactDirectory } from '../../application/ports/contact.directory.js';
import { TICKET_CONTACT_DIRECTORY } from '../../../contacts/contacts.tokens.js';
import { ContactsModule } from '../../../contacts/contacts.module.js';
import type { SupportMailboxRepository } from '../../../email/domain/support-mailbox.repository.js';
import { EmailModule } from '../../../email/email.module.js';
import { SUPPORT_MAILBOX_REPOSITORY } from '../../../email/email.tokens.js';
import { SupportMailboxImportDirectory } from '../../../email/infrastructure/support-mailbox-import.directory.js';
import { AgentStoreModule } from '../../../identity/agent-store.module.js';
import { AGENT_MODEL } from '../../../identity/identity.tokens.js';
import { IdentityImportAgentDirectory } from '../../../identity/infrastructure/import-agent.directory.js';
import type { AgentDoc } from '../../../identity/infrastructure/persistence/agent.schema.js';
import type { TeamRepository } from '../../../products/domain/team.repository.js';
import { ProductsImportTeamDirectory } from '../../../products/infrastructure/ticketing-directories.js';
import { ProductsModule } from '../../../products/products.module.js';
import { TEAM_REPOSITORY, TICKET_INTAKE_DIRECTORY, TICKET_STATUS_DIRECTORY, TICKET_TEAM_DIRECTORY } from '../../../products/products.tokens.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../../../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../../../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { SchedulingModule } from '../../../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULER } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { TENANT_CONTEXT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SharedModule } from '../../../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../../../shared/shared.tokens.js';
import type { TenantRepository } from '../../../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../../../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../../../tenancy/tenancy.tokens.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import type { EmailConversationRepository } from '../../domain/email-conversation.repository.js';
import type { MessageRepository } from '../../domain/message.repository.js';
import type { TicketRepository } from '../../domain/ticket.repository.js';
import { ImportHistoricalTicket } from '../../application/import-historical-ticket.js';
import type { AttachmentRepository } from '../../domain/attachment.repository.js';
import type { AttachmentStore } from '../../application/ports/attachment.store.js';
import type { ImportAttachmentSource } from '../../application/ports/import-attachment.source.js';
import type { MalwareScanner } from '../../application/ports/malware.scanner.js';
import type { OpenEscalationsReader } from '../../application/ports/open-escalations.reader.js';
import type { ProductIntakeDirectory } from '../../application/ports/product-intake.directory.js';
import type { StatusDirectory } from '../../application/ports/status.directory.js';
import type { TeamDirectory } from '../../application/ports/team.directory.js';
import type { TicketNumberSequence } from '../../application/ports/ticket-number-sequence.js';
import { TicketStoreModule } from '../../ticket-store.module.js';
import { TicketingModule } from '../../ticketing.module.js';
import {
  ATTACHMENT_REPOSITORY,
  ATTACHMENT_STORE,
  EMAIL_CONVERSATION_REPOSITORY,
  MALWARE_SCANNER,
  MESSAGE_REPOSITORY,
  OPEN_ESCALATIONS_READER,
  TICKET_NUMBER_SEQUENCE,
  TICKET_REPOSITORY,
  ZENDESK_IMPORT_SERVICES,
} from '../../ticketing.tokens.js';
import { attachmentsConfig } from '../attachments/attachments.config.js';
import type { HistoricalTicketImporter } from './zendesk-import.run.js';
import type { AttachmentsConfig } from '../attachments/attachments.config.js';

/** What the `import zendesk` command needs from the application (ADR-0078 §1): the use case for a run's files, the organization, and its tenant. */
export interface ZendeskImportServices {
  readonly clock: Clock;
  /** `ImportHistoricalTicket` with the source of this run's files (built per run: the source holds the run's credentials and the files it saw). */
  importerFor(attachments: ImportAttachmentSource): HistoricalTicketImporter;
  /** The organization by its id or its slug; `undefined` when there is none. */
  organizationOf(idOrSlug: string): Promise<TenantId | undefined>;
  /** Runs `work` inside the organization's tenant: every store the use case reaches is scoped to it (ADR-0030). */
  inOrganization<T>(tenantId: TenantId, work: () => Promise<T>): Promise<T>;
}

/**
 * The application side of `import zendesk` (ADR-0078): `ImportHistoricalTicket` wired as the API wires its siblings, with the import's own adapters in the
 * contexts that answer them (the agent by address in identity, the team of a product in products, the connected mailbox in e-mail). A module of its own
 * because e-mail imports ticketing: wiring the mailbox question inside `TicketingModule` would be a cycle.
 */
@Module({
  imports: [MongoModule, SharedModule, SchedulingModule, TenancyModule, AgentStoreModule, ProductsModule, ContactsModule, TicketStoreModule, TicketingModule, EmailModule, ConfigModule.forFeature(attachmentsConfig)],
  providers: [
    {
      provide: ZENDESK_IMPORT_SERVICES,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        numbers: TicketNumberSequence,
        intake: ProductIntakeDirectory,
        teamRepository: TeamRepository,
        teams: TeamDirectory,
        statuses: StatusDirectory,
        contacts: ContactDirectory,
        agentModel: Model<AgentDoc>,
        mailboxRepository: SupportMailboxRepository,
        conversations: EmailConversationRepository,
        attachments: AttachmentRepository,
        store: AttachmentStore,
        scanner: MalwareScanner,
        scheduler: Scheduler,
        config: AttachmentsConfig,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        tenantContext: TenantContext,
        tenants: TenantRepository,
        clock: Clock,
        escalations: OpenEscalationsReader,
      ): ZendeskImportServices => {
        const agents = new IdentityImportAgentDirectory(new TenantScopedCollection(agentModel, tenantContext));
        const productTeams = new ProductsImportTeamDirectory(teamRepository);
        const mailboxes = new SupportMailboxImportDirectory(mailboxRepository);
        const files = { attachments, store, scanner, scheduler, limits: config.limits, allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, ...config.extraTypes] };
        return {
          clock,
          importerFor: (source) =>
            new ImportHistoricalTicket(tickets, messages, numbers, intake, productTeams, teams, statuses, contacts, agents, mailboxes, conversations, files, source, escalations, unitOfWork, contexts, new NestAppLogger(ImportHistoricalTicket.name)),
          organizationOf: async (idOrSlug) => {
            const id = canonicalUuid(idOrSlug);
            const found = id === undefined ? await tenants.findBySlug(idOrSlug.trim().toLowerCase()) : await tenants.findById(TenantId(id));
            return found.isSome() ? found.unwrap().id : undefined;
          },
          inOrganization: (tenantId, work) => tenantContext.run(tenantId, work),
        };
      },
      inject: [
        TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_NUMBER_SEQUENCE, TICKET_INTAKE_DIRECTORY, TEAM_REPOSITORY, TICKET_TEAM_DIRECTORY, TICKET_STATUS_DIRECTORY, TICKET_CONTACT_DIRECTORY, AGENT_MODEL,
        SUPPORT_MAILBOX_REPOSITORY, EMAIL_CONVERSATION_REPOSITORY, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, MALWARE_SCANNER, SCHEDULER, attachmentsConfig.KEY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY,
        TENANT_CONTEXT, TENANT_REPOSITORY, CLOCK, OPEN_ESCALATIONS_READER,
      ],
    },
  ],
  exports: [ZENDESK_IMPORT_SERVICES],
})
export class ZendeskImportModule {}
