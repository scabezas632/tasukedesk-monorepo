import type { DomainContext, DomainContextFactory, DomainContextInput } from '../../kernel/domain-context.js';
import { TenantIsolationError } from '../persistence/tenant-scoped-collection.js';
import type { TenantContext } from './tenant-context.js';

/**
 * The DomainContext factory the app wires (ADR-0030, tenant before product): an actor acts only inside its own tenant. The policies compare product and team ids,
 * never tenants (aggregates carry no tenant), so this check is what makes those ids mean "of this tenant": every use case that builds a context refuses an actor
 * whose tenant is not the one of the work in progress (the request a guard stamped, the event the dispatcher delivers, the run of a seeder). SYSTEM actors too.
 *
 * It fails closed, like the rest of the tenancy: a mismatch is a bug, never input (a generic 500, naming no tenant), and no tenant in context throws.
 */
export class TenantCheckedDomainContextFactory implements DomainContextFactory {
  constructor(
    private readonly inner: DomainContextFactory,
    private readonly tenants: Pick<TenantContext, 'current'>,
  ) {}

  create(input: DomainContextInput): DomainContext {
    if (input.actor.tenantId !== this.tenants.current()) throw new TenantIsolationError('The actor belongs to another tenant than the work in progress');
    return this.inner.create(input);
  }
}
