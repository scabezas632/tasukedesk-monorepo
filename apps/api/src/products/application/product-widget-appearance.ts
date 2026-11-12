import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { contrastViolations, resolveWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { ResolvedWidgetAppearance, WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
import { WidgetAppearanceContrastInsufficientError } from '../domain/product.errors.js';
import type {
  CustomerIssuerTakenError,
  InvalidWidgetAppearanceError,
  ProductAdministrationNotAllowedError,
  ProductNotFoundError,
  ProductPrefixTakenError,
} from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import { keepingLogos } from './widget-logo-change.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';

/**
 * Application port: the organization's level of the widget appearance (ADR-0107 §22), which every product inherits option by option. Owned by installation;
 * empty while the organization never saved it, so its products inherit the Tasuke defaults.
 */
export interface OrganizationWidgetAppearanceReader {
  organizationOptions(): Promise<WidgetAppearanceOptions>;
}

/**
 * Application port: the per-tenant revision of the widget appearance (ADR-0107 §22), one document of the organization that every save of either level writes
 * in its own unit of work. The organization's save checks every product and a product's save checks the organization, on different documents: writing this
 * one too makes two concurrent saves conflict, so one of them runs again on fresh reads instead of both passing on stale ones (a write skew).
 */
export interface WidgetAppearanceRevision {
  bump(): Promise<void>;
}

/** What the panel reads (ADR-0107 §22): the product's own options (empty: it inherits everything), the organization's, and the appearance they resolve to. */
export interface ProductWidgetAppearanceView {
  readonly options: WidgetAppearanceOptions;
  readonly organization: WidgetAppearanceOptions;
  readonly resolved: ResolvedWidgetAppearance;
}

export interface ConfigureProductWidgetAppearanceCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  /** The body as received; the product parses it (422 `INVALID_WIDGET_APPEARANCE`). */
  readonly options: unknown;
  readonly correlationId?: string;
}

export type ConfigureProductWidgetAppearanceError =
  | ProductAdministrationNotAllowedError
  | ProductNotFoundError
  | InvalidWidgetAppearanceError
  | WidgetAppearanceContrastInsufficientError
  | ConcurrencyError
  | ProductPrefixTakenError
  | CustomerIssuerTakenError;

const viewOf = (options: WidgetAppearanceOptions, organization: WidgetAppearanceOptions): ProductWidgetAppearanceView => ({
  options,
  organization,
  resolved: resolveWidgetAppearance({ product: options, organization }),
});

/** The widget appearance of a product, read by every agent with a role in it and the tenant admin (ADR-0107 §17: the same readers as the rest of the product). */
export class GetProductWidgetAppearance {
  constructor(
    private readonly products: ProductRepository,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ProductWidgetAppearanceView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    return Ok(viewOf(loaded.unwrap().widgetAppearance, await this.organization.organizationOptions()));
  }
}

/** A save of the product's options: the view as it is now and the options it replaced (whose logos the caller may delete once this committed). */
export interface AppliedProductWidgetAppearance {
  readonly view: ProductWidgetAppearanceView;
  readonly previous: WidgetAppearanceOptions;
}

/**
 * ADR-0107 §17, §20, §22: the PRODUCT_ADMIN of the product replaces its own widget options (an option left out inherits from the organization). Policy first.
 * Before saving, the product is resolved over the organization's options and every resolved pair must reach its contrast, or nothing is saved (422
 * `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` with the violations). Options that do not change record nothing. A save bumps the organization's appearance
 * revision in the same unit of work, which serializes it with a concurrent organization save. Answers the view as it is now.
 *
 * The logos (§21) are not options of this body: they change only through their upload and removal (`ChangeProductWidgetLogo`), which save through `apply` here.
 * A `logo` in the body is ignored and the stored ones are kept, so a page that saves its colours never undoes an upload, and a reference always names bytes
 * this product uploaded (removing them can never break another level).
 */
export class ConfigureProductWidgetAppearance {
  constructor(
    private readonly products: ProductRepository,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly revision: WidgetAppearanceRevision,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureProductWidgetAppearanceCommand): Promise<Result<ProductWidgetAppearanceView, ConfigureProductWidgetAppearanceError>> {
    const applied = await this.apply(command, (current) => keepingLogos(command.options, current));
    return applied.isErr() ? applied : Ok(applied.unwrap().view);
  }

  /**
   * The save itself, for this body and for a logo change: `next` builds the new options from the stored ones, read in the unit of work (a retried transaction
   * builds them again from fresh reads). Policy, contrast, event and revision exactly as `execute` says.
   */
  async apply(
    command: { readonly actor: ActorRef; readonly productId: string; readonly correlationId?: string },
    next: (current: WidgetAppearanceOptions) => unknown,
  ): Promise<Result<AppliedProductWidgetAppearance, ConfigureProductWidgetAppearanceError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<AppliedProductWidgetAppearance, ConfigureProductWidgetAppearanceError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const previous = product.widgetAppearance;
      const configured = product.configureWidgetAppearance(next(previous), ctx);
      if (configured.isErr()) return configured;
      const view = viewOf(product.widgetAppearance, await this.organization.organizationOptions());
      const violations = contrastViolations(view.resolved);
      if (violations.length > 0) return Err(new WidgetAppearanceContrastInsufficientError(violations));
      if (product.peekEvents().length === 0) return Ok({ view, previous });
      await this.revision.bump(); // in this unit of work: a concurrent organization save conflicts on it
      const saved = await this.products.save(product);
      if (saved.isErr()) return saved;
      return Ok({ view, previous });
    });
  }
}
