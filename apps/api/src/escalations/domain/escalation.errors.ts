import { DomainError } from '../../shared/kernel/domain-error.js';

/** The fields of an escalation and of its commands that can be invalid. Named, never their value: they are text people wrote (golden rule 7). */
export type EscalationField = 'productId' | 'ticketIds' | 'ownerTeamId' | 'teamId' | 'level' | 'reason' | 'summary' | 'question' | 'answer' | 'note' | 'resolution' | 'actor' | 'agentId';

/** A value of an escalation or of a command on it is not one the model accepts. */
export class InvalidEscalationDataError extends DomainError {
  readonly code = 'INVALID_ESCALATION_DATA';
  constructor(readonly field: EscalationField) {
    super(`Invalid escalation data: ${field}`, { problemField: { field } });
  }
}

/** The escalation does not exist, or the actor may not see it: both read the same (ADR-0055 §1), so nobody learns which escalations exist. */
export class EscalationNotFoundError extends DomainError {
  readonly code = 'ESCALATION_NOT_FOUND';
  constructor() {
    super('The escalation does not exist');
  }
}

/**
 * The ticket to escalate does not exist, or the actor may not see it. The same code as ticketing's "not found" on purpose: for a client it is the same
 * answer, whichever context gave it.
 */
export class EscalatedTicketNotFoundError extends DomainError {
  readonly code = 'TICKET_NOT_FOUND';
  constructor() {
    super('The ticket does not exist');
  }
}

/**
 * The actor sees the escalation (or the ticket) and may not do this with it (ADR-0055 §1): the help desk escalates and answers information requests, the
 * target team takes, asks, redirects and returns, and only the taker or a SUPERVISOR of the target team resolves.
 */
export class EscalationActionNotAllowedError extends DomainError {
  readonly code = 'ESCALATION_ACTION_NOT_ALLOWED';
  constructor() {
    super('The actor may not do this with the escalation');
  }
}

/**
 * ADR-0071 §1: only an active member of the team of the current leg, with a role in the product, holds an escalation. Another team's agent, one of the help
 * desk, an inactive one or a value that is not an agent's id is refused, by the field and never its value.
 */
export class AssigneeNotInTeamError extends DomainError {
  readonly code = 'ASSIGNEE_NOT_IN_TEAM';
  constructor() {
    super('The agent is not an active member of the team the escalation is at', { problemField: { field: 'agentId' } });
  }
}

/** The state machine of an escalation does not allow this action in the state it is in (docs/03). Names the state, a closed set. */
export class EscalationTransitionNotAllowedError extends DomainError {
  readonly code = 'INVALID_ESCALATION_TRANSITION';
  constructor(readonly state: string) {
    super(`The escalation cannot do this while ${state}`);
  }
}

/** ADR-0055 §3: an escalation is redirected twice at most; then it can only be resolved or returned. */
export class RedirectLimitReachedError extends DomainError {
  readonly code = 'REDIRECT_LIMIT_REACHED';
  constructor() {
    super('The escalation was already redirected as many times as allowed');
  }
}

/** Why a team cannot be the target of an escalation or of a redirect (ADR-0004, ADR-0055 §3): a closed set. */
export type EscalationTargetProblem = 'NOT_FOUND' | 'OTHER_PRODUCT' | 'HELP_DESK_LEVEL' | 'SAME_TEAM';

/** The team asked for is not one an escalation can go to: unknown, of another product, of level 1 (the help desk), or the one it is already at. */
export class InvalidEscalationTargetError extends DomainError {
  readonly code = 'INVALID_ESCALATION_TARGET';
  constructor(readonly reason: EscalationTargetProblem) {
    super(`The team cannot receive the escalation: ${reason}`);
  }
}

/** ADR-0191 §5: the data of the person of its ticket are frozen: nobody acts on the escalation until they are not. */
export class EscalationFrozenError extends DomainError {
  readonly code = 'ESCALATION_FROZEN';
  constructor() {
    super('The data of the customer of this escalation are frozen');
  }
}

/** Why a ticket takes no escalation now (ADR-0055 §8, golden rule 6; `FROZEN`: ADR-0191 §5): a closed set. */
export type TicketNotEscalatableReason = 'FROZEN' | 'PENDING_TRIAGE' | 'DISCARDED' | 'SOLVED' | 'CLOSED';

/**
 * A ticket in triage (no product nor owner team) or discarded takes no escalation (ADR-0055 §8), and neither does a SOLVED or CLOSED one: an open escalation
 * on a SOLVED ticket breaks golden rule 6, so the help desk reopens it first; a CLOSED ticket is immutable.
 */
export class TicketNotEscalatableError extends DomainError {
  readonly code = 'TICKET_NOT_ESCALATABLE';
  constructor(readonly reason: TicketNotEscalatableReason) {
    super(`The ticket cannot be escalated: ${reason}`);
  }
}

/** Why a ticket cannot be linked to an escalation (ADR-0066 §2): of another product, or one that takes no escalation (`TicketNotEscalatableReason`). */
export type TicketNotLinkableReason = 'OTHER_PRODUCT' | TicketNotEscalatableReason;

/**
 * ADR-0066 §2: the ticket cannot be linked to the escalation: it belongs to another product (or help desk), or it takes no escalation now (in triage,
 * discarded, SOLVED or CLOSED). Names the field and the reason, never a value.
 */
export class TicketNotLinkableError extends DomainError {
  readonly code = 'TICKET_NOT_LINKABLE';
  constructor(readonly reason: TicketNotLinkableReason) {
    super(`The ticket cannot be linked to the escalation: ${reason}`, { problemField: { field: 'ticketId', reason } });
  }
}

/** ADR-0066 §5: the origin ticket of an escalation is never unlinked, so the escalation always has the ticket its reason and summary were written for. */
export class TicketNotUnlinkableError extends DomainError {
  readonly code = 'TICKET_NOT_UNLINKABLE';
  constructor(readonly reason: 'ORIGIN') {
    super(`The ticket cannot be unlinked from the escalation: ${reason}`, { problemField: { field: 'ticketId', reason } });
  }
}

/** An escalation keeps a bounded number of notes, information requests and linked tickets in its document (ADR-0066 §2: 50 tickets). */
export class EscalationLimitReachedError extends DomainError {
  readonly code = 'ESCALATION_LIMIT_REACHED';
  constructor(readonly what: 'notes' | 'informationRequests' | 'tickets') {
    super(`The escalation has as many ${what} as it can keep`);
  }
}

/** The actor may not read the queue of that team: only its members and the SUPERVISORs of its product do (ADR-0017). */
export class EscalationQueueNotAllowedError extends DomainError {
  readonly code = 'ESCALATION_QUEUE_NOT_ALLOWED';
  constructor() {
    super('The actor may not read the escalations of this team');
  }
}
