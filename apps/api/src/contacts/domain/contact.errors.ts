import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never an address, a display name or an external user id (golden rule 7).

export class ContactNotFoundError extends DomainError {
  readonly code = 'CONTACT_NOT_FOUND';
  constructor(contactId: string) {
    super(`Contact ${contactId} does not exist`);
  }
}

/**
 * One contact per address and one per external identity (docs/03, ADR-0023). Raised by the repository, whose unique indexes
 * are the only race-free check; `reason` says which one lost (the message never carries the address or the user id).
 */
export class ContactAlreadyExistsError extends DomainError {
  readonly code = 'CONTACT_ALREADY_EXISTS';
  constructor(readonly reason: 'EMAIL' | 'IDENTITY') {
    super(`Another contact already has that ${reason === 'EMAIL' ? 'address' : 'identity'}`);
  }
}

export class InvalidContactDataError extends DomainError {
  readonly code = 'INVALID_CONTACT_DATA';
  constructor(readonly field: 'email' | 'displayName' | 'companyId' | 'identity') {
    super(`Invalid contact data: ${field}`);
  }
}
