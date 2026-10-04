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

/** Docs/03: the domain of a free mailbox provider (gmail.com, hotmail.com, ...) identifies nobody, so no company can own it. */
export class FreeEmailDomainNotAllowedError extends DomainError {
  readonly code = 'FREE_EMAIL_DOMAIN_NOT_ALLOWED';
  constructor() {
    super('The domain belongs to a free e-mail provider and cannot identify a company');
  }
}
