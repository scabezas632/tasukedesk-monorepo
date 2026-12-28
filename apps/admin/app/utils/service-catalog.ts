import type { ComponentVisibility, ComponentWidgetRef, ServiceCatalog } from '@tasuke/sdk';

/** The components of Shirase (ADR-0173 §3) as the panel reads and asks them: where each is seen, and what a dialog sends. The API decides; nothing here mounts anything. */
export type CatalogWidget = ServiceCatalog['widgets'][number];
export type CatalogGroup = ServiceCatalog['groups'][number];
export type CatalogComponent = CatalogGroup['components'][number] & { readonly visibility?: ComponentVisibility };

export const widgetKey = (widget: ComponentWidgetRef): string => `${widget.kind}:${widget.id}`;

/** `names` has no name for a stored widget that the organization no longer lists. */
export type SeenIn = { readonly kind: 'ALL' } | { readonly kind: 'NONE' } | { readonly kind: 'SOME'; readonly names: ReadonlyArray<string | undefined> };

export function seenIn(visibility: ComponentVisibility, widgets: readonly CatalogWidget[]): SeenIn {
  if (visibility.kind === 'ALL') return { kind: 'ALL' };
  if (visibility.widgets.length === 0) return { kind: 'NONE' };
  return { kind: 'SOME', names: visibility.widgets.map((ref) => widgets.find((widget) => widgetKey(widget) === widgetKey(ref))?.name) };
}

export interface WidgetChoice {
  readonly key: string;
  readonly name?: string;
  readonly products: readonly string[];
}

/** The widgets to tick: those of the organization, then the stored or ticked ones it no longer lists, which stay in sight until they are unticked and saved. */
export function widgetChoices(widgets: readonly CatalogWidget[], stored?: ComponentVisibility, selected: readonly string[] = []): WidgetChoice[] {
  // The widget of one product carries its name: naming the product again says nothing.
  const listed = widgets.map((widget) => ({ key: widgetKey(widget), name: widget.name, products: widget.products.every((product) => product === widget.name) ? [] : widget.products }));
  const kept = new Set([...(stored?.kind === 'SOME' ? stored.widgets.map(widgetKey) : []), ...selected]);
  return [...listed, ...[...kept].filter((key) => !listed.some((choice) => choice.key === key)).map((key) => ({ key, products: [] }))];
}

/** ADR-0173 §3: `ASK` the question; with a `SINGLE` widget, or `NONE`, a sentence takes its place. `stored` is what an existing one has of its own. */
export type AudienceMode = 'ASK' | 'SINGLE' | 'NONE';

export function audienceMode(widgets: readonly CatalogWidget[], stored?: ComponentVisibility): AudienceMode {
  if (stored !== undefined) return widgets.length > 0 || stored.kind === 'ALL' || stored.widgets.length > 0 ? 'ASK' : 'NONE';
  if (widgets.length > 1) return 'ASK';
  return widgets.length === 1 ? 'SINGLE' : 'NONE';
}

export interface Audience {
  readonly choice: 'SOME' | 'ALL' | undefined;
  readonly selected: readonly string[];
}

export function audienceOf(stored?: ComponentVisibility): Audience {
  if (stored?.kind === 'ALL') return { choice: 'ALL', selected: [] };
  const selected = stored?.widgets.map(widgetKey) ?? [];
  return { choice: selected.length > 0 ? 'SOME' : undefined, selected };
}

export type AudienceError = 'CHOICE' | 'WIDGET';

/** One that nobody sees stays so while nothing is chosen: changing its name must not force it on somebody. */
const leftUnseen = (audience: Audience, stored?: ComponentVisibility): boolean =>
  audience.choice === undefined && stored?.kind === 'SOME' && stored.widgets.length === 0;

export function audienceError(mode: AudienceMode, audience: Audience, stored?: ComponentVisibility): AudienceError | undefined {
  if (mode !== 'ASK' || leftUnseen(audience, stored)) return undefined;
  if (audience.choice === undefined) return 'CHOICE';
  return audience.choice === 'SOME' && audience.selected.length === 0 ? 'WIDGET' : undefined;
}

