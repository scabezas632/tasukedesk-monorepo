import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { StatusSnapshot } from '../domain/status-catalog.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface GetStatusCatalogQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
}

/** What a PRODUCT_ADMIN reads of the catalog (ADR-0027): the statuses as they are, and which active NEW one takes new tickets. No version or other bookkeeping. */
export interface StatusCatalogView {
  readonly productId: string;
  readonly defaultNewStatusId: string;
  readonly statuses: readonly StatusSnapshot[];
}

export type GetStatusCatalogError = ProductAdministrationNotAllowedError | ProductNotFoundError;

/**
 * The statuses of a product, as the PRODUCT_ADMIN of the product reads them (ADR-0017: whoever may configure a product reads its configuration). A catalog is ONE aggregate
 * per product and always small, so there is no page to ask for: it is read through its repository. The policy answers before the store is asked, so a 403 says nothing about
 * whether the product exists; the id is the caller's text, so any spelling of an id finds the catalog and a value that is not an id never reaches the store.
 */
export class GetStatusCatalog {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly policy: ProductConfigurationPolicy,
  ) {}

  async execute(query: GetStatusCatalogQuery): Promise<Result<StatusCatalogView, GetStatusCatalogError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const found = canonicalUuid(productId) === undefined ? undefined : await this.catalogs.findByProduct(productId);
    if (found === undefined || found.isNone()) return Err(new ProductNotFoundError(canonicalUuid(productId) === undefined ? 'unknown' : productId));
    const { statuses, defaultNewStatusId } = found.unwrap().toSnapshot();
    return Ok({ productId, defaultNewStatusId, statuses: statuses.map((status) => ({ ...status })) });
  }
}
