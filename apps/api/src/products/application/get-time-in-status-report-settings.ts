import type { ActorRef, WorkingProductRole } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { ProductReadPolicy } from './product-read.policy.js';

/** What the panel reads (ADR-0114 decision 12). */
export interface TimeInStatusReportSettingsView {
  readonly minimumRole: WorkingProductRole;
}

/** The least role that reads the time in status report of a product, read by every agent with a role in it (ADR-0038: configuration reads) and the tenant admin; PRODUCT_ADMIN until set. */
export class GetTimeInStatusReportSettings {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<TimeInStatusReportSettingsView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    return loaded.isErr() ? loaded : Ok(loaded.unwrap().timeInStatusReport);
  }
}
