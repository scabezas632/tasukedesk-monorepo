import type {
  BrandColorRole,
  BrandLevel,
  BrandOptions,
  OrganizationBrand,
  OrganizationPublicPages,
  OrganizationWidgetAppearance,
  ProductBrand,
  ProductContrastWarnings,
  ProductPublicPages,
  ProductWidgetAppearance,
  PublicPageBackground,
  PublicPageHeader,
  PublicPageLevel,
  PublicPageOptions,
  PublicPageRating,
  PublicPageText,
  PublicPageTextLevel,
  ResolvedPublicPages,
  ResolvedWidgetAppearance,
  TasuCategory,
  WidgetAppearanceLevel,
  WidgetAppearanceOptions,
  WidgetContrastWarning,
  WidgetFont,
  WidgetPalette,
  WidgetTheme,
  WidgetVariant,
} from '@tasuke/sdk';
import { BRAND_COLOR_ROLES, DEFAULT_WIDGET_APPEARANCE, MAX_WIDGET_RADIUS, MIN_WIDGET_RADIUS, PUBLIC_PAGE_TEXT_LIMITS, WIDGET_PALETTES, firstHighlight, resolvePublicPages, resolveWidgetAppearance } from '@tasuke/sdk';
import { problemCode, problemFieldErrors } from './problem';
import type { ProblemFieldError } from './problem';

/**
 * The state of the product «Widget» page and of the organization's «Apariencia del widget» (ADR-0107 §17, §20, §22, ADR-0119): a draft of one level's own
 * options, whether each one is inherited or custom, the preview of the draft, the contrast warnings of the saved view and the refusals of a save mapped to their
 * fields. ADR-0163: a brand and the public pages are edited by the same state, each with its own options. No UI here. The API stays the authority: it resolves, validates and measures the contrast; a pair below its contrast is a warning, never a refusal.
 */

/** One level's own options, of the widget, of a brand or of the public pages: each page only ever holds those of what it edits. */
export type AppearanceLevel = Omit<WidgetAppearanceLevel & PublicPageLevel, 'colors'> & Pick<BrandLevel, 'colors' | 'tasuCategory'>;
export type AppearanceOptions = Omit<WidgetAppearanceOptions & PublicPageOptions, 'colors'> & Pick<BrandOptions, 'colors' | 'tasuCategory'>;

/**
 * A view as the page state reads it: one level's own options, the level above it, the result and the pairs of that result below their contrast. The product's
 * view is the API's as it is; the organization's has no level above it but the Tasuke defaults, and lists the products that inherit it below their contrast
 * (`organizationWidgetView`).
 */
export type WidgetAppearanceView = Pick<ProductWidgetAppearance, 'resolved' | 'contrastWarnings'> & {
  readonly options: AppearanceLevel;
  readonly organization: AppearanceLevel;
  /** ADR-0163 §3: the brand of the product, under its own options; a group and the organization have none here. */
  readonly brand?: BrandLevel;
  /** The brand of the organization, under everything but the Tasuke defaults. */
  readonly organizationBrand?: BrandLevel;
  readonly productContrastWarnings?: readonly ProductContrastWarnings[];
};

/** The organization's view as the page state reads it: nothing above it but its own brand, so an option neither sets is the Tasuke default. */
export const organizationWidgetView = (view: OrganizationWidgetAppearance): WidgetAppearanceView => ({
  options: view.options,
  organization: {},
  organizationBrand: view.brand,
  resolved: view.resolved,
  contrastWarnings: view.contrastWarnings,
  productContrastWarnings: view.productContrastWarnings,
});

/** A brand as the same page state reads it (ADR-0163 §1): the brand of the organization is all a product's inherits; the options of a surface show their defaults. */
export const brandView = (view: ProductBrand | OrganizationBrand): WidgetAppearanceView => ({
  options: view.options,
  organization: {},
  organizationBrand: 'organization' in view ? view.organization : {},
  resolved: { ...DEFAULT_WIDGET_APPEARANCE, ...view.resolved },
  contrastWarnings: view.contrastWarnings,
  ...('productContrastWarnings' in view ? { productContrastWarnings: view.productContrastWarnings } : {}),
});

