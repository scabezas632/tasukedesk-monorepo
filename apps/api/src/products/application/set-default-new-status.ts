import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { InvalidStatusDataError, StatusArchivedError, StatusNotFoundError } from '../domain/status.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface SetDefaultNewStatusCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly statusId: string;
  readonly correlationId?: string;
}

export type SetDefaultNewStatusError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | StatusNotFoundError | StatusArchivedError | InvalidStatusDataError | ConcurrencyError;

/** ADR-0017: PRODUCT_ADMIN of the product chooses which active `NEW` status takes new tickets (ADR-0018, ADR-0020). */
export class SetDefaultNewStatus {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SetDefaultNewStatusCommand): Promise<Result<void, SetDefaultNewStatusError>> {
    // Ids are canonical (lower case) text inside: another spelling of the same id is the same id, and a value that is not an id never passes the policy's comparison or the store.
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const statusId = canonicalUuid(command.statusId) ?? command.statusId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, SetDefaultNewStatusError>> => {
      const loaded = await loadStatusCatalog(this.catalogs, productId);
      if (loaded.isErr()) return loaded;
      const catalog = loaded.unwrap();
      const changed = catalog.setDefaultNewStatus(statusId, ctx);
      if (changed.isErr()) return changed;
      return this.catalogs.save(catalog);
    });
  }
}
