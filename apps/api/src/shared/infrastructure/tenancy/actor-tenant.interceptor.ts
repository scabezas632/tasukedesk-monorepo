import { Inject, Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { TenantIsolationError } from '../persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from './tenancy.tokens.js';
import type { TenantContext } from './tenant-context.js';

/** Every guard leaves the actor it authenticated on the request under a key with this prefix (`tasukeActor`, `tasukeService`, `tasukeContact`, ...). */
export const REQUEST_ACTOR_KEY_PREFIX = 'tasuke';

const ACTOR_TYPES: ReadonlySet<unknown> = new Set(['AGENT', 'SERVICE', 'CONTACT', 'AUTOMATION', 'INTEGRATION', 'SYSTEM']);

/** An `ActorRef` by its shape: what else a guard or middleware leaves under the prefix (a resolved product, say) is not an actor. */
const isActor = (value: unknown): value is { readonly tenantId: unknown } =>
  typeof value === 'object' && value !== null && ACTOR_TYPES.has((value as { type?: unknown }).type) && 'tenantId' in value;

/**
 * ADR-0030, tenant before product, at the HTTP edge. `TenantCheckedDomainContextFactory` refuses an actor of another tenant in every use case that builds a
 * DomainContext, but the read use cases never build one. This global interceptor runs after the guards and before any handler, for reads and writes alike: every
 * actor a guard left on the request must belong to the tenant the request was stamped with. A mismatch is the same bug as in the factory (`TenantIsolationError`,
 * a generic 500 naming no tenant); an actor without a stamped tenant throws too. A guardless route carries no actor and passes without asking for a tenant.
 */
@Injectable()
export class ActorTenantInterceptor implements NestInterceptor {
  constructor(@Inject(TENANT_CONTEXT) private readonly tenants: Pick<TenantContext, 'current'>) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const request = context.switchToHttp().getRequest<Record<string, unknown>>();
      for (const key of Object.keys(request)) {
        const value = request[key];
        if (!key.startsWith(REQUEST_ACTOR_KEY_PREFIX) || !isActor(value)) continue;
        if (value.tenantId !== this.tenants.current()) throw new TenantIsolationError('The actor belongs to another tenant than the request');
      }
    }
    return next.handle();
  }
}
