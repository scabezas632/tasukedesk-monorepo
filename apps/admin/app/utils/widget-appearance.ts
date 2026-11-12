import type {
  OrganizationWidgetAppearance,
  ProductWidgetAppearance,
  ResolvedWidgetAppearance,
  WidgetAppearanceBreaksProductsProblemProductsItem,
  WidgetAppearanceLevel,
  WidgetAppearanceOptions,
  WidgetColorRole,
  WidgetContrastViolation,
  WidgetFont,
  WidgetPalette,
  WidgetTheme,
  WidgetVariant,
} from '@tasuke/sdk';
import { MAX_WIDGET_RADIUS, MIN_WIDGET_RADIUS, WIDGET_COLOR_ROLES, WIDGET_PALETTES, resolveWidgetAppearance } from '@tasuke/sdk';
import { problemCode, problemContrastBreaks, problemContrastViolations, problemFieldErrors } from './problem';
import type { ProblemFieldError } from './problem';

/**
 * The state of the product «Widget» page and of the organization's «Apariencia del widget» (ADR-0107 §17, §20, §22): a draft of one level's own options, whether
 * each one is inherited or custom, the preview of the draft and the refusals of a save mapped to their fields. No UI here. The API stays the authority: it
 * resolves, validates and checks the contrast on save.
 */

/**
 * A view as the page state reads it: one level's own options, the level above it and the result. The product's view is the API's as it is; the organization's
 * has no level above it but the Tasuke defaults (`organizationWidgetView`).
 */
export type WidgetAppearanceView = ProductWidgetAppearance;

/** The organization's view (`{ options, resolved }`) as the page state reads it: nothing above it, so every option it leaves out is the Tasuke default. */
export const organizationWidgetView = (view: OrganizationWidgetAppearance): WidgetAppearanceView => ({ options: view.options, organization: {}, resolved: view.resolved });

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

/** A colour of one theme, keyed as the contrast violations name it (`colors.light.accent`). */
export type WidgetColorKey = `colors.${WidgetPalette}.${WidgetColorRole}`;
export const WIDGET_SCALAR_KEYS = ['theme', 'variant', 'font', 'radius', 'tasu', 'seal'] as const;
export type WidgetScalarKey = (typeof WIDGET_SCALAR_KEYS)[number];
/** One option of the page: what can be inherited or customized on its own. The logos are not options: they change through their own routes (§21). */
export type WidgetOptionKey = WidgetScalarKey | WidgetColorKey;

export const WIDGET_COLOR_KEYS: readonly WidgetColorKey[] = WIDGET_PALETTES.flatMap((palette) => WIDGET_COLOR_ROLES.map((role): WidgetColorKey => `colors.${palette}.${role}`));
export const WIDGET_OPTION_KEYS: readonly WidgetOptionKey[] = [...WIDGET_SCALAR_KEYS, ...WIDGET_COLOR_KEYS];

interface ScalarDraftValues {
  readonly theme: WidgetTheme;
  readonly variant: WidgetVariant;
  readonly font: WidgetFont;
  /** As typed in its number field: checked by `draftErrors` before the PUT. */
  readonly radius: string;
  readonly tasu: boolean;
  readonly seal: boolean;
}
/** The value of an option in the draft: a colour as typed (`#rrggbb` once valid), the radius as typed, the other options as the API names them. */
export type WidgetDraftValue<K extends WidgetOptionKey> = K extends WidgetColorKey ? string : K extends WidgetScalarKey ? ScalarDraftValues[K] : never;

/** The product's own options, one key per option: a key that is absent is inherited (from the organization, else the Tasuke default). */
export type WidgetAppearanceDraft = { readonly [K in WidgetOptionKey]?: WidgetDraftValue<K> };

export type WidgetOptionState = 'inherited' | 'custom';

const isColorKey = (key: WidgetOptionKey): key is WidgetColorKey => key.startsWith('colors.');
const colorPathOf = (key: WidgetColorKey): readonly [WidgetPalette, WidgetColorRole] => key.split('.').slice(1) as unknown as readonly [WidgetPalette, WidgetColorRole];

