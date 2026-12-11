import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import {
  CONTEXT_CUSTOM_FIELD_TYPES,
  CUSTOM_FIELD_FILLS,
  CUSTOM_FIELD_KEY_PATTERN,
  CUSTOM_FIELD_SOURCES,
  CUSTOM_FIELD_TRUSTS,
  CUSTOM_FIELD_TYPES,
  CustomFieldFill,
  CustomFieldSource,
  customFieldKeyOf,
  fileKindHolds,
  parseCustomFieldKind,
  parseCustomFieldOptions,
  parseCustomFieldSharedPart,
  sameCustomFieldSharedPart,
} from './custom-field-catalog.js';
import type { AdoptableCustomFieldDefinition, CustomFieldCatalog, CustomFieldKindInput, SharedCustomFieldDefinition, SharedCustomFieldDefinitions, SharedCustomFieldInput } from './custom-field-catalog.js';
import { InvalidCustomFieldDataError } from './custom-field.errors.js';
import { OrganizationCustomFieldArchivedError, OrganizationCustomFieldKeyTakenError, OrganizationCustomFieldLimitReachedError, OrganizationCustomFieldNotFoundError } from './organization-custom-field.errors.js';

/** ADR-0120 §4: active fields per organization, a platform constant. Not a form but a list of common data: more suggests it is used as each product's catalog. */
export const MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS = 30;

/**
 * ADR-0120 §1: the definition of a field the products of an organization share: the definition data of an ADR-0118 field and nothing a product decides (no rule,
 * condition, visibility or order, §3). `key`, `type`, `fill`, `source` and `trust` never change; label, help and options are free text, never in events or logs.
 */
export type OrganizationCustomFieldDefinitionSnapshot = AdoptableCustomFieldDefinition;

export interface OrganizationCustomFieldCatalogSnapshot {
  /** The tenant id: an organization has exactly one catalog. */
  id: string;
  version: number;
  /** In the order they were added, archived ones included. */
  fields: OrganizationCustomFieldDefinitionSnapshot[];
}

export interface AddOrganizationCustomFieldInput extends CustomFieldKindInput, SharedCustomFieldInput {
  readonly key: string;
}

export const ORGANIZATION_CUSTOM_FIELD_ADDED = 'products.organization-custom-field-added';
export const ORGANIZATION_CUSTOM_FIELD_CHANGED = 'products.organization-custom-field-changed';
export const ORGANIZATION_CUSTOM_FIELD_ARCHIVED = 'products.organization-custom-field-archived';
export const ORGANIZATION_CUSTOM_FIELD_RESTORED = 'products.organization-custom-field-restored';
/** ADR-0120 §5: a product's field became the organization's, with the same id; the payload also names the product it came from. */
export const ORGANIZATION_CUSTOM_FIELD_PROMOTED = 'products.organization-custom-field-promoted';

