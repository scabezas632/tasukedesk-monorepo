import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { AgentTicketView } from '../../../ticketing/application/get-ticket.js';

/** One thing a write tool may name: its id and what a person reads. Never an e-mail. */
export interface McpChoice {
  readonly id: string;
  readonly name: string;
}

/** A status the ticket can move to, with its category (golden rule 5): the tool leaves the `CLOSED` ones out, the catalog says them all. */
export interface McpStatusOption extends McpChoice {
  readonly category: StatusCategory;
}

/**
 * ADR-0156 §2: what `get_ticket_options` and `update_ticket` ask of the configuration of a ticket's product, always as the agent of the call (the panel's own reads:
 * whoever holds a role in the product reads its configuration, ADR-0038). It decides nothing about the ticket: the use cases do. A list the agent may not read, or a
 * product without it, is empty. The adapter is in the MCP's infrastructure and calls the use cases the panel calls.
 */
export interface McpTicketOptionsCatalog {
  /** The active statuses the ticket's workflow version lets it move to from where it is, for an agent who meets the conditions of each edge (role, assignee, teams), `CLOSED` ones included. */
  reachableStatuses(actor: ActorRef, ticket: AgentTicketView): Promise<readonly McpStatusOption[]>;
  /** The category of a status of the product, archived or not; `None` for an id that is not one of the product's. */
  statusCategoryOf(actor: ActorRef, productId: string, statusId: string): Promise<Option<StatusCategory>>;
  /** The active topics of the product, each named by its path in the tree. */
  activeTopics(actor: ActorRef, productId: string): Promise<readonly McpChoice[]>;
  /** The agents `AssignTicket` accepts for a ticket of the product: active, with at least `AGENT` in it; the display name only. */
  assignableAgents(productId: string): Promise<readonly McpChoice[]>;
  /** The teams of the product of level 2 or more, the ones a ticket can be escalated to. */
  escalationTeams(actor: ActorRef, productId: string): Promise<readonly McpChoice[]>;
}
