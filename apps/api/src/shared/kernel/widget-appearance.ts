import type { HexColor } from './color-contrast.js';
import { closestPassingColor, contrastRatio, mix, parseHexColor, relativeLuminance } from './color-contrast.js';
import type { Result } from './result.js';
import { Err, Ok } from './result.js';

// ADR-0107 §15, §19–22: the look of the customer widget, kept by the organization and by each product. Framework-free; storage and HTTP live elsewhere.

declare const brand: unique symbol;

/** ADR-0107 §21: an opaque reference to an uploaded logo; the file store resolves it to a public URL. */
export type WidgetLogoRef = string & { readonly [brand]: 'WidgetLogoRef' };

/** The only cast: the parser and the mappers call it with a value they already know is a logo reference. */
export const WidgetLogoRef = (value: string): WidgetLogoRef => value as WidgetLogoRef;

/** Safe in a URL path segment and a file name; long enough for a content hash. */
const LOGO_REF = /^[A-Za-z0-9_-]{1,128}$/;

export const WidgetFont = { BRAND: 'brand', HOST: 'host' } as const;
export type WidgetFont = (typeof WidgetFont)[keyof typeof WidgetFont];

export const WidgetVariant = { CASE: 'case', CHAT: 'chat' } as const;
export type WidgetVariant = (typeof WidgetVariant)[keyof typeof WidgetVariant];

/** ADR-0097: the theme the widget starts in; `auto` follows the visitor's system. */
export const WidgetTheme = { LIGHT: 'light', DARK: 'dark', AUTO: 'auto' } as const;
export type WidgetTheme = (typeof WidgetTheme)[keyof typeof WidgetTheme];

/** The two palettes every appearance carries: colours and logos exist once per palette. */
/** ADR-0185 §1: which company Tasu, the mascot, is dressed for. Another one is its name here and its images (`tools/brand/tasu-copies.py`). */
export const TasuCategory = { GENERAL: 'general', CONSTRUCTION: 'construction' } as const;
export type TasuCategory = (typeof TasuCategory)[keyof typeof TasuCategory];

export const WidgetPalette = { LIGHT: 'light', DARK: 'dark' } as const;
export type WidgetPalette = (typeof WidgetPalette)[keyof typeof WidgetPalette];
const PALETTES: readonly WidgetPalette[] = Object.values(WidgetPalette);

export const WIDGET_COLOR_ROLES = ['accent', 'accentInk', 'ink', 'surface', 'edge', 'headerBackground', 'headerInk'] as const;
export type WidgetColorRole = (typeof WIDGET_COLOR_ROLES)[number];

export const MIN_WIDGET_RADIUS = 0;
export const MAX_WIDGET_RADIUS = 24;

export type WidgetColorOptions = { readonly [R in WidgetColorRole]?: HexColor };
/** ADR-0182 §1: `highlight` is what the brand chose for the portal of the academy, and `highlightInk` what is written on it: both or neither, since it is optional. */
export type ResolvedWidgetColors = { readonly [R in WidgetColorRole]: HexColor } & { readonly highlight?: HexColor; readonly highlightInk?: HexColor };

/** One level of the appearance (organization or product). A field left out is not set at this level and inherits (ADR-0107 §22). */
export interface WidgetAppearanceOptions {
  readonly colors?: { readonly [P in WidgetPalette]?: WidgetColorOptions };
  readonly radius?: number;
  readonly font?: WidgetFont;
  readonly variant?: WidgetVariant;
  readonly tasu?: boolean;
  readonly seal?: boolean;
  readonly theme?: WidgetTheme;
  readonly logo?: { readonly [P in WidgetPalette]?: WidgetLogoRef };
}

/** ADR-0163 §1: the options of the brand that the widget and the public pages take from it, and each may replace. */
const SHARED_BRAND_OPTIONS = ['colors', 'radius', 'logo'] as const;
export type SharedBrandOption = (typeof SHARED_BRAND_OPTIONS)[number];
/** The options of the look that belong to the company: those, and the category of Tasu, which no surface replaces (ADR-0185 §1). */
export const BRAND_OPTIONS = [...SHARED_BRAND_OPTIONS, 'tasuCategory'] as const;
export type BrandOption = (typeof BRAND_OPTIONS)[number];
/** The colours of the brand: those that the widget and the public pages may replace, and the one only the portal of the academy uses (ADR-0182 §1). */
const BRAND_COLOR_ROLES = [...WIDGET_COLOR_ROLES, 'highlight'] as const;
type BrandColorRole = (typeof BRAND_COLOR_ROLES)[number];
export type BrandColorOptions = { readonly [R in BrandColorRole]?: HexColor };
/** One level of the brand (organization or product). A field left out inherits. */
export type BrandOptions = Omit<Pick<WidgetAppearanceOptions, SharedBrandOption>, 'colors'> & { readonly colors?: { readonly [P in WidgetPalette]?: BrandColorOptions }; readonly tasuCategory?: TasuCategory };
/** The brand with every option decided. */
export type ResolvedBrand = Pick<ResolvedWidgetAppearance, BrandOption>;

