import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { StatusArchiveNotAllowedError, StatusNotFoundError } from '../domain/status.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface ArchiveStatusCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly statusId: string;
  readonly correlationId?: string;
}

export type ArchiveStatusError = ProductAdministrationNotAllowedError | ProductNotFoundError | StatusNotFoundError | StatusArchiveNotAllowedError | ConcurrencyError;

/**
 * ADR-0017: PRODUCT_ADMIN of the product archives a status. Statuses are never deleted, whether tickets use them or
 * not (ADR-0002): archiving keeps the status for the tickets and workflow versions that refer to it. Moving the tickets
 * that sit in it is ticketing's job, driven by `products.status-archived` (not built yet).
 */
export class ArchiveStatus {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ArchiveStatusCommand): Promise<Result<void, ArchiveStatusError>> {
    const allowed = this.policy.check(command.actor, command.productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ArchiveStatusError>> => {
      const loaded = await loadStatusCatalog(this.catalogs, command.productId);
      if (loaded.isErr()) return loaded;
      const catalog = loaded.unwrap();
      const archived = catalog.archiveStatus(command.statusId, ctx);
      if (archived.isErr()) return archived;
      return this.catalogs.save(catalog);
    });
  }
}
