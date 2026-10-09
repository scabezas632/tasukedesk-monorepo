declare const brand: unique symbol;

/**
 * The organization a piece of data belongs to (ADR-0030: `Tenant` in the code, «organización» in the documentation). Every actor, domain context, event,
 * outbox row and audit entry carries one. Canonical UUID text like every other id; branded so it is never mixed up with a product or an agent id.
 */
export type TenantId = string & { readonly [brand]: 'TenantId' };

/** The only cast: mappers and configuration call it with a value they already know is a tenant id. */
export const TenantId = (value: string): TenantId => value as TenantId;
