import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import {
  CustomFieldArchivedError,
  CustomFieldConditionInvalidError,
  CustomFieldControlsOthersError,
  CustomFieldKeyTakenError,
  CustomFieldLimitReachedError,
  CustomFieldNotFoundError,
  InvalidCustomFieldDataError,
} from './custom-field.errors.js';
import type { CustomFieldConditionProblem } from './custom-field.errors.js';

/** ADR-0118 §2: the types of a custom field. Fixed for the life of a field. A `MULTI_SELECT` holds several options of the field (phase 3, Q8). */
export const CustomFieldType = { TEXT: 'TEXT', NUMBER: 'NUMBER', DATE: 'DATE', CHECKBOX: 'CHECKBOX', SELECT: 'SELECT', MULTI_SELECT: 'MULTI_SELECT' } as const;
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

export interface CustomFieldDefinitionSnapshot {
  id: string;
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
  /** The rule when no topic fixes another one (§4). Does not apply to a `CONTEXT` field, which keeps the default `OPTIONAL`. */
  defaultRule: CustomFieldRule;
  /** Whether the customer sees and edits the value on their ticket after sending it (§10). Never for a `CONTEXT` field. */
  visibleToCustomer: boolean;
  /** Whether the value may reach Slack, Linear or internal notices (§12). */
  sharedWithIntegrations: boolean;
  archived: boolean;
  /** Never on a `CONTEXT` field (§5). */
  condition: CustomFieldCondition | null;
}

export interface CustomFieldCatalogSnapshot {
  /** The product id: a product has exactly one catalog. */
  id: string;
  version: number;
  /** In form order: the active fields as the admin ordered them, archived ones wherever they were left. */
  fields: CustomFieldDefinitionSnapshot[];
}

