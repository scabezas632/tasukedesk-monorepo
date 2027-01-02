import type { CommonReply, CommonReplyTicket, Escalation, TicketListItem } from '@tasuke/sdk';
import type { FrozenMark } from './frozen-data';
import { problemMessageKey } from './problem';
import { bodyReasonKey } from './rich-text';

/** The BFF routes of a common reply (ADR-0076 §7): sent to the collection, read and undone by its id. */
export const COMMON_REPLIES_URL = '/api/common-replies';
export const commonReplyUrl = (id: string, action?: 'cancel'): string => `${COMMON_REPLIES_URL}/${encodeURIComponent(id)}${action === undefined ? '' : `/${action}`}`;

/**
 * Whether a ticket of the group can receive the reply (ADR-0076 §3, ADR-0035): an `open` one is checked by default, a `solved` one is offered unchecked with why, a `closed`, a
 * `discarded` or a `frozen` one (ADR-0191 §5) is listed without a checkbox, because the API refuses it.
 */
export type RecipientState = 'open' | 'solved' | 'closed' | 'discarded' | 'frozen';

export interface Recipient extends Pick<FrozenMark, 'contentWithheld'> {
  readonly id: string;
  readonly number: string;
  readonly subject: string | null;
  readonly statusCategory: string;
  readonly state: RecipientState;
  /** The ticket the reply is written from: it is in the group too. */
  readonly origin: boolean;
}

interface GroupTicket extends FrozenMark {
  readonly id: string;
  readonly number: string;
  readonly subject: string | null;
  readonly statusCategory: string;
  readonly discard: unknown;
}

const stateOf = (ticket: GroupTicket): RecipientState => {
  if (ticket.discard !== null && ticket.discard !== undefined) return 'discarded';
  if (ticket.frozenAt !== undefined) return 'frozen';
  if (ticket.statusCategory === 'CLOSED') return 'closed';
  return ticket.statusCategory === 'SOLVED' ? 'solved' : 'open';
};

const recipientOf = (ticket: GroupTicket, origin: boolean): Recipient => ({
  id: ticket.id,
  number: ticket.number,
  subject: ticket.subject,
  statusCategory: ticket.statusCategory,
  state: stateOf(ticket),
  origin,
  ...(ticket.contentWithheld === true && { contentWithheld: true }),
});

/** The group of «Responder a los relacionados»: the origin ticket first, then its related tickets as the API lists them (direct relations only, ADR-0076 §1). */
export function recipientsOf(origin: GroupTicket, related: readonly GroupTicket[]): Recipient[] {
  return [origin, ...related.filter((ticket) => ticket.id !== origin.id)].map((ticket, index) => recipientOf(ticket, index === 0));
}

/**
 * The group of «Responder a todos los tickets» (ADR-0076 §3): the tickets linked to the escalation in its order. The origin is exactly the first linked ticket (`ticketIds[0]`), the
 * one the API takes the files from, even when the escalation no longer names it. A linked ticket the escalation does not name (one the API no longer reads) is left out. An escalation
 * read from an API older than the status category offers every ticket.
 */
export function escalationRecipientsOf(escalation: Pick<Escalation, 'ticketIds' | 'tickets'>): Recipient[] {
  const named = new Map(escalation.tickets.map((ticket) => [ticket.id, ticket]));
  const originId = escalation.ticketIds[0];
  return escalation.ticketIds.flatMap((ticketId) => {
    const ticket = named.get(ticketId);
    if (ticket === undefined) return [];
    const row = { ...ticket, subject: ticket.subject ?? (ticket.excerpt || null), statusCategory: ticket.statusCategory ?? 'OPEN', discard: ticket.discarded === true ? true : null };
    return [recipientOf(row, row.id === originId)];
  });
}

/** The tickets of one product linked to a bulletin (ADR-0173 §5), as its common reply names them: one goes out by product, from the help desk that attends it. */
export interface LinkedGroup {
  readonly id: string;
  readonly title: string;
  readonly productId: string;
  readonly ownerTeamId: string;
}

