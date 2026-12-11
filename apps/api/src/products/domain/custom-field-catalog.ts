import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { FILE_CATEGORIES, MAX_CUSTOM_FIELD_FILES } from '../../shared/kernel/file-category.js';
import type { FileCategory } from '../../shared/kernel/file-category.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import {
  CustomFieldArchivedError,
  CustomFieldConditionInvalidError,
  CustomFieldControlsOthersError,
  CustomFieldKeyTakenError,
  CustomFieldLimitReachedError,
  CustomFieldNotFoundError,
  CustomFieldSharedWithOrganizationError,
  CustomFieldUnificationIneligibleError,
  CustomFieldUnificationNotFoundError,
  CustomFieldUnifyingError,
  InvalidCustomFieldDataError,
} from './custom-field.errors.js';
import type { CustomFieldConditionProblem, CustomFieldUnificationProblem } from './custom-field.errors.js';
import { OrganizationCustomFieldArchivedError } from './organization-custom-field.errors.js';

/**
 * ADR-0118 §2: the types of a custom field. Fixed for the life of a field. A `MULTI_SELECT` holds several options of the field (phase 3, Q8); a `FILE` holds
 * attachments of the ticket (ADR-0143): `MANUAL` only, it never controls a condition and has a file count and categories (`maxFiles`, `accepts`).
 */
export const CustomFieldType = { TEXT: 'TEXT', NUMBER: 'NUMBER', DATE: 'DATE', CHECKBOX: 'CHECKBOX', SELECT: 'SELECT', MULTI_SELECT: 'MULTI_SELECT', FILE: 'FILE' } as const;
export type CustomFieldType = (typeof CustomFieldType)[keyof typeof CustomFieldType];
export const CUSTOM_FIELD_TYPES: readonly CustomFieldType[] = Object.values(CustomFieldType);
/** The types a field may be added with: every type (phase 3 opened `MULTI_SELECT`). */
export const ACCEPTED_CUSTOM_FIELD_TYPES: readonly CustomFieldType[] = CUSTOM_FIELD_TYPES;
/** The types whose values are options of the field. */
const OPTION_TYPES: readonly CustomFieldType[] = [CustomFieldType.SELECT, CustomFieldType.MULTI_SELECT];

/**
 * ADR-0118 §2: who knows the value. `MANUAL`, the customer writes it; `SUGGESTED`, the product preloads a value the customer confirms or changes (§7);
 * `CONTEXT`, the product sends it and only agents read it (§8). Fixed for the life of a field.
 */
export const CustomFieldFill = { MANUAL: 'MANUAL', SUGGESTED: 'SUGGESTED', CONTEXT: 'CONTEXT' } as const;
export type CustomFieldFill = (typeof CustomFieldFill)[keyof typeof CustomFieldFill];
export const CUSTOM_FIELD_FILLS: readonly CustomFieldFill[] = Object.values(CustomFieldFill);

/**
 * ADR-0118 §2, §7: where the options of a SELECT come from: `STATIC`, written by an admin in the catalog, or `HOST`, sent by the product in the customer's token.
 * Every field that is not HOST is STATIC (a TEXT included: it simply has no options), so a document stored before sources existed reads as STATIC.
 */
export const CustomFieldSource = { STATIC: 'STATIC', HOST: 'HOST' } as const;
export type CustomFieldSource = (typeof CustomFieldSource)[keyof typeof CustomFieldSource];
export const CUSTOM_FIELD_SOURCES: readonly CustomFieldSource[] = Object.values(CustomFieldSource);

/** ADR-0118 §8: how a `CONTEXT` value reaches the API: `PAGE`, given unsigned by the page (diagnosis only), or `TOKEN`, signed in the customer's token. Immutable. */
export const CustomFieldTrust = { PAGE: 'PAGE', TOKEN: 'TOKEN' } as const;
export type CustomFieldTrust = (typeof CustomFieldTrust)[keyof typeof CustomFieldTrust];
export const CUSTOM_FIELD_TRUSTS: readonly CustomFieldTrust[] = Object.values(CustomFieldTrust);
/** ADR-0118 §8 (decided 2026-11-20): a `CONTEXT` field is a TEXT, a NUMBER or a SELECT with static options. */
export const CONTEXT_CUSTOM_FIELD_TYPES: readonly CustomFieldType[] = [CustomFieldType.TEXT, CustomFieldType.NUMBER, CustomFieldType.SELECT];
/** ADR-0118 §8: a TEXT `CONTEXT` value has at most 200 characters (a form TEXT has 500); what exceeds it is dropped, never refusing the ticket. */
export const MAX_CONTEXT_TEXT_VALUE = 200;

/** ADR-0118 §4: whether a field shows, and whether the customer must fill it. Ordered: a condition only raises (`HIDDEN` < `OPTIONAL` < `REQUIRED`). */
export const CustomFieldRule = { HIDDEN: 'HIDDEN', OPTIONAL: 'OPTIONAL', REQUIRED: 'REQUIRED' } as const;
export type CustomFieldRule = (typeof CustomFieldRule)[keyof typeof CustomFieldRule];
export const CUSTOM_FIELD_RULES: readonly CustomFieldRule[] = Object.values(CustomFieldRule);
/** What a condition may raise a field to: never `HIDDEN` (a condition never hides, §5). */
export type CustomFieldRaise = Exclude<CustomFieldRule, 'HIDDEN'>;
export const isCustomFieldRule = (value: string): value is CustomFieldRule => (CUSTOM_FIELD_RULES as readonly string[]).includes(value);
/** The order of the rules, so "raise" is a comparison. */
export const ruleRank = (rule: CustomFieldRule): number => CUSTOM_FIELD_RULES.indexOf(rule);

/** ADR-0118 §2: active fields per product, counting every fill mode. A platform constant: a longer form is a symptom of a badly defined topic tree. */
export const MAX_ACTIVE_CUSTOM_FIELDS = 20;
export const MAX_CUSTOM_FIELD_OPTIONS = 100;
export const MAX_CUSTOM_FIELD_LABEL = 60;
export const MAX_CUSTOM_FIELD_HELP = 200;
export const MAX_CUSTOM_FIELD_OPTION_LABEL = 60;
/** Letters, digits and underscore, starting with a letter, up to 40: stable for the API, the SDK and the product. */
export const CUSTOM_FIELD_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
export const CUSTOM_FIELD_OPTION_VALUE_PATTERN = /^[A-Za-z0-9_-]{1,60}$/;
/** ADR-0118 §7: what a product may send in the token for one HOST field: up to 200 options, each `value` up to 100 characters and `label` up to 120. */
export const MAX_HOST_OPTION_VALUE = 100;
export const MAX_HOST_OPTION_LABEL = 120;
export const MAX_HOST_OPTIONS_PER_FIELD = 200;
/** The values a condition on a CHECKBOX controller compares with. */
export const CHECKBOX_CONDITION_VALUES: readonly string[] = ['true', 'false'];
/** A chain of conditions has at most two levels (A controls B, B controls C; C controls nobody): a field has at most two controllers above it. */
export const MAX_CONDITION_DEPTH = 2;

/**
 * ADR-0120 §2: whose definition a field of the product is: its own (`PRODUCT`), or one adopted from the organization's catalog (`ORGANIZATION`), with the same field id,
 * whose label, help and static options stay in the organization. A field stored before ADR-0120 has no scope and reads as `PRODUCT` (no migration).
 */
export const CustomFieldScope = { PRODUCT: 'PRODUCT', ORGANIZATION: 'ORGANIZATION' } as const;
export type CustomFieldScope = (typeof CustomFieldScope)[keyof typeof CustomFieldScope];
export const CUSTOM_FIELD_SCOPES: readonly CustomFieldScope[] = Object.values(CustomFieldScope);

export interface CustomFieldOption {
  /** Stable, what a ticket keeps and a condition compares. */
  value: string;
  /** Free text chosen by a product admin: never in events or logs. */
  label: string;
}