/** Every option decided: what the public read hands the widget (ADR-0107 §18). `null` logo: none at any level. */
export interface ResolvedWidgetAppearance {
  readonly colors: { readonly [P in WidgetPalette]: ResolvedWidgetColors };
  readonly radius: number;
  readonly font: WidgetFont;
  readonly variant: WidgetVariant;
  readonly tasu: boolean;
  readonly seal: boolean;
  readonly theme: WidgetTheme;
  readonly logo: { readonly [P in WidgetPalette]: WidgetLogoRef | null };
  readonly tasuCategory: TasuCategory;
}

export type WidgetAppearanceProblemReason =
  | 'MALFORMED'
  | 'UNKNOWN_FIELD'
  | 'INVALID_COLOR'
  | 'INVALID_RADIUS'
  | 'INVALID_FONT'
  | 'INVALID_VARIANT'
  | 'INVALID_FLAG'
  | 'INVALID_THEME'
  | 'INVALID_LOGO'
  | 'INVALID_OPTION'
  | 'INVALID_TEXT';

/** The dotted path of the refused input (`colors.light.accent`; `appearance` for the whole body). Never a value or a key the client sent (golden rule 7). */
export interface WidgetAppearanceProblem {
  readonly field: string;
  readonly reason: WidgetAppearanceProblemReason;
}

export type Parsed<T> = Result<T, WidgetAppearanceProblem>;
export const problem = (field: string, reason: WidgetAppearanceProblemReason): Parsed<never> => Err({ field, reason });

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A plain object with only the allowed keys; an unknown key is named by its container, not by itself. */
function recordAt(value: unknown, field: string, allowed: readonly string[]): Parsed<Record<string, unknown>> {
  if (!isRecord(value)) return problem(field, 'MALFORMED');
  if (Object.keys(value).some((key) => !allowed.includes(key))) return problem(field, 'UNKNOWN_FIELD');
  return Ok(value);
}

/** Copies the present, parsed entries of a group; a group left empty is dropped. */
export function parseGroup<K extends string, V>(raw: unknown, field: string, keys: readonly K[], parseEntry: (value: unknown, field: string) => Parsed<V | undefined>): Parsed<Partial<Record<K, V>> | undefined> {
  const record = recordAt(raw, field, keys);
  if (record.isErr()) return record;
  const group: Partial<Record<K, V>> = {};
  for (const key of keys) {
    const value = record.unwrap()[key];
    if (value === undefined) continue;
    const entry = parseEntry(value, `${field}.${key}`);
    if (entry.isErr()) return entry;
    const parsed = entry.unwrap();
    if (parsed !== undefined) group[key] = parsed;
  }
  return Ok(Object.keys(group).length === 0 ? undefined : group);
}

const parseColor = (value: unknown, field: string): Parsed<HexColor> => {
  const color = typeof value === 'string' ? parseHexColor(value) : undefined;
  return color?.isSome() === true ? Ok(color.unwrap()) : problem(field, 'INVALID_COLOR');
};

const parseLogo = (value: unknown, field: string): Parsed<WidgetLogoRef> =>
  typeof value === 'string' && LOGO_REF.test(value) ? Ok(WidgetLogoRef(value)) : problem(field, 'INVALID_LOGO');

const parseColors = (value: unknown, field: string): Parsed<WidgetColorOptions | undefined> => parseGroup(value, field, WIDGET_COLOR_ROLES, parseColor);
const parseBrandColors = (value: unknown, field: string): Parsed<BrandColorOptions | undefined> => parseGroup(value, field, BRAND_COLOR_ROLES, parseColor);

export function parseOneOf<T extends string>(allowed: Readonly<Record<string, T>>, reason: WidgetAppearanceProblemReason) {
  const values: readonly string[] = Object.values(allowed);
  return (value: unknown, field: string): Parsed<T> => (typeof value === 'string' && values.includes(value) ? Ok(value as T) : problem(field, reason));
}