/** The group of «Responder a los vinculados al comunicado», as the list of tickets gives them: it has no discarded one. */
export const linkedRecipientsOf = (tickets: readonly TicketListItem[]): Recipient[] =>
  tickets.map((ticket) => recipientOf({ ...ticket, subject: ticket.subject ?? (ticket.excerpt || null), discard: null }, false));

/** The tickets checked when the dialog opens: every open one; a solved one only when the agent checks it. */
export const defaultSelection = (recipients: readonly Recipient[]): string[] => recipients.filter((recipient) => recipient.state === 'open').map((recipient) => recipient.id);

/** A ticket can take the reply (with or without a check): neither closed, nor discarded, nor frozen. */
export const isSelectable = (recipient: Recipient): boolean => recipient.state === 'open' || recipient.state === 'solved';

/**
 * The common reply no longer moves: the replies were prepared (or the send was undone or failed) and every ticket has its outcome. A released reply stays PREPARED in the record (the
 * API settles only an undone or failed send, owner decision of 2026-10-21), so its live delivery decides; the panel keeps reading until then.
 */
export const isSettled = (record: Pick<CommonReply, 'status' | 'tickets'>): boolean => record.status !== 'PREPARING' && record.tickets.every((ticket) => FINAL.has(outcomeOf(ticket)));

/** The one «Deshacer» (ADR-0076 §5): while the replies are being prepared, and until the shared instant every reply leaves at. */
export function canUndoCommonReply(record: Pick<CommonReply, 'status' | 'sendAt'>, now: number): boolean {
  if (record.status === 'PREPARING') return true;
  return record.status === 'RELEASED' && record.sendAt !== null && Date.parse(record.sendAt) > now;
}

/**
 * Where the reply of one ticket is. A prepared reply is told by its live delivery: waiting for the shared instant, «enviándose», sent, failed or cancelled; one whose delivery cannot be
 * read stays prepared.
 */
export type TicketOutcome = 'PENDING' | 'PREPARED' | 'SENDING' | 'SENT' | 'SKIPPED' | 'CANCELLED' | 'FAILED' | 'MISSING';
export function outcomeOf(ticket: Pick<CommonReplyTicket, 'status' | 'deliveryStatus'>): TicketOutcome {
  if (ticket.status !== 'PREPARED') return ticket.status;
  switch (ticket.deliveryStatus) {
    case 'SENDING':
    case 'SENT':
    case 'FAILED':
    case 'CANCELLED':
      return ticket.deliveryStatus;
    default:
      return 'PREPARED';
  }
}
const FINAL: ReadonlySet<TicketOutcome> = new Set(['SENT', 'SKIPPED', 'CANCELLED', 'FAILED', 'MISSING']);

/** Why a ticket was left out, by the code the API recorded (`tickets.commonReply.skip.<code>`); a code the catalog has no words for says it in general words, never the code. */
export function skipReasonKey(code: string | null, hasMessage: (key: string) => boolean): string {
  const key = `tickets.commonReply.skip.${code ?? ''}`;
  return code !== null && hasMessage(key) ? key : 'tickets.commonReply.skip.unknown';
}

/** The words of a refused send: why the tickets were refused by its `reason`; anything else by its code (`errors.<code>`). */
export function commonReplyErrorKey(code: string, reason: string | undefined, hasMessage: (key: string) => boolean): string {
  if (code === 'COMMON_REPLY_TICKETS_REFUSED' && reason !== undefined) {
    const key = `tickets.commonReply.refused.${reason}`;
    return hasMessage(key) ? key : 'errors.UNKNOWN';
  }
  // ADR-0087 §2: a text outside the subset, or a reference to a file it does not carry, says why.
  const reasonKey = code === 'INVALID_MESSAGE_MARKDOWN' ? bodyReasonKey(reason, 'tickets.commonReply.reasons', hasMessage) : undefined;
  return reasonKey ?? problemMessageKey(code, hasMessage);
}
