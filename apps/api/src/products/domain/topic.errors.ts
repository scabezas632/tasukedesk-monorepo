import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields only: never a topic name (free text chosen by a product admin, golden rule 7).

export class TopicNotFoundError extends DomainError {
  readonly code = 'TOPIC_NOT_FOUND';
  constructor() {
    super('The topic does not exist');
  }
}

export class InvalidTopicDataError extends DomainError {
  readonly code = 'INVALID_TOPIC_DATA';
  constructor(readonly field: 'name' | 'productId' | 'rule') {
    super(`Invalid topic data: ${field}`, { problemField: { field } });
  }
}

/** Two ACTIVE siblings (topics with the same parent, or two roots) never share a name (ADR-0042), without regard to letter case or Unicode form. */
export class TopicNameTakenError extends DomainError {
  readonly code = 'TOPIC_NAME_TAKEN';
  constructor() {
    super('An active sibling topic already has that name');
  }
}

/** An archived topic is history: it is not renamed nor moved. */
export class TopicArchivedError extends DomainError {
  readonly code = 'TOPIC_ARCHIVED';
  constructor() {
    super('The topic is archived');
  }
}

/** The parent a topic is added or moved under is not an active topic of the same product (unknown, another product's or archived). */
export class TopicParentNotAvailableError extends DomainError {
  readonly code = 'TOPIC_PARENT_NOT_AVAILABLE';
  constructor() {
    super('The parent topic is not an active topic of the product');
  }
}

/** ADR-0042: a topic tree has at most `MAX_TOPIC_DEPTH` levels; a topic (or a moved subtree) would go deeper. */
export class TopicDepthExceededError extends DomainError {
  readonly code = 'TOPIC_DEPTH_EXCEEDED';
  constructor(readonly maxDepth: number) {
    super(`A topic tree has at most ${maxDepth} levels`);
  }
}

/** ADR-0042: a topic cannot move under itself or under one of its own descendants. */
export class TopicMoveCycleError extends DomainError {
  readonly code = 'TOPIC_MOVE_CYCLE';
  constructor() {
    super('A topic cannot move under itself or one of its descendants');
  }
}

/** ADR-0042: a topic with active children is not archived; its children are archived or moved first. */
export class TopicHasActiveChildrenError extends DomainError {
  readonly code = 'TOPIC_HAS_ACTIVE_CHILDREN';
  constructor() {
    super('The topic has active child topics');
  }
}

/** ADR-0115 §2: a topic with children, archived ones included, is not deleted; they are deleted or moved first (no cascade over a subtree). */
export class TopicHasChildrenError extends DomainError {
  readonly code = 'TOPIC_HAS_CHILDREN';
  constructor() {
    super('The topic has child topics');
  }
}

/** ADR-0115 §1-2: a topic some ticket has, in any state, is not deleted; it is archived instead. */
export class TopicHasTicketsError extends DomainError {
  readonly code = 'TOPIC_HAS_TICKETS';
  constructor() {
    super('Some ticket has the topic');
  }
}

/** ADR-0042: a topic is restored only under an active parent. */
export class TopicParentArchivedError extends DomainError {
  readonly code = 'TOPIC_PARENT_ARCHIVED';
  constructor() {
    super('The parent topic is archived');
  }
}

/** The customer topics (`GET /v1/me/topics`) are read by a customer, with the token of their product; an agent reads the configuration instead. 403. */
export class CustomerTopicsNotAllowedError extends DomainError {
  readonly code = 'CUSTOMER_TOPICS_NOT_ALLOWED';
  constructor() {
    super('Only a customer reads the customer topics');
  }
}
