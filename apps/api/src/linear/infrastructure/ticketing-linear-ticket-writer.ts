import type { AddInternalNote, AddInternalNoteError } from '../../ticketing/application/add-internal-note.js';
import type { ReplyToCustomer, ReplyToCustomerError } from '../../ticketing/application/reply-to-customer.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { MailboxReadOnlyError, NoteNotAllowedError, ReplyMarkNotApplicableError, ReplyNotAllowedError, ReplySettingsUnavailableError, TicketAlreadyExistsError, TicketNotFoundError, TicketNotModifiableError } from '../../ticketing/domain/ticketing.errors.js';
import type { LinearTicketWrite, LinearTicketWriter, LinearWriteRefusal } from '../application/ports/linear-ticket-writer.js';

type Written = Result<{ readonly messageId: string }, LinearWriteRefusal>;

/** A refusal a retry cannot change: the use case's policy said no (golden rules 1 and 9), or the ticket does not take that message (closed, discarded, triage). */
const NOTE_REFUSALS = [TicketNotFoundError, NoteNotAllowedError, TicketNotModifiableError] as const;
const REPLY_REFUSALS = [TicketNotFoundError, ReplyNotAllowedError, TicketNotModifiableError, MailboxReadOnlyError, ReplyMarkNotApplicableError] as const;
/**
 * A failure a retry may change, so the task tries again: the ticket changed meanwhile (`ConcurrencyError`; `TicketAlreadyExistsError` is what the ticket's
 * save answers when a write of the same ticket raced on one of its unique keys), or the product's reply settings could not be read right then
 * (`ReplySettingsUnavailableError`: a public reply refused for it would become a note the customer never gets).
 */
const RETRYABLE = [ConcurrencyError, TicketAlreadyExistsError, ReplySettingsUnavailableError] as const;

/**
 * Implements `LinearTicketWriter` (ADR-0124 §3) over the ticketing use cases themselves: `AddInternalNote` and `ReplyToCustomer` decide who may write (golden
 * rule 1: only `ReplyToCustomer` reaches the customer, with its undo window, golden rule 4), and each joins the caller's unit of work. The body is the
 * panel's MARKDOWN (ADR-0087), with no files. An error that means the body Tasuke composed is not one (invalid data or markdown, files) is a bug of this
 * integration, never a refusal: it is thrown, so the task retries and then gives up, logged.
 */
export class TicketingLinearTicketWriter implements LinearTicketWriter {
  constructor(private readonly useCases: { readonly addInternalNote: Pick<AddInternalNote, 'execute'>; readonly replyToCustomer: Pick<ReplyToCustomer, 'execute'> }) {}

  async addInternalNote(write: LinearTicketWrite): Promise<Written> {
    const added = await this.useCases.addInternalNote.execute({ actor: write.actor, ticketId: write.ticketId, body: write.body, bodyFormat: 'MARKDOWN', ...correlated(write) });
    if (added.isOk()) return Ok({ messageId: added.unwrap().messageId });
    return refusalOf(added.unwrapErr(), NOTE_REFUSALS);
  }

  async replyToCustomer(write: LinearTicketWrite): Promise<Written> {
    const replied = await this.useCases.replyToCustomer.execute({ actor: write.actor, ticketId: write.ticketId, body: write.body, bodyFormat: 'MARKDOWN', ...correlated(write) });
    if (replied.isOk()) return Ok({ messageId: replied.unwrap().messageId });
    return refusalOf(replied.unwrapErr(), REPLY_REFUSALS);
  }
}

const correlated = (write: LinearTicketWrite): { readonly correlationId?: string } => (write.correlationId === undefined ? {} : { correlationId: write.correlationId });

function refusalOf(error: AddInternalNoteError | ReplyToCustomerError, refusals: ReadonlyArray<abstract new (...args: never[]) => unknown>): Written {
  if (RETRYABLE.some((kind) => error instanceof kind)) return Err('CONFLICT');
  if (refusals.some((kind) => error instanceof kind)) return Err('NOT_ALLOWED');
  throw new Error(`The ticketing context refused a message composed from a Linear comment: ${error.code}`); // a code, never the body
}
