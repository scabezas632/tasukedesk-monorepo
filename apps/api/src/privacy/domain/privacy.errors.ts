import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and closed reasons only: never who asked, nor what for (golden rule 7).

/** ADR-0191 §2: only the «Responsable de privacidad» attends these requests. */
export class PersonalDataNotAllowedError extends DomainError {
  readonly code = 'PERSONAL_DATA_NOT_ALLOWED';
  constructor() {
    super('The actor cannot attend the requests about personal data');
  }
}

export type PersonalDataRequestField = 'name' | 'email' | 'askedOn' | 'ticketNumber' | 'contactId' | 'contactIds' | 'copyAddresses' | 'ticketId' | 'textId' | 'number' | 'destination' | 'extract' | 'personTold';

/** What of a request cannot be: names the field, never the value. */
export class InvalidPersonalDataRequestError extends DomainError {
  readonly code = 'INVALID_PERSONAL_DATA_REQUEST';
  constructor(readonly field: PersonalDataRequestField) {
    super(`Invalid personal data request: ${field}`, { problemField: { field } });
  }
}

export class PersonalDataRequestNotFoundError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_FOUND';
  constructor() {
    super('The personal data request does not exist');
  }
}

/** It was answered or rejected: a new request takes its place. */
export class PersonalDataRequestClosedError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_CLOSED';
  constructor() {
    super('The personal data request is closed');
  }
}

/** ADR-0191 §1: a deadline is extended once, while it runs, and never the one of a freeze. */
export class PersonalDataRequestNotExtendableError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_EXTENDABLE';
  constructor(readonly reason: 'ALREADY_EXTENDED' | 'EXPIRED' | 'FREEZE') {
    super(`The deadline cannot be extended: ${reason}`);
  }
}

/** Nothing is answered to somebody who may be another person. */
export class PersonalDataIdentityNotCheckedError extends DomainError {
  readonly code = 'PERSONAL_DATA_IDENTITY_NOT_CHECKED';
  constructor() {
    super('The identity of the person is not checked yet');
  }
}

/** ADR-0191 §4: an erasure ends when it is carried out and checked, not when somebody says so. */
export class PersonalDataErasureNotDoneError extends DomainError {
  readonly code = 'PERSONAL_DATA_ERASURE_NOT_DONE';
  constructor() {
    super('The erasure was not carried out');
  }
}

/** ADR-0191 §4: only an erasure says who the person is and what is left out of it. */
export class PersonalDataRequestNotErasureError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_ERASURE';
  constructor() {
    super('The personal data request is not an erasure');
  }
}

/** Nobody can be erased while nobody is marked as the person. */
export class PersonalDataPersonNotMarkedError extends DomainError {
  readonly code = 'PERSONAL_DATA_PERSON_NOT_MARKED';
  constructor() {
    super('Nobody is marked as the person of the request');
  }
}

/** ADR-0191 §4: one of the tickets is open. It has to be solved or closed first. */
export class PersonalDataErasureBlockedError extends DomainError {
  readonly code = 'PERSONAL_DATA_ERASURE_BLOCKED';
  constructor() {
    super('A ticket of the person is still open');
  }
}

/** What was confirmed is what is erased: to change it, the confirmation is cancelled first. */
export class PersonalDataErasureConfirmedError extends DomainError {
  readonly code = 'PERSONAL_DATA_ERASURE_CONFIRMED';
  constructor() {
    super('The erasure is confirmed: cancel it first');
  }
}

/** There is no way back from here. */
export class PersonalDataErasureStartedError extends DomainError {
  readonly code = 'PERSONAL_DATA_ERASURE_STARTED';
  constructor() {
    super('The erasure already started');
  }
}

/** ADR-0191 §7: something of the person is still copied outside Tasuke Desk, and nobody said that they erased it there. */
export class PersonalDataExternalCopiesPendingError extends DomainError {
  readonly code = 'PERSONAL_DATA_EXTERNAL_COPIES_PENDING';
  constructor() {
    super('Some copies outside Tasuke Desk are still there');
  }
}

/** Only an erasure whose time came and that did not finish is tried again. */
export class PersonalDataErasureNotStoppedError extends DomainError {
  readonly code = 'PERSONAL_DATA_ERASURE_NOT_STOPPED';
  constructor() {
    super('The erasure did not stop');
  }
}

/** ADR-0191 §3: only who asks to see their data, or to take them away, is given a file. */
export class PersonalDataRequestNotDisclosureError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_DISCLOSURE';
  constructor() {
    super('The personal data request does not ask for the data');
  }
}

/** There is no file to give: nobody asked for it, it is being prepared, it could not be, or its seven days are over. */
export class PersonalDataFileNotReadyError extends DomainError {
  readonly code = 'PERSONAL_DATA_FILE_NOT_READY';
  constructor() {
    super('There is no file to download');
  }
}

/** ADR-0191 §5: only who asks to freeze their data has which tickets go on. */
export class PersonalDataRequestNotFreezeError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_FREEZE';
  constructor() {
    super('The personal data request does not ask to freeze the data');
  }
}

/** The data are frozen already: the request does not change who it is of, nor is it rejected. To unfreeze them is done from the list of who is frozen. */
export class PersonalDataFrozenError extends DomainError {
  readonly code = 'PERSONAL_DATA_FROZEN';
  constructor() {
    super('The data of the request are frozen');
  }
}

/** Nobody is told that their data are frozen while they are not. */
export class PersonalDataFreezeNotDoneError extends DomainError {
  readonly code = 'PERSONAL_DATA_FREEZE_NOT_DONE';
  constructor() {
    super('The data were not frozen');
  }
}

/** Nobody with that id has their data frozen. */
export class FrozenContactNotFoundError extends DomainError {
  readonly code = 'FROZEN_CONTACT_NOT_FOUND';
  constructor() {
    super('The contact is not frozen');
  }
}

/** ADR-0191 §5: only who asks to correct their data has something to correct. */
export class PersonalDataRequestNotCorrectionError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_CORRECTION';
  constructor() {
    super('The personal data request does not ask to correct the data');
  }
}

/** The address is the one of another contact. When both are the same person, each is corrected on its own. */
export class PersonalDataAddressTakenError extends DomainError {
  readonly code = 'PERSONAL_DATA_ADDRESS_TAKEN';
  constructor() {
    super('Another contact has the address');
  }
}

/** ADR-0191 §6: a period that cannot be. `auditMonths` also when the audit trail would last less than the tickets; `products` also for one that does not exist or comes twice. */
export class InvalidDataRetentionError extends DomainError {
  readonly code = 'INVALID_DATA_RETENTION';
  constructor(readonly field: 'ticketMonths' | 'auditMonths' | 'products') {
    super(`Invalid data retention: ${field}`, { problemField: { field } });
  }
}

/** More tickets are over than the ones somebody confirmed: what cannot be undone is confirmed as it is, so it is asked again. */
export class DataRetentionReachGrewError extends DomainError {
  readonly code = 'DATA_RETENTION_REACH_GREW';
  constructor() {
    super('The periods reach more tickets than the ones confirmed');
  }
}
