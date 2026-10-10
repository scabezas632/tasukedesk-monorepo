import { DEFAULT_TENANT_ID } from '../../src/shared/infrastructure/tenancy/default-tenant.js';
import type { Model } from 'mongoose';
import { TenantScopedCollection } from '../../src/shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TenantContext, TenantContextError } from '../../src/shared/infrastructure/tenancy/tenant-context.js';
import { TenantId } from '../../src/shared/kernel/tenant-id.js';

/** The tenant every fixture lives in: the default one, which the guards stamp in single mode (ADR-0030), so actors built by a test and by the app agree. */
export const TEST_TENANT_ID = DEFAULT_TENANT_ID;

/** Another tenant, for tests that prove something never crosses from one to the other. */
export const OTHER_TENANT_ID = TenantId('00000000-0000-7000-a000-0000000000b2');

/**
 * The tenant context of unit and contract tests: work outside any `run` belongs to TEST_TENANT_ID, so the use-case tests keep their shape, and an
 * isolation test switches tenant with `inTenant`. The in-memory stores and the Mongo stores of a contract test read the same one. The real
 * context fails closed instead; its own spec and the TenantScopedCollection spec prove it, and the e2e tests run the real one.
 */
export class TestTenantContext extends TenantContext {
  override current(): TenantId {
    try {
      return super.current();
    } catch (error) {
      if (error instanceof TenantContextError) return TEST_TENANT_ID;
      throw error;
    }
  }
}

export const testTenants = new TestTenantContext();

/** Runs `work` inside `tenantId` (an isolation test's other tenant). */
export const inTenant = <T>(tenantId: TenantId, work: () => T): T => testTenants.run(tenantId, work);

/** `model` behind the tenant chokepoint, in the tenant of the test context: how a Mongo contract test builds a store. */
export const scoped = <TDoc extends object>(model: Model<TDoc>): TenantScopedCollection<TDoc> => new TenantScopedCollection(model, testTenants);