const parseFlag = (value: unknown, field: string): Parsed<boolean> => (typeof value === 'boolean' ? Ok(value) : problem(field, 'INVALID_FLAG'));

const parseRadius = (value: unknown, field: string): Parsed<number> =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_WIDGET_RADIUS && value <= MAX_WIDGET_RADIUS ? Ok(value) : problem(field, 'INVALID_RADIUS');

/** The parser of each option, by its name: the public pages take some of them too (ADR-0163 §5). */
export const OPTION_PARSERS = {
  colors: (value: unknown, field: string) => parseGroup(value, field, PALETTES, parseColors),
  radius: parseRadius,
  font: parseOneOf(WidgetFont, 'INVALID_FONT'),
  variant: parseOneOf(WidgetVariant, 'INVALID_VARIANT'),
  tasu: parseFlag,
  seal: parseFlag,
  theme: parseOneOf(WidgetTheme, 'INVALID_THEME'),
  logo: (value: unknown, field: string) => parseGroup(value, field, PALETTES, parseLogo),
} as const;

/**
 * Normalises and validates one level of the appearance from untrusted input (ADR-0107 §15, §21): strict keys, `#rrggbb` colours in lower case, a whole
 * radius of 0–24 px. Only a left-out field means «inherit»; `null` is refused like any other wrong value. Contrast is checked on the resolved result
 * (`contrastWarnings`), never here, since a pair can mix two levels (§22).
 */
export function parseWidgetAppearance(input: unknown): Result<WidgetAppearanceOptions, WidgetAppearanceProblem> {
  return parseLevel(input, 'appearance', OPTION_PARSERS);
}

/** ADR-0163 §1: one level of the brand, with the formats and limits of the widget appearance, the highlight (ADR-0182 §1) and the category of Tasu (ADR-0185 §1); an option of a surface (font, theme...) is refused. */
export function parseBrand(input: unknown): Result<BrandOptions, WidgetAppearanceProblem> {
  const { radius, logo } = OPTION_PARSERS;
  return parseLevel<BrandOptions>(input, 'brand', { colors: (value, field) => parseGroup(value, field, PALETTES, parseBrandColors), radius, logo, tasuCategory: parseOneOf(TasuCategory, 'INVALID_OPTION') });
}

/** One level of a look, called `name` in a problem: only the options that have a parser, each parsed by its own. An option its parser leaves empty sets nothing. */
export function parseLevel<T extends object>(input: unknown, name: string, parsers: { readonly [K in keyof T]-?: (value: unknown, field: string) => Parsed<T[K] | undefined> }): Parsed<T> {
  const options = Object.keys(parsers) as (keyof T & string)[];
  const record = recordAt(input, name, options);
  if (record.isErr()) return record;
  const parsed: Partial<T> = {};
  for (const option of options) {
    const value = record.unwrap()[option];
    if (value === undefined) continue;
    const result = parsers[option](value, option);
    if (result.isErr()) return result;
    const entry = result.unwrap();
    if (entry !== undefined) parsed[option] = entry;
  }
  return Ok(parsed as T);
}

const color = (value: string): HexColor => parseHexColor(value).unwrap();

/** The Tasuke palette (`packages/widget/src/theme/theme.ts`): the base colours only; edge and header are derived after inheritance. */
const BASE_PALETTES: { readonly [P in WidgetPalette]: Pick<ResolvedWidgetColors, 'accent' | 'accentInk' | 'ink' | 'surface'> } = Object.freeze({
  light: { accent: color('#1e3a8a'), accentInk: color('#ffffff'), ink: color('#111827'), surface: color('#ffffff') },
  dark: { accent: color('#a5b4fc'), accentInk: color('#12172b'), ink: color('#e8eaf4'), surface: color('#12172b') },
});

/** The widget's default edge: `color-mix(in srgb, ink 51%, surface)`. */
const EDGE_INK_WEIGHT = 0.51;
/** The tint behind the status block (ADR-0107 §20): `color-mix(in srgb, accent 10%, surface)`. */
const STATUS_TINT_ACCENT_WEIGHT = 0.1;
/** The tint of the customer's own message cards (ADR-0119 §5, `--_customer-tint`): `color-mix(in srgb, accent 30%, surface)`. */
const CUSTOMER_TINT_ACCENT_WEIGHT = 0.3;

const DEFAULT_OPTIONS = {
  radius: 10,
  font: WidgetFont.BRAND,
  variant: WidgetVariant.CASE,
  tasu: true,
  seal: true,
  theme: WidgetTheme.LIGHT,
  tasuCategory: TasuCategory.GENERAL,
} as const;

