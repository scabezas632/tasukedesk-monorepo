import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { frozenMarkOf, isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import { isDiscardRequestReason } from '../domain/ticket-vocabulary.js';
import type { DiscardReason, DiscardRequestReason, MessageVisibility, TicketOriginKind, TicketPriority, TicketSource } from '../domain/ticket-vocabulary.js';
import { loadTicket } from './load-ticket.js';
import { isTriageTicket } from './ticket-access.policy.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { shownTicket } from './frozen-ticket.js';

/**
 * What the triage team reads of a ticket that has no product (ADR-0018): enough to decide where it goes. Its facts, the requester WITHOUT an address (golden rule 7)
 * and every message with its visibility and author. There is no status, owner team or assignee to show: it has none yet.
 */
export interface TriageTicketView extends FrozenMark {
  readonly id: string;
  readonly number: string;
  readonly version: number;
  readonly priority: TicketPriority;
  readonly source: TicketSource;
  readonly contact: { readonly contactId: string; readonly displayName: string; readonly companyId: string | null };
  readonly createdAt: Date;
  readonly lastMessageAt: Date;
  readonly messageCount: number;
  readonly subject: string | null;
  readonly originalSubject: string | null;
  readonly excerpt: string;
  /** Why and when it was discarded from triage (ADR-0024), `null` while it waits in the queue. */
  readonly discard: { readonly reason: DiscardRequestReason; readonly discardedAt: Date } | null; // never MOVED: a ticket in triage cannot move (ADR-0095 §2)
  /** ADR-0115 §4: the ticket of an inactive product the e-mail answered, by its number; its id only for whoever reads that ticket (ADR-0017). Absent otherwise. */
  readonly origin?: { readonly kind: TicketOriginKind; readonly number: string; readonly ticketId: string | null };
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly visibility: MessageVisibility;
    readonly author: { readonly type: 'CONTACT' | 'AGENT'; readonly id: string };
    readonly body: string;
    /** ADR-0087 §1: `MARKDOWN` for a note written in the subset, `PLAIN` for the rest. */
    readonly bodyFormat: MessageBodyFormat;
    /** ADR-0137 §6: where the data tables of an e-mail stand, written in columns, so that triage draws them as the ticket does; empty for most messages. */
    readonly tables: ReadonlyArray<{ readonly start: number; readonly length: number }>;
    readonly createdAt: Date;
  }>;
}

/**
 * Reads a ticket of the triage queue (or one discarded from it) for whoever works triage (an agent with a team, ADR-0051). Anybody else, a ticket of a product (it left triage: it is read
 * as any product ticket, by whoever sees it there) and one that does not exist get the same "not found". It writes nothing.
 */
export class GetTriageTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly access: TicketAccessPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly ticketId: string }): Promise<Result<TriageTicketView, TicketNotFoundError>> {
    const loaded = await loadTicket(this.tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    if (!isTriageTicket(ticket) || !this.access.canWorkTriage(query.actor)) return Err(new TicketNotFoundError());
    const s = shownTicket(query.actor, ticket.toSnapshot()); // ADR-0191 §5
    const thread = isWithheldFrom(query.actor, s) ? [] : await this.messages.findByTicket(ticket.id);
    const found = s.origin === null ? undefined : await this.tickets.findById(s.origin.ticketId);
    const original = found?.isSome() === true ? found.unwrap() : undefined; // a ticket is never deleted: one not found is left out
    const origin = s.origin === null || original === undefined ? undefined : { kind: s.origin.kind, number: original.number, ticketId: this.access.canRead(query.actor, original) ? original.id : null };
    return Ok({
      id: s.id,
      number: s.number,
      version: s.version,
      priority: s.priority,
      source: s.source,
      contact: { contactId: s.contactId, displayName: s.contact.displayName, companyId: s.contact.companyId },
      createdAt: s.createdAt,
      lastMessageAt: s.lastMessageAt,
      messageCount: s.messageCount,
      subject: s.subject,
      originalSubject: s.originalSubject,
      excerpt: s.excerpt,
      discard: s.state.type === 'DISCARDED' ? { reason: triageDiscardReasonOf(s.id, s.state.reason), discardedAt: s.state.discardedAt } : null,
      ...(origin === undefined ? {} : { origin }),
      ...frozenMarkOf(query.actor, s),
      messages: thread.map((message) => {
        const { id, visibility, author, body, bodyFormat, createdAt, tables } = message.toSnapshot();
        // Imported messages belong to imported tickets, which always have a product (ADR-0078 §2): one here is a bug, never a view.
        // A ticket in triage has no product: neither an import (ADR-0078), a rule (ADR-0085) nor an integration (ADR-0126 §2) writes on one.
        if (author.type === 'IMPORTED' || author.type === 'AUTOMATION' || author.type === 'INTEGRATION') throw new Error(`The ticket ${s.id} in triage has a message of an import, a rule or an integration`);
        return { id, visibility, author, body, bodyFormat, tables: (tables ?? []).map((table) => ({ ...table })), createdAt };
      }),
    });
  }
}

/** A ticket in triage has no product, and only a product ticket is moved (ADR-0095 §2): a MOVED discard here is a bug, never a view. */
function triageDiscardReasonOf(ticketId: string, reason: DiscardReason): DiscardRequestReason {
  if (!isDiscardRequestReason(reason)) throw new Error(`The ticket ${ticketId} in triage was discarded as ${reason}`);
  return reason;
}
