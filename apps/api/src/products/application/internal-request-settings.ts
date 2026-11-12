import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CustomerIssuerTakenError, ProductAdministrationNotAllowedError, ProductNotFoundError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';

export interface ConfigureInternalRequestsCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly receivesInternalRequests: boolean;
  readonly correlationId?: string;
}

export type ConfigureInternalRequestsError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

/** What the panel reads (ADR-0110 §1). */
export interface InternalRequestSettingsView {
  readonly receivesInternalRequests: boolean;
}

/**
 * ADR-0110 §1: the PRODUCT_ADMIN of the product turns on or off whether it receives internal requests from the tickets of the other products of the organization.
 * Policy first; the same value writes nothing; the change is audited.
 */
export class ConfigureInternalRequests {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureInternalRequestsCommand): Promise<Result<void, ConfigureInternalRequestsError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ConfigureInternalRequestsError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      product.configureInternalRequests(command.receivesInternalRequests, ctx);
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}

/** Whether a product receives internal requests, read by every agent with a role in it (ADR-0038: configuration reads) and the tenant admin; off until turned on. */
export class GetInternalRequestSettings {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<InternalRequestSettingsView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    return loaded.isErr() ? loaded : Ok({ receivesInternalRequests: loaded.unwrap().receivesInternalRequests });
  }
}
