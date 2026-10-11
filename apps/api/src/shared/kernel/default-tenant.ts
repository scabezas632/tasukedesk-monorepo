import { TenantId } from './tenant-id.js';

/**
 * The single organization of a self-hosted installation (ADR-0030), hidden in the interface. A fixed id, so every replica and every restart agree on it
 * without asking the database. In the kernel because the tenancy domain decides who may hold it: only `Tenant.createDefault()`.
 */
export const DEFAULT_TENANT_ID = TenantId('00000000-0000-7000-a000-000000000001');

/** The subdomain label of the default tenant: always reserved, never shown in single mode. */
export const DEFAULT_TENANT_SLUG = 'default';

/** The longest slug an organization can have: one DNS label (RFC 1123), as its subdomain will be. What a path or a body may carry before the directory is asked. */
export const TENANT_SLUG_MAX_LENGTH = 63;

/** The name of the default tenant unless the installation sets another (`TENANT_DEFAULT_NAME`; decision of 2026-10-10). */
export const DEFAULT_TENANT_NAME = 'Default organization';