/** What a stored catalog must satisfy (§1, ADR-0118 §2). A document that does not is corruption: loading it throws, naming the rule only. */
function assertSnapshotInvariants(snapshot: OrganizationCustomFieldCatalogSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The organization custom field catalog snapshot breaks its invariants: ${rule}`);
  };
  const { fields } = snapshot;
  if (new Set(fields.map((f) => f.id)).size !== fields.length) broken('duplicated field id');
  if (new Set(fields.map((f) => customFieldKeyOf(f.key))).size !== fields.length) broken('duplicated key');
  if (fields.filter((f) => !f.archived).length > MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS) broken('too many active fields');
  if (!fields.every((f) => CUSTOM_FIELD_KEY_PATTERN.test(f.key) && CUSTOM_FIELD_TYPES.includes(f.type) && CUSTOM_FIELD_FILLS.includes(f.fill) && CUSTOM_FIELD_SOURCES.includes(f.source))) {
    broken('a field outside the fixed sets');
  }
  if (!fields.every((f) => (f.fill === CustomFieldFill.CONTEXT ? f.trust !== null && CUSTOM_FIELD_TRUSTS.includes(f.trust) : f.trust === null))) broken('a trust that does not match the fill');
  if (!fields.every((f) => f.fill !== CustomFieldFill.CONTEXT || (CONTEXT_CUSTOM_FIELD_TYPES.includes(f.type) && f.source === CustomFieldSource.STATIC))) broken('a CONTEXT field with a type or source it cannot have');
  if (!fields.every((f) => parseCustomFieldOptions(f.options, f) !== undefined)) broken('invalid options'); // a HOST source on a type without options included
  if (!fields.every(fileKindHolds)) broken('a FILE field that is not MANUAL and STATIC, or a file configuration that does not hold');
}

const copy = (f: OrganizationCustomFieldDefinitionSnapshot): OrganizationCustomFieldDefinitionSnapshot => ({
  ...f,
  options: f.options.map((o) => ({ ...o })),
  ...(f.accepts === undefined ? {} : { accepts: [...f.accepts] }),
});

/**
 * The custom fields of ONE organization (ADR-0120 §1): a single aggregate, like a product's catalog, because its rules span fields (a key unique among active and
 * archived, at most 30 active) and one document under optimistic concurrency keeps two admins from each breaking "the other one". Its id is the tenant's. Fields
 * are archived, never deleted (§7). Events carry the field id and key only (§6). What a change means for the products that adopted a field (their conditions) is
 * asked by the use case through `productsBlockedByOrganizationChange`: this aggregate never reads a product.
 */
export class OrganizationCustomFieldCatalog extends AggregateRoot<string> {
  private constructor(private state: OrganizationCustomFieldCatalogSnapshot) {
    super(state.id, state.version);
  }

  /** The catalog of an organization that has no field yet: version 0, nothing recorded (the first field added stores it). */
  static open(tenantId: string): Result<OrganizationCustomFieldCatalog, InvalidCustomFieldDataError> {
    if (!isCanonicalUuid(tenantId)) return Err(new InvalidCustomFieldDataError('tenantId'));
    return Ok(new OrganizationCustomFieldCatalog({ id: tenantId, version: 0, fields: [] }));
  }

  static fromSnapshot(snapshot: OrganizationCustomFieldCatalogSnapshot): OrganizationCustomFieldCatalog {
    assertSnapshotInvariants(snapshot);
    return new OrganizationCustomFieldCatalog({ ...snapshot, fields: snapshot.fields.map(copy) });
  }

  get tenantId(): string {
    return this.id;
  }

  /** A copy of a field, archived or not; `undefined` for one that is not of this catalog. */
  field(fieldId: string): OrganizationCustomFieldDefinitionSnapshot | undefined {
    const field = this.find(fieldId);
    return field === undefined ? undefined : copy(field);
  }

  /** Every field, archived ones included: also what a product catalog takes as the organization's definitions (`SharedCustomFieldDefinitions`). */
  fields(): OrganizationCustomFieldDefinitionSnapshot[] {
    return this.state.fields.map(copy);
  }

  addField(input: AddOrganizationCustomFieldInput, ctx: DomainContext): Result<string, InvalidCustomFieldDataError | OrganizationCustomFieldKeyTakenError | OrganizationCustomFieldLimitReachedError> {
    if (!CUSTOM_FIELD_KEY_PATTERN.test(input.key)) return Err(new InvalidCustomFieldDataError('key'));
    const kind = parseCustomFieldKind(input);
    if (kind.isErr()) return kind;
    const shared = parseCustomFieldSharedPart(input, kind.unwrap());
    if (shared.isErr()) return shared;
    if (this.state.fields.some((f) => customFieldKeyOf(f.key) === customFieldKeyOf(input.key))) return Err(new OrganizationCustomFieldKeyTakenError());
    if (this.activeCount() >= MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS) return Err(new OrganizationCustomFieldLimitReachedError(MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS));
    const field: OrganizationCustomFieldDefinitionSnapshot = { id: ctx.nextId(), key: input.key, ...kind.unwrap(), ...shared.unwrap(), archived: false };
    this.state = { ...this.state, fields: [...this.state.fields, field] };
    this.emit(ORGANIZATION_CUSTOM_FIELD_ADDED, field, ctx);
    return Ok(field.id);
  }

  /**
   * ADR-0120 §5 «Promover»: the field of product `productId` joins the catalog, active, with the SAME id, its definition data and its static options, as the
   * product's catalog gave them (`CustomFieldCatalog.promoteToOrganization`, same unit of work, which refuses an archived field). Refused for a key the organization
   * already has (active or archived, any letter case), an id it already has, and past the limit; the definition is checked again as a new field would be.
   */
  promoteField(
    definition: AdoptableCustomFieldDefinition,
    productId: string,
    ctx: DomainContext,
  ): Result<void, InvalidCustomFieldDataError | OrganizationCustomFieldKeyTakenError | OrganizationCustomFieldLimitReachedError> {
    if (!isCanonicalUuid(productId)) return Err(new InvalidCustomFieldDataError('productId'));
    if (!CUSTOM_FIELD_KEY_PATTERN.test(definition.key)) return Err(new InvalidCustomFieldDataError('key'));
    const kind = parseCustomFieldKind(definition);
    if (kind.isErr()) return kind;
    const shared = parseCustomFieldSharedPart(definition, kind.unwrap());
    if (shared.isErr()) return shared;
    const id = definition.id.toLowerCase();
    if (this.state.fields.some((f) => f.id === id || customFieldKeyOf(f.key) === customFieldKeyOf(definition.key))) return Err(new OrganizationCustomFieldKeyTakenError());
    if (this.activeCount() >= MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS) return Err(new OrganizationCustomFieldLimitReachedError(MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS));
    const field: OrganizationCustomFieldDefinitionSnapshot = { id, key: definition.key, ...kind.unwrap(), ...shared.unwrap(), archived: false };
    this.state = { ...this.state, fields: [...this.state.fields, field] };
    this.emit(ORGANIZATION_CUSTOM_FIELD_PROMOTED, field, ctx, { productId });
    return Ok(undefined);
  }

  /** Replaces the label, the help and the static options of an active field, for every product that adopted it at once (§2). Idempotent. */
  changeField(
    fieldId: string,
    input: SharedCustomFieldInput,
    ctx: DomainContext,
  ): Result<void, OrganizationCustomFieldNotFoundError | OrganizationCustomFieldArchivedError | InvalidCustomFieldDataError> {
    const field = this.find(fieldId);
    if (field === undefined) return Err(new OrganizationCustomFieldNotFoundError());
    if (field.archived) return Err(new OrganizationCustomFieldArchivedError());
    const shared = parseCustomFieldSharedPart(input, field);
    if (shared.isErr()) return shared;
    if (sameCustomFieldSharedPart(shared.unwrap(), field)) return Ok(undefined);
    this.replace(field.id, shared.unwrap());
    this.emit(ORGANIZATION_CUSTOM_FIELD_CHANGED, field, ctx);
    return Ok(undefined);
  }

  /** Idempotent. Whether a product's condition blocks it is the use case's question (§7: `productsBlockedByOrganizationChange`), asked before. */
  archiveField(fieldId: string, ctx: DomainContext): Result<void, OrganizationCustomFieldNotFoundError> {
    const field = this.find(fieldId);
    if (field === undefined) return Err(new OrganizationCustomFieldNotFoundError());
    if (field.archived) return Ok(undefined);
    this.replace(field.id, { archived: true });
    this.emit(ORGANIZATION_CUSTOM_FIELD_ARCHIVED, field, ctx);
    return Ok(undefined);
  }

  /** Idempotent, within the limit of active fields. The products that stopped using it are not restored (§7): each adopts it again if it wants. */
  restoreField(fieldId: string, ctx: DomainContext): Result<void, OrganizationCustomFieldNotFoundError | OrganizationCustomFieldLimitReachedError> {
    const field = this.find(fieldId);
    if (field === undefined) return Err(new OrganizationCustomFieldNotFoundError());
    if (!field.archived) return Ok(undefined);
    if (this.activeCount() >= MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS) return Err(new OrganizationCustomFieldLimitReachedError(MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS));
    this.replace(field.id, { archived: false });
    this.emit(ORGANIZATION_CUSTOM_FIELD_RESTORED, field, ctx);
    return Ok(undefined);
  }

  toSnapshot(): OrganizationCustomFieldCatalogSnapshot {
    return { ...this.state, version: this.version, fields: this.state.fields.map(copy) };
  }

  private find(fieldId: string): OrganizationCustomFieldDefinitionSnapshot | undefined {
    const id = fieldId.toLowerCase();
    return this.state.fields.find((f) => f.id === id);
  }

  private activeCount(): number {
    return this.state.fields.filter((f) => !f.archived).length;
  }

  private replace(id: string, change: Partial<OrganizationCustomFieldDefinitionSnapshot>): void {
    this.state = { ...this.state, fields: this.state.fields.map((f) => (f.id === id ? { ...f, ...change } : f)) };
  }

  /** §6: the field id and key only (and, for a promotion, the product it came from), never its label, help or options. */
  private emit(type: string, field: Pick<OrganizationCustomFieldDefinitionSnapshot, 'id' | 'key'>, ctx: DomainContext, origin: { productId?: string } = {}): void {
    this.record(eventOf(type, { type: 'OrganizationCustomFieldCatalog', id: this.id, productId: null }, { fieldId: field.id, key: field.key, ...origin }, ctx));
  }
}

/**
 * ADR-0120 §7: the products (by id, in the order given) where the adopted field `next.id` controls an active field whose condition would no longer hold once it
 * takes `next`: archived by the organization, or left without an option a condition compares. The archive and option changes of the organization are refused
 * while this is not empty, naming these products (`OrganizationCustomFieldInUseError`). `organization` is the rest of the organization's definitions, for the
 * other adopted fields of each product.
 */
export function productsBlockedByOrganizationChange(next: SharedCustomFieldDefinition, catalogs: readonly CustomFieldCatalog[], organization: SharedCustomFieldDefinitions = []): string[] {
  return catalogs.filter((catalog) => catalog.fieldsBrokenBySharedChange(next, organization).length > 0).map((catalog) => catalog.productId);
}