/** ADR-0118 §5: "if the controller holds one of `values`, this field rises to `raiseTo`". */
export interface CustomFieldCondition {
  fieldId: string;
  values: string[];
  raiseTo: CustomFieldRaise;
}

/**
 * A field as the product reads it: its own, or an adopted one composed with the shared part of the organization (`fields(organization)`). The stored form of the
 * catalog is `CustomFieldEntrySnapshot`, where an adopted entry has no label, help or options of its own.
 */
export interface CustomFieldDefinitionSnapshot {
  id: string;
  /** Absent for a field of the product (`PRODUCT`, `scopeOf`); `ORGANIZATION` for one adopted from the organization (ADR-0120 §2). */
  scope?: CustomFieldScope;
  /** Immutable. Compared without regard to letter case for uniqueness. */
  key: string;
  /** Free text chosen by a product admin: never in events or logs. */
  label: string;
  help: string | null;
  /** Immutable. */
  type: CustomFieldType;
  /** Immutable. */
  fill: CustomFieldFill;
  /** Where the options come from (§7); `STATIC` for every field that is not a HOST SELECT. */
  source: CustomFieldSource;
  /** Immutable. Exactly for a `CONTEXT` field (§8); `null` for every other. */
  trust: CustomFieldTrust | null;
  /** A STATIC SELECT's options, in order; empty for every other type and for a HOST SELECT (its options come from the token). */
  options: CustomFieldOption[];
  /** ADR-0143 §2: how many files a `FILE` field admits (1..10). Only on a `FILE` field. Shared with the organization like the label. */
  maxFiles?: number;
  /** ADR-0143 §2: the categories a `FILE` field accepts, in the order of `FILE_CATEGORIES`; empty accepts any type the installation allows. Only on a `FILE` field. */
  accepts?: FileCategory[];
  /** The rule when no topic fixes another one (§4). Does not apply to a `CONTEXT` field, which keeps the default `OPTIONAL`. */
  defaultRule: CustomFieldRule;
  /** Whether the customer sees and edits the value on their ticket after sending it (§10). Never for a `CONTEXT` field. */
  visibleToCustomer: boolean;
  /** Whether the value may reach Slack, Linear or internal notices (§12). */
  sharedWithIntegrations: boolean;
  archived: boolean;
  /** Never on a `CONTEXT` field (§5). */
  condition: CustomFieldCondition | null;
  /** ADR-0120 §5 «Unificar»: the organization field an ACTIVE field of the product is being unified into; the field is read only meanwhile. */
  unifyingInto?: string;
  /** ADR-0120 §5 «Unificar»: the organization field an ARCHIVED field of the product was unified into; its key is released and it never comes back. */
  mergedInto?: string;
}

/** A field of the product as it is stored: the whole definition, without a scope or with `PRODUCT`. */
export type ProductCustomFieldEntry = Omit<CustomFieldDefinitionSnapshot, 'scope'> & { scope?: typeof CustomFieldScope.PRODUCT };
/**
 * ADR-0120 §2-§3: a field adopted from the organization as it is stored: the same id, a copy of what never changes (key, type, fill, source, trust) and the part the
 * product decides. Its label, help and static options are NOT here: reads compose them from the organization's catalog.
 */
export type OrganizationCustomFieldEntry = Omit<CustomFieldDefinitionSnapshot, 'scope' | 'label' | 'help' | 'options' | 'maxFiles' | 'accepts' | 'unifyingInto' | 'mergedInto'> & { scope: typeof CustomFieldScope.ORGANIZATION };
export type CustomFieldEntrySnapshot = ProductCustomFieldEntry | OrganizationCustomFieldEntry;

export interface CustomFieldCatalogSnapshot {
  /** The product id: a product has exactly one catalog. */
  id: string;
  version: number;
  /** In form order: the active fields as the admin ordered them, archived ones wherever they were left. */
  fields: CustomFieldEntrySnapshot[];
}

/** ADR-0120 §3: what every product that adopts an organization field reads from the organization, never copied into the product. */
export interface SharedCustomFieldPart {
  label: string;
  help: string | null;
  options: CustomFieldOption[];
  /** ADR-0143 §2: only for a `FILE` field. */
  maxFiles?: number;
  accepts?: FileCategory[];
}

/** What a product catalog reads of an organization field: its id, its shared part and whether the organization archived it. */
export interface SharedCustomFieldDefinition extends SharedCustomFieldPart {
  id: string;
  archived: boolean;
}
export type SharedCustomFieldDefinitions = readonly SharedCustomFieldDefinition[];

/** What a field is for life (§2): it decides which editable parts it may take. */
export type CustomFieldKind = Pick<CustomFieldDefinitionSnapshot, 'type' | 'fill' | 'source' | 'trust'>;

/** An organization field as a product adopts it (ADR-0120 §2): the fixed part it copies and the shared part it checks against. */
export interface AdoptableCustomFieldDefinition extends SharedCustomFieldDefinition, CustomFieldKind {
  key: string;
}

/** The scope of a field as read: absent means a field of the product. */
export const scopeOf = (field: Pick<CustomFieldDefinitionSnapshot, 'scope'>): CustomFieldScope => field.scope ?? CustomFieldScope.PRODUCT;
const isAdopted = (entry: CustomFieldEntrySnapshot): entry is OrganizationCustomFieldEntry => entry.scope === CustomFieldScope.ORGANIZATION;
const unifying = (entry: CustomFieldEntrySnapshot): boolean => !isAdopted(entry) && entry.unifyingInto !== undefined;

/**
 * ADR-0120 §5 «Unificar»: why a field of the product cannot become the organization field `target`, or `undefined` when it can: the same key without regard to
 * letter case, the same type, fill, source and trust, and for a STATIC SELECT or MULTI_SELECT every option value of the field among the target's options (the
 * labels may differ: a ticket keeps its label snapshot). The values stored in tickets are checked apart (`VALUES`), by the use case.
 */
export function customFieldUnificationProblem(
  local: Pick<CustomFieldDefinitionSnapshot, 'key' | 'type' | 'fill' | 'source' | 'trust'> & { readonly options: readonly CustomFieldOption[] },
  target: Pick<AdoptableCustomFieldDefinition, 'key' | 'type' | 'fill' | 'source' | 'trust' | 'options'>,
): CustomFieldUnificationProblem | undefined {
  if (keyOf(local.key) !== keyOf(target.key)) return 'KEY';
  if (local.type !== target.type) return 'TYPE';
  if (local.fill !== target.fill) return 'FILL';
  if (local.source !== target.source) return 'SOURCE';
  if (local.trust !== target.trust) return 'TRUST';
  const values = new Set(target.options.map((o) => o.value));
  if (OPTION_TYPES.includes(local.type) && local.source === CustomFieldSource.STATIC && !local.options.every((o) => values.has(o.value))) return 'OPTIONS';
  return undefined;
}

/** What a field accepts as input; validated by the catalog, so the strings are not yet the enums. */
export interface CustomFieldConditionInput {
  readonly fieldId: string;
  readonly values: readonly string[];
  readonly raiseTo: string;
}

/** The part of a field that changes after its creation (§2): everything but the key, the type, the fill, the source and the trust. A PUT sends all of it. */
export interface EditableCustomFieldInput {
  readonly label: string;
  readonly help?: string | null | undefined;
  readonly options?: readonly { readonly value: string; readonly label: string }[] | undefined;
  /** ADR-0143 §2: only for a `FILE` field (refused on any other): 1..10, 1 when omitted. */
  readonly maxFiles?: number | undefined;
  /** ADR-0143 §2: only for a `FILE` field (refused on any other): categories without repeats; empty or omitted, any type the installation allows. */
  readonly accepts?: readonly string[] | undefined;
  readonly defaultRule?: string | undefined;
  readonly visibleToCustomer?: boolean | undefined;
  readonly sharedWithIntegrations?: boolean | undefined;
  readonly condition?: CustomFieldConditionInput | null | undefined;
}

