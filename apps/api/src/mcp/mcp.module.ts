import { SpanStatusCode, trace } from '@opentelemetry/api';
import { Module } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { CompanyRepository } from '../contacts/domain/company.repository.js';
import type { ContactRepository } from '../contacts/domain/contact.repository.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { RepositoryCompanyLookup } from '../contacts/application/company-lookup.js';
import { COMPANY_REPOSITORY, CONTACT_REPOSITORY } from '../contacts/contacts.tokens.js';
import { ListMyHelpDeskEscalations, ListTeamEscalations, ListTicketEscalations } from '../escalations/application/escalation-queries.js';
import { EscalationPolicy } from '../escalations/application/escalation.policy.js';
import { GetTicketEscalationDialogue } from '../escalations/application/get-ticket-escalation-dialogue.js';
import type { EscalationTeamDirectory } from '../escalations/application/ports/escalation-team.directory.js';
import type { EscalationRepository } from '../escalations/domain/escalation.repository.js';
import { EscalationStoreModule } from '../escalations/escalation-store.module.js';
import { ESCALATION_REPOSITORY } from '../escalations/escalations.tokens.js';
import { EscalationsModule } from '../escalations/escalations.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TICKET_AGENT_DIRECTORY } from '../identity/identity.tokens.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../products/domain/status-catalog.repository.js';
import type { TopicTreeRepository } from '../products/domain/topic-tree.repository.js';
import { ProductsModule } from '../products/products.module.js';
import type { TagCatalogRepository } from '../products/domain/tag-catalog.repository.js';
import {
  AGENT_PRODUCT_ACCESS,
  ESCALATION_TEAM_DIRECTORY,
  PRODUCT_MEMBER_READER,
  PRODUCT_REPOSITORY,
  STATUS_CATALOG_REPOSITORY,
  TAG_CATALOG_REPOSITORY,
  TICKET_COMPANY_TAG_DIRECTORY,
  TICKET_CUSTOM_FIELD_FORM_DIRECTORY,
  TICKET_TEAM_DIRECTORY,
  TOPIC_TREE_REPOSITORY,
} from '../products/products.tokens.js';
import { parseMigrationsEnv } from '../shared/infrastructure/migrations/migrations.config.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, ID_GENERATOR } from '../shared/shared.tokens.js';
import { GetTicket } from '../ticketing/application/get-ticket.js';
import { CountTickets } from '../ticketing/application/count-tickets.js';
import { ListTickets } from '../ticketing/application/list-tickets.js';
import { SearchTickets } from '../ticketing/application/search-tickets.js';
import type { AgentDirectory, AgentTimeZoneDirectory } from '../ticketing/application/ports/agent.directory.js';
import type { CompanyTagDirectory } from '../ticketing/application/ports/company-tag.directory.js';
import type { CustomFieldFormDirectory } from '../ticketing/application/ports/custom-field-form.directory.js';
import type { TicketDataReader } from '../ticketing/application/ports/ticket-data.reader.js';
import type { TeamDirectory } from '../ticketing/application/ports/team.directory.js';
import type { TicketFactsReader } from '../ticketing/application/ports/ticket-facts.reader.js';
import type { AttachmentRepository } from '../ticketing/domain/attachment.repository.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { ListRelatedTickets } from '../ticketing/application/list-related-tickets.js';
import { GetTicketConversation } from '../ticketing/application/get-ticket-conversation.js';
import { CUSTOMER_EMAIL_MARK } from '../ticketing/application/customer-address-redaction.js';
import { SyncTicketWithEscalations } from '../ticketing/application/sync-ticket-with-escalations.js';
import { StoreTicketTexts } from '../ticketing/infrastructure/store-ticket-texts.js';
import { StoreTicketData } from '../ticketing/infrastructure/store-ticket-data.reader.js';
import { StoreTicketFacts } from '../ticketing/infrastructure/store-ticket-facts.reader.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { ATTACHMENT_REPOSITORY, TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import {
  MCP_ATTACHMENT_FILES,
  MCP_ATTACHMENT_NAME_LENGTH,
  MCP_ATTACHMENT_NAMES,
  MCP_CONVERSATION_MESSAGES,
  MCP_DIALOGUE_ESCALATIONS,
  MCP_DIALOGUE_STEP_TEXT_LENGTH,
  MCP_DIALOGUE_STEPS,
  MCP_MESSAGE_TEXT_LENGTH,
} from '@tasuke/contracts';
import { GetTicketFacts } from './application/get-ticket-facts.js';
import { ListEscalationFacts } from './application/list-escalation-facts.js';
import { CountTicketFacts } from './application/count-ticket-facts.js';
import { SearchTicketFacts } from './application/search-ticket-facts.js';
import { McpSigningKeys } from './application/mcp-signing-keys.js';
import { McpContentAccess } from './application/mcp-content-access.js';
import { McpEscalationDialogue } from './application/mcp-escalation-dialogue.js';
import { McpReplyToTicket } from './application/mcp-reply-to-ticket.js';
import { MongoMcpReplyRateLimit } from './infrastructure/rate-limit/mongo-mcp-reply-rate-limit.js';
import { McpRateLimitsModule } from './mcp-rate-limits.module.js';
import { McpReplyLimitSetting } from '../installation/application/mcp-reply-limit.js';
import { ProductMcpActionsSwitch } from '../products/application/product-mcp-actions.js';
import { ReplyToCustomer } from '../ticketing/application/reply-to-customer.js';
import { MongoRateLimiter } from '../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../shared/infrastructure/mongo-rate-limiter.js';
import { replyToTicketTool } from './infrastructure/tools/reply-to-ticket.tool.js';
import { McpTicketConversation } from './application/mcp-ticket-conversation.js';
import { McpTicketFields } from './application/mcp-ticket-fields.js';
import { McpClientSwitch } from '../installation/application/mcp-clients.js';
import { IntegrationSettingsModule } from '../installation/integration-settings.module.js';
import { ProductMcpContentSwitch } from '../products/application/product-mcp-content.js';
import type { McpSigningKeyRingRepository } from './domain/mcp-signing-key-ring.repository.js';
import { Ed25519McpSigningKeyFactory } from './infrastructure/keys/ed25519-mcp-signing-key-factory.js';
import { JoseMcpAccessTokens } from './infrastructure/keys/jose-mcp-access-tokens.js';
import { McpSigningKeyRingSchema } from './infrastructure/persistence/mcp-signing-key-ring.schema.js';
import type { McpSigningKeyRingDoc } from './infrastructure/persistence/mcp-signing-key-ring.schema.js';
import { MongoMcpSigningKeyRingRepository } from './infrastructure/persistence/mongo-mcp-signing-key-ring.repository.js';
import { McpToolServer } from './infrastructure/protocol/mcp-server.js';
import { getTicketTool } from './infrastructure/tools/get-ticket.tool.js';
import { getEscalationDialogueTool } from './infrastructure/tools/get-escalation-dialogue.tool.js';
import { getTicketConversationTool } from './infrastructure/tools/get-ticket-conversation.tool.js';
import { listMyEscalationsTool } from './infrastructure/tools/list-my-escalations.tool.js';
import { listTicketFieldsTool } from './infrastructure/tools/list-ticket-fields.tool.js';
import { countTicketsTool } from './infrastructure/tools/count-tickets.tool.js';
import { McpTicketOptions } from './application/mcp-ticket-options.js';
import { McpTicketAction } from './application/mcp-ticket-action.js';
import { McpUpdateTicket } from './application/mcp-update-ticket.js';
import { McpEscalateTicket } from './application/mcp-escalate-ticket.js';
import { escalateTicketTool } from './infrastructure/tools/escalate-ticket.tool.js';
import { EscalateTicket } from '../escalations/application/escalate-ticket.js';
import { McpOpenLinearIssue } from './application/mcp-open-linear-issue.js';
import { openLinearIssueTool } from './infrastructure/tools/open-linear-issue.tool.js';
import { RequestLinearIssue } from '../linear/application/linear-ticket-issue-requests.js';
import { LinearModule } from '../linear/linear.module.js';
import { McpAddInternalNote } from './application/mcp-add-internal-note.js';
import { addInternalNoteTool } from './infrastructure/tools/add-internal-note.tool.js';
import { AddInternalNote } from '../ticketing/application/add-internal-note.js';
import { MongoMcpActionRateLimit } from './infrastructure/rate-limit/mongo-mcp-action-rate-limit.js';
import { updateTicketTool } from './infrastructure/tools/update-ticket.tool.js';
import { McpActionLimitSetting } from '../installation/application/mcp-action-limit.js';
import { AssignTicket } from '../ticketing/application/assign-ticket.js';
import { ChangeTicketCustomFields } from '../ticketing/application/change-ticket-custom-fields.js';
import { ChangeTicketPriority } from '../ticketing/application/change-ticket-priority.js';
import { ChangeTicketTags } from '../ticketing/application/change-ticket-tags.js';
import { ChangeTicketTopic } from '../ticketing/application/change-ticket-topic.js';
import { TransitionTicket } from '../ticketing/application/transition-ticket.js';
import { UseCaseTicketOptionsCatalog } from './infrastructure/use-case-ticket-options-catalog.js';
import { getTicketOptionsTool } from './infrastructure/tools/get-ticket-options.tool.js';
import { GetStatusCatalog } from '../products/application/get-status-catalog.js';
import { GetWorkflowVersion } from '../products/application/get-workflow-version.js';
import { ListTeams } from '../products/application/list-teams.js';
import { ListTopics } from '../products/application/list-topics.js';
import type { ProductMemberReader } from '../products/application/ports/product-member.reader.js';
import type { ProductAgentDirectory } from '../ticketing/application/ports/product-agent.directory.js';
import { searchTicketsTool } from './infrastructure/tools/search-tickets.tool.js';
import { DownloadMcpAttachment } from './application/download-mcp-attachment.js';
import { IssueMcpAttachmentDownloadLink } from './application/issue-mcp-attachment-download-link.js';
import type { McpAttachmentDownloadLinkStore, McpAttachmentRecheck, McpDownloadTokens } from './application/ports/mcp-attachment-download.js';
import { CryptoMcpDownloadTokens } from './infrastructure/download/crypto-mcp-download-tokens.js';
import { AccessMcpAttachmentRecheck } from './infrastructure/download/access-mcp-attachment-recheck.js';
import { McpAttachmentAccess } from './application/mcp-attachment-access.js';
import { McpTicketReader } from './application/mcp-ticket-reader.js';
import { McpGetAttachment } from './application/mcp-get-attachment.js';
import { getAttachmentTool } from './infrastructure/tools/get-attachment.tool.js';
import { RecordAttachmentObtained } from '../ticketing/application/record-attachment-obtained.js';
import { ResolverMcpDownloadTenants } from './infrastructure/download/resolver-mcp-download-tenants.js';
import { McpAttachmentDownloadsController } from './infrastructure/http/mcp-attachment-downloads.controller.js';
import { McpAttachmentDownloadLinkSchema } from './infrastructure/persistence/mcp-attachment-download-link.schema.js';
import type { McpAttachmentDownloadLinkDoc } from './infrastructure/persistence/mcp-attachment-download-link.schema.js';
import { MongoMcpAttachmentDownloadLinkStore } from './infrastructure/persistence/mongo-mcp-attachment-download-link.store.js';
import { OpenAttachment } from '../ticketing/application/open-attachment.js';
import { TENANT_RESOLVER } from '../shared/infrastructure/directory/directory.tokens.js';
import type { TenantResolver } from '../shared/infrastructure/tenancy/tenant-resolver.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import { AGENT_ACTORS } from '../identity/identity.tokens.js';
import { MCP_ATTACHMENT_DOWNLOAD_LINK_MODEL, MCP_ATTACHMENT_DOWNLOAD_LINKS, MCP_ATTACHMENT_RECHECK, MCP_DOWNLOAD_TOKENS, MCP_ACCESS_TOKENS, MCP_RATE_LIMIT_WINDOW_MODEL, MCP_SIGNING_KEY_RING_MODEL, MCP_SIGNING_KEY_RING_REPOSITORY, MCP_TOOL_SERVER, TICKET_DATA_READER, TICKET_FACTS_READER } from './mcp.tokens.js';

