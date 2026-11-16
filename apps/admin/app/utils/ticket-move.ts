import type { AgentTicketView, TicketMoveTargetList } from '@tasuke/sdk';
import { problemMessageKey } from './problem';

/** ADR-0095 section 2: the categories a ticket can be moved from; any other is refused by the API (`TICKET_NOT_MOVABLE`). */
const MOVABLE_CATEGORIES: ReadonlySet<string> = new Set(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD']);

/**
 * «Mover a otro producto» is offered to the owner help desk (the team that replies and discards, ADR-0095 section 2) on a ticket still being worked: not discarded, not solved
 * or closed. What the view does not tell (an open escalation, a reply on its way, the destination's mailbox) the API refuses, and the dialog says why.
 */
export function canMoveTicket(ownerHelpDesk: boolean, ticket: { readonly discard: unknown; readonly statusCategory: string }): boolean {
  return ownerHelpDesk && (ticket.discard === null || ticket.discard === undefined) && MOVABLE_CATEGORIES.has(ticket.statusCategory);
}

/** A product a ticket can be moved to, with its active topics (parents first): the shape of the dialog's choice, whatever reads it. */
export interface MoveDestination {
  readonly id: string;
  readonly name: string;
  readonly topics: readonly { readonly id: string; readonly name: string; readonly parentTopicId: string | null; readonly depth: number }[];
}

/**
 * The products a ticket can be moved to: the organization's destinations as the API lists them (`GET /v1/ticket-move-targets`: the products that take tickets, by
 * name, each with its active topics, parents first, even the ones where the agent holds no role), without the product of the ticket. One read: when it fails, the
 * dialog says so and offers to read again, never a partial list.
 */
export async function readMoveDestinations(ownProductId: string, readTargets: () => Promise<TicketMoveTargetList>): Promise<MoveDestination[]> {
  const { items } = await readTargets();
  return items.filter((target) => target.id !== ownProductId).map(({ id, name, topics }) => ({ id, name, topics: topics.map(({ id, name, parentTopicId, depth }) => ({ id, name, parentTopicId, depth })) }));
}

/** One internal note the agent may carry to the new ticket (ADR-0095 section 4): who wrote it, when, and the start of its text. */
export interface MoveNoteChoice {
  readonly id: string;
  /** The author's name when the directory knows them; the dialog says «Agente» otherwise. */
  readonly author: string | undefined;
  readonly createdAt: string;
  readonly excerpt: string;
}

const EXCERPT = 120;

/** ADR-0095 section 4: the internal notes an agent wrote are the ones that may cross, oldest first; a rule's note or a customer message never is. */
export function moveNoteChoices(messages: AgentTicketView['messages'], agentName: (id: string) => string | undefined): MoveNoteChoice[] {
  return messages
    .filter((message) => message.visibility === 'INTERNAL' && message.author.type === 'AGENT')
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
    .map((message) => {
      const text = message.body.replace(/\s+/g, ' ').trim();
      return { id: message.id, author: 'id' in message.author ? agentName(message.author.id) : undefined, createdAt: message.createdAt, excerpt: text.length > EXCERPT ? `${text.slice(0, EXCERPT)}…` : text };
    });
}

/** The words of a refused move: why the ticket cannot move by its `reason` (`tickets.move.notMovable.<reason>`), any other refusal by its code. */
export function moveErrorKey(code: string, reason: string | undefined, hasMessage: (key: string) => boolean): string {
  if (code === 'TICKET_NOT_MOVABLE' && reason !== undefined && hasMessage(`tickets.move.notMovable.${reason}`)) return `tickets.move.notMovable.${reason}`;
  return problemMessageKey(code, hasMessage);
}
