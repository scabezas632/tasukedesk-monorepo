import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { WidgetRef } from '../domain/visibility.js';
import type { ServiceCatalogDeps } from './service-catalog-administration.js';

export interface ForgetWidgetCommand {
  readonly tenantId: TenantId;
  readonly widget: WidgetRef;
  /** What took the widget away: the id of the system actor in the audit trail. */
  readonly reason: 'product-deletion' | 'product-group-deletion';
  readonly correlationId?: string;
  readonly causationId?: string;
}

/**
 * ADR-0173 §3: a deleted product or product group leaves every visibility. The system's own work (the deletion was authorized where it happened), in the organization of
 * the work in progress. Idempotent; it joins the unit of work it is called in.
 */
export class ForgetWidget {
  constructor(private readonly deps: Pick<ServiceCatalogDeps, 'catalogs' | 'unitOfWork' | 'contexts'>) {}

  execute({ tenantId, widget, reason, correlationId, causationId }: ForgetWidgetCommand): Promise<Result<void, ConcurrencyError>> {
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason }, correlationId, causationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const found = await this.deps.catalogs.findByTenant(tenantId);
      if (found.isNone()) return Ok(undefined);
      const catalog = found.unwrap();
      catalog.forgetWidget(widget, ctx);
      return catalog.hasChanges ? this.deps.catalogs.save(catalog) : Ok(undefined);
    });
  }
}
