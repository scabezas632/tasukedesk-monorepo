import { DomainError } from '../../shared/kernel/domain-error.js';

/** ADR-0170 §10: the product does not say that the caller follows the training of their company, or shows it to no company. */
export class CompanyProgressNotAllowedError extends DomainError {
  readonly code = 'COMPANY_PROGRESS_NOT_ALLOWED';
  constructor() {
    super('The actor does not see the progress of their company');
  }
}

/** Nobody of the company of the caller who has completed or passed anything (a 404 whoever it is: they never learn who belongs to another one). */
export class CompanyPersonNotFoundError extends DomainError {
  readonly code = 'COMPANY_PERSON_NOT_FOUND';
  constructor() {
    super('No such person in the progress of the company');
  }
}
