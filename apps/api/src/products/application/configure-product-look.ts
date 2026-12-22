import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { BrandOptions } from '../../shared/kernel/widget-appearance.js';
import type { InvalidWidgetAppearanceError } from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ConfigureProductWidgetAppearanceCommand, ConfigureProductWidgetAppearanceError, OrganizationWidgetAppearanceReader, WidgetAppearanceRevision } from './product-widget-appearance.js';
import { keepingLogos } from './widget-logo-change.js';
import type { SavedWidgetLogo } from './widget-logo-change.js';

/**
 * The one save of a look of a product: its widget (ADR-0107 §17), its brand or its public pages (ADR-0163 §4). Policy first. Contrast is a recommendation (ADR-0119):
 * the pairs below theirs come back in the view, never a refusal. Options that do not change record nothing. A save bumps the appearance revision of the organization in
 * the same unit of work, which serializes it with a concurrent save of the organization. Answers the view as it is now.
 *
 * The logos (ADR-0107 §21) are not options of the body: they change only through their upload and removal, which save through `apply` here. A `logo` in the body is
 * ignored and the stored ones are kept, so a page that saves its colours never undoes an upload, and a reference always names bytes this product uploaded.
 */
export abstract class ConfigureProductLook<O extends BrandOptions, V> {
  constructor(
    private readonly products: ProductRepository,
    protected readonly organization: OrganizationWidgetAppearanceReader,
    private readonly revision: WidgetAppearanceRevision,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  /** The options of this look the product has now. */
  protected abstract currentOf(product: Product): O;
  protected abstract configure(product: Product, input: unknown, ctx: DomainContext): Result<void, InvalidWidgetAppearanceError>;
  protected abstract viewOf(product: Product): Promise<V>;

  async execute(command: ConfigureProductWidgetAppearanceCommand): Promise<Result<V, ConfigureProductWidgetAppearanceError>> {
    const applied = await this.apply(command, (current) => keepingLogos(command.options, current));
    return applied.isErr() ? applied : Ok(applied.unwrap().view);
  }

  /**
   * The save itself, for this body and for a logo change: `next` builds the new options from the stored ones, read in the unit of work (a retried transaction builds
   * them again from fresh reads).
   */
  async apply(
    command: { readonly actor: ActorRef; readonly productId: string; readonly correlationId?: string },
    next: (current: O) => unknown,
  ): Promise<Result<SavedWidgetLogo<V>, ConfigureProductWidgetAppearanceError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<SavedWidgetLogo<V>, ConfigureProductWidgetAppearanceError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const previous = this.currentOf(product);
      const configured = this.configure(product, next(previous), ctx);
      if (configured.isErr()) return configured;
      const applied = { view: await this.viewOf(product), previous, named: product.namedLogos };
      if (product.peekEvents().length === 0) return Ok(applied);
      await this.revision.bump(); // in this unit of work: a concurrent organization save conflicts on it
      const saved = await this.products.save(product);
      return saved.isErr() ? saved : Ok(applied);
    });
  }
}
