import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields, ids and fixed reasons only: never a label, a help text, an option or a value (golden rules 7, ADR-0118 §12).

export class CustomFieldNotFoundError extends DomainError {
  readonly code = 'CUSTOM_FIELD_NOT_FOUND';
  constructor() {
    super('The custom field does not exist in this product');
  }
}

/** The input of a definition that the catalog refuses, named as the API calls it (`label`, `options`, `condition.values`). */
export type CustomFieldDataField =
  | 'productId'
  | 'tenantId'
  | 'key'
  | 'label'
  | 'help'
  | 'type'
  | 'fill'
  | 'source'
  | 'trust'
  | 'options'
  | 'maxFiles'
  | 'accepts'
  | 'defaultRule'
  | 'visibleToCustomer'
  | 'condition'
  | 'condition.values'
  | 'condition.raiseTo'
  | 'fieldIds'
  | 'productIds';

export class InvalidCustomFieldDataError extends DomainError {
  readonly code = 'INVALID_CUSTOM_FIELD_DATA';
  constructor(readonly field: CustomFieldDataField) {
    super(`Invalid custom field data: ${field}`, { problemField: { field } });
  }
}

/** ADR-0118 §2: a key is unique in the product among active AND archived fields (a ticket keeps the key it was saved with), without regard to letter case. */
export class CustomFieldKeyTakenError extends DomainError {
  readonly code = 'CUSTOM_FIELD_KEY_TAKEN';
  constructor() {
    super('Another custom field of the product already has that key', { problemField: { field: 'key' } });
  }
}

/** ADR-0118 §2: a product has at most `MAX_ACTIVE_CUSTOM_FIELDS` active fields (a platform constant); archived ones do not count. */
export class CustomFieldLimitReachedError extends DomainError {
  readonly code = 'CUSTOM_FIELD_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`A product has at most ${limit} active custom fields`, { problemMembers: { limit } });
  }
}

/** An archived field is history: it is not changed (restore it first). */
export class CustomFieldArchivedError extends DomainError {
  readonly code = 'CUSTOM_FIELD_ARCHIVED';
  constructor() {
    super('The custom field is archived');
  }
}

/**
 * Why a condition cannot hold (ADR-0118 §5): it names itself (`SELF`), its controller is not an active MANUAL or SUGGESTED field of the product (`CONTROLLER_NOT_AVAILABLE`),
 * is not a STATIC SELECT or a CHECKBOX (`CONTROLLER_TYPE`), a value is not one the controller can take (`VALUE_UNKNOWN`), the chain is deeper than two levels (`DEPTH`)
 * or closes on itself (`CYCLE`).
 */
export type CustomFieldConditionProblem = 'SELF' | 'CONTROLLER_NOT_AVAILABLE' | 'CONTROLLER_TYPE' | 'VALUE_UNKNOWN' | 'DEPTH' | 'CYCLE';

/** The condition of the field being added, changed or restored cannot hold. */
export class CustomFieldConditionInvalidError extends DomainError {
  readonly code = 'CUSTOM_FIELD_CONDITION_INVALID';
  constructor(readonly reason: CustomFieldConditionProblem) {
    super(`The condition of the custom field is invalid: ${reason}`, { problemField: { field: 'condition', reason } });
  }
}

/**
 * The change would break the condition of ANOTHER active field: archiving its controller, removing an option it uses, or making its chain deeper than two
 * levels. Refused rather than silently dropping that condition; the problem names the dependent field by id so the panel can point at it.
 */
export class CustomFieldControlsOthersError extends DomainError {
  readonly code = 'CUSTOM_FIELD_CONTROLS_OTHERS';
  constructor(
    readonly dependentFieldId: string,
    readonly problem: CustomFieldConditionProblem,
  ) {
    super(`The change breaks the condition of another custom field: ${problem}`, { problemMembers: { dependentFieldId } });
  }
}

/**
 * ADR-0120 §3: the label, the help and the static options of a field adopted from the organization are the organization's, edited there for every product at once;
 * the product changes only its own part. An adopted field also comes back only by adopting it again (the organization may have archived it meanwhile, §7).
 */
export class CustomFieldSharedWithOrganizationError extends DomainError {
  readonly code = 'CUSTOM_FIELD_SHARED_WITH_ORGANIZATION';
  constructor() {
    super('The shared part of a custom field adopted from the organization is changed in the organization');
  }
}

/**
 * ADR-0120 §5 «Unificar»: while the background task rewrites a field of the product into an organization field, that field is read only (its definition, its
 * archive, its topic rules), and so is the organization field it goes into. 409.
 */
export class CustomFieldUnifyingError extends DomainError {
  readonly code = 'CUSTOM_FIELD_UNIFYING';
  constructor() {
    super('The custom field is being unified with a field of the organization');
  }
}

/**
 * Why a field of the product cannot be unified with an organization field (ADR-0120 §5): another key (`KEY`), type, fill, source or trust (`TYPE`, `FILL`,
 * `SOURCE`, `TRUST`), an option of the field that the organization field lacks (`OPTIONS`), or a ticket holding a value the organization field lacks (`VALUES`).
 */
export type CustomFieldUnificationProblem = 'KEY' | 'TYPE' | 'FILL' | 'SOURCE' | 'TRUST' | 'OPTIONS' | 'VALUES';
export const CUSTOM_FIELD_UNIFICATION_PROBLEMS: readonly CustomFieldUnificationProblem[] = ['KEY', 'TYPE', 'FILL', 'SOURCE', 'TRUST', 'OPTIONS', 'VALUES'];

/** ADR-0120 §5: the field of the product and the organization field do not meet the requirements of a unification. 409, naming the first that fails. */
export class CustomFieldUnificationIneligibleError extends DomainError {
  readonly code = 'CUSTOM_FIELD_UNIFICATION_INELIGIBLE';
  constructor(readonly reason: CustomFieldUnificationProblem) {
    super(`The custom field cannot be unified with the organization field: ${reason}`, { problemField: { field: 'localFieldId', reason } });
  }
}

/** A unification the organization never asked for, or one of another organization field (ADR-0120 §5). 404. */
export class CustomFieldUnificationNotFoundError extends DomainError {
  readonly code = 'CUSTOM_FIELD_UNIFICATION_NOT_FOUND';
  constructor() {
    super('The unification does not exist');
  }
}

/** `GET /v1/me/form` is read by a customer, with the token of their product; an agent reads the catalog instead. 403. */
export class CustomerFormNotAllowedError extends DomainError {
  readonly code = 'CUSTOMER_FORM_NOT_ALLOWED';
  constructor() {
    super('Only a customer reads the customer form');
  }
}

/**
 * ADR-0118 §10 over ADR-0116 §9: a group's widget has no product of its own, so it reads the form of the product of the alias the customer chose
 * (`GET /v1/me/form?aliasId=`). Without an alias there is no form to answer. 422.
 */
export class CustomerFormRequiresAliasError extends DomainError {
  readonly code = 'CUSTOMER_FORM_REQUIRES_ALIAS';
  constructor() {
    super("The form of a group's widget is read for the alias the customer chose");
  }
}

/**
 * ADR-0116 §9-§10, as opening a ticket answers it (`ALIAS_NOT_AVAILABLE`): the alias whose form is asked is one the customer's group offers now. Another group's, an
 * unknown or removed one, one not offered (its product inactive, its topic archived), and any alias sent through a product's widget. 422; the detail never names it.
 */
export class CustomerFormAliasNotAvailableError extends DomainError {
  readonly code = 'ALIAS_NOT_AVAILABLE';
  constructor() {
    super('The alias is not offered by this widget');
  }
}
