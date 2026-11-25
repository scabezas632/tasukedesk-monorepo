import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields, ids and fixed reasons only: never a label, a help text, an option or a value (golden rule 7, ADR-0120 §6).

export class OrganizationCustomFieldNotFoundError extends DomainError {
  readonly code = 'ORGANIZATION_CUSTOM_FIELD_NOT_FOUND';
  constructor() {
    super('The custom field does not exist in this organization');
  }
}

/** ADR-0120 §1: a key is unique in the organization among active AND archived fields, without regard to letter case. */
export class OrganizationCustomFieldKeyTakenError extends DomainError {
  readonly code = 'ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN';
  constructor() {
    super('Another custom field of the organization already has that key', { problemField: { field: 'key' } });
  }
}

/** ADR-0120 §4: an organization has at most `MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS` active fields (a platform constant); archived ones do not count. */
export class OrganizationCustomFieldLimitReachedError extends DomainError {
  readonly code = 'ORGANIZATION_CUSTOM_FIELD_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`An organization has at most ${limit} active custom fields`, { problemMembers: { limit } });
  }
}

/** An archived organization field is history: it is not changed (restore it first) nor adopted by a product (§2). */
export class OrganizationCustomFieldArchivedError extends DomainError {
  readonly code = 'ORGANIZATION_CUSTOM_FIELD_ARCHIVED';
  constructor() {
    super('The custom field of the organization is archived');
  }
}

/**
 * ADR-0120 §7: archiving an organization field (or removing an option) is refused while, in some product that adopted it, it controls an active field. The problem
 * names those products by id (`productsBlockedByOrganizationChange`), never a field's label.
 */
export class OrganizationCustomFieldInUseError extends DomainError {
  readonly code = 'ORGANIZATION_CUSTOM_FIELD_IN_USE';
  constructor(readonly productIds: readonly string[]) {
    super('The custom field of the organization controls an active field in some product', { problemMembers: { productIds: [...productIds] } });
  }
}
