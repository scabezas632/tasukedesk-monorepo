import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { CustomerLanguage, QuoteMode, ReplySettings, SenderNameOption } from '../../shared/kernel/reply-settings.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, InvalidReplySettingsError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';

export interface ConfigureReplySettingsCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly undoWindowSeconds: number;
  readonly senderName: SenderNameOption;
  readonly signature: string | null;
  readonly customerLanguage: CustomerLanguage;
  /** What a reply quotes (ADR-0073 §3). Left out (a client that predates it), the product keeps the mode it has. */
  readonly quoteMode?: QuoteMode | undefined;
  readonly correlationId?: string;
}

export type ConfigureReplySettingsError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidReplySettingsError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

const loadProduct = async (products: ProductRepository, productId: string): Promise<Result<Product, ProductNotFoundError>> => {
  const found = isCanonicalUuid(productId) ? await products.findById(productId) : undefined;
  return found === undefined || found.isNone() ? Err(new ProductNotFoundError(productId)) : Ok(found.unwrap());
};

/**
 * ADR-0008, ADR-0048 §8 (decisions P4 and P6): the PRODUCT_ADMIN of the product says how its replies leave: the undo window, the sender name, the signature
 * with its smart fields, the language of the customer's system texts and what a reply quotes (ADR-0073 §3). Policy first; the whole set is replaced, except a
 * quote mode left out, which stays; the change is audited without its content.
 */
export class ConfigureReplySettings {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureReplySettingsCommand): Promise<Result<void, ConfigureReplySettingsError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ConfigureReplySettingsError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const { undoWindowSeconds, senderName, signature, customerLanguage } = command;
      const quoteMode = command.quoteMode ?? product.replySettings.quoteMode;
      const configured = product.configureReplySettings({ undoWindowSeconds, senderName, signature, customerLanguage, quoteMode }, ctx);
      if (configured.isErr()) return configured;
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}

/** The reply settings of a product, read by every agent with a role in it (ADR-0038: configuration reads) and the tenant admin; the defaults until configured. */
export class GetReplySettings {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ReplySettings, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    return loaded.isErr() ? loaded : Ok(loaded.unwrap().replySettings);
  }
}
