import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { Message } from './message.js';
import type { MessageVisibility } from './ticket-vocabulary.js';

export interface MessageRepository {
  /**
   * Aggregate + outbox rows, one transaction. A message is written once: saving an id that exists is `Err(ConcurrencyError)`
   * and writes nothing, like a stale write of any aggregate.
   */
  save(message: Message): Promise<Result<void, ConcurrencyError>>;
  /**
   * The messages of a ticket in the order they were written (instant, then id, so the order is the same on every read). Any
   * spelling of a valid ticket id finds them; a value that is not an id has none. `visibility` narrows at the query: what the
   * customer reads is asked for as `PUBLIC`, and the store never hands the internal notes over for it (golden rule 2).
   */
  findByTicket(ticketId: string, options?: { readonly visibility?: MessageVisibility }): Promise<readonly Message[]>;
}
