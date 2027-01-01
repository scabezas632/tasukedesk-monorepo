import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { frozenMarkOf, isFrozenData, isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketDependency } from '../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { AttachmentView } from './get-ticket.js';
import { isRequesterMessage, requesterFilesOf } from './internal-request-files.js';
import { loadTicket } from './load-ticket.js';
import type { AgentDirectory } from './ports/agent.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

/** The latest messages of a dependent ticket the card shows (ADR-0110 §5): a conversation between two teams, not an archive. Older ones are left out and said so. */
export const MAX_DEPENDENCY_MESSAGES = 100;

/** Where a ticket stands, by category (golden rule 5): of a discarded one, the status it had (ADR-0024), with `discarded`. */
export interface TicketStanding {
  readonly statusId: string | null;
  readonly statusCategory: StatusCategory | null;
  readonly discarded: boolean;
}

export function standingOf(ticket: Ticket): TicketStanding {
  const state = ticket.ticketState;
  if (state.type === TicketStateType.PRODUCT) return { statusId: state.statusId, statusCategory: state.statusCategory, discarded: false };
  if (state.type === TicketStateType.DISCARDED) return { statusId: state.previous?.statusId ?? null, statusCategory: state.previous?.statusCategory ?? null, discarded: true };
  return { statusId: null, statusCategory: null, discarded: false };
}

/** The interlocutor of a dependency now (ADR-0110 §5), with the name the panel shows. */
export interface InterlocutorView {
  readonly agentId: string;
  readonly displayName: string;
}

export interface InternalRequestMessageView {
  readonly id: string;
  /** `REQUESTER`: the origin side (the agent who signed it; `agentId` null for a message no agent signed). `PRODUCT`: an agent of the other product. */
  readonly author: { readonly kind: 'REQUESTER' | 'PRODUCT'; readonly agentId: string | null; readonly displayName: string };
  readonly body: string;
  readonly bodyFormat: MessageBodyFormat;
  readonly createdAt: Date;
  /** Its files the requester reads (ADR-0110 §5, as the customer's view lists them): never a derived one nor one the scanner holds back. */
  readonly attachments: readonly AttachmentView[];
}

export interface TicketDependencyView extends TicketStanding, FrozenMark {
  readonly ticketId: string;
  readonly number: string;
  readonly productId: string;
  readonly productName: string;
  readonly subject: string | null;
  readonly openedBy: string;
  readonly openedAt: Date;
  readonly resolvedAt: Date | null;
  readonly interlocutor: InterlocutorView;
  /** Whether the caller is the interlocutor: the only one who writes to the other product (`ReplyToInternalRequest`). */
  readonly canReply: boolean;
  readonly messages: readonly InternalRequestMessageView[];
  readonly earlierMessagesOmitted: boolean;
}

export interface ListTicketDependenciesQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
}

export interface TicketDependencyReadDeps {
  readonly tickets: TicketRepository;
  readonly dependencies: TicketDependencyRepository;
  readonly access: TicketAccessPolicy;
  /** The display names of agents (identity): the interlocutor and the authors of the conversation. Never an address. */
  readonly agents: AgentDirectory;
  /** The name of a product, `''` for one that does not exist. */
  readonly productNameOf: (productId: string) => Promise<string>;
}

export interface ListTicketDependenciesDeps extends TicketDependencyReadDeps {
  readonly messages: MessageRepository;
  readonly attachments: AttachmentRepository;
}

/** One read of a name per agent and request: a conversation names the same few people again and again. */
export function agentNames(agents: AgentDirectory): (agentId: string) => Promise<string> {
  const known = new Map<string, Promise<string>>();
  return (agentId) => {
    let name = known.get(agentId);
    if (name === undefined) {
      name = agents.displayNameOf(agentId).then((found) => found.unwrapOr(''));
      known.set(agentId, name);
    }
    return name;
  };
}

