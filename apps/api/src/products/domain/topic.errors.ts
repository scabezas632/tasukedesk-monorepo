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
  constructor(readonly field: 'name' | 'productId') {
    super(`Invalid topic data: ${field}`);
  }
}

/** Two active topics of a product never share a name (without regard to letter case). Raised by the repository, whose unique index is the only race-free check. */
export class TopicNameTakenError extends DomainError {
  readonly code = 'TOPIC_NAME_TAKEN';
  constructor() {
    super('Another active topic of the product already has that name');
  }
}

/** An archived topic is history: it is not renamed. */
export class TopicArchivedError extends DomainError {
  readonly code = 'TOPIC_ARCHIVED';
  constructor() {
    super('The topic is archived');
  }
}
