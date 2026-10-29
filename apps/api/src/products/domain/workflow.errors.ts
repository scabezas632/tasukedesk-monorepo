import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields only: never a status or team name (free text chosen by a product admin, golden rule 7).

export class InvalidWorkflowDataError extends DomainError {
  readonly code = 'INVALID_WORKFLOW_DATA';
  /**
   * `position`: a node of the canvas placed outside the bounded range or at a coordinate that is not a finite number (ADR-0093). `edgeStyle`: an arrow of the canvas given a
   * shape or an anchor outside the closed lists (ADR-0094).
   */
  constructor(readonly field: 'productId' | 'basedOn' | 'transitions' | 'conditions' | 'validators' | 'position' | 'edgeStyle') {
    super(`Invalid workflow data: ${field}`, { problemField: { field } });
  }
}

/** A transition may only join statuses that exist in the product's catalog and are not archived (ADR-0002, ADR-0020). */
export class TransitionStatusNotAvailableError extends DomainError {
  readonly code = 'TRANSITION_STATUS_NOT_AVAILABLE';
  constructor() {
    super('A transition points at a status that does not exist in the product or is archived');
  }
}

/**
 * ADR-0035: a version must reference the status that holds the REOPEN role (as the origin or the target of a transition), because a customer
 * message puts a SOLVED ticket there and the version it runs on has to know that status for the ticket to keep moving.
 */
export class ReopenStatusNotReferencedError extends DomainError {
  readonly code = 'REOPEN_STATUS_NOT_REFERENCED';
  constructor() {
    super('A workflow version must reference the status that holds the REOPEN role');
  }
}

/** Golden rule 6: every way into a SOLVED status carries the open-escalations validator, so no workflow can skip the rule. */
export class SolvedTransitionRequiresValidatorError extends DomainError {
  readonly code = 'SOLVED_TRANSITION_REQUIRES_VALIDATOR';
  constructor() {
    super('A transition into a SOLVED status needs the NO_OPEN_ESCALATIONS validator');
  }
}

/** A version number that was never published for the product (or is not a number). The message names nothing of what was asked. */
export class WorkflowVersionNotFoundError extends DomainError {
  readonly code = 'WORKFLOW_VERSION_NOT_FOUND';
  constructor() {
    super('The workflow version does not exist in this product');
  }
}
