import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields only: never a status or team name (free text chosen by a product admin, golden rule 7).

export class InvalidWorkflowDataError extends DomainError {
  readonly code = 'INVALID_WORKFLOW_DATA';
  constructor(readonly field: 'productId' | 'basedOn' | 'transitions' | 'conditions' | 'validators') {
    super(`Invalid workflow data: ${field}`);
  }
}

/** A transition may only join statuses that exist in the product's catalog and are not archived (ADR-0002, ADR-0020). */
export class TransitionStatusNotAvailableError extends DomainError {
  readonly code = 'TRANSITION_STATUS_NOT_AVAILABLE';
  constructor() {
    super('A transition points at a status that does not exist in the product or is archived');
  }
}

/** Golden rule 6: every way into a SOLVED status carries the open-escalations validator, so no workflow can skip the rule. */
export class SolvedTransitionRequiresValidatorError extends DomainError {
  readonly code = 'SOLVED_TRANSITION_REQUIRES_VALIDATOR';
  constructor() {
    super('A transition into a SOLVED status needs the NO_OPEN_ESCALATIONS validator');
  }
}
