import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never a company name (free text) nor a domain a person typed (golden rule 7).

/**
 * The registry of companies is shared by every product (ADR-0032, ADR-0036, ADR-0038), so `required` names a mark or a role in ANY product, never in one:
 * `TENANT_ADMIN`, the mark of the organization's administrator, keeps it (like products, agents and API keys); `ANY_PRODUCT_ROLE`, a role in some product, reads
 * it. Do not confuse `ANY_PRODUCT_ROLE` with the `PRODUCT_MEMBER` of `ProductAdministrationNotAllowedError`, which is a role in THIS product.
 */
export class CompanyAdministrationNotAllowedError extends DomainError {
  readonly code = 'COMPANY_ADMINISTRATION_NOT_ALLOWED';
  constructor(readonly required: 'TENANT_ADMIN' | 'ANY_PRODUCT_ROLE') {
    super(`This action requires ${required}`);
  }
}

export class CompanyNotFoundError extends DomainError {
  readonly code = 'COMPANY_NOT_FOUND';
  constructor(companyId: string) {
    super(`Company ${companyId} does not exist`);
  }
}

export class InvalidCompanyDataError extends DomainError {
  readonly code = 'INVALID_COMPANY_DATA';
  constructor(readonly field: 'name' | 'domain') {
    super(`Invalid company data: ${field}`, { problemField: { field } });
  }
}

/** Two companies never share a name (compared without regard to case, blanks or accent form). Raised by the repository, whose unique index is the only race-free check. */
export class CompanyNameTakenError extends DomainError {
  readonly code = 'COMPANY_NAME_TAKEN';
  constructor() {
    super('Another company already has that name');
  }
}

/** An e-mail domain identifies ONE company (docs/03, step 3). Raised by the repository, whose unique index is the only race-free check. */
export class CompanyDomainTakenError extends DomainError {
  readonly code = 'COMPANY_DOMAIN_TAKEN';
  constructor() {
    super('Another company already owns that domain');
  }
}

/** Docs/03: the domain of a free mailbox provider (gmail.com, hotmail.com, ...) identifies nobody, so no company can own it. */
export class FreeEmailDomainNotAllowedError extends DomainError {
  readonly code = 'FREE_EMAIL_DOMAIN_NOT_ALLOWED';
  constructor() {
    super('The domain belongs to a free e-mail provider and cannot identify a company');
  }
}

/** ADR-0092 §3: no suggestion of a company for that domain (or what was given is not a domain). The domain is never repeated: it may be a person's own. */
export class CompanySuggestionNotFoundError extends DomainError {
  readonly code = 'COMPANY_SUGGESTION_NOT_FOUND';
  constructor() {
    super('There is no company suggestion for that domain');
  }
}
