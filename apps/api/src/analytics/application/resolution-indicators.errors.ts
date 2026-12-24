import { DomainError } from '../../shared/kernel/domain-error.js';

/**
 * ADR-0165 §2: a tag asked for is not a tag of the product. Zero would read as "nothing was resolved", so the query is refused. The name is never repeated
 * (golden rule 7): it is free text of a product.
 */
export class ResolutionTagNotFoundError extends DomainError {
  readonly code = 'RESOLUTION_TAG_NOT_FOUND';
  constructor() {
    super('A tag of the query is not a tag of the product', { problemField: { field: 'tag' } });
  }
}
