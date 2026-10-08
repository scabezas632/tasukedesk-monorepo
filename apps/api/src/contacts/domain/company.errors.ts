import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never a company name (free text) nor a domain a person typed (golden rule 7).

/** The registry of companies is shared by every product, so only a platform admin keeps it (like products, agents and API keys; ADR-0032); any agent that holds a role in some product may also read it (ADR-0036, ADR-0038). `ANY_PRODUCT_ROLE` is a role in ANY product (the registry has no product); do not confuse it with the `PRODUCT_MEMBER` of
 * `ProductAdministrationNotAllowedError`, which is a role in THIS product. */
export class CompanyAdministrationNotAllowedError extends DomainError {
  readonly code = 'COMPANY_ADMINISTRATION_NOT_ALLOWED';
  constructor(readonly required: 'PLATFORM_ADMIN' | 'ANY_PRODUCT_ROLE') {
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
    super(`Invalid company data: ${field}`);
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
