import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import { CustomFieldSource } from '../../domain/custom-field-catalog.js';
import type { CustomFieldDefinitionSnapshot, CustomFieldFill, CustomFieldRaise, CustomFieldRule, CustomFieldTrust, CustomFieldType } from '../../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../../domain/custom-field-catalog.repository.js';
import type { CustomFieldCatalogDoc, CustomFieldDoc } from './custom-field-catalog.schema.js';

// The enums come back as the strings the schema's `enum` let in, and `fromSnapshot` checks them again: the casts are the mapper's job, not a guess.
const fieldOf = (doc: CustomFieldDoc): CustomFieldDefinitionSnapshot => ({
  id: fromBinary(doc.id),
  key: doc.key,
  label: doc.label,
  help: doc.help ?? null,
  type: doc.type as CustomFieldType,
  fill: doc.fill as CustomFieldFill,
  // ADR-0118 phase 3 added both with no migration: a field stored before has STATIC options (the only source there was) and no trust (it was never CONTEXT).
  source: (doc.source ?? CustomFieldSource.STATIC) as CustomFieldSource,
  trust: (doc.trust ?? null) as CustomFieldTrust | null,
  options: doc.options.map((o) => ({ value: o.value, label: o.label })),
  defaultRule: doc.defaultRule as CustomFieldRule,
  visibleToCustomer: doc.visibleToCustomer,
  sharedWithIntegrations: doc.sharedWithIntegrations,
  archived: doc.archived,
  condition: doc.condition === null || doc.condition === undefined ? null : { fieldId: fromBinary(doc.condition.fieldId), values: [...doc.condition.values], raiseTo: doc.condition.raiseTo as CustomFieldRaise },
});

const toAggregate = (doc: CustomFieldCatalogDoc): CustomFieldCatalog => CustomFieldCatalog.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, fields: doc.fields.map(fieldOf) });

export class MongoCustomFieldCatalogRepository implements CustomFieldCatalogRepository {
  constructor(
    private readonly catalogs: TenantScopedCollection<CustomFieldCatalogDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByProduct(productId: string): Promise<Option<CustomFieldCatalog>> {
    const doc = await this.catalogs.findOne({ _id: toBinary(productId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  save(catalog: CustomFieldCatalog): Promise<Result<void, ConcurrencyError>> {
    const s = catalog.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      fields: s.fields.map((f) => ({
        id: toBinary(f.id),
        key: f.key,
        label: f.label,
        help: f.help,
        type: f.type,
        fill: f.fill,
        source: f.source,
        trust: f.trust,
        options: f.options.map((o) => ({ value: o.value, label: o.label })),
        defaultRule: f.defaultRule,
        visibleToCustomer: f.visibleToCustomer,
        sharedWithIntegrations: f.sharedWithIntegrations,
        archived: f.archived,
        condition: f.condition === null ? null : { fieldId: toBinary(f.condition.fieldId), values: [...f.condition.values], raiseTo: f.condition.raiseTo },
      })),
    };
    return this.writer.saveAggregate(this.catalogs, catalog, { aggregateType: 'CustomFieldCatalog', document });
  }
}
