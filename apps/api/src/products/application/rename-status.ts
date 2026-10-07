import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { InvalidStatusDataError, StatusArchivedError, StatusNameTakenError, StatusNotFoundError } from '../domain/status.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface RenameStatusCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly statusId: string;
  readonly name: string;
  readonly correlationId?: string;
}

export type RenameStatusError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | StatusNotFoundError | StatusArchivedError | InvalidStatusDataError | StatusNameTakenError | ConcurrencyError;

/** ADR-0017: PRODUCT_ADMIN of the product renames a status. Only the name changes: its category and its sync role never do (golden rule 5). */
export class RenameStatus {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RenameStatusCommand): Promise<Result<void, RenameStatusError>> {
    // Ids are canonical (lower case) text inside: another spelling of the same id is the same id, and a value that is not an id never passes the policy's comparison or the store.
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const statusId = canonicalUuid(command.statusId) ?? command.statusId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RenameStatusError>> => {
      const loaded = await loadStatusCatalog(this.catalogs, productId);
      if (loaded.isErr()) return loaded;
      const catalog = loaded.unwrap();
      const renamed = catalog.renameStatus(statusId, command.name, ctx);
      if (renamed.isErr()) return renamed;
      return this.catalogs.save(catalog);
    });
  }
}
