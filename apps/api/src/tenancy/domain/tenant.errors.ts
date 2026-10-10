import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields only: never a rejected slug or id (golden rule 7 keeps them out of logs anyway, and a slug can be a company name).

export class InvalidTenantDataError extends DomainError {
  readonly code = 'INVALID_TENANT_DATA';
  constructor(readonly field: 'id' | 'slug' | 'name' | 'database') {
    super(`Invalid tenant data: ${field}`);
  }
}

/** ADR-0030: a slug is the subdomain of the organization's panel, so two tenants never share one. The unique index decides. */
export class TenantSlugTakenError extends DomainError {
  readonly code = 'TENANT_SLUG_TAKEN';
  constructor() {
    super('Another tenant has this slug');
  }
}