/** The fixed part of a new definition, as it arrives (§2). */
export interface CustomFieldKindInput {
  readonly type: string;
  /** `MANUAL` when omitted. */
  readonly fill?: string | undefined;
  /** `STATIC` when omitted; `HOST` only for a SELECT that is not `CONTEXT`. */
  readonly source?: string | undefined;
  /** Required for a `CONTEXT` field, refused on any other. */
  readonly trust?: string | null | undefined;
}

export interface AddCustomFieldInput extends EditableCustomFieldInput, CustomFieldKindInput {
  readonly key: string;
}

/** The shared part of a definition as it arrives: what the organization edits for an adopted field (ADR-0120 §3). */
export type SharedCustomFieldInput = Pick<EditableCustomFieldInput, 'label' | 'help' | 'options' | 'maxFiles' | 'accepts'>;

/** ADR-0120 §2: what a product chooses when it adopts an organization field; `OPTIONAL` when omitted (the organization's bulk adoption sends `HIDDEN`). */
export interface AdoptCustomFieldInput {
  readonly defaultRule?: string | undefined;
}

export const CUSTOM_FIELD_ADDED = 'products.custom-field-added';
export const CUSTOM_FIELD_CHANGED = 'products.custom-field-changed';
export const CUSTOM_FIELD_ARCHIVED = 'products.custom-field-archived';
export const CUSTOM_FIELD_RESTORED = 'products.custom-field-restored';
export const CUSTOM_FIELDS_REORDERED = 'products.custom-fields-reordered';
/** ADR-0120 §2, §6: a product adopted an organization field (its id and key only); adopting it again after stopping is a restore. */
export const CUSTOM_FIELD_ADOPTED = 'products.custom-field-adopted';

/** Text as it is kept and measured: no surrounding blanks, in one Unicode form. */
const clean = (text: string): string => text.trim().normalize('NFC');
/** A key as uniqueness compares it: without regard to letter case (ADR-0118 §2, ADR-0120 §1). */
export const customFieldKeyOf = (key: string): string => key.toLowerCase();
const keyOf = customFieldKeyOf;
const within = (text: string, max: number): boolean => text !== '' && characterCount(text) <= max;

/** The part of a field only its product decides (ADR-0120 §3), adopted or not. */
type ProductPart = Pick<CustomFieldDefinitionSnapshot, 'defaultRule' | 'visibleToCustomer' | 'sharedWithIntegrations' | 'condition'>;
type Editable = SharedCustomFieldPart & ProductPart;
type Kind = CustomFieldKind;

/**
 * The fixed part of a new field: a `CONTEXT` field is a TEXT, a NUMBER or a static SELECT and has a trust (§8, decided 2026-11-20); any other has none,
 * and only a SELECT or a MULTI_SELECT takes `HOST` options (§2, §7, Q8). A `MULTI_SELECT` is never `CONTEXT`; a `FILE` is only `MANUAL` and `STATIC` (ADR-0143 §1).
 */
export function parseCustomFieldKind(input: CustomFieldKindInput): Result<Kind, InvalidCustomFieldDataError> {
  const type = ACCEPTED_CUSTOM_FIELD_TYPES.find((t) => t === input.type);
  if (type === undefined) return Err(new InvalidCustomFieldDataError('type'));
  const fill = CUSTOM_FIELD_FILLS.find((f) => f === (input.fill ?? CustomFieldFill.MANUAL));
  if (fill === undefined) return Err(new InvalidCustomFieldDataError('fill'));
  const source = CUSTOM_FIELD_SOURCES.find((x) => x === (input.source ?? CustomFieldSource.STATIC));
  if (source === undefined) return Err(new InvalidCustomFieldDataError('source'));
  if (type === CustomFieldType.FILE && fill === CustomFieldFill.SUGGESTED) return Err(new InvalidCustomFieldDataError('fill')); // a file is never preloaded by the page (ADR-0143 §1)
  if (fill !== CustomFieldFill.CONTEXT) {
    if (source === CustomFieldSource.HOST && !OPTION_TYPES.includes(type)) return Err(new InvalidCustomFieldDataError('source'));
    if (input.trust !== undefined && input.trust !== null) return Err(new InvalidCustomFieldDataError('trust')); // only a CONTEXT field has one
    return Ok({ type, fill, source, trust: null });
  }
  if (!CONTEXT_CUSTOM_FIELD_TYPES.includes(type)) return Err(new InvalidCustomFieldDataError('type'));
  if (source !== CustomFieldSource.STATIC) return Err(new InvalidCustomFieldDataError('source'));
  const trust = CUSTOM_FIELD_TRUSTS.find((t) => t === input.trust);
  if (trust === undefined) return Err(new InvalidCustomFieldDataError('trust'));
  return Ok({ type, fill, source, trust });
}

const parseLabel = (text: string): Result<string, InvalidCustomFieldDataError> => {
  const label = clean(text);
  return within(label, MAX_CUSTOM_FIELD_LABEL) ? Ok(label) : Err(new InvalidCustomFieldDataError('label'));
};
const parseHelp = (text: string | null | undefined): Result<string | null, InvalidCustomFieldDataError> => {
  const help = text === undefined || text === null ? '' : clean(text);
  if (characterCount(help) > MAX_CUSTOM_FIELD_HELP) return Err(new InvalidCustomFieldDataError('help'));
  return Ok(help === '' ? null : help);
};
const parseStaticOptions = (input: SharedCustomFieldInput['options'], kind: Pick<Kind, 'type' | 'source'>): Result<CustomFieldOption[], InvalidCustomFieldDataError> => {
  const options = parseCustomFieldOptions(input ?? [], kind);
  return options === undefined ? Err(new InvalidCustomFieldDataError('options')) : Ok(options);
};
/** A `CONTEXT` field keeps the default rule (§8): it is never in the customer's form. */
const parseDefaultRule = (rule: string | undefined, kind: Kind): Result<CustomFieldRule, InvalidCustomFieldDataError> => {
  const defaultRule = rule ?? CustomFieldRule.OPTIONAL;
  return isCustomFieldRule(defaultRule) && (kind.fill !== CustomFieldFill.CONTEXT || defaultRule === CustomFieldRule.OPTIONAL) ? Ok(defaultRule) : Err(new InvalidCustomFieldDataError('defaultRule'));
};

/**
 * The shared part of a definition (ADR-0120 §3: what an organization field shares with every product that adopts it): a label of 1..60 characters, an optional
 * help and, for a STATIC SELECT or MULTI_SELECT, its options. A HOST SELECT has no static options (§7).
 */
export function parseCustomFieldSharedPart(input: SharedCustomFieldInput, kind: Pick<Kind, 'type' | 'source'>): Result<SharedCustomFieldPart, InvalidCustomFieldDataError> {
  const label = parseLabel(input.label);
  if (label.isErr()) return label;
  const help = parseHelp(input.help);
  if (help.isErr()) return help;
  const options = parseStaticOptions(input.options, kind);
  if (options.isErr()) return options;
  const files = parseFileConfig(input, kind);
  if (files.isErr()) return files;
  return Ok({ label: label.unwrap(), help: help.unwrap(), options: options.unwrap(), ...files.unwrap() });
}

/**
 * ADR-0143 §2: the configuration of a `FILE` field: 1..10 files (1 when omitted) and the categories it accepts (none: any type the installation allows), without
 * repeats and kept in the order of `FILE_CATEGORIES` so the same set is always the same value. Any other type takes neither: refused rather than ignored.
 */
function parseFileConfig(input: Pick<SharedCustomFieldInput, 'maxFiles' | 'accepts'>, kind: Pick<Kind, 'type'>): Result<Pick<SharedCustomFieldPart, 'maxFiles' | 'accepts'>, InvalidCustomFieldDataError> {
  if (kind.type !== CustomFieldType.FILE) {
    if (input.maxFiles !== undefined) return Err(new InvalidCustomFieldDataError('maxFiles'));
    if (input.accepts !== undefined) return Err(new InvalidCustomFieldDataError('accepts'));
    return Ok({});
  }
  const maxFiles = input.maxFiles ?? 1;
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > MAX_CUSTOM_FIELD_FILES) return Err(new InvalidCustomFieldDataError('maxFiles'));
  const requested = input.accepts ?? [];
  const accepts = FILE_CATEGORIES.filter((category) => requested.includes(category));
  if (accepts.length !== requested.length || new Set(requested).size !== requested.length) return Err(new InvalidCustomFieldDataError('accepts'));
  return Ok({ maxFiles, accepts });
}

