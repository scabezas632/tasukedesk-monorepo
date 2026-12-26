import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidServiceCatalogDataError, VisibilityRequiredError, WidgetNotAvailableError } from './service-catalog.errors.js';

/** ADR-0173 §3: the widget of a product, or of a product group (ADR-0116). */
export interface WidgetRef {
  readonly kind: 'PRODUCT' | 'PRODUCT_GROUP';
  readonly id: string;
}

/** Where something is seen: every widget, those added later too, or these (none: nobody sees it). */
export type Visibility = { readonly kind: 'ALL' } | { readonly kind: 'SOME'; readonly widgets: readonly WidgetRef[] };

const keyOf = ({ kind, id }: WidgetRef): string => `${kind}/${id}`;

export const sameWidget = (a: WidgetRef, b: WidgetRef): boolean => keyOf(a) === keyOf(b);

/**
 * THE question of who sees a component (ADR-0173 §3): a customer of one system must never get another system's. Everything that shows a component to a customer asks here.
 */
export const isSeenIn = (visibility: Visibility, widget: WidgetRef): boolean => visibility.kind === 'ALL' || visibility.widgets.some((known) => sameWidget(known, widget));

/** The same place to be seen, whatever the order of the widgets. */
export function sameVisibility(a: Visibility, b: Visibility): boolean {
  if (a.kind === 'ALL' || b.kind === 'ALL') return a.kind === b.kind;
  return a.widgets.length === b.widgets.length && a.widgets.every((widget) => isSeenIn(b, widget));
}

export const copyVisibility = (v: Visibility): Visibility => (v.kind === 'ALL' ? { kind: 'ALL' } : { kind: 'SOME', widgets: v.widgets.map(({ kind, id }) => ({ kind, id })) });

/**
 * The visibility to store (ADR-0173 §3). Not chosen (`requested` absent): several widgets ask for the choice, exactly one is stored by itself (never «every widget», so a
 * widget added later shows nothing), none is seen in none. A widget the organization does not have is refused, except one `stored` already holds.
 */
export function resolveVisibility(
  requested: Visibility | undefined,
  stored: Visibility | undefined,
  available: readonly WidgetRef[],
): Result<Visibility, InvalidServiceCatalogDataError | VisibilityRequiredError | WidgetNotAvailableError> {
  if (requested === undefined) return available.length > 1 ? Err(new VisibilityRequiredError()) : Ok(copyVisibility({ kind: 'SOME', widgets: available }));
  if (requested.kind === 'ALL') return Ok({ kind: 'ALL' });
  const widgets = requested.widgets.map(({ kind, id }) => ({ kind, id: canonicalUuid(id) ?? id }));
  if (new Set(widgets.map(keyOf)).size !== widgets.length) return Err(new InvalidServiceCatalogDataError('visibility'));
  const known = (widget: WidgetRef): boolean => available.some((w) => sameWidget(w, widget)) || (stored?.kind === 'SOME' && isSeenIn(stored, widget));
  return widgets.every(known) ? Ok({ kind: 'SOME', widgets }) : Err(new WidgetNotAvailableError());
}