/** The public pages as the same page state reads them (ADR-0163 §5): the options of the widget show their defaults, which these pages never offer. */
export const publicPagesView = (view: ProductPublicPages | OrganizationPublicPages): WidgetAppearanceView => {
  const { colors, radius, logo, theme } = view.resolved;
  const above = 'organization' in view ? { organization: view.organization, brand: view.brand, organizationBrand: view.organizationBrand } : { organization: {}, organizationBrand: view.brand };
  return { options: view.options, ...above, resolved: { ...DEFAULT_WIDGET_APPEARANCE, colors, radius, logo, theme }, contrastWarnings: view.contrastWarnings };
};

/**
 * «Reintentar» on a widget appearance page reads the workspace and the view again, each on its own: one failing never stops the other. It never rejects; it
 * answers the workspace's rejection, which the page keeps as its error until a later retry answers, or `undefined` once the workspace answered.
 */
export async function retryWidgetReads(workspace: () => Promise<unknown>, view: () => Promise<unknown> | undefined): Promise<unknown> {
  const [settled] = await Promise.allSettled([Promise.resolve().then(workspace), Promise.resolve().then(view)]);
  return settled.status === 'rejected' ? settled.reason : undefined;
}

/** The «Reintentar» of a widget page: `run` retries both reads, `forget` drops a settled failure once the workspace answered by another read. */
export interface LatestWidgetRetry {
  readonly run: () => Promise<void>;
  readonly forget: () => void;
}
/**
 * Retries that overlap settle last-wins: only the latest one hands `settle` its workspace failure (or `undefined`), so an earlier retry that rejects late never
 * brings back an error a later one cleared. `forget` settles `undefined` at once, clearing a failure already settled; a retry still in flight keeps its outcome,
 * since its own workspace reads may answer before another of them fails.
 */
export function latestWidgetRetry(workspace: () => Promise<unknown>, view: () => Promise<unknown> | undefined, settle: (failure: unknown) => void): LatestWidgetRetry {
  let latest = 0;
  return {
    async run() {
      const mine = ++latest;
      const failure = await retryWidgetReads(workspace, view);
      if (mine === latest) settle(failure);
    },
    forget() {
      settle(undefined);
    },
  };
}

/** What wears the brand in its preview, one at a time. */
export const BRAND_SURFACES = ['widget', 'survey', 'form', 'academy'] as const;
export type BrandSurface = (typeof BRAND_SURFACES)[number];
/** The screens of the widget in its preview, one at a time. */
export const WIDGET_VIEWS = ['home', 'empty', 'thread', 'solved'] as const;
export type WidgetView = (typeof WIDGET_VIEWS)[number];

/** A colour of one theme, keyed as the contrast warnings name it (`colors.light.accent`). The highlight (ADR-0182 §1) is only of a brand: the other levels never hold it. */
export type WidgetColorKey = `colors.${WidgetPalette}.${BrandColorRole}`;
/** The category of Tasu (ADR-0185 §1) is only of a brand too: the other levels never hold it. */
export const WIDGET_SCALAR_KEYS = ['theme', 'variant', 'font', 'radius', 'tasu', 'seal', 'tasuCategory'] as const;
export type WidgetScalarKey = (typeof WIDGET_SCALAR_KEYS)[number];
/** ADR-0163 §5: what only the public pages have. */
const PAGE_SCALAR_KEYS = ['header', 'background', 'rating'] as const;
export type PageScalarKey = (typeof PAGE_SCALAR_KEYS)[number];
export const PAGE_LANGUAGES = ['es', 'en'] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];
/** The texts of a page, in the order the API lists them. */
export const PAGE_TEXTS = Object.keys(PUBLIC_PAGE_TEXT_LIMITS) as readonly PublicPageText[];
/** One text in one language: each inherits on its own. */
export type PageTextKey = `texts.${PageLanguage}.${PublicPageText}`;
export type PageOptionKey = PageScalarKey | PageTextKey;
/** One option of the page: what can be inherited or customized on its own. The logos are not options: they change through their own routes (§21). */
export type WidgetOptionKey = WidgetScalarKey | WidgetColorKey | PageOptionKey;

