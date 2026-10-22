import { DomainError } from '../../shared/kernel/domain-error.js';

/** The input of a quick reply the API names when it refuses it (ADR-0078 §4, §6). */
export type CannedResponseField = 'productId' | 'scope' | 'teamId' | 'agentId' | 'usage' | 'title' | 'shortcut' | 'topicIds' | 'text';

/** Why: missing, too long, not of the allowed form, a `{{ … }}` outside the closed set, or a broken one. */
export type CannedResponseFieldReason = 'REQUIRED' | 'TOO_LONG' | 'INVALID' | 'UNKNOWN_FIELD' | 'MALFORMED';

/** ADR-0078 §4, §6: a quick reply breaks a rule of its content. Names the field and a fixed reason, never the text typed (golden rule 7). */
export class InvalidCannedResponseError extends DomainError {
  readonly code = 'INVALID_CANNED_RESPONSE';
  constructor(
    readonly field: CannedResponseField,
    readonly reason: CannedResponseFieldReason,
  ) {
    super(`Invalid quick reply: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** ADR-0078 §2, §9: no such quick reply, or one the caller may not see (a 404 either way: nobody learns it exists). */
export class CannedResponseNotFoundError extends DomainError {
  readonly code = 'CANNED_RESPONSE_NOT_FOUND';
  constructor() {
    super('No such quick reply');
  }
}

/** ADR-0078 §2: the caller sees the quick reply (or could create in that scope) but may not manage it: a product reply needs its PRODUCT_ADMIN. */
export class CannedResponseNotAllowedError extends DomainError {
  readonly code = 'CANNED_RESPONSE_NOT_ALLOWED';
  constructor() {
    super('The actor cannot manage quick replies of this scope');
  }
}

/** ADR-0078 §6: another active quick reply of the same owner (the product, the team or the agent) has that title or shortcut. Never repeats it. */
export class CannedResponseNameTakenError extends DomainError {
  readonly code = 'CANNED_RESPONSE_NAME_TAKEN';
  constructor(readonly field: 'title' | 'shortcut') {
    super(`Another quick reply of the same owner has that ${field}`, { problemField: { field } });
  }
}

/** ADR-0078 §6: the owner already keeps the most quick replies of its scope (500 per product, 200 per team, 100 per agent and product). */
export class CannedResponseLimitReachedError extends DomainError {
  readonly code = 'CANNED_RESPONSE_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`The owner already keeps ${limit} quick replies`);
  }
}

/** ADR-0078 §8: a product or team quick reply is deleted only once archived. */
export class CannedResponseNotArchivedError extends DomainError {
  readonly code = 'CANNED_RESPONSE_NOT_ARCHIVED';
  constructor() {
    super('The quick reply must be archived before it is deleted');
  }
}

/** ADR-0078 §8: an archived quick reply is not offered nor edited; it is restored first. */
export class CannedResponseArchivedError extends DomainError {
  readonly code = 'CANNED_RESPONSE_ARCHIVED';
  constructor() {
    super('The quick reply is archived');
  }
}

/** ADR-0078 §5, §9: no such ticket or escalation for a composer, or one the caller does not read (a 404 either way). */
export class CannedResponseTargetNotFoundError extends DomainError {
  readonly code = 'CANNED_RESPONSE_TARGET_NOT_FOUND';
  constructor() {
    super('No such ticket or escalation for a quick reply');
  }
}

/** ADR-0078 §3: an `INTERNAL_ONLY` quick reply (or a reply of a team outside the help desk) is never inserted in a reply to the customer (golden rule 2). */
export class CannedResponseInternalOnlyError extends DomainError {
  readonly code = 'CANNED_RESPONSE_INTERNAL_ONLY';
  constructor() {
    super('The quick reply is for internal notes only');
  }
}

/** What a list or a render of quick replies names when it refuses its query (ADR-0078 §6, §9). */
export type CannedResponseQueryField = 'productId' | 'scope' | 'teamId' | 'composer';

/** ADR-0078 §5, §6: a query of quick replies that cannot be answered: a composer that does not fit its target, a missing or foreign team. Never the value. */
export class InvalidCannedResponseQueryError extends DomainError {
  readonly code = 'INVALID_CANNED_RESPONSE_QUERY';
  constructor(
    readonly field: CannedResponseQueryField,
    readonly reason: 'REQUIRED' | 'INVALID',
  ) {
    super(`Invalid quick reply query: ${field} (${reason})`, { problemField: { field, reason } });
  }
}