/** What a level sets for an option, as a draft value; `undefined` when the level leaves it out. */
function levelValue<K extends WidgetOptionKey>(level: WidgetAppearanceLevel, key: K): WidgetDraftValue<K> | undefined {
  if (isColorKey(key)) {
    const [palette, role] = colorPathOf(key);
    return level.colors?.[palette]?.[role] as WidgetDraftValue<K> | undefined;
  }
  const scalar: WidgetScalarKey = key;
  const value = level[scalar];
  return (key === 'radius' && typeof value === 'number' ? String(value) : value) as WidgetDraftValue<K> | undefined;
}

/** The value an option takes in a resolved appearance, as a draft value. */
function resolvedValue<K extends WidgetOptionKey>(resolved: ResolvedWidgetAppearance, key: K): WidgetDraftValue<K> {
  if (isColorKey(key)) {
    const [palette, role] = colorPathOf(key);
    return resolved.colors[palette][role] as WidgetDraftValue<K>;
  }
  const scalar: WidgetScalarKey = key;
  const value = resolved[scalar];
  return (key === 'radius' ? String(value) : value) as WidgetDraftValue<K>;
}

/** The draft of a loaded view: the product's own options only, so each absent one shows as inherited. */
export function widgetDraftOf(view: WidgetAppearanceView): WidgetAppearanceDraft {
  const entries = WIDGET_OPTION_KEYS.flatMap((key) => {
    const value = levelValue(view.options, key);
    return value === undefined ? [] : [[key, value] as const];
  });
  return Object.fromEntries(entries);
}

export const optionState = (draft: WidgetAppearanceDraft, key: WidgetOptionKey): WidgetOptionState => (draft[key] === undefined ? 'inherited' : 'custom');

/** Where an inherited option comes from: «Heredado de la organización» when the organization sets it, else the Tasuke default. */
export const inheritedSource = (view: WidgetAppearanceView, key: WidgetOptionKey): 'organization' | 'default' =>
  levelValue(view.organization, key) === undefined ? 'default' : 'organization';

export function setOption<K extends WidgetOptionKey>(draft: WidgetAppearanceDraft, key: K, value: WidgetDraftValue<K>): WidgetAppearanceDraft {
  return { ...draft, [key]: value };
}

/** «Volver a heredar»: the option leaves the draft and takes the organization's value, or the default. */
export function inheritOption(draft: WidgetAppearanceDraft, key: WidgetOptionKey): WidgetAppearanceDraft {
  return Object.fromEntries(Object.entries(draft).filter(([name]) => name !== key));
}

/** «Personalizar»: the option joins the draft at the value it shows now (the preview's), so nothing on screen changes; a custom option keeps its value. */
export function customizeOption(draft: WidgetAppearanceDraft, key: WidgetOptionKey, view: WidgetAppearanceView): WidgetAppearanceDraft {
  return draft[key] === undefined ? setOption(draft, key, resolvedValue(resolvedPreview(draft, view), key)) : draft;
}

/**
 * «Personalizar colores»: every colour of one theme joins the draft at the value the preview shows now, all read from the same preview, so a derived header or
 * edge keeps the value it showed and nothing on screen changes. Custom colours and the other theme stay as they are.
 */
export function customizePalette(draft: WidgetAppearanceDraft, palette: WidgetPalette, view: WidgetAppearanceView): WidgetAppearanceDraft {
  const shown = resolvedPreview(draft, view).colors[palette];
  return WIDGET_COLOR_ROLES.reduce<WidgetAppearanceDraft>((next, role) => {
    const key: WidgetColorKey = `colors.${palette}.${role}`;
    return next[key] === undefined ? setOption(next, key, shown[role]) : next;
  }, draft);
}

