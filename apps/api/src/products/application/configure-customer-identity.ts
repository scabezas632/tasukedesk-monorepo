import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, InvalidCustomerIdentityError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface ConfigureCustomerIdentityCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly issuer: string;
  /** Where the product publishes its public keys: https only, narrowed against SSRF (see `parseJwksUri`). Exclusive with `publicKeys`. */
  readonly jwksUri?: string | undefined;
  /** The public keys themselves (JWK), for a product that does not publish a key set (ADR-0023, ADR-0044). Exclusive with `jwksUri`. */
  readonly publicKeys?: readonly unknown[] | undefined;
  /** Left out: every allowed asymmetric algorithm. */
  readonly algorithms?: readonly string[] | undefined;
  /** ADR-0044: the origins whose pages may use the widget of this product. Left out: none. */
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly correlationId?: string;
}

export type ConfigureCustomerIdentityError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidCustomerIdentityError | CustomerIssuerTakenError | ProductPrefixTakenError | ConcurrencyError; // the prefix error is in the repository's contract but cannot happen: the prefix is immutable

/**
 * ADR-0017, ADR-0023: PRODUCT_ADMIN of the product says how it proves who its customers are: the issuer of its tokens, where
 * its public keys are and which asymmetric algorithms it signs with. The change is audited (`products.customer-identity-
 * configured`, which names no issuer and no URL). One issuer belongs to one product: the fast path is the repository's
 * answer and its unique index decides under a race. Configuring what is already configured saves nothing.
 */
export class ConfigureCustomerIdentity {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureCustomerIdentityCommand): Promise<Result<void, ConfigureCustomerIdentityError>> {
    // Ids are canonical (lower case) text inside: another spelling of the same id is the same product, and a value that is
    // not an id never reaches the policy's comparison or the store (which would throw on it).
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ConfigureCustomerIdentityError>> => {
      const found = isCanonicalUuid(productId) ? await this.products.findById(productId) : undefined;
      if (found === undefined || found.isNone()) return Err(new ProductNotFoundError(productId));
      const product = found.unwrap();
      const configured = product.configureCustomerIdentity({ issuer: command.issuer, jwksUri: command.jwksUri, publicKeys: command.publicKeys, algorithms: command.algorithms, allowedOrigins: command.allowedOrigins }, ctx);
      if (configured.isErr()) return configured;
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}
