import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never a company name (free text) nor a domain a person typed (golden rule 7).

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