/**
 * `ListTicketDependencies` (ADR-0110 §4, §5, §7): what the origin ticket shows of the tickets of other products it depends on, to every agent who READS it, with
 * or without a role in those products: reading the origin ticket is the authorization (the conversation is its interlocutor's, and the others follow it). Per
 * dependency: the dependent ticket's number, product, subject and status by category, the dates of the dependency, the interlocutor computed now (the origin's
 * assignee, else who opened it) and whether the caller is it, and the PUBLIC conversation of the dependent ticket as the requester reads it, with the files it reads: never an internal
 * note, of the other product's replies only those that were SENT (golden rules 2 and 4), and never a copy of the origin's own conversation (ADR-0125 §1), at the query. Whoever does not read the origin ticket is told it
 * does not exist. It writes nothing.
 */
export class ListTicketDependencies {
  constructor(private readonly deps: ListTicketDependenciesDeps) {}

  async execute(query: ListTicketDependenciesQuery): Promise<Result<{ readonly items: readonly TicketDependencyView[] }, TicketNotFoundError>> {
    const d = this.deps;
    const loaded = await loadTicket(d.tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const origin = loaded.unwrap();
    if (!d.access.canRead(query.actor, origin)) return Err(new TicketNotFoundError());
    const nameOf = agentNames(d.agents);
    const items: TicketDependencyView[] = [];
    for (const dependency of await d.dependencies.listByOriginTicket(origin.id)) {
      const dependent = await d.tickets.findById(dependency.dependentTicketId);
      if (dependent.isNone()) continue; // a ticket is never deleted: a dependency without one is data of another time, shown as nothing
      items.push(await this.viewOf(dependency, dependent.unwrap(), origin, query.actor, nameOf));
    }
    return Ok({ items });
  }

  private async viewOf(dependency: TicketDependency, dependent: Ticket, origin: Ticket, actor: ActorRef, nameOf: (agentId: string) => Promise<string>): Promise<TicketDependencyView> {
    const { openedBy, openedAt, resolvedAt } = dependency.toSnapshot();
    const snapshot = dependent.toSnapshot();
    const interlocutorId = dependency.interlocutorFor(origin.assigneeId);
    // ADR-0191 §5: what is said in a request is of the customer of the ticket it came from too, so the data of either one being frozen withhold it.
    const frozen = [snapshot, origin.toSnapshot()].find(isFrozenData) ?? {};
    const withheld = isWithheldFrom(actor, frozen);
    // ADR-0125 §1: the copies of the origin's conversation the request took are not shown; that conversation is already in the origin («Cliente»).
    const thread = withheld ? [] : (await this.deps.messages.findCustomerVisibleByTicket(dependent.id)).filter((message) => isRequesterMessage(message, dependent.id));
    const latest = thread.slice(-MAX_DEPENDENCY_MESSAGES);
    const filesOf = await requesterFilesOf(this.deps.attachments, latest);
    const messages = await Promise.all(latest.map(async (message) => ({ ...(await this.messageOf(message, snapshot.contact.displayName, nameOf)), attachments: filesOf(message) })));
    return {
      ticketId: dependent.id,
      number: dependent.number,
      productId: dependency.toSnapshot().dependentProductId,
      productName: await this.deps.productNameOf(dependency.toSnapshot().dependentProductId),
      subject: withheld ? null : snapshot.subject,
      ...frozenMarkOf(actor, frozen),
      ...standingOf(dependent),
      openedBy,
      openedAt,
      resolvedAt,
      interlocutor: { agentId: interlocutorId, displayName: await nameOf(interlocutorId) },
      canReply: actor.type === 'AGENT' && actor.agentId === interlocutorId,
      messages,
      earlierMessagesOmitted: thread.length > latest.length,
    };
  }

  private async messageOf(message: Message, requesterName: string, nameOf: (agentId: string) => Promise<string>): Promise<Omit<InternalRequestMessageView, 'attachments'>> {
    const { id, author, body, bodyFormat, createdAt, writtenByAgentId } = message.toSnapshot();
    if (author.type === 'CONTACT') {
      const agentId = writtenByAgentId ?? null;
      return { id, author: { kind: 'REQUESTER', agentId, displayName: agentId === null ? requesterName : await nameOf(agentId) }, body, bodyFormat, createdAt };
    }
    const displayName = author.type === 'IMPORTED' ? author.displayName : author.type === 'AGENT' ? await nameOf(author.id) : '';
    return { id, author: { kind: 'PRODUCT', agentId: author.type === 'AGENT' ? author.id : null, displayName }, body, bodyFormat, createdAt };
  }
}
