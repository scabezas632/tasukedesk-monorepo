export const TENANT_REPOSITORY = Symbol('TENANT_REPOSITORY');
export const TENANT_MODEL = Symbol('TENANT_MODEL');
/** The reserved subdomains of this installation (`ReservedTenantSlugs`): built-in plus `TENANT_RESERVED_SLUGS`. */
export const RESERVED_TENANT_SLUGS = Symbol('RESERVED_TENANT_SLUGS');
/** S9: the per-address limiter of the panel's organization lookup (`GET /v1/tenants/by-slug/{slug}`). */
export const TENANT_LOOKUP_RATE_LIMITER = Symbol('TENANT_LOOKUP_RATE_LIMITER');
