import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { DEFAULT_ESCALATION_NOTICE_TEMPLATES } from '../../shared/kernel/escalation-notice-template.js';
import type { EscalationNoticeSettings } from '../../shared/kernel/escalation-notice-template.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CustomerIssuerTakenError, InvalidEscalationNoticeSettingsError, ProductAdministrationNotAllowedError, ProductNotFoundError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';

export interface ConfigureEscalationNoticeCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly enabled: boolean;
  readonly template: string | null;
  readonly correlationId?: string;
}

export type ConfigureEscalationNoticeError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidEscalationNoticeSettingsError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

/** What the panel reads (ADR-0053 §3): the escalation notice as configured, and the suggested text in the language of the product's customer. */
export interface EscalationNoticeView extends EscalationNoticeSettings {
  readonly defaultTemplate: string;
}

/**
 * ADR-0053 §1-2: the PRODUCT_ADMIN of the product turns the notice to the customer of an escalated ticket on or off and writes its template (only the
 * allowed fields; turning it on needs one). Policy first; the whole setting is replaced; the change is audited without the text.
 *
 * @deprecated ADR-0085 §9: the escalation notice is now the product's pre-created rule «Aviso al derivar», and this setting no longer sends anything. Kept, with its
 * endpoint, for the panel until the rule editor replaces its screen.
 */
export class ConfigureEscalationNotice {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureEscalationNoticeCommand): Promise<Result<void, ConfigureEscalationNoticeError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ConfigureEscalationNoticeError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const configured = product.configureEscalationNotice({ enabled: command.enabled, template: command.template }, ctx);
      if (configured.isErr()) return configured;
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}

/** The escalation notice of a product, read by every agent with a role in it (ADR-0038: configuration reads) and the tenant admin; off until configured. */
export class GetEscalationNotice {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<EscalationNoticeView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    const product = loaded.unwrap();
    return Ok({ ...product.escalationNotice, defaultTemplate: DEFAULT_ESCALATION_NOTICE_TEMPLATES[product.replySettings.customerLanguage] });
  }
}