/** The file configuration of a shared part as members to spread: none when the field has none (a document stored before ADR-0143 has no such member). */
const fileConfigOf = (part: Pick<SharedCustomFieldPart, 'maxFiles' | 'accepts'>): Pick<SharedCustomFieldPart, 'maxFiles' | 'accepts'> => ({
  ...(part.maxFiles === undefined ? {} : { maxFiles: part.maxFiles }),
  ...(part.accepts === undefined ? {} : { accepts: [...part.accepts] }),
});
/** Whether a stored `FILE` configuration holds, when it is there (§2). */
const fileConfigHolds = (part: Pick<SharedCustomFieldPart, 'maxFiles' | 'accepts'>): boolean =>
  (part.maxFiles === undefined || (Number.isInteger(part.maxFiles) && part.maxFiles >= 1 && part.maxFiles <= MAX_CUSTOM_FIELD_FILES)) &&
  (part.accepts === undefined || (part.accepts.every((c) => FILE_CATEGORIES.includes(c)) && new Set(part.accepts).size === part.accepts.length));
/** ADR-0143 §1: whether the kind of a stored field is one a `FILE` may have, and any other type has no file configuration. */
export const fileKindHolds = (field: Pick<CustomFieldDefinitionSnapshot, 'type' | 'fill' | 'source' | 'maxFiles' | 'accepts'>): boolean =>
  field.type === CustomFieldType.FILE
    ? field.fill === CustomFieldFill.MANUAL && field.source === CustomFieldSource.STATIC && fileConfigHolds(field)
    : field.maxFiles === undefined && field.accepts === undefined;

/** The visibility, the integrations flag and the condition of a field: a `CONTEXT` field is never visible and takes no condition (§5, §8), refused rather than ignored. */
function parseProductFlags(input: Omit<EditableCustomFieldInput, 'label'>, kind: Kind): Result<Omit<ProductPart, 'defaultRule'>, InvalidCustomFieldDataError> {
  const context = kind.fill === CustomFieldFill.CONTEXT;
  const visibleToCustomer = input.visibleToCustomer ?? !context;
  if (context && visibleToCustomer) return Err(new InvalidCustomFieldDataError('visibleToCustomer'));
  if (context && input.condition !== undefined && input.condition !== null) return Err(new InvalidCustomFieldDataError('condition'));
  const condition = parseCondition(input.condition ?? null);
  if (condition.isErr()) return condition;
  return Ok({ visibleToCustomer, sharedWithIntegrations: input.sharedWithIntegrations ?? false, condition: condition.unwrap() });
}

/** The part only the product decides (ADR-0120 §3), for an adopted field; the condition is checked against the whole catalog afterwards. */
function parseProductPart(input: Omit<EditableCustomFieldInput, 'label'>, kind: Kind): Result<ProductPart, InvalidCustomFieldDataError> {
  const defaultRule = parseDefaultRule(input.defaultRule, kind);
  if (defaultRule.isErr()) return defaultRule;
  const flags = parseProductFlags(input, kind);
  if (flags.isErr()) return flags;
  return Ok({ defaultRule: defaultRule.unwrap(), ...flags.unwrap() });
}

/** The editable part of a field of the product, validated field by field in the order the API reports them; the condition is checked against the whole catalog afterwards. */
function parseEditable(input: EditableCustomFieldInput, kind: Kind): Result<Editable, InvalidCustomFieldDataError> {
  const label = parseLabel(input.label);
  if (label.isErr()) return label;
  const help = parseHelp(input.help);
  if (help.isErr()) return help;
  const defaultRule = parseDefaultRule(input.defaultRule, kind);
  if (defaultRule.isErr()) return defaultRule;
  const options = parseStaticOptions(input.options, kind);
  if (options.isErr()) return options;
  const files = parseFileConfig(input, kind);
  if (files.isErr()) return files;
  const flags = parseProductFlags(input, kind);
  if (flags.isErr()) return flags;
  return Ok({ label: label.unwrap(), help: help.unwrap(), defaultRule: defaultRule.unwrap(), options: options.unwrap(), ...files.unwrap(), ...flags.unwrap() });
}

/** The shape of a condition; whether its controller and values hold is checked against the whole catalog afterwards. */
function parseCondition(input: CustomFieldConditionInput | null): Result<CustomFieldCondition | null, InvalidCustomFieldDataError> {
  if (input === null) return Ok(null);
  const values = [...input.values];
  if (values.length === 0 || values.length > MAX_CUSTOM_FIELD_OPTIONS || new Set(values).size !== values.length) return Err(new InvalidCustomFieldDataError('condition.values'));
  if (input.raiseTo !== CustomFieldRule.OPTIONAL && input.raiseTo !== CustomFieldRule.REQUIRED) return Err(new InvalidCustomFieldDataError('condition.raiseTo'));
  return Ok({ fieldId: input.fieldId.toLowerCase(), values, raiseTo: input.raiseTo });
}

/** A STATIC SELECT (or MULTI_SELECT) has 1..100 options with unique values; any other type, and a HOST one, has none. `undefined` when the list is not valid. */
export function parseCustomFieldOptions(input: readonly { readonly value: string; readonly label: string }[], kind: Pick<Kind, 'type' | 'source'>): CustomFieldOption[] | undefined {
  if (!OPTION_TYPES.includes(kind.type) || kind.source === CustomFieldSource.HOST) return input.length === 0 ? [] : undefined;
  if (input.length === 0 || input.length > MAX_CUSTOM_FIELD_OPTIONS) return undefined;
  const options = input.map((o) => ({ value: o.value, label: clean(o.label) }));
  if (!options.every((o) => CUSTOM_FIELD_OPTION_VALUE_PATTERN.test(o.value) && within(o.label, MAX_CUSTOM_FIELD_OPTION_LABEL))) return undefined;
  if (new Set(options.map((o) => o.value)).size !== options.length) return undefined;
  return options;
}

/**
 * A field as the catalog checks it: adopted ones composed with the shared part of the organization. `sharedUnknown` marks an adopted field whose organization
 * definition was not given: a stored catalog is loaded without them, so its options cannot be compared (only a change that relies on them needs them).
 */
type CheckedField = CustomFieldDefinitionSnapshot & { readonly sharedUnknown?: true };

/** The values a controller can take, `'ANY'` for an adopted static one whose options were not given (they are checked when given, never assumed). */
type ControllerValues = readonly string[] | 'ANY';

/**
 * The values a controller can take: a STATIC SELECT's or MULTI_SELECT's option values (a MULTI_SELECT meets a condition when it contains one, Q8), or
 * "true"/"false" for a CHECKBOX. `undefined` for a field that cannot control, a HOST one included: its options are each customer's, so the widget and the API
 * could not evaluate it the same way (§5).
 */
function controllableValues(field: CheckedField): ControllerValues | undefined {
  if (field.type === CustomFieldType.CHECKBOX) return CHECKBOX_CONDITION_VALUES;
  if (OPTION_TYPES.includes(field.type) && field.source === CustomFieldSource.STATIC) return field.sharedUnknown === true ? 'ANY' : field.options.map((o) => o.value);
  return undefined;
}

/**
 * Why the condition of an ACTIVE field cannot hold among these fields, or `undefined` when it holds (or the field has none). `strict` is for the field being
 * written: its controller must be fully known, so an adopted controller without its organization definition is not available to it (ADR-0120 §3).
 */
