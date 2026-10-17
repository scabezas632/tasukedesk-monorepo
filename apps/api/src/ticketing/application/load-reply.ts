import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageNotFoundError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

/**
 * A reply of a ticket an agent sees: the ticket (whoever does not see it as an agent is told "not found") and the message, which must be a reply to the
 * customer of THAT ticket. A note, a customer message, a message of another ticket and an id that is not one are all "message not found".
 */
export async function loadReplyOf(
  deps: { readonly tickets: TicketRepository; readonly messages: MessageRepository; readonly access: TicketAccessPolicy },
  actor: ActorRef,
  ticketId: string,
  messageId: string,
): Promise<Result<{ ticket: Ticket; message: Message }, TicketNotFoundError | MessageNotFoundError>> {
  const loaded = await loadTicket(deps.tickets, ticketId);
  if (loaded.isErr()) return loaded;
  const ticket = loaded.unwrap();
  const viewer = deps.access.viewerOf(actor, ticket);
  if (viewer.isNone() || viewer.unwrap() !== 'AGENT') return Err(new TicketNotFoundError());
  const found = await deps.messages.findById(messageId);
  if (found.isNone()) return Err(new MessageNotFoundError());
  const message = found.unwrap();
  if (message.ticketId !== ticket.id || message.deliveryStatus === undefined) return Err(new MessageNotFoundError());
  return Ok({ ticket, message });
}

/** How many times a move of a reply is decided again on a fresh read after it lost a race on the version (cancel against send, two resends). */
const ATTEMPTS = 3;

/**
 * Loads the reply, applies `move` and saves it; when the save loses the race on the version (`ConcurrencyError`), reads it again and decides again, so the
 * loser answers with what the winner did (a cancel that lost to the scheduler is "the reply is SENDING"), never with a bare conflict.
 * Inside a Mongo snapshot transaction a lost race surfaces as a WriteConflict (TransientTransactionError) instead, and `withTransaction` re-runs the
 * whole unit of work; this loop serves the in-memory unit of work and calls made outside a transaction.
 */
export async function moveReply<E>(
  messages: MessageRepository,
  messageId: string,
  move: (message: Message) => Promise<Result<void, E>>,
): Promise<Result<Message, E | MessageNotFoundError | ConcurrencyError>> {
  for (let attempt = 1; ; attempt += 1) {
    const found = await messages.findById(messageId);
    if (found.isNone()) return Err(new MessageNotFoundError());
    const message = found.unwrap();
    const moved = await move(message);
    if (moved.isErr()) return moved;
    const saved = await messages.save(message);
    if (saved.isOk()) return Ok(message);
    const conflict = saved.unwrapErr();
    if (!(conflict instanceof ConcurrencyError) || attempt >= ATTEMPTS) return Err(conflict);
  }
}
