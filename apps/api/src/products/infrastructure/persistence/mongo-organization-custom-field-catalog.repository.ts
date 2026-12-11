import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { TenantIsolationError } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { CustomFieldFill, CustomFieldSource, CustomFieldTrust, CustomFieldType, AdoptableCustomFieldDefinition } from '../../domain/custom-field-catalog.js';
import { OrganizationCustomFieldCatalog } from '../../domain/organization-custom-field-catalog.js';
import type { FileCategory } from '../../../shared/kernel/file-category.js';
import type { OrganizationCustomFieldDefinitionSnapshot } from '../../domain/organization-custom-field-catalog.js';
import type { OrganizationCustomFieldCatalogRepository } from '../../domain/organization-custom-field-catalog.repository.js';
import type { OrganizationCustomFieldCatalogDoc, OrganizationCustomFieldDoc } from './organization-custom-field-catalog.schema.js';

// The enums come back as the strings the schema's `enum` let in, and `fromSnapshot` checks them again: the casts are the mapper's job, not a guess.
const fieldOf = (doc: OrganizationCustomFieldDoc): OrganizationCustomFieldDefinitionSnapshot => ({
  id: fromBinary(doc.id),
  key: doc.key,
  label: doc.label,
  help: doc.help ?? null,
  type: doc.type as CustomFieldType,
  fill: doc.fill as CustomFieldFill,
  source: doc.source as CustomFieldSource,
  trust: (doc.trust ?? null) as CustomFieldTrust | null,
  options: doc.options.map((o) => ({ value: o.value, label: o.label })),
  // ADR-0143 §2: only a FILE field has them; every field stored before is read without.
  ...(doc.maxFiles === undefined || doc.maxFiles === null ? {} : { maxFiles: doc.maxFiles }),
  ...(doc.accepts === undefined || doc.accepts === null ? {} : { accepts: doc.accepts.map((c) => c as FileCategory) }),
  archived: doc.archived,
});

const toAggregate = (doc: OrganizationCustomFieldCatalogDoc): OrganizationCustomFieldCatalog =>
  OrganizationCustomFieldCatalog.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, fields: doc.fields.map(fieldOf) });

export class MongoOrganizationCustomFieldCatalogRepository implements OrganizationCustomFieldCatalogRepository {
  constructor(
    private readonly catalogs: TenantScopedCollection<OrganizationCustomFieldCatalogDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByTenant(tenantId: string): Promise<Option<OrganizationCustomFieldCatalog>> {
    const doc = await this.catalogs.findOne({ _id: toBinary(tenantId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async currentDefinitions(): Promise<readonly AdoptableCustomFieldDefinition[]> {
    const found = await this.findByTenant(this.catalogs.tenantId());
    return found.isSome() ? found.unwrap().fields() : [];
  }

  /** Throws `TenantIsolationError` for a catalog named after another organization (its id is the tenant's): a bug of the caller, refused before any write. */
  async save(catalog: OrganizationCustomFieldCatalog): Promise<Result<void, ConcurrencyError>> {
    const s = catalog.toSnapshot();
    if (s.id !== this.catalogs.tenantId()) throw new TenantIsolationError('An organization custom field catalog is saved in its own tenant only');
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
        ...(f.maxFiles === undefined ? {} : { maxFiles: f.maxFiles }),
        ...(f.accepts === undefined ? {} : { accepts: [...f.accepts] }),
        archived: f.archived,
      })),
    };
    return await this.writer.saveAggregate(this.catalogs, catalog, { aggregateType: 'OrganizationCustomFieldCatalog', document });
  }
}
