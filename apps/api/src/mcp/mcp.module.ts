import { Module } from '@nestjs/common';
import type { CompanyRepository } from '../contacts/domain/company.repository.js';
import type { ContactRepository } from '../contacts/domain/contact.repository.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { COMPANY_REPOSITORY, CONTACT_REPOSITORY } from '../contacts/contacts.tokens.js';
import { ListTicketEscalations } from '../escalations/application/escalation-queries.js';
import { EscalationsModule } from '../escalations/escalations.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TICKET_AGENT_DIRECTORY } from '../identity/identity.tokens.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../products/domain/status-catalog.repository.js';
import type { TopicTreeRepository } from '../products/domain/topic-tree.repository.js';
import { ProductsModule } from '../products/products.module.js';
import { PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY, TICKET_TEAM_DIRECTORY, TOPIC_TREE_REPOSITORY } from '../products/products.tokens.js';
import { parseMigrationsEnv } from '../shared/infrastructure/migrations/migrations.config.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import { GetTicket } from '../ticketing/application/get-ticket.js';
import type { AgentDirectory } from '../ticketing/application/ports/agent.directory.js';
import type { TeamDirectory } from '../ticketing/application/ports/team.directory.js';
import type { TicketFactsReader } from '../ticketing/application/ports/ticket-facts.reader.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { StoreTicketFacts } from '../ticketing/infrastructure/store-ticket-facts.reader.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import { GetTicketFacts } from './application/get-ticket-facts.js';
import { McpToolServer } from './infrastructure/protocol/mcp-server.js';
import { getTicketTool } from './infrastructure/tools/get-ticket.tool.js';
import { MCP_TOOL_SERVER, TICKET_FACTS_READER } from './mcp.tokens.js';

/**
 * ADR-0103 §1, ADR-0077 §1: the common read-only tool layer of the MCP server, an inbound adapter that turns each tool call into a query of an existing use
 * case as the agent. No gate yet: `/v1/mcp/slack` (slice 2) and `/v1/mcp` (slice 3c) will authenticate the agent and hand the call to `MCP_TOOL_SERVER`.
 * The shared ticket facts reader is wired here until Slack reads it too (ADR-0104 §4).
 */
@Module({
  imports: [SharedModule, IdentityModule, ProductsModule, ContactsModule, TicketStoreModule, TicketingModule, EscalationsModule],
  providers: [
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
      provide: GetTicketFacts,
      useFactory: (facts: TicketFactsReader, tickets: GetTicket, escalations: ListTicketEscalations, teams: TeamDirectory, agents: AgentDirectory) => new GetTicketFacts({ facts, tickets, escalations, teams, agents }),
      inject: [TICKET_FACTS_READER, GetTicket, ListTicketEscalations, TICKET_TEAM_DIRECTORY, TICKET_AGENT_DIRECTORY],
    },
    {
      provide: MCP_TOOL_SERVER,
      useFactory: (clock: Clock, ticket: GetTicketFacts) =>
        new McpToolServer([getTicketTool(ticket)], { clock, logger: new NestAppLogger('Mcp'), version: parseMigrationsEnv(process.env).appVersion ?? '0.0.0' }),
      inject: [CLOCK, GetTicketFacts],
    },
  ],
  exports: [MCP_TOOL_SERVER],
})
export class McpModule {}