/** The value an option shows: its own as typed when custom, else the value it resolves to. */
export function optionValue<K extends WidgetOptionKey>(draft: WidgetAppearanceDraft, view: WidgetAppearanceView, key: K): WidgetDraftValue<K> {
  return (draft[key] as WidgetDraftValue<K> | undefined) ?? resolvedValue(resolvedPreview(draft, view), key);
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const RADIUS = /^\d{1,2}$/;

const normalizedColor = (value: string): string => value.trim().toLowerCase();
const radiusOf = (value: string): number | undefined => {
  const trimmed = value.trim();
  const radius = RADIUS.test(trimmed) ? Number(trimmed) : Number.NaN;
  return radius >= MIN_WIDGET_RADIUS && radius <= MAX_WIDGET_RADIUS ? radius : undefined;
};

export type WidgetDraftError = 'INVALID_COLOR' | 'INVALID_RADIUS';

/** The options that cannot be sent as they are: a colour that is not `#rrggbb`, a radius that is not a whole number from 0 to 24. Empty when the draft can be saved. */
export function draftErrors(draft: WidgetAppearanceDraft): Partial<Record<WidgetOptionKey, WidgetDraftError>> {
  const errors: Partial<Record<WidgetOptionKey, WidgetDraftError>> = {};
  for (const key of WIDGET_COLOR_KEYS) {
    const value = draft[key];
    if (value !== undefined && !HEX_COLOR.test(value.trim())) errors[key] = 'INVALID_COLOR';
  }
  if (draft.radius !== undefined && radiusOf(draft.radius) === undefined) errors.radius = 'INVALID_RADIUS';
  return errors;
}

/** The draft as one level of the API, with only its valid values (an invalid one is left out, so it inherits). */
function levelOf(draft: WidgetAppearanceDraft): WidgetAppearanceOptions {
  const colors: Partial<Record<WidgetPalette, Partial<Record<WidgetColorRole, string>>>> = {};
  for (const key of WIDGET_COLOR_KEYS) {
    const value = draft[key];
    if (value === undefined || !HEX_COLOR.test(value.trim())) continue;
    const [palette, role] = colorPathOf(key);
    colors[palette] = { ...colors[palette], [role]: normalizedColor(value) };
  }
  const radius = draft.radius === undefined ? undefined : radiusOf(draft.radius);
  return {
    ...(draft.theme === undefined ? {} : { theme: draft.theme }),
    ...(draft.variant === undefined ? {} : { variant: draft.variant }),
    ...(draft.font === undefined ? {} : { font: draft.font }),
    ...(radius === undefined ? {} : { radius }),
    ...(draft.tasu === undefined ? {} : { tasu: draft.tasu }),
    ...(draft.seal === undefined ? {} : { seal: draft.seal }),
    ...(Object.keys(colors).length === 0 ? {} : { colors }),
  };
}

/**
 * The appearance the widget would show with this draft saved: the draft over the organization over the Tasuke defaults, as the API resolves it (the SDK's
 * resolver). A value still being typed shows the inherited one. The logos are the saved ones: they change only through their own routes.
 */
export function resolvedPreview(draft: WidgetAppearanceDraft, view: WidgetAppearanceView): ResolvedWidgetAppearance {
  const product: WidgetAppearanceLevel = { ...levelOf(draft), ...(view.options.logo === undefined ? {} : { logo: view.options.logo }) };
  return resolveWidgetAppearance({ product, organization: view.organization });
}

/** One canonical text per draft: colours in lower case, values trimmed, keys sorted, so a draft that would save the same options reads the same. */
function canonicalDraft(draft: WidgetAppearanceDraft): string {
  const entries = WIDGET_OPTION_KEYS.flatMap((key): Array<readonly [WidgetOptionKey, string | number | boolean]> => {
    const value = draft[key];
    if (value === undefined) return [];
    if (typeof value !== 'string') return [[key, value]];
    return [[key, isColorKey(key) ? normalizedColor(value) : (radiusOf(value) ?? value.trim())]];
  });
  return JSON.stringify(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Whether the draft would change what the product has saved: compared canonically, so case, spaces and key order do not count. */
export const isDraftDirty = (draft: WidgetAppearanceDraft, view: WidgetAppearanceView): boolean => canonicalDraft(draft) !== canonicalDraft(widgetDraftOf(view));

export type WidgetSaveBody = { readonly ok: true; readonly body: WidgetAppearanceOptions } | { readonly ok: false; readonly errors: Partial<Record<WidgetOptionKey, WidgetDraftError>> };

/** The body of the PUT (the product's own options, replacing the saved ones), or the options to fix first. The page never sends an invalid colour or radius. */
export function saveBodyOf(draft: WidgetAppearanceDraft): WidgetSaveBody {
  const errors = draftErrors(draft);
  return Object.keys(errors).length === 0 ? { ok: true, body: levelOf(draft) } : { ok: false, errors };
}

/**
 * What a refused save says about one option. `contrast`: the pairs it breaks and the API's closest passing colour (the first violation's). Applying an accent
 * suggestion fixes that pair only (the accent also paints the header and the status tint), so another pair may fail on the next save: the API re-checks every
 * pair then and stays authoritative. `invalid`: the shape the API refused (`VALIDATION_FAILED`), with its issue code.
 */
export type WidgetFieldProblem =
  | { readonly kind: 'contrast'; readonly violations: readonly WidgetContrastViolation[]; readonly suggestion: string }
  | { readonly kind: 'invalid'; readonly code?: string };

export interface WidgetFieldProblems {
  readonly fields: Partial<Record<WidgetOptionKey, WidgetFieldProblem>>;
  /** Whether the refusal named something no option of the page shows: the page then says the save failed without a field to point to. */
  readonly unplaced: boolean;
}

const OPTION_KEYS: ReadonlySet<string> = new Set(WIDGET_OPTION_KEYS);
const isOptionKey = (value: string): value is WidgetOptionKey => OPTION_KEYS.has(value);

/** `#/colors/light/accent` (or `/colors/light/accent`) as `colors.light.accent`; `undefined` for a pointer to anything that is not an option of the page. */
const keyOfPointer = (pointer: string): WidgetOptionKey | undefined => {
  const key = pointer.replace(/^#?\//, '').split('/').join('.');
  return isOptionKey(key) ? key : undefined;
};

/** The violations of a 422 `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` and the pointers of a `VALIDATION_FAILED`, each put on the option it names. */
export function widgetFieldProblems({ violations = [], fieldErrors = [] }: { readonly violations?: readonly WidgetContrastViolation[]; readonly fieldErrors?: readonly ProblemFieldError[] }): WidgetFieldProblems {
  const fields: Partial<Record<WidgetOptionKey, WidgetFieldProblem>> = {};
  let unplaced = false;
  for (const violation of violations) {
    if (!isOptionKey(violation.field)) {
      unplaced = true;
      continue;
    }
    const current = fields[violation.field];
    fields[violation.field] = current?.kind === 'contrast' ? { ...current, violations: [...current.violations, violation] } : { kind: 'contrast', violations: [violation], suggestion: violation.suggestion };
  }
  for (const error of fieldErrors) {
    const key = keyOfPointer(error.pointer);
    if (key === undefined) unplaced = true;
    else if (fields[key] === undefined) fields[key] = error.code === undefined ? { kind: 'invalid' } : { kind: 'invalid', code: error.code };
  }
  return { fields, unplaced };
}

export interface WidgetAppearanceRefusal extends WidgetFieldProblems {
  readonly code: string;
  /**
   * The products an organization change would leave without contrast (422 `WIDGET_APPEARANCE_BREAKS_PRODUCTS`), each with its own failing pairs. They are listed,
   * never put on the organization's fields: a pair fails over the product's own colours, not the organization's.
   */
  readonly products?: readonly WidgetAppearanceBreaksProductsProblemProductsItem[];
}

/**
 * A failed save as the BFF forwarded it: its code and its problems by option. A contrast refusal with no violation the page can place is `unplaced`, since the
 * save was still refused.
 */
export function widgetAppearanceRefusal(error: unknown): WidgetAppearanceRefusal {
  const code = problemCode(error);
  const violations = problemContrastViolations(error);
  const problems = widgetFieldProblems({ ...(violations === undefined ? {} : { violations }), fieldErrors: problemFieldErrors(error) });
  const unplaced = problems.unplaced || (code === 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT' && Object.keys(problems.fields).length === 0);
  const products = problemContrastBreaks(error);
  return { code, ...problems, unplaced, ...(products === undefined ? {} : { products }) };
}
