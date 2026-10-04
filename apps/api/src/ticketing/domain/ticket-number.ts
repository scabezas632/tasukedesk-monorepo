import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidTicketDataError } from './ticketing.errors.js';

/** The prefix of tickets that have no product yet (ADR-0018). No product may take it, and a triage ticket keeps it after it is classified. */
export const TRIAGE_PREFIX = 'TRI';

const PREFIX = /^[A-Z]{2,5}$/;

/**
 * `{PREFIX}-{sequence}` (ADR-0018), for people: search, the subject of a reply, a conversation with the customer. It is
 * immutable once assigned and never a reference between aggregates (that is the ticket's UUID). The sequence comes from a
 * counter per prefix that is not rolled back when the ticket's transaction aborts, so numbers have gaps: that is expected, and
 * nothing here (or anywhere) may rely on them being consecutive.
 */
export class TicketNumber {
  private constructor(
    readonly prefix: string,
    readonly sequence: number,
  ) {}

  static of(prefix: string, sequence: number): Result<TicketNumber, InvalidTicketDataError> {
    if (!PREFIX.test(prefix) || !Number.isSafeInteger(sequence) || sequence < 1) return Err(new InvalidTicketDataError('number'));
    return Ok(new TicketNumber(prefix, sequence));
  }

  isTriage(): boolean {
    return this.prefix === TRIAGE_PREFIX;
  }

  equals(other: TicketNumber): boolean {
    return this.prefix === other.prefix && this.sequence === other.sequence;
  }

  toString(): string {
    return `${this.prefix}-${this.sequence}`;
  }
}
