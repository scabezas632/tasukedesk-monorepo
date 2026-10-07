import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { InvalidStatusDataError, StatusNameTakenError } from '../domain/status.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface AddStatusCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly name: string;
  /** One of the fixed `StatusCategory` values (ADR-0002). */
  readonly category: string;
  readonly correlationId?: string;
}

export type AddStatusError = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidStatusDataError | StatusNameTakenError | ConcurrencyError;

/** ADR-0017: PRODUCT_ADMIN of the product adds a status to one of the fixed categories. It is never a default or a sync status. */
export class AddStatus {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AddStatusCommand): Promise<Result<{ statusId: string }, AddStatusError>> {
    // Ids are canonical (lower case) text inside: another spelling of the same id is the same id, and a value that is not an id never passes the policy's comparison or the store.
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ statusId: string }, AddStatusError>> => {
      const loaded = await loadStatusCatalog(this.catalogs, productId);
      if (loaded.isErr()) return loaded;
      const catalog = loaded.unwrap();
      const added = catalog.addStatus({ name: command.name, category: command.category }, ctx);
      if (added.isErr()) return added;
      const saved = await this.catalogs.save(catalog);
      if (saved.isErr()) return saved;
      return Ok({ statusId: added.unwrap() });
    });
  }
}
