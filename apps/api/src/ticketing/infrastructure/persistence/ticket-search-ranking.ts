import { DeliveryStatus } from '../../domain/message.js';

/**
 * ADR-0082 §6 phase B, golden rule 4: the replies whose text a search reads. One that is still `SCHEDULED` may be undone, and one that is `CANCELLED` was:
 * neither makes a ticket match. A message that is not a reply (a customer message, an internal note) always does. Every adapter applies this one rule.
 */
export const SEARCHABLE_REPLY_STATUSES = [DeliveryStatus.SENDING, DeliveryStatus.SENT, DeliveryStatus.FAILED] as const satisfies readonly DeliveryStatus[];

const searchable: ReadonlySet<DeliveryStatus> = new Set(SEARCHABLE_REPLY_STATUSES);

/** Whether the text of a message may make its ticket match: not a reply, or a reply that left (or is leaving, or failed to). */
export const isSearchableMessage = (message: { readonly reply: { readonly status: DeliveryStatus } | null }): boolean => message.reply === null || searchable.has(message.reply.status);

/** A message whose text matched: the ticket it belongs to and how well it matched, in the engine's own scale (higher is better). Never the text. */
export interface MessageMatch {
  readonly ticketId: string;
  readonly score: number;
}

export interface TicketMatches {
  /** The tickets that match on their subject, excerpt or number, already narrowed by the scope and the filters, in the order of the engine (best first). */
  readonly ticketMatches: readonly string[];
  /** The messages that matched, one entry per message, in any order. */
  readonly messageMatches: readonly MessageMatch[];
  /**
   * When a candidate ticket was created (ms), the tie-breaker of the stores (`createdAt: -1`); `undefined` for a ticket that is not a candidate (another product
   * than the scope allows, or outside the filters of the list): its message matches are left out.
   */
  readonly newestOf: (ticketId: string) => number | undefined;
  /** The most ids to answer: a positive integer. */
  readonly limit: number;
}

/**
 * ADR-0082 §6 phase B (recorded in «Puntos resueltos»): one ranking for every engine. The tickets that match on their own fields come first, in the order of the
 * engine; then the tickets that match only by a message, by their best message, then the newest, then the greater id (as the stores sort `_id: -1`). Each ticket
 * once, at most `limit`. Pure: the same matches always rank the same.
 */
export function rankTicketMatches({ ticketMatches, messageMatches, newestOf, limit }: TicketMatches): string[] {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A search limit is a positive integer');
  const ranked = [...new Set(ticketMatches)];
  const byFields = new Set(ranked);
  const best = new Map<string, { readonly score: number; readonly newest: number }>();
  for (const { ticketId, score } of messageMatches) {
    if (byFields.has(ticketId)) continue;
    const newest = newestOf(ticketId);
    if (newest === undefined) continue;
    const known = best.get(ticketId);
    if (known === undefined || score > known.score) best.set(ticketId, { score, newest });
  }
  const byMessages = [...best.entries()].sort(([aId, a], [bId, b]) => b.score - a.score || b.newest - a.newest || (aId < bId ? 1 : aId > bId ? -1 : 0));
  ranked.push(...byMessages.map(([ticketId]) => ticketId));
  return ranked.slice(0, limit);
}
