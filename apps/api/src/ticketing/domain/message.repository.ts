import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Message } from './message.js';
import type { MessageVisibility } from './ticket-vocabulary.js';
import type { EmailAlreadyReceivedError } from './ticketing.errors.js';

export interface MessageRepository {
  /**
   * Aggregate + outbox rows, one transaction. A message is written once: saving an id that exists is `Err(ConcurrencyError)`
   * and writes nothing, like a stale write of any aggregate.
   */
  save(message: Message): Promise<Result<void, ConcurrencyError>>;
  /**
   * `save` for a message that came by e-mail (ADR-0048 §4): `Err(EmailAlreadyReceivedError)` when a message of the organization already has its `Message-ID`, on
   * any ticket (the key is unique in the organization). Inside a larger unit of work the duplicate aborts that transaction, so the caller answers it as a replay.
   */
  saveReceived(message: Message): Promise<Result<void, ConcurrencyError | EmailAlreadyReceivedError>>;
  /**
   * The message of the organization whose `Message-ID` is the first of `messageIds` that one has (compared exactly), or `None`. A message imported from another
   * help desk has the `Message-ID`s of the notifications sent with it there (`knownMessageIds`, ADR-0078 §7): each counts as one of its own.
   */
  findByEmailMessageId(messageIds: readonly string[]): Promise<Option<Message>>;
  /**
   * One message of either visibility, by its id (ADR-0035 section 5: an agent splits one message out of a thread). Any spelling of a valid id finds it; a value
   * that is not an id, or a message that does not exist, is `None`. The caller says whether it belongs to the ticket it is asking about: this does not know.
   */
  findById(messageId: string): Promise<Option<Message>>;
  /**
   * The messages of a ticket in the order they were written (instant, then id, so the order is the same on every read). Any
   * spelling of a valid ticket id finds them; a value that is not an id has none. `visibility` narrows at the query: what the
   * customer reads is asked for as `PUBLIC`, and the store never hands the internal notes over for it (golden rule 2).
   */
  findByTicket(ticketId: string, options?: { readonly visibility?: MessageVisibility }): Promise<readonly Message[]>;
  /**
   * What the customer reads of the thread, in the order it was written: the PUBLIC messages, but of the agents' replies only those that were SENT (golden
   * rules 2 and 4: a reply that is scheduled, being sent, failed or cancelled never reached the customer). Asked at the query, never filtered after reading.
   */
  findCustomerVisibleByTicket(ticketId: string): Promise<readonly Message[]>;
  /**
   * Whether an AGENT wrote a PUBLIC message on the ticket, in any delivery state (a cancelled reply counts: ADR-0024). Such a ticket has been
   * answered and is not spam. Any spelling of a valid ticket id finds them; a value that is not an id has none. Nothing creates such a
   * message but `ReplyToCustomer` (golden rule 1), and the import (ADR-0078), whose public comments of an agent there, matched (`AGENT`) or not
   * (`IMPORTED`), answered the ticket in the help desk it came from.
   */
  hasPublicAgentMessage(ticketId: string): Promise<boolean>;
}