export const WIDGET_COLOR_KEYS: readonly WidgetColorKey[] = WIDGET_PALETTES.flatMap((palette) => BRAND_COLOR_ROLES.map((role): WidgetColorKey => `colors.${palette}.${role}`));
export const WIDGET_OPTION_KEYS: readonly WidgetOptionKey[] = [...WIDGET_SCALAR_KEYS, ...WIDGET_COLOR_KEYS];
const PAGE_TEXT_KEYS: readonly PageTextKey[] = PAGE_LANGUAGES.flatMap((language) => PAGE_TEXTS.map((text): PageTextKey => `texts.${language}.${text}`));
/** Every option a page of this state may edit. */
const ALL_OPTION_KEYS: readonly WidgetOptionKey[] = [...WIDGET_OPTION_KEYS, ...PAGE_SCALAR_KEYS, ...PAGE_TEXT_KEYS];

interface ScalarDraftValues {
  readonly theme: WidgetTheme;
  readonly variant: WidgetVariant;
  readonly font: WidgetFont;
  /** As typed in its number field: checked by `draftErrors` before the PUT. */
  readonly radius: string;
  readonly tasu: boolean;
  readonly seal: boolean;
  readonly tasuCategory: TasuCategory;
}
interface PageDraftValues {
  readonly header: PublicPageHeader;
  readonly background: PublicPageBackground;
  readonly rating: PublicPageRating;
}
/** The value of an option in the draft: a colour as typed (`#rrggbb` once valid), the radius and a text as typed, the other options as the API names them. */
export type WidgetDraftValue<K extends WidgetOptionKey> = K extends WidgetColorKey | PageTextKey ? string : K extends WidgetScalarKey ? ScalarDraftValues[K] : K extends PageScalarKey ? PageDraftValues[K] : never;

/** The product's own options, one key per option: a key that is absent is inherited (from the organization, else the Tasuke default). */
export type WidgetAppearanceDraft = { readonly [K in WidgetOptionKey]?: WidgetDraftValue<K> };

export type WidgetOptionState = 'inherited' | 'custom';

const isColorKey = (key: WidgetOptionKey): key is WidgetColorKey => key.startsWith('colors.');
const colorPathOf = (key: WidgetColorKey): readonly [WidgetPalette, BrandColorRole] => key.split('.').slice(1) as unknown as readonly [WidgetPalette, BrandColorRole];

const isTextKey = (key: WidgetOptionKey): key is PageTextKey => key.startsWith('texts.');
const isPageKey = (key: WidgetOptionKey): key is PageOptionKey => isTextKey(key) || (PAGE_SCALAR_KEYS as readonly string[]).includes(key);
export const textPathOf = (key: PageTextKey): readonly [PageLanguage, PublicPageText] => key.split('.').slice(1) as unknown as readonly [PageLanguage, PublicPageText];

/** What a level sets for an option, as a draft value; `undefined` when the level leaves it out. */
function levelValue<K extends WidgetOptionKey>(level: AppearanceLevel, key: K): WidgetDraftValue<K> | undefined {
  if (isColorKey(key)) {
    const [palette, role] = colorPathOf(key);
    return level.colors?.[palette]?.[role] as WidgetDraftValue<K> | undefined;
  }
  if (isTextKey(key)) {
    const [language, text] = textPathOf(key);
    return level.texts?.[language]?.[text] as WidgetDraftValue<K> | undefined;
  }
  const scalar: WidgetScalarKey | PageScalarKey = key;
  const value = level[scalar];
  return (key === 'radius' && typeof value === 'number' ? String(value) : value) as WidgetDraftValue<K> | undefined;
}

/** The value an option takes with this draft saved, as a draft value; empty for a highlight that no level has. */
function resolvedValue<K extends WidgetOptionKey>(draft: WidgetAppearanceDraft, view: WidgetAppearanceView, key: K): WidgetDraftValue<K> {
  if (isPageKey(key)) {
    const { header, background, rating, texts } = resolvedPages(draft, view);
    return levelValue({ header, background, rating, texts }, key) as WidgetDraftValue<K>;
  }
  const resolved = resolvedPreview(draft, view);
  if (isColorKey(key)) {
    const [palette, role] = colorPathOf(key);
    return (resolved.colors[palette][role] ?? '') as WidgetDraftValue<K>;
  }
  const scalar: WidgetScalarKey = key;
  const value = resolved[scalar];
  return (key === 'radius' ? String(value) : value) as WidgetDraftValue<K>;
}