/** ADR-0120 §3: what every product that adopts an organization field reads from the organization, never copied into the product. */
export interface SharedCustomFieldPart {
  label: string;
  help: string | null;
  options: CustomFieldOption[];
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
export type SharedCustomFieldInput = Pick<EditableCustomFieldInput, 'label' | 'help' | 'options'>;

export const CUSTOM_FIELD_ADDED = 'products.custom-field-added';
export const CUSTOM_FIELD_CHANGED = 'products.custom-field-changed';
export const CUSTOM_FIELD_ARCHIVED = 'products.custom-field-archived';
export const CUSTOM_FIELD_RESTORED = 'products.custom-field-restored';
export const CUSTOM_FIELDS_REORDERED = 'products.custom-fields-reordered';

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
 * and only a SELECT or a MULTI_SELECT takes `HOST` options (§2, §7, Q8). A `MULTI_SELECT` is never `CONTEXT`.
 */
export function parseCustomFieldKind(input: CustomFieldKindInput): Result<Kind, InvalidCustomFieldDataError> {
  const type = ACCEPTED_CUSTOM_FIELD_TYPES.find((t) => t === input.type);
  if (type === undefined) return Err(new InvalidCustomFieldDataError('type'));
  const fill = CUSTOM_FIELD_FILLS.find((f) => f === (input.fill ?? CustomFieldFill.MANUAL));
  if (fill === undefined) return Err(new InvalidCustomFieldDataError('fill'));
  const source = CUSTOM_FIELD_SOURCES.find((x) => x === (input.source ?? CustomFieldSource.STATIC));
  if (source === undefined) return Err(new InvalidCustomFieldDataError('source'));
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
  return Ok({ label: label.unwrap(), help: help.unwrap(), options: options.unwrap() });
}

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
  const flags = parseProductFlags(input, kind);
  if (flags.isErr()) return flags;
  return Ok({ label: label.unwrap(), help: help.unwrap(), defaultRule: defaultRule.unwrap(), options: options.unwrap(), ...flags.unwrap() });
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
 * The values a controller can take: a STATIC SELECT's or MULTI_SELECT's option values (a MULTI_SELECT meets a condition when it contains one, Q8), or
 * "true"/"false" for a CHECKBOX. `undefined` for a field that cannot control, a HOST one included: its options are each customer's, so the widget and the API
 * could not evaluate it the same way (§5).
 */
function controllableValues(field: CustomFieldDefinitionSnapshot): readonly string[] | undefined {
  if (field.type === CustomFieldType.CHECKBOX) return CHECKBOX_CONDITION_VALUES;
  if (OPTION_TYPES.includes(field.type) && field.source === CustomFieldSource.STATIC) return field.options.map((o) => o.value);
  return undefined;
}

/** Why the condition of an ACTIVE field cannot hold among these fields, or `undefined` when it holds (or the field has none). */
function conditionProblem(field: CustomFieldDefinitionSnapshot, fields: readonly CustomFieldDefinitionSnapshot[]): CustomFieldConditionProblem | undefined {
  const { condition } = field;
  if (condition === null) return undefined;
  if (condition.fieldId === field.id) return 'SELF';
  const byId = new Map(fields.map((f) => [f.id, f]));
  const controller = byId.get(condition.fieldId);
  if (controller === undefined || controller.archived || controller.fill === CustomFieldFill.CONTEXT) return 'CONTROLLER_NOT_AVAILABLE'; // MANUAL or SUGGESTED (§5)
  const values = controllableValues(controller);
  if (values === undefined) return 'CONTROLLER_TYPE';
  if (!condition.values.every((v) => values.includes(v))) return 'VALUE_UNKNOWN';
  const seen = new Set([field.id]);
  let depth = 0;
  for (let current: CustomFieldDefinitionSnapshot | undefined = controller; current !== undefined; current = current.condition === null ? undefined : byId.get(current.condition.fieldId)) {
    if (seen.has(current.id)) return 'CYCLE';
    seen.add(current.id);
    depth += 1;
    if (depth > MAX_CONDITION_DEPTH) return 'DEPTH';
  }
  return undefined;
}

/** The first active field (`first` before the rest) whose condition does not hold, with why. */
function firstBrokenCondition(fields: readonly CustomFieldDefinitionSnapshot[], first?: string): { fieldId: string; problem: CustomFieldConditionProblem } | undefined {
  const active = fields.filter((f) => !f.archived);
  const ordered = first === undefined ? active : [...active.filter((f) => f.id === first), ...active.filter((f) => f.id !== first)];
  for (const field of ordered) {
    const problem = conditionProblem(field, fields);
    if (problem !== undefined) return { fieldId: field.id, problem };
  }
  return undefined;
}

/** What a stored catalog must satisfy (ADR-0118 §2, §5). A document that does not is corruption, never a business outcome: loading it throws, naming the rule only. */
function assertSnapshotInvariants(snapshot: CustomFieldCatalogSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The custom field catalog snapshot breaks its invariants: ${rule}`);
  };
  const { fields } = snapshot;
  if (new Set(fields.map((f) => f.id)).size !== fields.length) broken('duplicated field id');
  if (new Set(fields.map((f) => keyOf(f.key))).size !== fields.length) broken('duplicated key');
  if (fields.filter((f) => !f.archived).length > MAX_ACTIVE_CUSTOM_FIELDS) broken('too many active fields');
  if (!fields.every((f) => CUSTOM_FIELD_KEY_PATTERN.test(f.key) && CUSTOM_FIELD_TYPES.includes(f.type) && CUSTOM_FIELD_FILLS.includes(f.fill) && isCustomFieldRule(f.defaultRule))) broken('a field outside the fixed sets');
  if (!fields.every((f) => CUSTOM_FIELD_SOURCES.includes(f.source) && (f.source === CustomFieldSource.STATIC || OPTION_TYPES.includes(f.type)))) broken('a source outside the fixed set or on a type without options');
  if (!fields.every((f) => (f.fill === CustomFieldFill.CONTEXT ? f.trust !== null && CUSTOM_FIELD_TRUSTS.includes(f.trust) : f.trust === null))) broken('a trust that does not match the fill');
  if (!fields.every((f) => f.fill !== CustomFieldFill.CONTEXT || (CONTEXT_CUSTOM_FIELD_TYPES.includes(f.type) && f.source === CustomFieldSource.STATIC && !f.visibleToCustomer && f.condition === null))) {
    broken('a CONTEXT field with a type, source, visibility or condition it cannot have');
  }
  if (!fields.every((f) => parseCustomFieldOptions(f.options, f) !== undefined)) broken('invalid options');
  if (firstBrokenCondition(fields) !== undefined) broken('a condition that does not hold');
}

const copy = (f: CustomFieldDefinitionSnapshot): CustomFieldDefinitionSnapshot => ({
  ...f,
  options: f.options.map((o) => ({ ...o })),
  condition: f.condition === null ? null : { ...f.condition, values: [...f.condition.values] },
});

const sameCondition = (a: CustomFieldCondition | null, b: CustomFieldCondition | null): boolean =>
  a === null || b === null
    ? a === b
    : a.fieldId === b.fieldId && a.raiseTo === b.raiseTo && a.values.length === b.values.length && a.values.every((v, i) => v === b.values[i]);

/** Whether two shared parts are the same, option by option in order. */
export const sameCustomFieldSharedPart = (a: SharedCustomFieldPart, b: SharedCustomFieldPart): boolean =>
  a.label === b.label && a.help === b.help && a.options.length === b.options.length && a.options.every((o, i) => o.value === b.options[i]?.value && o.label === b.options[i]?.label);

/** Whether a field already has this editable part, member by member (key order of a stored document does not matter). */
const sameEditable = (next: Editable, field: CustomFieldDefinitionSnapshot): boolean =>
  next.label === field.label &&
  next.help === field.help &&
  next.defaultRule === field.defaultRule &&
  next.visibleToCustomer === field.visibleToCustomer &&
  next.sharedWithIntegrations === field.sharedWithIntegrations &&
  next.options.length === field.options.length &&
  next.options.every((o, i) => o.value === field.options[i]?.value && o.label === field.options[i]?.label) &&
  sameCondition(next.condition, field.condition);

/**
 * The custom fields of ONE product (ADR-0118 §2): a single aggregate, like the status catalog (ADR-0027), because its rules span fields (a key unique among
 * active and archived, at most 20 active, conditions without cycles and at most two levels deep) and one document under optimistic concurrency keeps two
 * admins from each breaking "the other one". Its id is the product's. Fields are archived, never deleted. Events carry ids and fixed codes only.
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

  /** A copy of a field, archived or not; `undefined` for one that is not of this catalog. */
  field(fieldId: string): CustomFieldDefinitionSnapshot | undefined {
    const field = this.find(fieldId);
    return field === undefined ? undefined : copy(field);
  }

  /** Every field in form order, archived ones included. */
  fields(): CustomFieldDefinitionSnapshot[] {
    return this.state.fields.map(copy);
  }

  addField(
    input: AddCustomFieldInput,
    ctx: DomainContext,
  ): Result<string, InvalidCustomFieldDataError | CustomFieldKeyTakenError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError> {
    if (!CUSTOM_FIELD_KEY_PATTERN.test(input.key)) return Err(new InvalidCustomFieldDataError('key'));
    const kind = parseCustomFieldKind(input);
    if (kind.isErr()) return kind;
    const editable = parseEditable(input, kind.unwrap());
    if (editable.isErr()) return editable;
    if (this.state.fields.some((f) => keyOf(f.key) === keyOf(input.key))) return Err(new CustomFieldKeyTakenError());
    if (this.activeCount() >= MAX_ACTIVE_CUSTOM_FIELDS) return Err(new CustomFieldLimitReachedError(MAX_ACTIVE_CUSTOM_FIELDS));
    const field: CustomFieldDefinitionSnapshot = { id: ctx.nextId(), key: input.key, ...kind.unwrap(), archived: false, ...editable.unwrap() };
    const fields = [...this.state.fields, field];
    const broken = firstBrokenCondition(fields, field.id);
    if (broken !== undefined) return Err(new CustomFieldConditionInvalidError(broken.problem));
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELD_ADDED, { fieldId: field.id, fieldType: field.type, fill: field.fill, source: field.source, trust: field.trust }, ctx);
    return Ok(field.id);
  }

  /** Replaces the editable part of an active field (§2). Idempotent: what the field already has records nothing. */
  changeField(
    fieldId: string,
    input: EditableCustomFieldInput,
    ctx: DomainContext,
  ): Result<void, CustomFieldNotFoundError | CustomFieldArchivedError | InvalidCustomFieldDataError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError> {
    const field = this.find(fieldId);
    if (field === undefined) return Err(new CustomFieldNotFoundError());
    if (field.archived) return Err(new CustomFieldArchivedError());
    const editable = parseEditable(input, field);
    if (editable.isErr()) return editable;
    const next = editable.unwrap();
    if (sameEditable(next, field)) return Ok(undefined);
    const fields = this.state.fields.map((f) => (f.id === fieldId ? { ...f, ...next } : f));
    const refused = this.refusal(fields, fieldId);
    if (refused !== undefined) return Err(refused);
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELD_CHANGED, { fieldId }, ctx);
    return Ok(undefined);
  }

  /** Idempotent. Refused while it controls an active field (§5); its rules on topics are dropped by the use case, in the same unit of work (§4). */
  archiveField(fieldId: string, ctx: DomainContext): Result<void, CustomFieldNotFoundError | CustomFieldControlsOthersError> {
    const field = this.find(fieldId);
    if (field === undefined) return Err(new CustomFieldNotFoundError());
    if (field.archived) return Ok(undefined);
    const fields = this.state.fields.map((f) => (f.id === fieldId ? { ...f, archived: true } : f));
    const broken = firstBrokenCondition(fields);
    if (broken !== undefined) return Err(new CustomFieldControlsOthersError(broken.fieldId, broken.problem));
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELD_ARCHIVED, { fieldId }, ctx);
    return Ok(undefined);
  }

  /** Idempotent. Refused when it would exceed the limit of active fields, or when its condition no longer holds (its controller was archived meanwhile). */
  restoreField(fieldId: string, ctx: DomainContext): Result<void, CustomFieldNotFoundError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError> {
    const field = this.find(fieldId);
    if (field === undefined) return Err(new CustomFieldNotFoundError());
    if (!field.archived) return Ok(undefined);
    if (this.activeCount() >= MAX_ACTIVE_CUSTOM_FIELDS) return Err(new CustomFieldLimitReachedError(MAX_ACTIVE_CUSTOM_FIELDS));
    const fields = this.state.fields.map((f) => (f.id === fieldId ? { ...f, archived: false } : f));
    const refused = this.refusal(fields, fieldId);
    if (refused !== undefined) return Err(refused);
    this.state = { ...this.state, fields };
    this.emit(CUSTOM_FIELD_RESTORED, { fieldId }, ctx);
    return Ok(undefined);
  }

  /** The active fields in the order given (each exactly once), archived ones after them in the order they had. Idempotent. */
  reorderFields(fieldIds: readonly string[], ctx: DomainContext): Result<void, InvalidCustomFieldDataError> {
    const ids = fieldIds.map((id) => id.toLowerCase());
    const active = this.state.fields.filter((f) => !f.archived);
    if (ids.length !== active.length || new Set(ids).size !== ids.length) return Err(new InvalidCustomFieldDataError('fieldIds'));
    const ordered: CustomFieldDefinitionSnapshot[] = [];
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

  toSnapshot(): CustomFieldCatalogSnapshot {
    return { ...this.state, version: this.version, fields: this.state.fields.map(copy) };
  }

  private find(fieldId: string): CustomFieldDefinitionSnapshot | undefined {
    const id = fieldId.toLowerCase();
    return this.state.fields.find((f) => f.id === id);
  }

  private activeCount(): number {
    return this.state.fields.filter((f) => !f.archived).length;
  }

  /** The error for a candidate state whose conditions do not all hold: the edited field's own first, else the dependent it breaks. */
  private refusal(fields: readonly CustomFieldDefinitionSnapshot[], fieldId: string): CustomFieldConditionInvalidError | CustomFieldControlsOthersError | undefined {
    const broken = firstBrokenCondition(fields, fieldId);
    if (broken === undefined) return undefined;
    return broken.fieldId === fieldId ? new CustomFieldConditionInvalidError(broken.problem) : new CustomFieldControlsOthersError(broken.fieldId, broken.problem);
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'CustomFieldCatalog', id: this.id, productId: this.id }, { productId: this.id, ...payload }, ctx));
  }
}