/** The levels a surface of a product resolves from (ADR-0163 §3). A group has no brand: its own options take the place of `product`. */
export interface AppearanceLevels {
  readonly product: WidgetAppearanceOptions;
  readonly productBrand?: BrandOptions;
  readonly organization: WidgetAppearanceOptions;
  readonly organizationBrand?: BrandOptions;
}

type BrandedOptions = Omit<WidgetAppearanceOptions, 'colors'> & Pick<BrandOptions, 'colors' | 'tasuCategory'>;

/** A surface over the brand of its own level: option by option, and within the colours and the logos entry by entry. */
export function overBrand(surface: WidgetAppearanceOptions, brandOptions: BrandOptions = {}): BrandedOptions {
  const light = { ...brandOptions.colors?.light, ...surface.colors?.light };
  const dark = { ...brandOptions.colors?.dark, ...surface.colors?.dark };
  const colors = { ...(isEmpty(light) ? {} : { light }), ...(isEmpty(dark) ? {} : { dark }) };
  const logo = { ...brandOptions.logo, ...surface.logo };
  return { ...brandOptions, ...surface, ...(isEmpty(colors) ? {} : { colors }), ...(isEmpty(logo) ? {} : { logo }) };
}

const isEmpty = (group: object): boolean => Object.keys(group).length === 0;

type Levels = { readonly product: BrandedOptions; readonly organization: BrandedOptions };

const WHITE = color('#ffffff');

/** What is written on a colour when nobody chooses it (ADR-0182 §1, ADR-0183): the ink or white, whichever reads best. In a dark theme the ink is light, and the dark one is the surface. */
function inkOver(background: HexColor, { ink, surface }: Pick<ResolvedWidgetColors, 'ink' | 'surface'>): HexColor {
  const dark = relativeLuminance(ink) < relativeLuminance(surface) ? ink : surface;
  return contrastRatio(dark, background) >= contrastRatio(WHITE, background) ? dark : WHITE;
}

/** ADR-0183: the same colours, with a header of its own and what reads best on it. */
export const withHeader = (colors: ResolvedWidgetColors, headerBackground: HexColor): ResolvedWidgetColors => ({ ...colors, headerBackground, headerInk: inkOver(headerBackground, colors) });

function resolveColors(palette: WidgetPalette, { product, organization }: Levels): ResolvedWidgetColors {
  const own = product.colors?.[palette] ?? {};
  const inherited = organization.colors?.[palette] ?? {};
  const pick = (role: BrandColorRole): HexColor | undefined => own[role] ?? inherited[role];
  const base = BASE_PALETTES[palette];
  const accent = pick('accent') ?? base.accent;
  const accentInk = pick('accentInk') ?? base.accentInk;
  const ink = pick('ink') ?? base.ink;
  const surface = pick('surface') ?? base.surface;
  const highlight = pick('highlight');
  return {
    accent,
    accentInk,
    ink,
    surface,
    edge: pick('edge') ?? mix(ink, surface, EDGE_INK_WEIGHT),
    headerBackground: pick('headerBackground') ?? accent,
    headerInk: pick('headerInk') ?? accentInk,
    ...(highlight === undefined ? {} : { highlight, highlightInk: inkOver(highlight, { ink, surface }) }),
  };
}

/**
 * ADR-0163 §3 over ADR-0107 §22: the surface of the product > its brand > the surface of the organization > its brand > Tasuke default, option by option; within the colours, role by role. The edge and the header colours left
 * unset derive from the resolved colours of the same palette, and a missing dark logo falls back to the light one (§21). What the host page sets
 * (§19) is applied by the widget, never here.
 */
export function resolveWidgetAppearance(appearance: AppearanceLevels): ResolvedWidgetAppearance {
  const levels: Levels = { product: overBrand(appearance.product, appearance.productBrand), organization: overBrand(appearance.organization, appearance.organizationBrand) };
  const { product, organization } = levels;
  const lightLogo = product.logo?.light ?? organization.logo?.light ?? null;
  return {
    colors: { light: resolveColors('light', levels), dark: resolveColors('dark', levels) },
    radius: product.radius ?? organization.radius ?? DEFAULT_OPTIONS.radius,
    font: product.font ?? organization.font ?? DEFAULT_OPTIONS.font,
    variant: product.variant ?? organization.variant ?? DEFAULT_OPTIONS.variant,
    tasu: product.tasu ?? organization.tasu ?? DEFAULT_OPTIONS.tasu,
    seal: product.seal ?? organization.seal ?? DEFAULT_OPTIONS.seal,
    theme: product.theme ?? organization.theme ?? DEFAULT_OPTIONS.theme,
    logo: { light: lightLogo, dark: product.logo?.dark ?? organization.logo?.dark ?? lightLogo },
    tasuCategory: product.tasuCategory ?? organization.tasuCategory ?? DEFAULT_OPTIONS.tasuCategory,
  };
}