const refOf = (key: string): ComponentWidgetRef => {
  const at = key.indexOf(':');
  return { kind: key.slice(0, at) as ComponentWidgetRef['kind'], id: key.slice(at + 1) };
};

/** What the request says. `undefined` leaves it to the API: a new one that was not asked gets the only widget, or none. */
export function audienceRequest(mode: AudienceMode, audience: Audience, stored?: ComponentVisibility): ComponentVisibility | undefined {
  if (mode !== 'ASK' || leftUnseen(audience, stored)) return stored;
  return audience.choice === 'ALL' ? { kind: 'ALL' } : { kind: 'SOME', widgets: audience.selected.map(refOf) };
}

export function addsWidgets(stored: ComponentVisibility, audience: Audience): boolean {
  if (stored.kind === 'ALL') return false;
  if (audience.choice === 'ALL') return true;
  const had = stored.widgets.map(widgetKey);
  return audience.choice === 'SOME' && audience.selected.some((key) => !had.includes(key));
}

/** ADR-0173 §8: whether what is in a group is in its public page, which whoever has the link reads. What has no group (`null`) is only in the general one. */
export const onPublicPage = (catalog: ServiceCatalog, groupId: string | null): boolean =>
  groupId === null ? catalog.ungroupedOnStatusPage : catalog.groups.some((group) => group.id === groupId && group.onStatusPage);

/**
 * ADR-0173 §3, §8: what was already published follows the visibility, so a component that moves, or changes its own, may show the bulletins that name it to more customers.
 * `from` and `to` are the ids of its group before and after, `null` for none. Without the question, one that leaves its group gets the only widget, or none. The general page has the
 * groups whose own page is on, so one that leaves such a group was already there.
 */
export function widensComponent(catalog: ServiceCatalog, component: CatalogComponent, from: string | null, to: string | null, audience: Audience): boolean {
  if (to !== from && onPublicPage(catalog, to) && (to !== null || !onPublicPage(catalog, from))) return true;
  const ofGroup = (id: string): ComponentVisibility | undefined => catalog.groups.find((group) => group.id === id)?.visibility;
  const own = component.visibility;
  const before = from === null ? own : ofGroup(from);
  const only = audienceMode(catalog.widgets, own) === 'SINGLE' ? catalog.widgets.slice(0, 1).map(({ kind, id }) => ({ kind, id })) : [];
  const after: ComponentVisibility | undefined = to === null ? (audienceRequest(audienceMode(catalog.widgets, own), audience, own) ?? { kind: 'SOME', widgets: only }) : ofGroup(to);
  if (before === undefined || after === undefined || before.kind === 'ALL') return false;
  if (after.kind === 'ALL') return true;
  const had = before.widgets.map(widgetKey);
  return after.widgets.some((ref) => !had.includes(widgetKey(ref)));
}

/** The list with one entry a place up or down; `undefined` when there is no place to go to. */
export function reordered<T extends { readonly id: string }>(list: readonly T[], id: string, offset: -1 | 1): T[] | undefined {
  const at = list.findIndex((entry) => entry.id === id);
  const to = at + offset;
  if (at === -1 || to < 0 || to >= list.length) return undefined;
  const next = [...list];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}

const byIds = <T extends { readonly id: string }>(list: readonly T[], ids: readonly string[]): T[] => ids.flatMap((id) => list.find((entry) => entry.id === id) ?? []);

/** The catalog as a new order leaves it; itself for any other action. */
export function withOrder(catalog: ServiceCatalog, action: { readonly kind: string; readonly groupId?: string | null; readonly groupIds?: readonly string[]; readonly componentIds?: readonly string[] }): ServiceCatalog {
  if (action.kind === 'group.order') return { ...catalog, groups: byIds(catalog.groups, action.groupIds!) };
  if (action.kind !== 'component.order') return catalog;
  if (action.groupId === null) return { ...catalog, components: byIds(catalog.components, action.componentIds!) };
  return { ...catalog, groups: catalog.groups.map((group) => (group.id === action.groupId ? { ...group, components: byIds(group.components, action.componentIds!) } : group)) };
}
