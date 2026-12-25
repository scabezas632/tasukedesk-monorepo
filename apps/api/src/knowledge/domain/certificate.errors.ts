import { DomainError } from '../../shared/kernel/domain-error.js';

export type AnnulmentReasonProblem = 'REQUIRED' | 'TOO_LONG' | 'INVALID';

/** ADR-0170 §7: a certificate is annulled with a reason. Says what is wrong with it, never what was written. */
export class InvalidAnnulmentError extends DomainError {
  readonly code = 'INVALID_ANNULMENT';
  constructor(readonly reason: AnnulmentReasonProblem) {
    super(`Invalid annulment: reason (${reason})`, { problemField: { field: 'reason', reason } });
  }
}

/** No such certificate, one of somebody else, or nothing to give one for: the same 404, so nobody learns which. */
export class CertificateNotFoundError extends DomainError {
  readonly code = 'CERTIFICATE_NOT_FOUND';
  constructor() {
    super('No such certificate');
  }
}

/** It was annulled, for good. */
export class CertificateAnnulledError extends DomainError {
  readonly code = 'CERTIFICATE_ANNULLED';
  constructor() {
    super('The certificate was annulled');
  }
}

/** ADR-0170 §7, «Certificados con enlace público»: the product keeps them private. */
export class CertificateLinkNotOfferedError extends DomainError {
  readonly code = 'CERTIFICATE_LINK_NOT_OFFERED';
  constructor() {
    super('The product offers no public link for its certificates');
  }
}

/** The product sends no name of the person, or an address in its place. It is corrected there. */
export class CertificateNameMissingError extends DomainError {
  readonly code = 'CERTIFICATE_NAME_MISSING';
  constructor() {
    super('The certificate needs the name of the person');
  }
}