/** ADR-0163 §3: the brand of a product over the organization's over the Tasuke default; with `product` empty, the organization's own. */
export function resolveBrand({ product, organization }: { readonly product: BrandOptions; readonly organization: BrandOptions }): ResolvedBrand {
  const { colors, radius, logo, tasuCategory } = resolveWidgetAppearance({ product: {}, productBrand: product, organization: {}, organizationBrand: organization });
  return { colors, radius, logo, tasuCategory };
}

/** ADR-0163: an appearance saved before the brand existed, as the brand and the options of the widget it becomes. Together they resolve to the same look. */
export function splitBrand({ colors, radius, logo, ...widget }: WidgetAppearanceOptions): { readonly brand: BrandOptions; readonly widget: WidgetAppearanceOptions } {
  return { brand: { ...(colors === undefined ? {} : { colors }), ...(radius === undefined ? {} : { radius }), ...(logo === undefined ? {} : { logo }) }, widget };
}

/** Which options of the brand differ between two levels: what the audit trail names, never their values. */
export function changedBrandOptions(before: BrandOptions, after: BrandOptions): BrandOption[] {
  return changedOptions(BRAND_OPTIONS, before, after);
}

/** Which of these options differ between two levels, whatever the order of their keys. */
export function changedOptions<K extends string>(options: readonly K[], before: { readonly [O in K]?: unknown }, after: { readonly [O in K]?: unknown }): K[] {
  return options.filter((option) => canonicalJson({ value: before[option] }) !== canonicalJson({ value: after[option] }));
}

/** The logos a level names, in either theme. */
export function logosOf(options: BrandOptions): WidgetLogoRef[] {
  return [options.logo?.light, options.logo?.dark].filter((ref) => ref !== undefined);
}

/**
 * JSON with the keys of every object sorted, at every depth (arrays keep their order): two values that differ only in the order their keys were written
 * give the same text. For plain JSON values (no `undefined` inside arrays, no cycles).
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Whether two levels of the appearance set the same options to the same values, whatever the order of their keys: a save of the same options is a no-op. */
export function sameWidgetAppearance(a: WidgetAppearanceOptions, b: WidgetAppearanceOptions): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** Freezes a plain value and every object inside it: a shared constant no caller can change by reaching into a group. */
export function deepFreeze<T extends object>(value: T): T {
  for (const nested of Object.values(value)) if (typeof nested === 'object' && nested !== null) deepFreeze(nested as object);
  return Object.freeze(value);
}

export const DEFAULT_WIDGET_APPEARANCE: ResolvedWidgetAppearance = deepFreeze(resolveWidgetAppearance({ product: {}, organization: {} }));

/** The pairs checked on read and on save (ADR-0107 §20, ADR-0119), foreground on background. */
export const WidgetContrastPair = {
  INK_ON_SURFACE: 'ink/surface',
  ACCENT_INK_ON_ACCENT: 'accentInk/accent',
  ACCENT_ON_SURFACE: 'accent/surface',
  HEADER_INK_ON_HEADER: 'headerInk/headerBackground',
  INK_ON_STATUS_TINT: 'ink/statusTint',
  INK_ON_CUSTOMER_TINT: 'ink/customerTint',
  EDGE_ON_SURFACE: 'edge/surface',
  HIGHLIGHT_ON_HEADER: 'highlight/headerBackground',
  INK_ON_HIGHLIGHT: 'highlightInk/highlight',
} as const;
export type WidgetContrastPair = (typeof WidgetContrastPair)[keyof typeof WidgetContrastPair];

/** WCAG AA for text, and for non-text UI such as the edge. */
const TEXT_CONTRAST = 4.5;
const UI_CONTRAST = 3;

/** The colour a warning names as its field: the one of the pair the panel offers to change. */
export type WidgetContrastField = `colors.${WidgetPalette}.${EditableRole}`;