function conditionProblem(field: CheckedField, fields: readonly CheckedField[], strict: boolean): CustomFieldConditionProblem | undefined {
  const { condition } = field;
  if (condition === null) return undefined;
  if (condition.fieldId === field.id) return 'SELF';
  const byId = new Map(fields.map((f) => [f.id, f]));
  const controller = byId.get(condition.fieldId);
  if (controller === undefined || controller.archived || controller.fill === CustomFieldFill.CONTEXT) return 'CONTROLLER_NOT_AVAILABLE'; // MANUAL or SUGGESTED (§5)
  if (strict && controller.sharedUnknown === true) return 'CONTROLLER_NOT_AVAILABLE';
  const values = controllableValues(controller);
  if (values === undefined) return 'CONTROLLER_TYPE';
  if (values !== 'ANY' && !condition.values.every((v) => values.includes(v))) return 'VALUE_UNKNOWN';
  const seen = new Set([field.id]);
  let depth = 0;
  for (let current: CheckedField | undefined = controller; current !== undefined; current = current.condition === null ? undefined : byId.get(current.condition.fieldId)) {
    if (seen.has(current.id)) return 'CYCLE';
    seen.add(current.id);
    depth += 1;
    if (depth > MAX_CONDITION_DEPTH) return 'DEPTH';
  }
  return undefined;
}

/** The first active field (`first` before the rest, and checked strictly) whose condition does not hold, with why. */
function firstBrokenCondition(fields: readonly CheckedField[], first?: string): { fieldId: string; problem: CustomFieldConditionProblem } | undefined {
  const active = fields.filter((f) => !f.archived);
  const ordered = first === undefined ? active : [...active.filter((f) => f.id === first), ...active.filter((f) => f.id !== first)];
  for (const field of ordered) {
    const problem = conditionProblem(field, fields, field.id === first);
    if (problem !== undefined) return { fieldId: field.id, problem };
  }
  return undefined;
}

const byIdOf = (organization: SharedCustomFieldDefinitions): ReadonlyMap<string, SharedCustomFieldDefinition> => new Map(organization.map((d) => [d.id.toLowerCase(), d]));

/**
 * An entry as the product reads it (ADR-0120 §2): a field of the product as it is; an adopted one with the label, help and options of the organization, archived
 * when the organization archived it. `forChecks` keeps an adopted field without its definition active and marks it unknown (a stored catalog is checked
 * without them); a READ of one fails closed instead: archived, named by its key and without options, so it never reaches a form.
 */
function composed(entry: CustomFieldEntrySnapshot, shared: ReadonlyMap<string, SharedCustomFieldDefinition>, forChecks: boolean): CheckedField {
  if (!isAdopted(entry)) {
    // ADR-0120 §5: a field unified into an organization field is named as that field now, so old history lines and audit entries read its current name.
    const into = entry.mergedInto === undefined ? undefined : shared.get(entry.mergedInto);
    return into === undefined ? copy(entry) : { ...copy(entry), label: into.label };
  }
  const definition = shared.get(entry.id);
  const condition = entry.condition === null ? null : { ...entry.condition, values: [...entry.condition.values] };
  if (definition === undefined) {
    const unknown = { ...entry, condition, label: entry.key, help: null, options: [] };
    return forChecks ? { ...unknown, sharedUnknown: true } : { ...unknown, archived: true };
  }
  return { ...entry, condition, label: definition.label, help: definition.help, options: definition.options.map((o) => ({ ...o })), ...fileConfigOf(definition), archived: entry.archived || definition.archived };
}

const composedAll = (entries: readonly CustomFieldEntrySnapshot[], organization: SharedCustomFieldDefinitions): CheckedField[] => {
  const shared = byIdOf(organization);
  return entries.map((e) => composed(e, shared, true));
};

