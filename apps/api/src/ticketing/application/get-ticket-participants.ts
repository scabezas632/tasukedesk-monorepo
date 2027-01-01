import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { EscalatedTeamsReader } from './ports/escalated-teams.reader.js';
import type { ParticipantContact, ParticipantContactsDirectory } from './ports/participant-contacts.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { readerOfTicket } from './ticket-reader.js';

export interface GetTicketParticipantsQuery {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
}

/** A participant as the help desk reads it (ADR-0127 §1): its address and, when it is a contact the product knows, who. PERSONAL DATA. */
export interface TicketParticipantView {
  readonly address: string;
  readonly contactId?: string;
  readonly displayName?: string;
  /** ADR-0141 §5: `true` for a participant an agent added that no delivered reply has gone to yet; ABSENT otherwise, never `false`. */
  readonly awaitingFirstReply?: true;
}

/**
 * How many people a reply goes in copy to and, ONLY for whoever may see them (ADR-0127 §3), who. `participants` is ABSENT, never empty, for any other reader:
 * the addresses do not travel (ADR-0057 §3), so the wire cannot tell them apart from a ticket without copies by anything but the count.
 */
export interface TicketParticipantsView {
  readonly count: number;
  readonly participants?: readonly TicketParticipantView[];
}

export interface GetTicketParticipantsDeps {
  readonly tickets: TicketRepository;
  readonly access: TicketAccessPolicy;
  readonly conversations: EmailConversationRepository;
  /** The contacts the addresses belong to; without it, the addresses are listed without names. */
  readonly contacts?: ParticipantContactsDirectory;
  /** The teams the escalations of a ticket are at (ADR-0055 §6); without it, nobody reads a ticket through an escalation. */
  readonly escalatedTeams?: EscalatedTeamsReader;
  readonly logger?: AppLogger;
}

/**
 * ADR-0127: the participants of a ticket's e-mail conversation, the people every reply goes in copy to (ADR-0048 §8), without the ticket's contact (the reply's
 * `To`). Agents only: whoever reads the ticket (the rule of `GetTicket`) reads the count; the members of its owner help desk team also read the addresses, in the
 * order they arrived, each named when it is a contact the product knows and marked when an agent added it and no reply has gone to it yet (ADR-0141 §5). Anybody else, and a ticket that does not exist, get "not found". A ticket that is not an
 * e-mail one has nobody in copy. It writes nothing and never logs an address.
 */
export class GetTicketParticipants {
  constructor(private readonly deps: GetTicketParticipantsDeps) {}

  async execute(query: GetTicketParticipantsQuery): Promise<Result<TicketParticipantsView, TicketNotFoundError>> {
    const loaded = await loadTicket(this.deps.tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    const reader = await readerOfTicket(this.deps.access, this.deps.escalatedTeams, query.actor, ticket);
    if (reader.isNone() || reader.unwrap() === 'CONTACT') return Err(new TicketNotFoundError());
    const conversation = await this.deps.conversations.findByTicket(ticket.id);
    const addresses = conversation.isSome() ? conversation.unwrap().copyRecipients(ticket.toSnapshot().contact.email) : [];
    const awaiting = new Set(conversation.isSome() ? conversation.unwrap().awaitingFirstReply : []);
    // ADR-0191 §5: of a ticket whose data are frozen, how many they are.
    if (!this.deps.access.canReadParticipants(query.actor, ticket) || isWithheldFrom(query.actor, ticket.toSnapshot())) return Ok({ count: addresses.length });
    const contacts = await this.contactsOf(addresses, ticket);
    return Ok({
      count: addresses.length,
      participants: addresses.map((address) => {
        const contact = contacts.get(address);
        const named = contact === undefined ? { address } : { address, contactId: contact.contactId, displayName: contact.displayName };
        return awaiting.has(address) ? { ...named, awaitingFirstReply: true as const } : named;
      }),
    });
  }

  /** The contacts of the addresses, by address, in one query. The contacts context failing to answer never takes the list down: the addresses go unnamed (logged with the ticket id). */
  private async contactsOf(addresses: readonly string[], ticket: Ticket): Promise<ReadonlyMap<string, ParticipantContact>> {
    if (addresses.length === 0 || this.deps.contacts === undefined || ticket.productId === null) return new Map();
    try {
      const found = await this.deps.contacts.contactsByAddresses(addresses, ticket.productId);
      return new Map(found.map((contact) => [contact.address, contact]));
    } catch {
      this.deps.logger?.warn('ticket_participant_contacts_unavailable', { ticketId: ticket.id });
      return new Map();
    }
  }
}
