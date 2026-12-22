import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { BrandOptions, ResolvedBrand, WidgetPalette } from '../../shared/kernel/widget-appearance.js';
import { WidgetLogoNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ConfigureProductWidgetAppearanceError, ProductWidgetAppearanceView } from './product-widget-appearance.js';
import type { WidgetLogoImage, WidgetLogoRefusal, WidgetLogoStore } from './ports/widget-logos.js';
import { changeWidgetLogo, withLogo } from './widget-logo-change.js';
import type { SavedWidgetLogo, WidgetLogoChangeDeps } from './widget-logo-change.js';

export interface ChangeProductWidgetLogoCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly theme: WidgetPalette;
  /** The uploaded bytes (an empty array when the request had no file), or `null` to remove the product's own logo of that theme, which then inherits again. */
  readonly bytes: Uint8Array | null;
  readonly correlationId?: string;
}

export type ChangeProductWidgetLogoError = ConfigureProductWidgetAppearanceError | WidgetLogoRefusal;

/**
 * ADR-0107 §21, §22: the PRODUCT_ADMIN uploads the product's own logo for one theme, or removes it (the theme then inherits the organization's, and a missing dark
 * logo is the light one). Policy and the product first, so nobody else's upload is ever decoded or stored; then the upload is checked and stored, and the product is
 * saved through `ConfigureProductWidgetAppearance` (contrast, revision bump, event). Answers the same view as its GET.
 */
export class ChangeProductWidgetLogo<V = ProductWidgetAppearanceView> {
  constructor(
    private readonly deps: WidgetLogoChangeDeps & {
      readonly products: ProductRepository;
      readonly policy: ProductConfigurationPolicy;
      /** The save of the level whose logo changes: the widget's here, the brand's in `ChangeProductBrandLogo`. */
      readonly configure: {
        apply(
          command: { readonly actor: ActorRef; readonly productId: string; readonly correlationId?: string },
          next: (current: BrandOptions) => unknown,
        ): Promise<Result<SavedWidgetLogo<V>, ConfigureProductWidgetAppearanceError>>;
      };
    },
  ) {}

  async execute(command: ChangeProductWidgetLogoCommand): Promise<Result<V, ChangeProductWidgetLogoError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.deps.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const found = await loadProduct(this.deps.products, productId);
    if (found.isErr()) return found;
    return changeWidgetLogo(this.deps, { tenantId: command.actor.tenantId, theme: command.theme, bytes: command.bytes }, (ref) =>
      this.deps.configure.apply({ actor: command.actor, productId, ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }) }, (current) =>
        withLogo(current, command.theme, ref),
      ),
    );
  }
}

/**
 * ADR-0107 §21: the logo a product's widget shows in one theme (its own or the organization's it inherits; dark falls back to light), for the panel's preview. The
 * readers of the product's appearance only; no logo is a 404 `WIDGET_LOGO_NOT_FOUND`.
 */
export class GetProductWidgetLogo {
  constructor(
    private readonly appearance: {
      execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<{ readonly resolved: Pick<ResolvedBrand, 'logo'> }, ProductAdministrationNotAllowedError | ProductNotFoundError>>;
    },
    private readonly store: WidgetLogoStore,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string; readonly theme: WidgetPalette }): Promise<Result<WidgetLogoImage, ProductAdministrationNotAllowedError | ProductNotFoundError | WidgetLogoNotFoundError>> {
    const view = await this.appearance.execute(query);
    if (view.isErr()) return view;
    const ref = view.unwrap().resolved.logo[query.theme];
    if (ref === null) return Err(new WidgetLogoNotFoundError());
    const logo = await this.store.open(query.actor.tenantId, ref);
    return logo.isSome() ? Ok(logo.unwrap()) : Err(new WidgetLogoNotFoundError());
  }
}
