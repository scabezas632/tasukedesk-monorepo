import type { BrandLevel, ResolvedWidgetAppearance, ResolvedWidgetColors, WidgetAppearanceLevel, WidgetAppearanceLevelColorsLight } from './generated/models.js';

/**
 * ADR-0107 §22: how the API resolves the appearance of a product, for a client that previews a change before saving it (the panel's «Widget» page). It mirrors
 * `resolveWidgetAppearance` in `apps/api/src/shared/kernel/widget-appearance.ts`, which stays the authority: the saved and public appearance is the API's.
 * Pure, with no dependency, so the panel (which may import only the SDK) does not keep its own copy.
 */

/** The colours of one theme, in the order the API lists them. */
export const WIDGET_COLOR_ROLES = ['accent', 'accentInk', 'ink', 'surface', 'edge', 'headerBackground', 'headerInk'] as const;
export type WidgetColorRole = (typeof WIDGET_COLOR_ROLES)[number];

/** The two palettes of the widget: a colour is set per theme, `auto` follows the visitor's system between them. */
export const WIDGET_PALETTES = ['light', 'dark'] as const;
export type WidgetPalette = (typeof WIDGET_PALETTES)[number];

export const MIN_WIDGET_RADIUS = 0;
export const MAX_WIDGET_RADIUS = 24;

/** The levels a product's appearance is resolved from: its own options and the organization's, each over its brand (ADR-0163 §3). */
export interface WidgetAppearanceLevels {
  readonly product: WidgetAppearanceLevel;
  readonly productBrand?: BrandLevel;
  readonly organization: WidgetAppearanceLevel;
  readonly organizationBrand?: BrandLevel;
}

/** One level: what the surface sets for itself over the brand of the same level, colour by colour and logo by logo. */
function overBrand(surface: WidgetAppearanceLevel, brand: BrandLevel = {}): WidgetAppearanceLevel {
  return {
    ...brand,
    ...surface,
    colors: { light: { ...brand.colors?.light, ...surface.colors?.light }, dark: { ...brand.colors?.dark, ...surface.colors?.dark } },
    logo: { ...brand.logo, ...surface.logo },
  };
}

type BaseColors = Pick<ResolvedWidgetColors, 'accent' | 'accentInk' | 'ink' | 'surface'>;

/** The Tasuke palette (`packages/widget/src/theme/theme.ts`): the base colours only; the edge and the header derive after inheritance. */
const BASE_PALETTES: Readonly<Record<WidgetPalette, BaseColors>> = {
  light: { accent: '#1e3a8a', accentInk: '#ffffff', ink: '#111827', surface: '#ffffff' },
  dark: { accent: '#a5b4fc', accentInk: '#12172b', ink: '#e8eaf4', surface: '#12172b' },
};

/** The widget's default edge: `color-mix(in srgb, ink 51%, surface)`. */
const EDGE_INK_WEIGHT = 0.51;

const DEFAULT_OPTIONS = { radius: 10, font: 'brand', variant: 'case', tasu: true, seal: true, theme: 'light' } as const;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** A colour as the API stores it (lower case), or `undefined` for anything that is not `#rrggbb`: the API refuses those, so a preview treats them as unset. */
const hexOf = (value: string | undefined): string | undefined => (value !== undefined && HEX_COLOR.test(value) ? value.toLowerCase() : undefined);

const channelOf = (color: string, index: number): number => Number.parseInt(color.slice(1 + index * 2, 3 + index * 2), 16);

/** `color-mix(in srgb, a weight, b)`, rounded per channel as the API rounds it. */
function mix(a: string, b: string, weightOfA: number): string {
  const channels = [0, 1, 2].map((index) => Math.round(channelOf(a, index) * weightOfA + channelOf(b, index) * (1 - weightOfA)));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function resolveColors(palette: WidgetPalette, { product, organization }: Pick<WidgetAppearanceLevels, 'product' | 'organization'>): ResolvedWidgetColors {
  const own: WidgetAppearanceLevelColorsLight = product.colors?.[palette] ?? {};
  const inherited: WidgetAppearanceLevelColorsLight = organization.colors?.[palette] ?? {};
  const pick = (role: WidgetColorRole): string | undefined => hexOf(own[role]) ?? hexOf(inherited[role]);
  const base = BASE_PALETTES[palette];
  const accent = pick('accent') ?? base.accent;
  const accentInk = pick('accentInk') ?? base.accentInk;
  const ink = pick('ink') ?? base.ink;
  const surface = pick('surface') ?? base.surface;
  return {
    accent,
    accentInk,
    ink,
    surface,
    edge: pick('edge') ?? mix(ink, surface, EDGE_INK_WEIGHT),
    headerBackground: pick('headerBackground') ?? accent,
    headerInk: pick('headerInk') ?? accentInk,
  };
}

/**
 * Product > its brand > organization > its brand > Tasuke default, option by option; within the colours, role by role and theme by theme. An edge or header colour left unset derives from
 * the resolved colours of its theme, and a missing dark logo is the light one (§21). What the host page sets (§19) is the widget's to apply, never here.
 */
export function resolveWidgetAppearance(levels: WidgetAppearanceLevels): ResolvedWidgetAppearance {
  const product = overBrand(levels.product, levels.productBrand);
  const organization = overBrand(levels.organization, levels.organizationBrand);
  const lightLogo = product.logo?.light ?? organization.logo?.light ?? null;
  return {
    colors: { light: resolveColors('light', { product, organization }), dark: resolveColors('dark', { product, organization }) },
    radius: product.radius ?? organization.radius ?? DEFAULT_OPTIONS.radius,
    font: product.font ?? organization.font ?? DEFAULT_OPTIONS.font,
    variant: product.variant ?? organization.variant ?? DEFAULT_OPTIONS.variant,
    tasu: product.tasu ?? organization.tasu ?? DEFAULT_OPTIONS.tasu,
    seal: product.seal ?? organization.seal ?? DEFAULT_OPTIONS.seal,
    theme: product.theme ?? organization.theme ?? DEFAULT_OPTIONS.theme,
    logo: { light: lightLogo, dark: product.logo?.dark ?? organization.logo?.dark ?? lightLogo },
  };
}

/** Internal to the SDK. */
export function deepFreeze<T extends object>(value: T): T {
  for (const nested of Object.values(value)) if (typeof nested === 'object' && nested !== null) deepFreeze(nested as object);
  return Object.freeze(value);
}

/** The appearance with nothing set at any level: the Tasuke defaults. */
export const DEFAULT_WIDGET_APPEARANCE: ResolvedWidgetAppearance = deepFreeze(resolveWidgetAppearance({ product: {}, organization: {} }));
