import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { DEFAULT_ACKNOWLEDGEMENT_TEMPLATES } from '../../shared/kernel/acknowledgement-template.js';
import type { AcknowledgementSettings } from '../../shared/kernel/acknowledgement-template.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, InvalidAcknowledgementSettingsError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';

export interface ConfigureAcknowledgementCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly enabled: boolean;
  readonly template: string | null;
  readonly correlationId?: string;
}

export type ConfigureAcknowledgementError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidAcknowledgementSettingsError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

/** What the panel reads (ADR-0050 §3): the acknowledgement as configured, and the default text in the language of the product's customer to start from. */
export interface AcknowledgementView extends AcknowledgementSettings {
  readonly defaultTemplate: string;
}

/** The product named by the caller's id, or not found (an id that is not one included). Shared by the notice settings. */
export const loadProduct = async (products: ProductRepository, productId: string): Promise<Result<Product, ProductNotFoundError>> => {
  const found = isCanonicalUuid(productId) ? await products.findById(productId) : undefined;
  return found === undefined || found.isNone() ? Err(new ProductNotFoundError(productId)) : Ok(found.unwrap());
};

/**
 * ADR-0050 §1-3: the PRODUCT_ADMIN of the product turns the acknowledgement of new e-mail tickets on or off and writes its template (only the allowed
 * fields; turning it on needs one). Policy first; the whole setting is replaced; the change is audited without the text.
 *
 * @deprecated ADR-0085 §9: the acknowledgement is now the product's pre-created rule «Acuse de recibo», and this setting no longer sends anything. Kept, with its
 * endpoint, for the panel until the rule editor replaces its screen.
 */
export class ConfigureAcknowledgement {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureAcknowledgementCommand): Promise<Result<void, ConfigureAcknowledgementError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ConfigureAcknowledgementError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const configured = product.configureAcknowledgement({ enabled: command.enabled, template: command.template }, ctx);
      if (configured.isErr()) return configured;
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}

/** The acknowledgement of a product, read by every agent with a role in it (ADR-0038: configuration reads) and the tenant admin; off until configured. */
export class GetAcknowledgement {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<AcknowledgementView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    const product = loaded.unwrap();
    return Ok({ ...product.acknowledgement, defaultTemplate: DEFAULT_ACKNOWLEDGEMENT_TEMPLATES[product.replySettings.customerLanguage] });
  }
}
