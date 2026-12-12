import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { FileCategory } from '../../../shared/kernel/file-category.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import { CUSTOM_FIELD_KEY_PATTERN, CustomFieldScope, CustomFieldSource } from '../../domain/custom-field-catalog.js';
import type { CustomFieldCondition, CustomFieldEntrySnapshot, CustomFieldFill, CustomFieldRaise, CustomFieldRule, CustomFieldTrust, CustomFieldType } from '../../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../../domain/custom-field-catalog.repository.js';
import type { CustomFieldCatalogDoc, CustomFieldDoc } from './custom-field-catalog.schema.js';

// The enums come back as the strings the schema's `enum` let in, and `fromSnapshot` checks them again: the casts are the mapper's job, not a guess.
const conditionOf = (doc: CustomFieldDoc): CustomFieldCondition | null =>
  doc.condition === null || doc.condition === undefined ? null : { fieldId: fromBinary(doc.condition.fieldId), values: [...doc.condition.values], raiseTo: doc.condition.raiseTo as CustomFieldRaise };

const entryOf = (doc: CustomFieldDoc): CustomFieldEntrySnapshot => {
  const fixed = {
    id: fromBinary(doc.id),
    key: doc.key,
    type: doc.type as CustomFieldType,
    fill: doc.fill as CustomFieldFill,
    // ADR-0118 phase 3 added both with no migration: a field stored before has STATIC options (the only source there was) and no trust (it was never CONTEXT).
    source: (doc.source ?? CustomFieldSource.STATIC) as CustomFieldSource,
    trust: (doc.trust ?? null) as CustomFieldTrust | null,
  };
  const product = {
    defaultRule: doc.defaultRule as CustomFieldRule,
    visibleToCustomer: doc.visibleToCustomer,
    sharedWithIntegrations: doc.sharedWithIntegrations,
    archived: doc.archived,
    condition: conditionOf(doc),
  };
  // ADR-0120 §2: an adopted field keeps no label, help or options; a field without a scope is the product's (every field stored before ADR-0120).
  if (doc.scope === CustomFieldScope.ORGANIZATION) return { ...fixed, scope: CustomFieldScope.ORGANIZATION, ...product };
  return {
    ...fixed,
    label: doc.label ?? '',
    help: doc.help ?? null,
    options: (doc.options ?? []).map((o) => ({ value: o.value, label: o.label })),
    // ADR-0143 §2: only a FILE field has them; every field stored before is read without.
    ...(doc.maxFiles === undefined || doc.maxFiles === null ? {} : { maxFiles: doc.maxFiles }),
    ...(doc.accepts === undefined || doc.accepts === null ? {} : { accepts: doc.accepts.map((c) => c as FileCategory) }),
    ...product,
    // ADR-0120 §5 «Unificar»: absent on a field never unified.
    ...(doc.unifyingInto === undefined || doc.unifyingInto === null ? {} : { unifyingInto: fromBinary(doc.unifyingInto) }),
    ...(doc.mergedInto === undefined || doc.mergedInto === null ? {} : { mergedInto: fromBinary(doc.mergedInto) }),
  };
};

const toAggregate = (doc: CustomFieldCatalogDoc): CustomFieldCatalog => CustomFieldCatalog.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, fields: doc.fields.map(entryOf) });

const conditionDoc = (condition: CustomFieldCondition | null) => (condition === null ? null : { fieldId: toBinary(condition.fieldId), values: [...condition.values], raiseTo: condition.raiseTo });

/** A field as it is stored: an adopted one with its scope and without the shared part; a field of the product exactly as before ADR-0120 (no scope). */
const fieldDoc = (f: CustomFieldEntrySnapshot) => {
  const product = {
    defaultRule: f.defaultRule,
    visibleToCustomer: f.visibleToCustomer,
    sharedWithIntegrations: f.sharedWithIntegrations,
    archived: f.archived,
    condition: conditionDoc(f.condition),
  };
  if (f.scope === CustomFieldScope.ORGANIZATION) return { id: toBinary(f.id), scope: f.scope, key: f.key, type: f.type, fill: f.fill, source: f.source, trust: f.trust, ...product };
  return {
    id: toBinary(f.id),
    key: f.key,
    label: f.label,
    help: f.help,
    type: f.type,
    fill: f.fill,
    source: f.source,
    trust: f.trust,
    options: f.options.map((o) => ({ value: o.value, label: o.label })),
    ...(f.maxFiles === undefined ? {} : { maxFiles: f.maxFiles }),
    ...(f.accepts === undefined ? {} : { accepts: [...f.accepts] }),
    ...product,
    ...(f.unifyingInto === undefined ? {} : { unifyingInto: toBinary(f.unifyingInto) }),
    ...(f.mergedInto === undefined ? {} : { mergedInto: toBinary(f.mergedInto) }),
  };
};

export class MongoCustomFieldCatalogRepository implements CustomFieldCatalogRepository {
  constructor(
    private readonly catalogs: TenantScopedCollection<CustomFieldCatalogDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByProduct(productId: string): Promise<Option<CustomFieldCatalog>> {
    const doc = await this.catalogs.findOne({ _id: toBinary(productId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findAdopting(fieldId: string): Promise<CustomFieldCatalog[]> {
    const id = canonicalUuid(fieldId);
    if (id === undefined) return [];
    const docs = await this.catalogs.find({ fields: { $elemMatch: { id: toBinary(id), scope: CustomFieldScope.ORGANIZATION } } });
    return docs.map(toAggregate);
  }

  async findWithAdoptedFields(): Promise<CustomFieldCatalog[]> {
    const docs = await this.catalogs.find({ 'fields.scope': CustomFieldScope.ORGANIZATION });
    return docs.map(toAggregate);
  }

  async findWithOwnFieldKey(key: string): Promise<CustomFieldCatalog[]> {
    if (!CUSTOM_FIELD_KEY_PATTERN.test(key)) return []; // letters, digits and `_` only: the anchored pattern below matches the key and nothing else
    const docs = await this.catalogs.find({ fields: { $elemMatch: { key: { $regex: `^${key}$`, $options: 'i' }, scope: { $ne: CustomFieldScope.ORGANIZATION }, mergedInto: { $exists: false } } } });
    return docs.map(toAggregate);
  }

  save(catalog: CustomFieldCatalog): Promise<Result<void, ConcurrencyError>> {
    const s = catalog.toSnapshot();
    const document = { _id: toBinary(s.id), fields: s.fields.map(fieldDoc) };
    return this.writer.saveAggregate(this.catalogs, catalog, { aggregateType: 'CustomFieldCatalog', document });
  }
}
