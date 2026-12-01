import { ValidationFailedError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { DeliveryStatus } from '../domain/message.js';
import type { Message } from '../domain/message.js';
import { MessageVisibility } from '../domain/ticket-vocabulary.js';

/** ADR-0095 §4, ADR-0125 §1: how many internal notes of the origin a move or an internal request carries at most. */
export const MAX_COPIED_NOTES = 50;

/**
 * The notes a command chose, on their own: at most 50 ids, each named once in any letter case (canonical text). Nothing is echoed: a refusal names the field only
 * (`VALIDATION_FAILED`, as the HTTP schema answers the same limits).
 * Whether each one is an agent's note of the origin is `contextToCopy`'s, which reads the thread.
 */
export function checkNoteIds(raw: readonly string[] | undefined): Result<ReadonlySet<string>, ValidationFailedError> {
  const given = raw ?? [];
  if (given.length > MAX_COPIED_NOTES) return Err(new ValidationFailedError('noteIds'));
  const noteIds = given.map(canonicalUuid);
  if (noteIds.some((id) => id === undefined)) return Err(new ValidationFailedError('noteIds'));
  return Ok(new Set(noteIds as string[]));
}

/**
 * ADR-0095 §4, ADR-0125 §1: what of the origin's `thread` a new ticket takes, in the thread's order: the conversation the customer saw (PUBLIC messages that are
 * not replies, and the replies that were SENT; never one SCHEDULED, SENDING, FAILED or CANCELLED) plus the chosen `noteIds`, each an INTERNAL note an agent wrote
 * (not a rule's, ADR-0085). Any other id is refused without saying which one (`VALIDATION_FAILED`, field `noteIds`).
 */
export function contextToCopy(thread: readonly Message[], noteIds: ReadonlySet<string>): Result<Message[], ValidationFailedError> {
  const chosen = thread.filter((message) => noteIds.has(message.id));
  if (chosen.length !== noteIds.size || !chosen.every(isAgentNote)) return Err(new ValidationFailedError('noteIds')); // never says which one
  return Ok(thread.filter((message) => seenByCustomer(message) || noteIds.has(message.id)));
}

/** What the customer saw of the thread (golden rules 2 and 4): the PUBLIC messages that are not replies, and the replies that left. */
const seenByCustomer = (message: Message): boolean => message.visibility === MessageVisibility.PUBLIC && (message.deliveryStatus === undefined || message.deliveryStatus === DeliveryStatus.SENT);

/** A note the agent may carry: INTERNAL and written by an agent (not a rule's, ADR-0085). */
const isAgentNote = (message: Message): boolean => message.visibility === MessageVisibility.INTERNAL && message.toSnapshot().author.type === 'AGENT';