/**
 * ADR-0103 §1, ADR-0077 §1: the common tool layer of the MCP server, an inbound adapter that turns each tool call into a call of an existing use
 * case as the agent: the tools read, except `reply_to_ticket` (ADR-0153), which replies through `ReplyToCustomer`. No gate yet: `/v1/mcp/slack` (slice 2) and `/v1/mcp` (slice 3c) will authenticate the agent and hand the call to `MCP_TOOL_SERVER`.
 * `search_tickets` reads the panel's `ListTickets` and `list_my_escalations` its «Mis derivaciones» and team queues (slice 4). The shared ticket facts reader is wired here until Slack reads it too (ADR-0104 §4). It also holds the MCP key ring of each organization (ADR-0103 §3, Firma)
 * and the access tokens signed with it, for the authorization server (slice 3b) and the `/v1/mcp` gate (slice 3c).
 */
@Module({
  controllers: [McpAttachmentDownloadsController],
  imports: [SharedModule, SecretSealingModule, IdentityModule, ProductsModule, ContactsModule, TicketStoreModule, TicketingModule, EscalationStoreModule, EscalationsModule, IntegrationSettingsModule, LinearModule, McpRateLimitsModule],
  providers: [
    // ADR-0104 §7: which kinds of ticket content a client may receive for a product (its two keys), for the content tools (ADR-0104 §5).
    { provide: McpContentAccess, useFactory: (clients: McpClientSwitch, products: ProductMcpContentSwitch) => new McpContentAccess(clients, products, new NestAppLogger(McpContentAccess.name)), inject: [McpClientSwitch, ProductMcpContentSwitch] },
    {
      provide: TICKET_FACTS_READER,
      useFactory: (
        tickets: TicketRepository,
        products: ProductRepository,
        statuses: StatusCatalogRepository,
        topics: TopicTreeRepository,
        companies: CompanyRepository,
        contacts: ContactRepository,
        agents: AgentDirectory,
      ): TicketFactsReader => new StoreTicketFacts({ tickets, products, statuses, topics, companies, contacts, agents }),
      inject: [TICKET_REPOSITORY, PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, COMPANY_REPOSITORY, CONTACT_REPOSITORY, TICKET_AGENT_DIRECTORY],
    },
    {
      // ADR-0104 §2, §4: the ticket data (tags and shared custom field values) with the contact's e-mail replaced, for `get_ticket`, `list_ticket_fields` and the filters of `search_tickets`.
      provide: TICKET_DATA_READER,
      useFactory: (
        tickets: TicketRepository,
        contacts: ContactRepository,
        tagCatalogs: TagCatalogRepository,
        companyTags: CompanyTagDirectory,
        customFields: CustomFieldFormDirectory,
        attachments: AttachmentRepository,
      ): TicketDataReader => new StoreTicketData({ tickets, contacts, tagCatalogs, companyTags, customFields, attachments }),
      inject: [TICKET_REPOSITORY, CONTACT_REPOSITORY, TAG_CATALOG_REPOSITORY, TICKET_COMPANY_TAG_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, ATTACHMENT_REPOSITORY],
    },
    // ADR-0191 §5: every tool reads a ticket through this one, never through `GetTicket` itself: the ones whose data are frozen do not exist for an assistant.
    { provide: McpTicketReader, useFactory: (tickets: GetTicket) => new McpTicketReader(tickets), inject: [GetTicket] },
    {
      provide: GetTicketFacts,
      useFactory: (
        facts: TicketFactsReader,
        tickets: McpTicketReader,
        escalations: ListTicketEscalations,
        related: ListRelatedTickets,
        teams: TeamDirectory,
        agents: AgentDirectory,
        access: McpContentAccess,
        data: TicketDataReader,
      ) => new GetTicketFacts({ facts, tickets, escalations, related, teams, agents, access, data, logger: new NestAppLogger('Mcp') }),
      inject: [TICKET_FACTS_READER, McpTicketReader, ListTicketEscalations, ListRelatedTickets, TICKET_TEAM_DIRECTORY, TICKET_AGENT_DIRECTORY, McpContentAccess, TICKET_DATA_READER],
    },
    {
      // ADR-0104 §5: the timeline of `get_ticket_conversation`, read with the panel's `GetTicket` and the shared reader of the texts (§4), at the caps of the ADR.
      provide: McpTicketConversation,
      useFactory: (facts: TicketFactsReader, tickets: McpTicketReader, ticketRepository: TicketRepository, contacts: ContactRepository, access: McpContentAccess) =>
        new McpTicketConversation({
          facts,
          access,
          conversation: new GetTicketConversation({
            tickets,
            texts: new StoreTicketTexts({ tickets: ticketRepository, contacts }),
            limits: { messages: MCP_CONVERSATION_MESSAGES, textLength: MCP_MESSAGE_TEXT_LENGTH, attachmentNames: MCP_ATTACHMENT_NAMES, attachmentNameLength: MCP_ATTACHMENT_NAME_LENGTH, files: MCP_ATTACHMENT_FILES },
          }),
        }),
      inject: [TICKET_FACTS_READER, McpTicketReader, TICKET_REPOSITORY, CONTACT_REPOSITORY, McpContentAccess],
    },
    {
      // ADR-0104 §5: the dialogue of `get_escalation_dialogue`, read on the escalations side with the panel's rules (ADR-0055 §6) and the shared reader of the
      // texts (§4, the customers' e-mails of every linked ticket replaced), at the caps of the ADR.
      provide: McpEscalationDialogue,
      useFactory: (
        facts: TicketFactsReader,
        escalations: EscalationRepository,
        tickets: SyncTicketWithEscalations,
        escalationTeams: EscalationTeamDirectory,
        teams: TeamDirectory,
        ticketRepository: TicketRepository,
        contacts: ContactRepository,
        access: McpContentAccess,
      ) => {
        const texts = new StoreTicketTexts({ tickets: ticketRepository, contacts });
        return new McpEscalationDialogue({
          facts,
          access,
          teams,
          dialogue: new GetTicketEscalationDialogue({
            escalations,
            tickets,
            policy: new EscalationPolicy(),
            teams: escalationTeams,
            texts: { redactionOf: async (ticketIds) => (await texts.redactionOf(ticketIds, CUSTOMER_EMAIL_MARK)).redact },
            limits: { escalations: MCP_DIALOGUE_ESCALATIONS, steps: MCP_DIALOGUE_STEPS, textLength: MCP_DIALOGUE_STEP_TEXT_LENGTH },
          }),
        });
      },
      inject: [TICKET_FACTS_READER, ESCALATION_REPOSITORY, SyncTicketWithEscalations, ESCALATION_TEAM_DIRECTORY, TICKET_TEAM_DIRECTORY, TICKET_REPOSITORY, CONTACT_REPOSITORY, McpContentAccess],
    },
    {
      provide: SearchTicketFacts,
      useFactory: (
        tickets: ListTickets,
        search: SearchTickets,
        facts: TicketFactsReader,
        products: ProductRepository,
        companies: CompanyRepository,
        contacts: ContactRepository,
        access: McpContentAccess,
        data: TicketDataReader,
      ) =>
        new SearchTicketFacts({
          tickets,
          search, // ADR-0104 §6: the panel's text search, for a call with a text
          facts,
          products: { idOfPrefix: async (prefix) => (await products.findByPrefix(prefix)).map((product) => product.id) },
          companies: new RepositoryCompanyLookup(companies),
          contacts: { idOfEmail: async (email) => (await contacts.findByEmail(email)).map((contact) => contact.id) },
          access,
          data,
          logger: new NestAppLogger('Mcp'),
        }),
      inject: [ListTickets, SearchTickets, TICKET_FACTS_READER, PRODUCT_REPOSITORY, COMPANY_REPOSITORY, CONTACT_REPOSITORY, McpContentAccess, TICKET_DATA_READER],
    },
    {
      // ADR-0128 §3: `count_tickets`, the exact counts of `CountTickets` as the agent who asks, with the same filters and ticket data checks as `search_tickets`. The
      // identity adapter behind the agent directory also answers the agent's time zone, which the periods are cut in (§4).
      provide: CountTicketFacts,
      useFactory: (
        counts: CountTickets,
        facts: TicketFactsReader,
        agents: AgentTimeZoneDirectory,
        products: ProductRepository,
        companies: CompanyRepository,
        contacts: ContactRepository,
        access: McpContentAccess,
        data: TicketDataReader,
      ) =>
        new CountTicketFacts({
          counts,
          facts,
          agents,
          products: { idOfPrefix: async (prefix) => (await products.findByPrefix(prefix)).map((product) => product.id) },
          companies: new RepositoryCompanyLookup(companies),
          contacts: { idOfEmail: async (email) => (await contacts.findByEmail(email)).map((contact) => contact.id) },
          access,
          data,
          logger: new NestAppLogger('Mcp'),
        }),
      inject: [CountTickets, TICKET_FACTS_READER, TICKET_AGENT_DIRECTORY, PRODUCT_REPOSITORY, COMPANY_REPOSITORY, CONTACT_REPOSITORY, McpContentAccess, TICKET_DATA_READER],
    },
    {
      // ADR-0104 §5: the valid values of the ticket data filters of `search_tickets`, for `list_ticket_fields`.
      provide: McpTicketFields,
      useFactory: (data: TicketDataReader, products: ProductRepository, access: McpContentAccess) =>
        new McpTicketFields({ data, access, products: { idOfPrefix: async (prefix) => (await products.findByPrefix(prefix)).map((product) => product.id) } }),
      inject: [TICKET_DATA_READER, PRODUCT_REPOSITORY, McpContentAccess],
    },
    {
      provide: ListEscalationFacts,
      useFactory: (helpDesk: ListMyHelpDeskEscalations, teamQueue: ListTeamEscalations, teams: TeamDirectory, agents: AgentDirectory) => new ListEscalationFacts({ helpDesk, teamQueue, teams, agents, logger: new NestAppLogger('Mcp') }),
      inject: [ListMyHelpDeskEscalations, ListTeamEscalations, TICKET_TEAM_DIRECTORY, TICKET_AGENT_DIRECTORY],
    },
    {
      // ADR-0153 §7: the replies an agent may send per hour, counted in Mongo with the limit of the organization read on every call.
      provide: MongoMcpReplyRateLimit,
      useFactory: (windows: Model<RateLimitWindowDoc>, clock: Clock, setting: McpReplyLimitSetting) =>
        new MongoMcpReplyRateLimit((options) => new MongoRateLimiter(windows, clock, options), setting),
      inject: [MCP_RATE_LIMIT_WINDOW_MODEL, CLOCK, McpReplyLimitSetting],
    },
    {
      // ADR-0153: `reply_to_ticket`, the keys (client, product, scope) and the limit in front of `ReplyToCustomer`, the one way an agent writes to the customer.
      provide: McpReplyToTicket,
      useFactory: (facts: TicketFactsReader, tickets: McpTicketReader, clients: McpClientSwitch, products: ProductMcpActionsSwitch, limit: MongoMcpReplyRateLimit, reply: ReplyToCustomer) =>
        new McpReplyToTicket({ facts, tickets, clients, products, limit, reply, logger: new NestAppLogger('Mcp') }),
      inject: [TICKET_FACTS_READER, McpTicketReader, McpClientSwitch, ProductMcpActionsSwitch, MongoMcpReplyRateLimit, ReplyToCustomer],
    },
    {
      // ADR-0156 §2: the configuration of a ticket's product as the panel reads it (statuses by workflow version, topics, agents, teams), for `get_ticket_options`.
      provide: UseCaseTicketOptionsCatalog,
      useFactory: (statuses: GetStatusCatalog, workflows: GetWorkflowVersion, topics: ListTopics, teams: ListTeams, members: ProductMemberReader, roles: ProductAgentDirectory) =>
        new UseCaseTicketOptionsCatalog({ statuses, workflows, topics, teams, members, roles }),
      inject: [GetStatusCatalog, GetWorkflowVersion, ListTopics, ListTeams, PRODUCT_MEMBER_READER, AGENT_PRODUCT_ACCESS],
    },
    {
      // ADR-0156 §2: `get_ticket_options`, the ids the write tools take, for the groups the client and the product allow.
      provide: McpTicketOptions,
      useFactory: (facts: TicketFactsReader, tickets: McpTicketReader, clients: McpClientSwitch, products: ProductMcpActionsSwitch, access: McpContentAccess, data: TicketDataReader, catalog: UseCaseTicketOptionsCatalog) =>
        new McpTicketOptions({ facts, tickets, clients, products, access, data, catalog }),
      inject: [TICKET_FACTS_READER, McpTicketReader, McpClientSwitch, ProductMcpActionsSwitch, McpContentAccess, TICKET_DATA_READER, UseCaseTicketOptionsCatalog],
    },
    {
      // ADR-0156 §10: the modifications an agent may make per hour, counted in Mongo apart from the replies, with the limit of the organization read on every call.
      provide: MongoMcpActionRateLimit,
      useFactory: (windows: Model<RateLimitWindowDoc>, clock: Clock, setting: McpActionLimitSetting) =>
        new MongoMcpActionRateLimit((options) => new MongoRateLimiter(windows, clock, options), setting),
      inject: [MCP_RATE_LIMIT_WINDOW_MODEL, CLOCK, McpActionLimitSetting],
    },
    {
      // ADR-0156 §7, §10: the pipeline every write tool of the four groups runs behind (Slackbot, scope, client key, ticket as the agent, product key, limit).
      provide: McpTicketAction,
      useFactory: (facts: TicketFactsReader, tickets: McpTicketReader, clients: McpClientSwitch, products: ProductMcpActionsSwitch, limit: MongoMcpActionRateLimit) =>
        new McpTicketAction({ facts, tickets, clients, products, limit, logger: new NestAppLogger('Mcp') }),
      inject: [TICKET_FACTS_READER, McpTicketReader, McpClientSwitch, ProductMcpActionsSwitch, MongoMcpActionRateLimit],
    },
    {
      // ADR-0156 §3: `update_ticket`, the changes of «Editar el ticket» through the use cases of the panel.
      provide: McpUpdateTicket,
      useFactory: (
        action: McpTicketAction,
        catalog: UseCaseTicketOptionsCatalog,
        access: McpContentAccess,
        data: TicketDataReader,
        priority: ChangeTicketPriority,
        topic: ChangeTicketTopic,
        assign: AssignTicket,
        tags: ChangeTicketTags,
        fields: ChangeTicketCustomFields,
        transition: TransitionTicket,
      ) => new McpUpdateTicket({ action, catalog, access, data, priority, topic, assign, tags, fields, transition, logger: new NestAppLogger('Mcp'), markFault: () => trace.getActiveSpan()?.setStatus({ code: SpanStatusCode.ERROR }) }),
      inject: [McpTicketAction, UseCaseTicketOptionsCatalog, McpContentAccess, TICKET_DATA_READER, ChangeTicketPriority, ChangeTicketTopic, AssignTicket, ChangeTicketTags, ChangeTicketCustomFields, TransitionTicket],
    },
    {
      // ADR-0156 §4: `add_internal_note`, the note of the panel through `AddInternalNote`.
      provide: McpAddInternalNote,
      useFactory: (action: McpTicketAction, note: AddInternalNote) => new McpAddInternalNote({ action, note, logger: new NestAppLogger('Mcp') }),
      inject: [McpTicketAction, AddInternalNote],
    },
    {
      // ADR-0156 §5: `escalate_ticket`, the escalation of the panel through `EscalateTicket`, to the teams `get_ticket_options` offers.
      provide: McpEscalateTicket,
      useFactory: (action: McpTicketAction, catalog: UseCaseTicketOptionsCatalog, escalate: EscalateTicket) => new McpEscalateTicket({ action, catalog, escalate, logger: new NestAppLogger('Mcp') }),
      inject: [McpTicketAction, UseCaseTicketOptionsCatalog, EscalateTicket],
    },
    {
      // ADR-0156 §6: `open_linear_issue`, the issue of the panel's «Crear issue en Linear» through `RequestLinearIssue`.
      provide: McpOpenLinearIssue,
      useFactory: (action: McpTicketAction, request: RequestLinearIssue) => new McpOpenLinearIssue({ action, request, logger: new NestAppLogger('Mcp') }),
      inject: [McpTicketAction, RequestLinearIssue],
    },
    {
      provide: MCP_TOOL_SERVER,
      useFactory: (
        clock: Clock,
        ticket: GetTicketFacts,
        search: SearchTicketFacts,
        count: CountTicketFacts,
        escalations: ListEscalationFacts,
        conversation: McpTicketConversation,
        dialogue: McpEscalationDialogue,
        fields: McpTicketFields,
        reply: McpReplyToTicket,
        options: McpTicketOptions,
        update: McpUpdateTicket,
        note: McpAddInternalNote,
        escalate: McpEscalateTicket,
        linear: McpOpenLinearIssue,
        attachment: McpGetAttachment,
      ) =>
        new McpToolServer(
          [getTicketTool(ticket), searchTicketsTool(search), countTicketsTool(count), listMyEscalationsTool(escalations), getTicketConversationTool(conversation), getEscalationDialogueTool(dialogue), listTicketFieldsTool(fields), replyToTicketTool(reply), getTicketOptionsTool(options), updateTicketTool(update), addInternalNoteTool(note), escalateTicketTool(escalate), openLinearIssueTool(linear), getAttachmentTool(attachment)],
          { clock, logger: new NestAppLogger('Mcp'), version: parseMigrationsEnv(process.env).appVersion ?? '0.0.0' },
        ),
      inject: [CLOCK, GetTicketFacts, SearchTicketFacts, CountTicketFacts, ListEscalationFacts, McpTicketConversation, McpEscalationDialogue, McpTicketFields, McpReplyToTicket, McpTicketOptions, McpUpdateTicket, McpAddInternalNote, McpEscalateTicket, McpOpenLinearIssue, McpGetAttachment],
    },
    {
      // ADR-0157 §5: the links of `get_attachment`'s single-use downloads, in a collection of their own among the organizations' (a new one: nothing existing changes shape).
      provide: MCP_ATTACHMENT_DOWNLOAD_LINK_MODEL,
      useFactory: (models: TenantModels) => models.model<McpAttachmentDownloadLinkDoc>('McpAttachmentDownloadLink', McpAttachmentDownloadLinkSchema),
      inject: [TENANT_MODELS],
    },
    {
      provide: MCP_ATTACHMENT_DOWNLOAD_LINKS,
      useFactory: (model: Model<McpAttachmentDownloadLinkDoc>, tenantContext: TenantContext): McpAttachmentDownloadLinkStore => new MongoMcpAttachmentDownloadLinkStore(new TenantScopedCollection(model, tenantContext)),
      inject: [MCP_ATTACHMENT_DOWNLOAD_LINK_MODEL, TENANT_CONTEXT],
    },
    { provide: MCP_DOWNLOAD_TOKENS, useFactory: (): McpDownloadTokens => new CryptoMcpDownloadTokens() },
    {
      // ADR-0157 §2: the one check of `get_attachment` and of the re-check of a link, read with the panel's `GetTicket` and the two keys of each kind.
      provide: McpAttachmentAccess,
      useFactory: (tickets: McpTicketReader, access: McpContentAccess) => new McpAttachmentAccess({ tickets, access }),
      inject: [McpTicketReader, McpContentAccess],
    },
    {
      // ADR-0157 §3: `get_attachment` behind the shared check, with the panel's `OpenAttachment`, the single-use link, the fact in the history and the shared reader of the texts.
      provide: McpGetAttachment,
      useFactory: (
        facts: TicketFactsReader,
        access: McpAttachmentAccess,
        open: OpenAttachment,
        link: IssueMcpAttachmentDownloadLink,
        record: RecordAttachmentObtained,
        ticketRepository: TicketRepository,
        contacts: ContactRepository,
        content: McpContentAccess,
      ) => new McpGetAttachment({ facts, access, open, link, record, texts: new StoreTicketTexts({ tickets: ticketRepository, contacts }), content }),
      inject: [TICKET_FACTS_READER, McpAttachmentAccess, OpenAttachment, IssueMcpAttachmentDownloadLink, RecordAttachmentObtained, TICKET_REPOSITORY, CONTACT_REPOSITORY, McpContentAccess],
    },
    // ADR-0157 §5: the re-check when a link is used: the conditions of §2 again, as the agent and the client of the link.
    { provide: MCP_ATTACHMENT_RECHECK, useFactory: (access: McpAttachmentAccess): McpAttachmentRecheck => new AccessMcpAttachmentRecheck(access), inject: [McpAttachmentAccess] },
    {
      provide: IssueMcpAttachmentDownloadLink,
      useFactory: (links: McpAttachmentDownloadLinkStore, tokens: McpDownloadTokens, clock: Clock) => new IssueMcpAttachmentDownloadLink({ links, tokens, clock }),
      inject: [MCP_ATTACHMENT_DOWNLOAD_LINKS, MCP_DOWNLOAD_TOKENS, CLOCK],
    },
    {
      // ADR-0157 §4, §5: the public download. The agent is rebuilt as the OAuth gate does (`AgentActors`), the file opened by the panel's `OpenAttachment`, and the text
      // redacted with the reader `get_ticket_conversation` uses.
      provide: DownloadMcpAttachment,
      useFactory: (
        resolver: TenantResolver,
        tokens: McpDownloadTokens,
        links: McpAttachmentDownloadLinkStore,
        clock: Clock,
        actors: AgentActors,
        recheck: McpAttachmentRecheck,
        open: OpenAttachment,
        ticketRepository: TicketRepository,
        contacts: ContactRepository,
      ) =>
        new DownloadMcpAttachment({
          tenants: new ResolverMcpDownloadTenants(resolver),
          tokens,
          links,
          clock,
          agents: { actorOf: async (tenantId, agentId) => (await actors.actorOf(tenantId, agentId)).match({ Some: (actor): typeof actor | undefined => actor, None: () => undefined }) },
          recheck,
          open,
          texts: new StoreTicketTexts({ tickets: ticketRepository, contacts }),
        }),
      inject: [TENANT_RESOLVER, MCP_DOWNLOAD_TOKENS, MCP_ATTACHMENT_DOWNLOAD_LINKS, CLOCK, AGENT_ACTORS, MCP_ATTACHMENT_RECHECK, OpenAttachment, TICKET_REPOSITORY, CONTACT_REPOSITORY],
    },
    {
      provide: MCP_SIGNING_KEY_RING_MODEL,
      useFactory: (models: TenantModels) => models.model<McpSigningKeyRingDoc>('McpSigningKeyRing', McpSigningKeyRingSchema),
      inject: [TENANT_MODELS],
    },
    {
      provide: MCP_SIGNING_KEY_RING_REPOSITORY,
      useFactory: (model: Model<McpSigningKeyRingDoc>, tenantContext: TenantContext): McpSigningKeyRingRepository =>
        new MongoMcpSigningKeyRingRepository(new TenantScopedCollection(model, tenantContext)),
      inject: [MCP_SIGNING_KEY_RING_MODEL, TENANT_CONTEXT],
    },
    {
      provide: McpSigningKeys,
      useFactory: (rings: McpSigningKeyRingRepository, sealer: SecretSealer, tenants: TenantContext, clock: Clock, ids: IdGenerator) =>
        new McpSigningKeys({ rings, factory: new Ed25519McpSigningKeyFactory(sealer, tenants), clock, ids }),
      inject: [MCP_SIGNING_KEY_RING_REPOSITORY, SECRET_SEALER, TENANT_CONTEXT, CLOCK, ID_GENERATOR],
    },
    {
      provide: MCP_ACCESS_TOKENS,
      useFactory: (keys: McpSigningKeys, sealer: SecretSealer, tenants: TenantContext, clock: Clock) => new JoseMcpAccessTokens({ keys, sealer, tenants, clock }),
      inject: [McpSigningKeys, SECRET_SEALER, TENANT_CONTEXT, CLOCK],
    },
  ],
  exports: [MCP_TOOL_SERVER, McpSigningKeys, MCP_ACCESS_TOKENS, McpContentAccess, IssueMcpAttachmentDownloadLink, MCP_ATTACHMENT_RECHECK],
})
export class McpModule {}
