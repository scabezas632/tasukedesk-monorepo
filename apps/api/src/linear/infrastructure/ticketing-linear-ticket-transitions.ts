import type { AddInternalNote, AddInternalNoteError } from '../../ticketing/application/add-internal-note.js';
import type { TransitionTicket, TransitionTicketError } from '../../ticketing/application/transition-ticket.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import {
  InvalidTicketDataError,
  InvalidTransitionError,
  NoteNotAllowedError,
  TicketAlreadyExistsError,
  TicketHasOpenDependenciesError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TransitionNotAllowedError,
  TransitionValidationFailedError,
} from '../../ticketing/domain/ticketing.errors.js';
import type { LinearRefusalNote, LinearTicketTransition, LinearTicketTransitions, LinearTransitionRefusal } from '../application/ports/linear-ticket-transitions.js';

/** A failure a retry may change: the ticket changed meanwhile, or its save raced another write on one of its unique keys. */
const RETRYABLE = [ConcurrencyError, TicketAlreadyExistsError] as const;
/** The refusals of the flow and of who moves, which a retry cannot change (golden rule 6 has its own code). */
const TRANSITION_REFUSALS = [TicketNotFoundError, TransitionNotAllowedError, InvalidTransitionError, TicketNotModifiableError, TicketHasOpenDependenciesError, InvalidTicketDataError] as const;
const NOTE_REFUSALS = [TicketNotFoundError, NoteNotAllowedError, TicketNotModifiableError] as const;

/**
 * Implements `LinearTicketTransitions` (ADR-0124 §6, ADR-0125 §2) over the ticketing use cases themselves: `TransitionTicket` decides who moves and by which
 * edge (golden rules 5, 6, 9) and never confirms open dependencies, so a resolving move is refused while one is open; `AddInternalNote` takes the
 * integration's fixed note once per id. Each joins the caller's unit of work. A note the ticketing context finds invalid is a bug of this integration, never
 * a refusal: it is thrown, so the task retries and then gives up, logged.
 */
export class TicketingLinearTicketTransitions implements LinearTicketTransitions {
  constructor(private readonly useCases: { readonly transitionTicket: Pick<TransitionTicket, 'execute'>; readonly addInternalNote: Pick<AddInternalNote, 'execute'> }) {}

  async transition(command: LinearTicketTransition): Promise<Result<void, LinearTransitionRefusal>> {
    const moved = await this.useCases.transitionTicket.execute({ actor: command.actor, ticketId: command.ticketId, toStatusId: command.toStatusId, correlationId: command.correlationId });
    return moved.isOk() ? Ok(undefined) : Err(transitionRefusalOf(moved.unwrapErr()));
  }

  async addRefusalNote(note: LinearRefusalNote): Promise<Result<void, 'NOT_ALLOWED' | 'CONFLICT'>> {
    const added = await this.useCases.addInternalNote.execute({ actor: note.actor, ticketId: note.ticketId, body: note.body, bodyFormat: 'PLAIN', noteId: note.noteId, correlationId: note.correlationId });
    if (added.isOk()) return Ok(undefined);
    const error: AddInternalNoteError = added.unwrapErr();
    if (RETRYABLE.some((kind) => error instanceof kind)) return Err('CONFLICT');
    if (NOTE_REFUSALS.some((kind) => error instanceof kind)) return Err('NOT_ALLOWED');
    throw new Error(`The ticketing context refused the note of a refused Linear change: ${error.code}`); // a code, never the body
  }
}

function transitionRefusalOf(error: TransitionTicketError): LinearTransitionRefusal {
  if (error instanceof TransitionValidationFailedError) return error.validator === 'NO_OPEN_ESCALATIONS' ? 'OPEN_ESCALATIONS' : 'NOT_ALLOWED';
  if (RETRYABLE.some((kind) => error instanceof kind)) return 'CONFLICT';
  if (TRANSITION_REFUSALS.some((kind) => error instanceof kind)) return 'NOT_ALLOWED';
  throw new Error(`The ticketing context answered a Linear status change with an unknown refusal: ${(error as { readonly code: string }).code}`);
}
