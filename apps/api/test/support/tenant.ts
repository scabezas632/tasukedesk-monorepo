import { DEFAULT_TENANT_ID } from '../../src/shared/infrastructure/tenancy/default-tenant.js';
import { TenantId } from '../../src/shared/kernel/tenant-id.js';

/** The tenant every fixture lives in: the default one, which the guards stamp in single mode (ADR-0030), so actors built by a test and by the app agree. */
export const TEST_TENANT_ID = DEFAULT_TENANT_ID;

/** Another tenant, for tests that prove something never crosses from one to the other. */
export const OTHER_TENANT_ID = TenantId('00000000-0000-7000-a000-0000000000b2');
