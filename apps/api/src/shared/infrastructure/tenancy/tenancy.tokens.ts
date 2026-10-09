/** The ambient `TenantContext` of the process (one AsyncLocalStorage). */
export const TENANT_CONTEXT = Symbol('TENANT_CONTEXT');
/** The `RequestTenant` the guards stamp the tenant of a request with. */
export const REQUEST_TENANT = Symbol('REQUEST_TENANT');
