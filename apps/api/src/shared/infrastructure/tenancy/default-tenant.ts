import { TenantId } from '../../kernel/tenant-id.js';

/**
 * The single organization of a self-hosted installation (ADR-0030), hidden in the interface. A fixed id, so every replica and every restart agree on it
 * without asking the database; the tenancy seeder creates its `tenants` row on boot.
 */
export const DEFAULT_TENANT_ID = TenantId('00000000-0000-7000-a000-000000000001');

/** The subdomain label of the default tenant. Never shown in single mode. */
export const DEFAULT_TENANT_SLUG = 'default';
