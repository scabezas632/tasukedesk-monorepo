import { DEFAULT_TENANT_ID } from '../../src/shared/infrastructure/tenancy/default-tenant.js';
import type { Model } from 'mongoose';
import type { DomainContext } from '../../src/shared/kernel/domain-context.js';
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

/** Is a tenant active in `tenants` (a `run`, or a request a guard stamped)? The real context only answers by throwing. */
function hasTenant(tenants: TenantContext): boolean {
  try {
    tenants.current();
    return true;
  } catch (error) {
    if (error instanceof TenantContextError) return false;
    throw error;
  }
}

/**
 * `provider` with every method called outside any tenant run inside the test tenant of `tenants`, the app's real (fail-closed) context: what
 * `TestApp.get` hands out. A call made inside a tenant the caller already entered stays in that tenant.
 */
export function inTestTenant<T>(provider: T, tenants: TenantContext): T {
  if (typeof provider !== 'object' || provider === null) return provider;
  return new Proxy(provider, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown => {
        const call = (): unknown => (value as (...a: unknown[]) => unknown).apply(target, args);
        return hasTenant(tenants) ? call() : tenants.run(TEST_TENANT_ID, call);
      };
    },
  });
}

/**
 * `base` with its actor and tenant read from the tenant the test runs in (`testTenants`) each time an event is recorded: an aggregate a fixture builds inside
 * `inTenant(OTHER_TENANT_ID, ...)` belongs to that tenant, as it would if a use case running there built it (ADR-0030: the AggregateWriter refuses events of
 * another tenant than the store's). Every field is the context's own (F8), so a spread or a JSON copy keeps them all; a copy reads the tenant once, when made.
 */
export function contextOfCurrentTenant(base: DomainContext): DomainContext {
  return {
    ...base,
    get tenantId() {
      return testTenants.current();
    },
    get actor() {
      return { ...base.actor, tenantId: testTenants.current() };
    },
  };
}