/** ADR-0119: a resolved pair below its ratio. A recommendation for the panel, never a reason to refuse a save. */
export interface WidgetContrastWarning {
  readonly theme: WidgetPalette;
  readonly pair: WidgetContrastPair;
  /** Rounded DOWN to two decimals, so a pair below its ratio never reads as passing (4.49, not 4.5). */
  readonly ratio: number;
  readonly required: number;
  /** The editable colour of the pair (`colors.<theme>.<role>`). */
  readonly field: WidgetContrastField;
  /** The closest colour to the field's that reaches `required` on the other colour of the pair (`closestPassingColor`); it fixes this pair only. */
  readonly suggestion: HexColor;
}

type EditableRole = 'ink' | 'accentInk' | 'accent' | 'headerInk' | 'edge' | 'highlight';
type Pair = readonly [WidgetContrastPair, EditableRole, HexColor, HexColor, number];

/**
 * Each pair as [pair, editable role, foreground, background, required]. The editable side is the foreground the panel suggests a change for: the edge, the ink,
 * the accent ink and the header ink over their backgrounds, the ink over the status tint and the customer tint (both follow the accent and the surface), and the accent for the
 * links on the surface. A suggestion for the accent fixes the link pair only: the accent also paints the header background and the status tint.
 */
function pairsOf(colors: ResolvedWidgetColors): readonly Pair[] {
  const statusTint = mix(colors.accent, colors.surface, STATUS_TINT_ACCENT_WEIGHT);
  const customerTint = mix(colors.accent, colors.surface, CUSTOMER_TINT_ACCENT_WEIGHT);
  return [
    [WidgetContrastPair.INK_ON_SURFACE, 'ink', colors.ink, colors.surface, TEXT_CONTRAST],
    [WidgetContrastPair.ACCENT_INK_ON_ACCENT, 'accentInk', colors.accentInk, colors.accent, TEXT_CONTRAST],
    [WidgetContrastPair.ACCENT_ON_SURFACE, 'accent', colors.accent, colors.surface, TEXT_CONTRAST],
    [WidgetContrastPair.HEADER_INK_ON_HEADER, 'headerInk', colors.headerInk, colors.headerBackground, TEXT_CONTRAST],
    [WidgetContrastPair.INK_ON_STATUS_TINT, 'ink', colors.ink, statusTint, TEXT_CONTRAST],
    [WidgetContrastPair.INK_ON_CUSTOMER_TINT, 'ink', colors.ink, customerTint, TEXT_CONTRAST],
    [WidgetContrastPair.EDGE_ON_SURFACE, 'edge', colors.edge, colors.surface, UI_CONTRAST],
  ];
}

/** ADR-0182 §1: the highlight is told from the header it is over, and what is written on it reads. The ink is not chosen, so the colour to change is the highlight in both. */
function highlightPairsOf({ highlight, highlightInk, headerBackground }: ResolvedWidgetColors): readonly Pair[] {
  if (highlight === undefined || highlightInk === undefined) return [];
  return [
    [WidgetContrastPair.HIGHLIGHT_ON_HEADER, 'highlight', highlight, headerBackground, UI_CONTRAST],
    [WidgetContrastPair.INK_ON_HIGHLIGHT, 'highlight', highlight, highlightInk, TEXT_CONTRAST],
  ];
}

type Colors = Pick<ResolvedWidgetAppearance, 'colors'>;

/**
 * ADR-0107 §20, §22 with ADR-0119: the resolved pairs that miss their ratio, light palette first, each with its editable field and a passing suggestion; empty when
 * every pair passes. Warnings only: whatever they say, the appearance is saved.
 */
export const contrastWarnings = (resolved: Colors): WidgetContrastWarning[] => warningsOf(resolved, pairsOf);

/** The same for «Marca», with the highlight, that the widget and the public pages do not use (ADR-0182 §1). */
export const brandContrastWarnings = (resolved: Colors): WidgetContrastWarning[] => warningsOf(resolved, (colors) => [...pairsOf(colors), ...highlightPairsOf(colors)]);

function warningsOf(resolved: Colors, pairs: (colors: ResolvedWidgetColors) => readonly Pair[]): WidgetContrastWarning[] {
  return PALETTES.flatMap((theme) =>
    pairs(resolved.colors[theme]).flatMap(([pair, role, foreground, background, required]) => {
      const ratio = contrastRatio(foreground, background);
      if (ratio >= required) return [];
      const field: WidgetContrastField = `colors.${theme}.${role}`;
      return [{ theme, pair, ratio: Math.floor(ratio * 100) / 100, required, field, suggestion: closestPassingColor(foreground, background, required) }];
    }),
  );
}
