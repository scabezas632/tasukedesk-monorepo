import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import { StatusReferencedByWorkflowError } from '../domain/status.errors.js';
import type { StatusArchiveNotAllowedError, StatusNotFoundError } from '../domain/status.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { WorkflowRepository } from '../domain/workflow.repository.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface ArchiveStatusCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly statusId: string;
  readonly correlationId?: string;
}

export type ArchiveStatusError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | StatusNotFoundError | StatusArchiveNotAllowedError | StatusReferencedByWorkflowError | ConcurrencyError;

/**
 * ADR-0017: PRODUCT_ADMIN of the product archives a status. Statuses are never deleted, whether tickets use them or
 * not (ADR-0002): archiving keeps the status for the tickets and workflow versions that refer to it. Moving the tickets
 * that sit in it is ticketing's job, driven by `products.status-archived` (not built yet).
 *
 * ADR-0027: a status the CURRENT workflow version points at is refused (`StatusReferencedByWorkflowError`): versions are
 * never rewritten, so the admin publishes a version without it first. The rules of the catalog itself (the default `NEW`,
 * a sync role, the last status of a category) are answered before that. Residual race, accepted: a version published at
 * the same moment as the archiving can still point at the archived status, because the two live in different documents;
 * ticketing treats a transition into an archived status as unavailable anyway.
 */
export class ArchiveStatus {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly workflows: WorkflowRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ArchiveStatusCommand): Promise<Result<void, ArchiveStatusError>> {
    // Ids are canonical (lower case) text inside: another spelling of the same id is the same id, and a value that is not an id never passes the policy's comparison or the store.
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const statusId = canonicalUuid(command.statusId) ?? command.statusId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ArchiveStatusError>> => {
      const loaded = await loadStatusCatalog(this.catalogs, productId);
      if (loaded.isErr()) return loaded;
      const catalog = loaded.unwrap();
      const wasActive = catalog.activeCategoryOf(statusId) !== undefined; // an archived status is history: archiving it again changes nothing
      const archived = catalog.archiveStatus(statusId, ctx);
      if (archived.isErr()) return archived;
      if (wasActive) {
        const current = await this.workflows.findCurrent(productId);
        if (current.isSome() && current.unwrap().referencesStatus(statusId)) return Err(new StatusReferencedByWorkflowError());
      }
      return this.catalogs.save(catalog);
    });
  }
}
