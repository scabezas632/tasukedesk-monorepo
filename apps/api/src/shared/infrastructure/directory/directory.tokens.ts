/** The global directory (ADR-0030 §3): `GlobalDirectory`, reads and writes. */
export const GLOBAL_DIRECTORY = Symbol('GLOBAL_DIRECTORY');
/** The `TenantResolver` the guards resolve the tenant of a request with. */
export const TENANT_RESOLVER = Symbol('TENANT_RESOLVER');