/** The draft of a loaded view: the product's own options only, so each absent one shows as inherited. */
export function widgetDraftOf(view: WidgetAppearanceView): WidgetAppearanceDraft {
  const entries = ALL_OPTION_KEYS.flatMap((key) => {
    const value = levelValue(view.options, key);
    return value === undefined ? [] : [[key, value] as const];
  });
  return Object.fromEntries(entries);
}

export const optionState = (draft: WidgetAppearanceDraft, key: WidgetOptionKey): WidgetOptionState => (draft[key] === undefined ? 'inherited' : 'custom');

/** The levels an option may be inherited from, the closest first (ADR-0163 §3). */
const INHERITED_LEVELS = ['brand', 'organization', 'organizationBrand'] as const;
export type WidgetInheritSource = (typeof INHERITED_LEVELS)[number] | 'default';

/** Where an inherited option comes from: the closest level that sets it, else the Tasuke default. */
export const inheritedSource = (view: WidgetAppearanceView, key: WidgetOptionKey): WidgetInheritSource =>
  INHERITED_LEVELS.find((level) => levelValue(view[level] ?? {}, key) !== undefined) ?? 'default';

/** Where a logo the level does not set comes from; `undefined` when no level has one. */
export const inheritedLogoSource = (view: WidgetAppearanceView, theme: WidgetPalette): WidgetInheritSource | undefined =>
  INHERITED_LEVELS.find((level) => view[level]?.logo?.[theme] !== undefined);

export function setOption<K extends WidgetOptionKey>(draft: WidgetAppearanceDraft, key: K, value: WidgetDraftValue<K>): WidgetAppearanceDraft {
  return { ...draft, [key]: value };
}

/** «Volver a heredar»: the option leaves the draft and takes the organization's value, or the default. */
export function inheritOption(draft: WidgetAppearanceDraft, key: WidgetOptionKey): WidgetAppearanceDraft {
  return Object.fromEntries(Object.entries(draft).filter(([name]) => name !== key));
}

/** «Personalizar»: the option joins the draft at the value it shows now (the preview's), so nothing on screen changes; a custom option keeps its value. A highlight that no level has starts in an amber. */
export function customizeOption(draft: WidgetAppearanceDraft, key: WidgetOptionKey, view: WidgetAppearanceView): WidgetAppearanceDraft {
  if (draft[key] !== undefined) return draft;
  const shown = resolvedValue(draft, view, key);
  return setOption(draft, key, shown === '' && isColorKey(key) ? firstHighlight(resolvedPreview(draft, view).colors[colorPathOf(key)[0]]) : shown);
}

/**
 * «Personalizar colores»: every colour of one theme joins the draft at the value the preview shows now, all read from the same preview, so a derived header or
 * edge keeps the value it showed and nothing on screen changes. Custom colours and the other theme stay as they are, and so does a highlight that no level has.
 * `roles`: those the page edits; the highlight of the brand is in what a widget resolves to, but only a brand takes it (ADR-0182 §1).
 */
export function customizePalette(draft: WidgetAppearanceDraft, palette: WidgetPalette, view: WidgetAppearanceView, roles: readonly BrandColorRole[]): WidgetAppearanceDraft {
  const shown = resolvedPreview(draft, view).colors[palette];
  return roles.reduce<WidgetAppearanceDraft>((next, role) => {
    const key: WidgetColorKey = `colors.${palette}.${role}`;
    const value = shown[role];
    return next[key] === undefined && value !== undefined ? setOption(next, key, value) : next;
  }, draft);
}

