import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never an address, a display name or an external user id (golden rule 7).

export class ContactNotFoundError extends DomainError {
  readonly code = 'CONTACT_NOT_FOUND';
  constructor(contactId: string) {
    super(`Contact ${contactId} does not exist`);
  }
}

export class InvalidContactDataError extends DomainError {
  readonly code = 'INVALID_CONTACT_DATA';
  constructor(readonly field: 'email' | 'displayName' | 'companyId' | 'identity') {
    super(`Invalid contact data: ${field}`);
  }
}
