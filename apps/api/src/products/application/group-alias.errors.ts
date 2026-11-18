import { DomainError } from '../../shared/kernel/domain-error.js';

/**
 * ADR-0116 §6: an alias points to an ACTIVE level-1 topic of its product. The group cannot see the topic tree, so the use case decides: a topic that is not of that
 * product, is archived, or sits below level 1. Names nothing of the caller's input.
 */
export class AliasTopicNotAvailableError extends DomainError {
  readonly code = 'ALIAS_TOPIC_NOT_AVAILABLE';
  constructor() {
    super('The topic of the alias is not an active level-1 topic of its product');
  }
}
