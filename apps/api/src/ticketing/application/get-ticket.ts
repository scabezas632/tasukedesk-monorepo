import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import { MessageVisibility } from '../domain/ticket-vocabulary.js';
import type { TicketPriority, TicketSource } from '../domain/ticket-vocabulary.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface GetTicketQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
}

/**
 * What the customer who owns a ticket sees: the ticket and its PUBLIC messages, and nothing more. It has no status (the labels a
 * customer sees are a decision that is still open), no assignee, no team, no counters (they would tell the customer how many
 * internal notes there are) and no time of the last activity (it moves when a note is added). `author` says who wrote it, not who.
 */
export interface CustomerTicketView {
  readonly viewer: 'CONTACT';
  readonly id: string;
  readonly number: string;
  readonly createdAt: Date;
  readonly messages: ReadonlyArray<{ readonly id: string; readonly author: 'CUSTOMER' | 'SUPPORT'; readonly body: string; readonly createdAt: Date }>;
}

/**
 * What an agent that sees the ticket reads: its facts, the requester WITHOUT an address (golden rule 7: minimal personal data,
 * and the panel does not need it to work a ticket) and every message with its visibility and author.
 */
export interface AgentTicketView {
  readonly viewer: 'AGENT';
  readonly id: string;
  readonly number: string;
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly assigneeId: string | null;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly workflowVersion: number;
  readonly priority: TicketPriority;
  readonly topicId: string | null;
  readonly source: TicketSource;
  readonly contact: { readonly contactId: string; readonly displayName: string; readonly companyId: string | null };
  readonly createdAt: Date;
  readonly lastMessageAt: Date;
  readonly messageCount: number;
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly visibility: MessageVisibility;
    readonly author: { readonly type: 'CONTACT' | 'AGENT'; readonly id: string };
    readonly body: string;
    readonly createdAt: Date;
  }>;
}

export type TicketView = CustomerTicketView | AgentTicketView;

/**
 * Reads a ticket for whoever may see it (policy): the customer who owns it (golden rule 2: only PUBLIC messages, asked for at the
 * query, so the store never hands over an internal note for it) or an agent of the product that sees it. Anybody else, and a
 * ticket that does not exist, get the same "not found". It writes nothing.
 */
export class GetTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
  ) {}

  async execute(query: GetTicketQuery): Promise<Result<TicketView, TicketNotFoundError>> {
    const loaded = await loadTicket(this.tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    const viewer = this.access.viewerOf(query.actor, ticket);
    if (viewer.isNone()) return Err(new TicketNotFoundError(query.ticketId));
    if (viewer.unwrap() === 'CONTACT') return Ok(await this.customerView(ticket));
    return Ok(await this.agentView(ticket));
  }

  private async customerView(ticket: Ticket): Promise<CustomerTicketView> {
    const thread = await this.messages.findByTicket(ticket.id, { visibility: MessageVisibility.PUBLIC });
    return {
      viewer: 'CONTACT',
      id: ticket.id,
      number: ticket.number,
      createdAt: ticket.toSnapshot().createdAt,
      messages: thread.map((message) => {
        const { id, author, body, createdAt } = message.toSnapshot();
        return { id, author: author.type === 'CONTACT' ? ('CUSTOMER' as const) : ('SUPPORT' as const), body, createdAt };
      }),
    };
  }

  private async agentView(ticket: Ticket): Promise<AgentTicketView> {
    const [thread, category] = await Promise.all([this.messages.findByTicket(ticket.id), categoryOfTicket(this.statuses, ticket)]);
    const snapshot = ticket.toSnapshot();
    if (snapshot.state.type !== 'PRODUCT' || snapshot.productId === null || snapshot.ownerTeamId === null || category === undefined) {
      throw new Error(`The ticket ${ticket.id} is not a product ticket, which is all an agent can see in this slice`); // the policy never lets an agent see one
    }
    return {
      viewer: 'AGENT',
      id: snapshot.id,
      number: snapshot.number,
      productId: snapshot.productId,
      ownerTeamId: snapshot.ownerTeamId,
      assigneeId: snapshot.assigneeId,
      statusId: snapshot.state.statusId,
      statusCategory: category,
      workflowVersion: snapshot.state.workflowVersion,
      priority: snapshot.priority,
      topicId: snapshot.topicId,
      source: snapshot.source,
      contact: { contactId: snapshot.contactId, displayName: snapshot.contact.displayName, companyId: snapshot.contact.companyId },
      createdAt: snapshot.createdAt,
      lastMessageAt: snapshot.lastMessageAt,
      messageCount: snapshot.messageCount,
      messages: thread.map((message: Message) => {
        const { id, visibility, author, body, createdAt } = message.toSnapshot();
        return { id, visibility, author, body, createdAt };
      }),
    };
  }
}
