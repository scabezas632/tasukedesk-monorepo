/** The global directory (ADR-0030 §3): `GlobalDirectory`, reads and writes. */
export const GLOBAL_DIRECTORY = Symbol('GLOBAL_DIRECTORY');
/** The `TenantResolver` the guards resolve the tenant of a request with. */
export const TENANT_RESOLVER = Symbol('TENANT_RESOLVER');
/** `OrganizationsBySlug` (S9): the organization a sign-in or the panel's subdomain names, reserved and suspended ones never found. */
export const ORGANIZATIONS_BY_SLUG = Symbol('ORGANIZATIONS_BY_SLUG');