/** What a stored catalog must satisfy (ADR-0118 §2, §5, ADR-0120 §2). A document that does not is corruption, never a business outcome: loading it throws, naming the rule only. */
function assertSnapshotInvariants(snapshot: CustomFieldCatalogSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The custom field catalog snapshot breaks its invariants: ${rule}`);
  };
  const { fields } = snapshot;
  if (new Set(fields.map((f) => f.id)).size !== fields.length) broken('duplicated field id');
  // ADR-0120 §5: a field merged into an organization field releases its key to the adopted entry that replaced it.
  const holders = fields.filter((f) => isAdopted(f) || f.mergedInto === undefined);
  if (new Set(holders.map((f) => keyOf(f.key))).size !== holders.length) broken('duplicated key');
  const adoptedIds = new Set(fields.filter(isAdopted).map((f) => f.id));
  if (!fields.every((f) => isAdopted(f) || f.mergedInto === undefined || (f.archived && f.unifyingInto === undefined && adoptedIds.has(f.mergedInto)))) broken('a merged field that is active or whose adopted entry is missing');
  if (!fields.every((f) => isAdopted(f) || f.unifyingInto === undefined || !f.archived)) broken('an archived field that is unifying');
  if (fields.filter((f) => !f.archived).length > MAX_ACTIVE_CUSTOM_FIELDS) broken('too many active fields');
  if (!fields.every((f) => f.scope === undefined || CUSTOM_FIELD_SCOPES.includes(f.scope))) broken('a scope outside the fixed set');
  if (!fields.every((f) => CUSTOM_FIELD_KEY_PATTERN.test(f.key) && CUSTOM_FIELD_TYPES.includes(f.type) && CUSTOM_FIELD_FILLS.includes(f.fill) && isCustomFieldRule(f.defaultRule))) broken('a field outside the fixed sets');
  if (!fields.every((f) => CUSTOM_FIELD_SOURCES.includes(f.source) && (f.source === CustomFieldSource.STATIC || OPTION_TYPES.includes(f.type)))) broken('a source outside the fixed set or on a type without options');
  if (!fields.every((f) => (f.fill === CustomFieldFill.CONTEXT ? f.trust !== null && CUSTOM_FIELD_TRUSTS.includes(f.trust) : f.trust === null))) broken('a trust that does not match the fill');
  if (!fields.every((f) => f.fill !== CustomFieldFill.CONTEXT || (CONTEXT_CUSTOM_FIELD_TYPES.includes(f.type) && f.source === CustomFieldSource.STATIC && !f.visibleToCustomer && f.condition === null))) {
    broken('a CONTEXT field with a type, source, visibility or condition it cannot have');
  }
  if (!fields.every((f) => isAdopted(f) || parseCustomFieldOptions(f.options, f) !== undefined)) broken('invalid options');
  if (!fields.every((f) => (isAdopted(f) ? f.type !== CustomFieldType.FILE || (f.fill === CustomFieldFill.MANUAL && f.source === CustomFieldSource.STATIC) : fileKindHolds(f)))) broken('a FILE field that is not MANUAL and STATIC, or a file configuration that does not hold');
  if (firstBrokenCondition(composedAll(fields, [])) !== undefined) broken('a condition that does not hold');
}

const copyCondition = (condition: CustomFieldCondition | null): CustomFieldCondition | null => (condition === null ? null : { ...condition, values: [...condition.values] });
const copy = <T extends CustomFieldEntrySnapshot | CustomFieldDefinitionSnapshot>(f: T): T => {
  const accepts = 'accepts' in f && f.accepts !== undefined ? { accepts: [...f.accepts] } : {};
  return 'options' in f ? { ...f, options: f.options.map((o) => ({ ...o })), ...accepts, condition: copyCondition(f.condition) } : { ...f, condition: copyCondition(f.condition) };
};

const sameCondition = (a: CustomFieldCondition | null, b: CustomFieldCondition | null): boolean =>
  a === null || b === null
    ? a === b
    : a.fieldId === b.fieldId && a.raiseTo === b.raiseTo && a.values.length === b.values.length && a.values.every((v, i) => v === b.values[i]);

/** Whether two shared parts are the same, option by option in order. */
export const sameCustomFieldSharedPart = (a: SharedCustomFieldPart, b: SharedCustomFieldPart): boolean =>
  a.label === b.label &&
  a.help === b.help &&
  a.options.length === b.options.length &&
  a.options.every((o, i) => o.value === b.options[i]?.value && o.label === b.options[i]?.label) &&
  a.maxFiles === b.maxFiles &&
  (a.accepts?.length ?? -1) === (b.accepts?.length ?? -1) &&
  (a.accepts ?? []).every((c, i) => c === b.accepts?.[i]);

/** Whether a field already has this product part, member by member (key order of a stored document does not matter). */
const sameProductPart = (next: ProductPart, field: ProductPart): boolean =>
  next.defaultRule === field.defaultRule && next.visibleToCustomer === field.visibleToCustomer && next.sharedWithIntegrations === field.sharedWithIntegrations && sameCondition(next.condition, field.condition);

/**
 * The custom fields of ONE product (ADR-0118 §2): a single aggregate, like the status catalog (ADR-0027), because its rules span fields (a key unique among
 * active and archived, at most 20 active, conditions without cycles and at most two levels deep) and one document under optimistic concurrency keeps two
 * admins from each breaking "the other one". Its id is the product's. Fields are archived, never deleted. Events carry ids and fixed codes only.
 *
 * ADR-0120 §2-§4: a field may be adopted from the organization's catalog, with the same id; the entry keeps what never changes and the product part, and counts in
 * the 20. Where a rule needs the shared part (a condition on an adopted controller, a change of an adopted field), the caller passes the organization's
 * definitions (`organization`): the catalog never reads another aggregate.
 */
export class CustomFieldCatalog extends AggregateRoot<string> {
  private constructor(private state: CustomFieldCatalogSnapshot) {
    super(state.id, state.version);
  }

  /** The catalog of a product that has no field yet: version 0, nothing recorded (the first field added is what stores it, §14). */
  static open(productId: string): Result<CustomFieldCatalog, InvalidCustomFieldDataError> {
    if (!isCanonicalUuid(productId)) return Err(new InvalidCustomFieldDataError('productId'));
    return Ok(new CustomFieldCatalog({ id: productId, version: 0, fields: [] }));
  }

  static fromSnapshot(snapshot: CustomFieldCatalogSnapshot): CustomFieldCatalog {
    assertSnapshotInvariants(snapshot);
    return new CustomFieldCatalog({ ...snapshot, fields: snapshot.fields.map(copy) });
  }

  get productId(): string {
    return this.id;
  }

  /** A copy of a field as the product reads it, archived or not (an adopted one composed with `organization`); `undefined` for one that is not of this catalog. */
  field(fieldId: string, organization: SharedCustomFieldDefinitions = []): CustomFieldDefinitionSnapshot | undefined {
    const field = this.find(fieldId);
    return field === undefined ? undefined : composed(field, byIdOf(organization), false);
  }

  /** Every field in form order, archived ones included, as the product reads them: adopted ones composed with `organization` (ADR-0120 §2). */
  fields(organization: SharedCustomFieldDefinitions = []): CustomFieldDefinitionSnapshot[] {
    const shared = byIdOf(organization);
    return this.state.fields.map((f) => composed(f, shared, false));
  }

  addField(
    input: AddCustomFieldInput,
    ctx: DomainContext,
    organization: SharedCustomFieldDefinitions = [],
  ): Result<string, InvalidCustomFieldDataError | CustomFieldKeyTakenError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError> {
    if (!CUSTOM_FIELD_KEY_PATTERN.test(input.key)) return Err(new InvalidCustomFieldDataError('key'));
    const kind = parseCustomFieldKind(input);
    if (kind.isErr()) return kind;
    this.settle(organization, ctx);
    const editable = parseEditable(input, kind.unwrap());
    if (editable.isErr()) return editable;
    if (this.keyTaken(input.key)) return Err(new CustomFieldKeyTakenError());
    if (this.activeCount() >= MAX_ACTIVE_CUSTOM_FIELDS) return Err(new CustomFieldLimitReachedError(MAX_ACTIVE_CUSTOM_FIELDS));
    const field: ProductCustomFieldEntry = { id: ctx.nextId(), key: input.key, ...kind.unwrap(), archived: false, ...editable.unwrap() };
    const fields = [...this.state.fields, field];
    const broken = firstBrokenCondition(composedAll(fields, organization), field.id);
    if (broken !== undefined) return Err(new CustomFieldConditionInvalidError(broken.problem));
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELD_ADDED, { fieldId: field.id, fieldType: field.type, fill: field.fill, source: field.source, trust: field.trust }, ctx);
    return Ok(field.id);
  }

  /**
   * ADR-0120 §2, §4, §7: adds the organization field as an entry with its id, copying its key, type, fill, source and trust only, with the default rule given and
   * the defaults of a new field for the rest. Refused for a field the organization archived, a key the product already has (active or archived) and past the
   * limit. Idempotent while adopted; adopting a field the product stopped using restores that same entry, with the product part it had.
   */
  adoptOrganizationField(
    definition: AdoptableCustomFieldDefinition,
    input: AdoptCustomFieldInput,
    ctx: DomainContext,
    organization: SharedCustomFieldDefinitions = [],
  ): Result<void, OrganizationCustomFieldArchivedError | InvalidCustomFieldDataError | CustomFieldKeyTakenError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError> {
    if (definition.archived) return Err(new OrganizationCustomFieldArchivedError());
    const id = definition.id.toLowerCase();
    const definitions = [...organization.filter((d) => d.id.toLowerCase() !== id), definition];
    this.settle(definitions, ctx);
    const existing = this.find(id);
    if (existing !== undefined) {
      if (!isAdopted(existing)) return Err(new CustomFieldKeyTakenError());
      if (!existing.archived) return Ok(undefined);
      return this.reactivate(id, CUSTOM_FIELD_RESTORED, definitions, ctx);
    }
    const kind = { type: definition.type, fill: definition.fill, source: definition.source, trust: definition.trust };
    const defaultRule = parseDefaultRule(input.defaultRule, kind);
    if (defaultRule.isErr()) return defaultRule;
    if (this.keyTaken(definition.key)) return Err(new CustomFieldKeyTakenError());
    if (this.activeCount() >= MAX_ACTIVE_CUSTOM_FIELDS) return Err(new CustomFieldLimitReachedError(MAX_ACTIVE_CUSTOM_FIELDS));
    const context = kind.fill === CustomFieldFill.CONTEXT;
    const entry: OrganizationCustomFieldEntry = {
      id,
      scope: CustomFieldScope.ORGANIZATION,
      key: definition.key,
      ...kind,
      defaultRule: defaultRule.unwrap(),
      visibleToCustomer: !context,
      sharedWithIntegrations: false,
      archived: false,
      condition: null,
    };
    this.state = { ...this.state, fields: [...this.state.fields, entry] };
    this.emit(CUSTOM_FIELD_ADOPTED, { fieldId: id, key: definition.key }, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0120 §5 «Unificar»: marks an active field of the product as being unified into the organization field `target`, once they meet the requirements
   * (`customFieldUnificationProblem`); the stored ticket values are the use case's to check. The field is read only until `completeUnification`. Records nothing:
   * the unification records its own start. Idempotent for the same target; refused into another one.
   */
  startUnification(
    fieldId: string,
    target: AdoptableCustomFieldDefinition,
    ctx: DomainContext,
    organization: SharedCustomFieldDefinitions = [],
  ): Result<void, CustomFieldNotFoundError | CustomFieldSharedWithOrganizationError | CustomFieldArchivedError | CustomFieldUnifyingError | CustomFieldUnificationIneligibleError | OrganizationCustomFieldArchivedError> {
    this.settle(organization, ctx);
    const field = this.find(fieldId);
    if (field === undefined) return Err(new CustomFieldNotFoundError());
    if (isAdopted(field)) return Err(new CustomFieldSharedWithOrganizationError());
    if (field.archived) return Err(new CustomFieldArchivedError());
    const into = target.id.toLowerCase();
    if (field.unifyingInto !== undefined) return field.unifyingInto === into ? Ok(undefined) : Err(new CustomFieldUnifyingError());
    if (target.archived) return Err(new OrganizationCustomFieldArchivedError());
    const problem = customFieldUnificationProblem(field, target);
    if (problem !== undefined) return Err(new CustomFieldUnificationIneligibleError(problem));
    this.state = { ...this.state, fields: this.state.fields.map((f) => (f.id === field.id ? { ...f, unifyingInto: into } : f)) };
    return Ok(undefined);
  }

  /**
   * ADR-0120 §5 «Unificar»: a unification into `into` that could not merge releases the field: it is the product's own field again, editable, and may be unified
   * again later. Records nothing (the start recorded nothing either). Idempotent; a field unifying into another organization field, or merged, is left as it is.
   */
  releaseUnification(fieldId: string, into: string): void {
    const field = this.find(fieldId);
    if (field === undefined || isAdopted(field) || field.unifyingInto !== into.toLowerCase()) return;
    const released: ProductCustomFieldEntry = { ...copy(field) };
    delete released.unifyingInto;
    this.state = { ...this.state, fields: this.state.fields.map((f) => (f.id === field.id ? released : f)) };
  }

  /**
   * ADR-0120 §5 «Unificar», once no ticket holds the field's id: the field is archived with `mergedInto` (its key released, never restored) and the organization
   * field is adopted in its place with the product part it had (rule, visibility, integrations, condition); every condition that named the field names the
   * organization field. Records the archive and the adoption. Idempotent once done; refused for a field that is not unifying into `target`, and refused, changing
   * nothing, when the pair no longer meets the requirements (`customFieldUnificationProblem` against `target` as it is now: a change that raced the request).
   */
  completeUnification(
    fieldId: string,
    target: AdoptableCustomFieldDefinition,
    ctx: DomainContext,
    organization: SharedCustomFieldDefinitions = [],
  ): Result<
    { conditions: number },
    CustomFieldUnificationNotFoundError | OrganizationCustomFieldArchivedError | CustomFieldUnificationIneligibleError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError
  > {
    const into = target.id.toLowerCase();
    const field = this.find(fieldId);
    if (field === undefined || isAdopted(field)) return Err(new CustomFieldUnificationNotFoundError());
    if (field.mergedInto === into) return Ok({ conditions: 0 });
    if (field.unifyingInto !== into) return Err(new CustomFieldUnificationNotFoundError());
    if (target.archived) return Err(new OrganizationCustomFieldArchivedError());
    const problem = customFieldUnificationProblem(field, target);
    if (problem !== undefined) return Err(new CustomFieldUnificationIneligibleError(problem));
    const definitions = [...organization.filter((d) => d.id.toLowerCase() !== into), target];
    const entry: OrganizationCustomFieldEntry = {
      id: into,
      scope: CustomFieldScope.ORGANIZATION,
      key: target.key,
      type: field.type,
      fill: field.fill,
      source: field.source,
      trust: field.trust,
      defaultRule: field.defaultRule,
      visibleToCustomer: field.visibleToCustomer,
      sharedWithIntegrations: field.sharedWithIntegrations,
      archived: false,
      condition: copyCondition(field.condition),
    };
    const merged: ProductCustomFieldEntry = { ...copy(field), archived: true, mergedInto: into };
    delete merged.unifyingInto;
    let conditions = 0;
    const repoint = (f: CustomFieldEntrySnapshot): CustomFieldEntrySnapshot => {
      if (f.condition?.fieldId !== field.id) return f;
      conditions += 1;
      return { ...f, condition: { ...f.condition, fieldId: into } };
    };
    const fields = [...this.state.fields.flatMap((f) => (f.id === field.id ? [entry] : [f])).map(repoint), merged];
    const refused = this.refusal(composedAll(fields, definitions), into);
    if (refused !== undefined) return Err(refused);
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELD_ARCHIVED, { fieldId: field.id }, ctx);
    this.emit(CUSTOM_FIELD_ADOPTED, { fieldId: into, key: target.key }, ctx);
    return Ok({ conditions });
  }

  /**
   * Replaces the editable part of an active field (§2). Idempotent: what the field already has records nothing. For an adopted field (ADR-0120 §3) only the product
   * part changes: the label, help and options sent must be the organization's (`organization`), else `CustomFieldSharedWithOrganizationError`.
   */
  changeField(
    fieldId: string,
    input: EditableCustomFieldInput,
    ctx: DomainContext,
    organization: SharedCustomFieldDefinitions = [],
  ): Result<
    void,
    | CustomFieldNotFoundError
    | CustomFieldArchivedError
    | InvalidCustomFieldDataError
    | CustomFieldConditionInvalidError
    | CustomFieldControlsOthersError
    | CustomFieldSharedWithOrganizationError
    | CustomFieldUnifyingError
  > {
    this.settle(organization, ctx);
    const field = this.find(fieldId);
    if (field === undefined) return Err(new CustomFieldNotFoundError());
    if (field.archived) return Err(new CustomFieldArchivedError());
    if (unifying(field)) return Err(new CustomFieldUnifyingError());
    if (isAdopted(field)) {
      const part = this.adoptedChange(field, input, organization);
      if (part.isErr()) return part;
      return sameProductPart(part.unwrap(), field) ? Ok(undefined) : this.applyChange(field.id, part.unwrap(), organization, ctx);
    }
    const editable = parseEditable(input, field);
    if (editable.isErr()) return editable;
    const next = editable.unwrap();
    return sameProductPart(next, field) && sameCustomFieldSharedPart(next, field) ? Ok(undefined) : this.applyChange(field.id, next, organization, ctx);
  }

  /** Idempotent. Refused while it controls an active field (§5); its rules on topics are dropped by the use case, in the same unit of work (§4). Also how a product stops using an adopted field (ADR-0120 §7). */
  archiveField(fieldId: string, ctx: DomainContext, organization: SharedCustomFieldDefinitions = []): Result<void, CustomFieldNotFoundError | CustomFieldControlsOthersError | CustomFieldUnifyingError> {
    this.settle(organization, ctx);
    const field = this.find(fieldId);
    if (field === undefined) return Err(new CustomFieldNotFoundError());
    if (field.archived) return Ok(undefined);
    if (unifying(field)) return Err(new CustomFieldUnifyingError());
    const fields = this.state.fields.map((f) => (f.id === field.id ? { ...f, archived: true } : f));
    const broken = firstBrokenCondition(composedAll(fields, organization));
    if (broken !== undefined) return Err(new CustomFieldControlsOthersError(broken.fieldId, broken.problem));
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELD_ARCHIVED, { fieldId: field.id }, ctx);
    return Ok(undefined);
  }

  /**
   * Idempotent. Refused when it would exceed the limit of active fields, or when its condition no longer holds (its controller was archived meanwhile). An adopted
   * field comes back by adopting it again (ADR-0120 §7: the organization may have archived it), never here.
   */
  restoreField(
    fieldId: string,
    ctx: DomainContext,
    organization: SharedCustomFieldDefinitions = [],
  ): Result<void, CustomFieldNotFoundError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError | CustomFieldSharedWithOrganizationError> {
    this.settle(organization, ctx);
    const field = this.find(fieldId);
    if (field === undefined) return Err(new CustomFieldNotFoundError());
    if (!field.archived) return Ok(undefined);
    // An adopted field comes back by adopting it again; one merged into an organization field is that field now (ADR-0120 §5).
    if (isAdopted(field) || field.mergedInto !== undefined) return Err(new CustomFieldSharedWithOrganizationError());
    return this.reactivate(field.id, CUSTOM_FIELD_RESTORED, organization, ctx);
  }

  /**
   * ADR-0120 §5 «Promover»: an active field of the product becomes an entry adopted from the organization, with the SAME id, so no ticket, topic rule, condition or
   * automation changes. The entry keeps its place and the product part (rule, visibility, integrations, condition); its label, help and static options leave the
   * product and are returned as the definition the organization's catalog takes in the same unit of work (`OrganizationCustomFieldCatalog.promoteField`), which
   * records the promotion: this catalog records no event of its own. Refused for an archived field and for one already adopted from the organization.
   */
  promoteToOrganization(
    fieldId: string,
    ctx: DomainContext,
    organization: SharedCustomFieldDefinitions = [],
  ): Result<AdoptableCustomFieldDefinition, CustomFieldNotFoundError | CustomFieldArchivedError | CustomFieldSharedWithOrganizationError | CustomFieldUnifyingError> {
    this.settle(organization, ctx);
    const field = this.find(fieldId);
    if (field === undefined) return Err(new CustomFieldNotFoundError());
    if (isAdopted(field)) return Err(new CustomFieldSharedWithOrganizationError());
    if (field.archived) return Err(new CustomFieldArchivedError());
    if (unifying(field)) return Err(new CustomFieldUnifyingError());
    const { label, help, options, maxFiles, accepts, ...rest } = copy(field);
    const entry: OrganizationCustomFieldEntry = { ...rest, scope: CustomFieldScope.ORGANIZATION };
    this.state = { ...this.state, fields: this.state.fields.map((f) => (f.id === field.id ? entry : f)) };
    return Ok({ id: field.id, key: field.key, label, help, type: field.type, fill: field.fill, source: field.source, trust: field.trust, options, ...fileConfigOf({ ...(maxFiles === undefined ? {} : { maxFiles }), ...(accepts === undefined ? {} : { accepts }) }), archived: false });
  }

  /** The active fields in the order given (each exactly once), archived ones after them in the order they had. Idempotent. */
  reorderFields(fieldIds: readonly string[], ctx: DomainContext, organization: SharedCustomFieldDefinitions = []): Result<void, InvalidCustomFieldDataError> {
    this.settle(organization, ctx);
    const ids = fieldIds.map((id) => id.toLowerCase());
    const active = this.state.fields.filter((f) => !f.archived);
    if (ids.length !== active.length || new Set(ids).size !== ids.length) return Err(new InvalidCustomFieldDataError('fieldIds'));
    const ordered: CustomFieldEntrySnapshot[] = [];
    for (const id of ids) {
      const field = active.find((f) => f.id === id);
      if (field === undefined) return Err(new InvalidCustomFieldDataError('fieldIds'));
      ordered.push(field);
    }
    const fields = [...ordered, ...this.state.fields.filter((f) => f.archived)];
    if (fields.every((f, i) => f.id === this.state.fields[i]?.id)) return Ok(undefined);
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELDS_REORDERED, {}, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0120 §7: the active fields of this product whose condition would no longer hold if the adopted field `next.id` took `next` (archived by the organization, or
   * with fewer options). Empty when the product does not use that field. The organization's archive and option changes ask every adopting product before writing.
   */
  fieldsBrokenBySharedChange(next: SharedCustomFieldDefinition, organization: SharedCustomFieldDefinitions = []): string[] {
    const id = next.id.toLowerCase();
    const entry = this.find(id);
    if (entry === undefined || !isAdopted(entry) || entry.archived) return [];
    const fields = composedAll(this.state.fields, [...organization.filter((d) => d.id.toLowerCase() !== id), next]);
    return fields.filter((f) => !f.archived && f.condition?.fieldId === id && conditionProblem(f, fields, false) !== undefined).map((f) => f.id);
  }

  toSnapshot(): CustomFieldCatalogSnapshot {
    return { ...this.state, version: this.version, fields: this.state.fields.map(copy) };
  }

  private find(fieldId: string): CustomFieldEntrySnapshot | undefined {
    const id = fieldId.toLowerCase();
    return this.state.fields.find((f) => f.id === id);
  }

  private keyTaken(key: string): boolean {
    return this.state.fields.some((f) => (isAdopted(f) || f.mergedInto === undefined) && keyOf(f.key) === keyOf(key)); // a merged field released its key (ADR-0120 §5)
  }

  /**
   * ADR-0120 §7: an adopted entry the organization archived is archived for every write given the organization's definitions, as it is for reads: its stored flag
   * is set (with its own archived event) before the write decides, so the limit, the order and the archived guard agree with the form, the stored catalog keeps
   * its invariants, and a later restore in the organization does not bring it back to the product. Without the definitions nothing is known, and nothing changes.
   *
   * ADR-0118 §5 holds here too: an entry that still controls an active field is never settled (only a race with the organization's archive, whose own check
   * refuses it, leaves one). It stays active in the stored catalog, reads show it archived, and it settles on the first write after nothing depends on it.
   */
  private settle(organization: SharedCustomFieldDefinitions, ctx: DomainContext): void {
    const shared = byIdOf(organization);
    let fields = this.state.fields;
    const settled: string[] = [];
    const controlsActive = (id: string): boolean => fields.some((f) => !f.archived && f.condition?.fieldId === id);
    // one at a time: settling a dependent that is itself archived by the organization may free its controller
    const settleable = () => fields.find((f) => isAdopted(f) && !f.archived && shared.get(f.id)?.archived === true && !controlsActive(f.id));
    for (let next = settleable(); next !== undefined; next = settleable()) {
      const id = next.id;
      fields = fields.map((f) => (f.id === id ? { ...f, archived: true } : f));
      settled.push(id);
    }
    if (settled.length === 0) return;
    this.state = { ...this.state, fields };
    for (const fieldId of settled) this.emit(CUSTOM_FIELD_ARCHIVED, { fieldId }, ctx);
  }

  private activeCount(): number {
    return this.state.fields.filter((f) => !f.archived).length;
  }

  /** The product part of a change of an adopted field, once its shared part is checked to be the organization's (ADR-0120 §3). */
  private adoptedChange(
    field: OrganizationCustomFieldEntry,
    input: EditableCustomFieldInput,
    organization: SharedCustomFieldDefinitions,
  ): Result<ProductPart, InvalidCustomFieldDataError | CustomFieldSharedWithOrganizationError> {
    const definition = byIdOf(organization).get(field.id);
    const shared = parseCustomFieldSharedPart(input, field);
    if (definition === undefined || shared.isErr() || !sameCustomFieldSharedPart(shared.unwrap(), definition)) return Err(new CustomFieldSharedWithOrganizationError());
    return parseProductPart(input, field);
  }

  /** Writes the editable part of an active field once its conditions, and those of the fields it controls, still hold. */
  private applyChange(
    id: string,
    change: ProductPart | Editable,
    organization: SharedCustomFieldDefinitions,
    ctx: DomainContext,
  ): Result<void, CustomFieldConditionInvalidError | CustomFieldControlsOthersError> {
    const fields = this.state.fields.map((f) => (f.id === id ? { ...f, ...change } : f));
    const refused = this.refusal(composedAll(fields, organization), id);
    if (refused !== undefined) return Err(refused);
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELD_CHANGED, { fieldId: id }, ctx);
    return Ok(undefined);
  }

  /** Makes an archived entry active again, within the limit and with its condition holding, recording `type`. */
  private reactivate(
    id: string,
    type: string,
    organization: SharedCustomFieldDefinitions,
    ctx: DomainContext,
  ): Result<void, CustomFieldLimitReachedError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError> {
    if (this.activeCount() >= MAX_ACTIVE_CUSTOM_FIELDS) return Err(new CustomFieldLimitReachedError(MAX_ACTIVE_CUSTOM_FIELDS));
    const fields = this.state.fields.map((f) => (f.id === id ? { ...f, archived: false } : f));
    const refused = this.refusal(composedAll(fields, organization), id);
    if (refused !== undefined) return Err(refused);
    this.state = { ...this.state, fields };
    this.emit(type, { fieldId: id }, ctx);
    return Ok(undefined);
  }

  /** The error for a candidate state whose conditions do not all hold: the edited field's own first, else the dependent it breaks. */
  private refusal(fields: readonly CheckedField[], fieldId: string): CustomFieldConditionInvalidError | CustomFieldControlsOthersError | undefined {
    const broken = firstBrokenCondition(fields, fieldId);
    if (broken === undefined) return undefined;
    return broken.fieldId === fieldId ? new CustomFieldConditionInvalidError(broken.problem) : new CustomFieldControlsOthersError(broken.fieldId, broken.problem);
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'CustomFieldCatalog', id: this.id, productId: this.id }, { productId: this.id, ...payload }, ctx));
  }
}