/** The value an option shows: its own as typed when custom, else the value it resolves to. */
export function optionValue<K extends WidgetOptionKey>(draft: WidgetAppearanceDraft, view: WidgetAppearanceView, key: K): WidgetDraftValue<K> {
  return (draft[key] as WidgetDraftValue<K> | undefined) ?? resolvedValue(draft, view, key);
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const RADIUS = /^\d{1,2}$/;

const normalizedColor = (value: string): string => value.trim().toLowerCase();
const radiusOf = (value: string): number | undefined => {
  const trimmed = value.trim();
  const radius = RADIUS.test(trimmed) ? Number(trimmed) : Number.NaN;
  return radius >= MIN_WIDGET_RADIUS && radius <= MAX_WIDGET_RADIUS ? radius : undefined;
};

/** What is wrong with a text as typed; the spaces around it are never saved. */
const textErrorOf = (key: PageTextKey, value: string): 'EMPTY_TEXT' | 'TEXT_TOO_LONG' | undefined => {
  const { length } = value.trim();
  return length === 0 ? 'EMPTY_TEXT' : length > PUBLIC_PAGE_TEXT_LIMITS[textPathOf(key)[1]] ? 'TEXT_TOO_LONG' : undefined;
};

export type WidgetDraftError = 'INVALID_COLOR' | 'INVALID_RADIUS' | 'EMPTY_TEXT' | 'TEXT_TOO_LONG';

/** The options that cannot be sent as they are: a colour that is not `#rrggbb`, a radius that is not a whole number from 0 to 24, a text that is empty or too long. Empty when the draft can be saved. */
export function draftErrors(draft: WidgetAppearanceDraft): Partial<Record<WidgetOptionKey, WidgetDraftError>> {
  const errors: Partial<Record<WidgetOptionKey, WidgetDraftError>> = {};
  for (const key of WIDGET_COLOR_KEYS) {
    const value = draft[key];
    if (value !== undefined && !HEX_COLOR.test(value.trim())) errors[key] = 'INVALID_COLOR';
  }
  if (draft.radius !== undefined && radiusOf(draft.radius) === undefined) errors.radius = 'INVALID_RADIUS';
  for (const key of PAGE_TEXT_KEYS) {
    const value = draft[key];
    const error = value === undefined ? undefined : textErrorOf(key, value);
    if (error !== undefined) errors[key] = error;
  }
  return errors;
}

/** The draft as one level of the API, with only its valid values (an invalid one is left out, so it inherits). */
function levelOf(draft: WidgetAppearanceDraft): AppearanceOptions {
  const colors: Partial<Record<WidgetPalette, Partial<Record<BrandColorRole, string>>>> = {};
  for (const key of WIDGET_COLOR_KEYS) {
    const value = draft[key];
    if (value === undefined || !HEX_COLOR.test(value.trim())) continue;
    const [palette, role] = colorPathOf(key);
    colors[palette] = { ...colors[palette], [role]: normalizedColor(value) };
  }
  const texts: Partial<Record<PageLanguage, PublicPageTextLevel>> = {};
  for (const key of PAGE_TEXT_KEYS) {
    const value = draft[key];
    if (value === undefined || textErrorOf(key, value) !== undefined) continue;
    const [language, text] = textPathOf(key);
    texts[language] = { ...texts[language], [text]: value.trim() };
  }
  const radius = draft.radius === undefined ? undefined : radiusOf(draft.radius);
  return {
    ...(draft.theme === undefined ? {} : { theme: draft.theme }),
    ...(draft.variant === undefined ? {} : { variant: draft.variant }),
    ...(draft.font === undefined ? {} : { font: draft.font }),
    ...(radius === undefined ? {} : { radius }),
    ...(draft.tasu === undefined ? {} : { tasu: draft.tasu }),
    ...(draft.seal === undefined ? {} : { seal: draft.seal }),
    ...(draft.tasuCategory === undefined ? {} : { tasuCategory: draft.tasuCategory }),
    ...(Object.keys(colors).length === 0 ? {} : { colors }),
    ...(draft.header === undefined ? {} : { header: draft.header }),
    ...(draft.background === undefined ? {} : { background: draft.background }),
    ...(draft.rating === undefined ? {} : { rating: draft.rating }),
    ...(Object.keys(texts).length === 0 ? {} : { texts }),
  };
}

/**
 * The appearance the widget would show with this draft saved: the draft over the organization over the Tasuke defaults, as the API resolves it (the SDK's
 * resolver). A value still being typed shows the inherited one. The logos are the saved ones: they change only through their own routes.
 */
export const resolvedPreview = (draft: WidgetAppearanceDraft, view: WidgetAppearanceView): ResolvedWidgetAppearance => resolveWidgetAppearance(levelsOf(draft, view));
/** The same for the public pages (ADR-0163 §5), with their header, background, rating and texts. */
export const resolvedPages = (draft: WidgetAppearanceDraft, view: WidgetAppearanceView): ResolvedPublicPages => resolvePublicPages(levelsOf(draft, view));

const levelsOf = (draft: WidgetAppearanceDraft, view: WidgetAppearanceView): Record<'product' | 'organization', AppearanceLevel> & Record<'productBrand' | 'organizationBrand', BrandLevel> => ({
  product: { ...levelOf(draft), ...(view.options.logo === undefined ? {} : { logo: view.options.logo }) },
  productBrand: view.brand ?? {},
  organization: view.organization,
  organizationBrand: view.organizationBrand ?? {},
});

/** One canonical text per draft: colours in lower case, values trimmed, keys sorted, so a draft that would save the same options reads the same. */
function canonicalDraft(draft: WidgetAppearanceDraft): string {
  const entries = ALL_OPTION_KEYS.flatMap((key): Array<readonly [WidgetOptionKey, string | number | boolean]> => {
    const value = draft[key];
    if (value === undefined) return [];
    if (typeof value !== 'string') return [[key, value]];
    return [[key, isColorKey(key) ? normalizedColor(value) : key === 'radius' ? (radiusOf(value) ?? value.trim()) : value.trim()]];
  });
  return JSON.stringify(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Whether the draft would change what the product has saved: compared canonically, so case, spaces and key order do not count. */
export const isDraftDirty = (draft: WidgetAppearanceDraft, view: WidgetAppearanceView): boolean => canonicalDraft(draft) !== canonicalDraft(widgetDraftOf(view));

export type WidgetSaveBody = { readonly ok: true; readonly body: AppearanceOptions } | { readonly ok: false; readonly errors: Partial<Record<WidgetOptionKey, WidgetDraftError>> };

/** The body of the PUT (the product's own options, replacing the saved ones), or the options to fix first. The page never sends an invalid colour or radius. */
export function saveBodyOf(draft: WidgetAppearanceDraft): WidgetSaveBody {
  const errors = draftErrors(draft);
  return Object.keys(errors).length === 0 ? { ok: true, body: levelOf(draft) } : { ok: false, errors };
}

const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined);
const CONTRAST_FIELD = /^colors\.(light|dark)\.[a-zA-Z]+$/;
const SUGGESTION = /^#[0-9a-f]{6}$/;

/**
 * Only a warning whose field is a colour of its own theme and whose suggestion is `#rrggbb`: the panel paints the suggestion beside that field and writes it on
 * «Usar», so nothing else is ever taken for one. A field of a role the page does not know is kept, and said without a field (`unplaced`).
 */
const isWarning = (value: unknown): value is WidgetContrastWarning => {
  const entry = record(value);
  return (
    (entry?.theme === 'light' || entry?.theme === 'dark') &&
    typeof entry.pair === 'string' &&
    typeof entry.ratio === 'number' &&
    typeof entry.required === 'number' &&
    typeof entry.field === 'string' &&
    CONTRAST_FIELD.exec(entry.field)?.[1] === entry.theme &&
    typeof entry.suggestion === 'string' &&
    SUGGESTION.test(entry.suggestion)
  );
};
/** The warnings of a list that can be read, item by item (one of a newer API, or malformed, is left out); empty when the value is not a list. */
const warningsIn = (value: unknown): WidgetContrastWarning[] => (Array.isArray(value) ? value.filter(isWarning) : []);

/** What the saved view says about one colour below its contrast (ADR-0119): the pairs it misses and the API's closest passing colour (the first warning's). */
export interface WidgetContrastAdvice {
  readonly warnings: readonly WidgetContrastWarning[];
  readonly suggestion: string;
}

export interface WidgetContrastAdvices {
  readonly fields: Partial<Record<WidgetColorKey, WidgetContrastAdvice>>;
  /** Whether a warning named a colour no option of the page shows: the page then still says that some colour misses its contrast. */
  readonly unplaced: boolean;
}

const COLOR_KEYS: ReadonlySet<string> = new Set(WIDGET_COLOR_KEYS);
const isColorOptionKey = (value: string): value is WidgetColorKey => COLOR_KEYS.has(value);

/**
 * The contrast warnings of a view, each put on the colour it names. Applying an accent suggestion fixes that pair only (the accent also paints the header and the
 * tints), so another pair may miss its contrast after the next save: the API measures every pair then. Never a reason not to save.
 */
export function widgetContrastAdvice(view: WidgetAppearanceView): WidgetContrastAdvices {
  const fields: Partial<Record<WidgetColorKey, WidgetContrastAdvice>> = {};
  let unplaced = false;
  for (const warning of warningsIn(view.contrastWarnings)) {
    if (!isColorOptionKey(warning.field)) {
      unplaced = true;
      continue;
    }
    const current = fields[warning.field];
    fields[warning.field] = current === undefined ? { warnings: [warning], suggestion: warning.suggestion } : { ...current, warnings: [...current.warnings, warning] };
  }
  return { fields, unplaced };
}

/**
 * The products and groups that inherit the organization's view below their contrast, each named in full with the warnings that can be read (it may end with
 * none, and it is still listed). A product without its id, name or list is left out. Empty for a product's view.
 */
export function widgetProductWarnings(view: WidgetAppearanceView): ProductContrastWarnings[] {
  const listed: unknown = view.productContrastWarnings;
  return (Array.isArray(listed) ? listed : []).flatMap((value: unknown) => {
    const entry = record(value);
    return typeof entry?.productId === 'string' && typeof entry.productName === 'string' && Array.isArray(entry.contrastWarnings)
      ? [{ productId: entry.productId, productName: entry.productName, contrastWarnings: warningsIn(entry.contrastWarnings) }]
      : [];
  });
}

/** What a refused save says about one option: the shape the API refused (`VALIDATION_FAILED`), with its issue code. Contrast never refuses a save (ADR-0119). */
export interface WidgetFieldProblem {
  readonly kind: 'invalid';
  readonly code?: string;
}

export interface WidgetFieldProblems {
  readonly fields: Partial<Record<WidgetOptionKey, WidgetFieldProblem>>;
  /** Whether the refusal named something no option of the page shows: the page then says the save failed without a field to point to. */
  readonly unplaced: boolean;
}

const OPTION_KEYS: ReadonlySet<string> = new Set(ALL_OPTION_KEYS);
const isOptionKey = (value: string): value is WidgetOptionKey => OPTION_KEYS.has(value);

/** `#/colors/light/accent` (or `/colors/light/accent`) as `colors.light.accent`; `undefined` for a pointer to anything that is not an option of the page. */
const keyOfPointer = (pointer: string): WidgetOptionKey | undefined => {
  const key = pointer.replace(/^#?\//, '').split('/').join('.');
  return isOptionKey(key) ? key : undefined;
};

/** The pointers of a `VALIDATION_FAILED`, each put on the option it names. */
export function widgetFieldProblems({ fieldErrors = [] }: { readonly fieldErrors?: readonly ProblemFieldError[] }): WidgetFieldProblems {
  const fields: Partial<Record<WidgetOptionKey, WidgetFieldProblem>> = {};
  let unplaced = false;
  for (const error of fieldErrors) {
    const key = keyOfPointer(error.pointer);
    if (key === undefined) unplaced = true;
    else if (fields[key] === undefined) fields[key] = error.code === undefined ? { kind: 'invalid' } : { kind: 'invalid', code: error.code };
  }
  return { fields, unplaced };
}

export interface WidgetAppearanceRefusal extends WidgetFieldProblems {
  readonly code: string;
}

/** A failed save as the BFF forwarded it: its code and its problems by option. */
export function widgetAppearanceRefusal(error: unknown): WidgetAppearanceRefusal {
  return { code: problemCode(error), ...widgetFieldProblems({ fieldErrors: problemFieldErrors(error) }) };
}
