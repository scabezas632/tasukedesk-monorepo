import { AsyncLocalStorage } from 'node:async_hooks';
import type { TenantId } from '../../kernel/tenant-id.js';

/** A bug, never input: work that needs a tenant ran without one, or tried to change the one it runs in. Fails closed. */
export class TenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantContextError';
  }
}

/** One per request (or run): empty until a guard stamps it, then fixed. */
interface TenantHolder {
  tenantId: TenantId | undefined;
}

/**
 * The tenant of the work in progress (ADR-0030), ambient for infrastructure only: the domain and the use cases get the tenant explicitly from the
 * `ActorRef` and the `DomainContext`. A request opens an EMPTY holder (`open`, the middleware) and the guard that authenticated the caller stamps it
 * once (`set`); work that is not a request runs inside a tenant it already knows (`run`: the dispatcher with the tenant of the event, seeders, tests).
 *
 * It fails closed: reading without a tenant throws, a second stamp with another tenant throws, and a stamp outside a request throws. Nothing ever
 * falls back to a default tenant here; single mode is the guards' decision.
 */
export class TenantContext {
  private readonly storage = new AsyncLocalStorage<TenantHolder>();

  /** Runs `work` with an empty holder: the start of a request, before any guard. */
  open<T>(work: () => T): T {
    return this.storage.run({ tenantId: undefined }, work);
  }

  /** Runs `work` inside `tenantId`, already stamped. A nested run has its own holder; the outer one is back after it. */
  run<T>(tenantId: TenantId, work: () => T): T {
    return this.storage.run({ tenantId }, work);
  }

  /** The guard's stamp. Write-once: the same tenant again is a no-op (a guard that composes another), any other tenant throws. */
  set(tenantId: TenantId): void {
    const holder = this.storage.getStore();
    if (holder === undefined) throw new TenantContextError('No tenant context is open: a tenant can only be stamped inside a request');
    if (holder.tenantId !== undefined && holder.tenantId !== tenantId) throw new TenantContextError('The tenant of this context is already set to another tenant');
    holder.tenantId = tenantId;
  }

  /** The tenant of the work in progress. Throws when there is none: never a default. */
  current(): TenantId {
    const tenantId = this.storage.getStore()?.tenantId;
    if (tenantId === undefined) throw new TenantContextError('No tenant in context');
    return tenantId;
  }
}
