import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never a tag name (free text chosen by a product admin, golden rule 7).

export class TagNotFoundError extends DomainError {
  readonly code = 'TAG_NOT_FOUND';
  constructor() {
    super('The tag does not exist');
  }
}

export class InvalidTagDataError extends DomainError {
  readonly code = 'INVALID_TAG_DATA';
  constructor(readonly field: 'name' | 'color' | 'productId') {
    super(`Invalid tag data: ${field}`, { problemField: { field } });
  }
}

/**
 * ADR-0091 §1: two tags of a product never share a name, without regard to letter case or Unicode form, archived tags included. Carries the holder for the
 * application; over HTTP the panel finds it in the catalog it already read, to offer restoring an archived one instead of creating it again.
 */
export class TagNameTakenError extends DomainError {
  readonly code = 'TAG_NAME_TAKEN';
  constructor(
    readonly tagId: string,
    readonly archived: boolean,
  ) {
    super('Another tag of the product already has that name');
  }
}

/** An archived tag stays on tickets and in filters, but it is not renamed nor recolored until it is restored. */
export class TagArchivedError extends DomainError {
  readonly code = 'TAG_ARCHIVED';
  constructor() {
    super('The tag is archived');
  }
}

/** The catalog of a product is one document: it holds at most `maxTags` tags, archived ones counted. */
export class TagCatalogFullError extends DomainError {
  readonly code = 'TAG_CATALOG_FULL';
  constructor(readonly maxTags: number) {
    super(`A product has at most ${maxTags} tags`);
  }
}

/** A tag given to a company is an ACTIVE tag of the product's catalog (ADR-0091 §3): an archived one, another product's and an unknown one are not. Never names the tag. */
export class CompanyTagNotAvailableError extends DomainError {
  readonly code = 'COMPANY_TAG_NOT_AVAILABLE';
  constructor() {
    super('The tag does not exist in this product or is archived');
  }
}

/** A company keeps at most `limit` tags in a product (ADR-0091 §3, the same cap as a ticket): a set with more is refused whole. */
export class CompanyTagLimitReachedError extends DomainError {
  readonly code = 'COMPANY_TAG_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`A company keeps at most ${limit} tags in a product`);
  }
}
