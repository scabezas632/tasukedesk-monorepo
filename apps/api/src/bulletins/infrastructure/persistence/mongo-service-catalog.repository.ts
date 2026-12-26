import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { TenantIsolationError } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { ServiceCatalog } from '../../domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../../domain/service-catalog.repository.js';
import type { Visibility } from '../../domain/visibility.js';
import type { ServiceCatalogDoc, VisibilityDoc } from './service-catalog.schema.js';

const visibilityOf = (doc: VisibilityDoc): Visibility => (doc.kind === 'ALL' ? { kind: 'ALL' } : { kind: 'SOME', widgets: doc.widgets.map((w) => ({ kind: w.kind, id: fromBinary(w.id) })) });
const visibilityDocOf = (v: Visibility) => ({ kind: v.kind, widgets: v.kind === 'ALL' ? [] : v.widgets.map((w) => ({ kind: w.kind, id: toBinary(w.id) })) });

const toAggregate = (doc: ServiceCatalogDoc): ServiceCatalog =>
  ServiceCatalog.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    groups: doc.groups.map((g) => ({ id: fromBinary(g.id), name: g.name, visibility: visibilityOf(g.visibility), archived: g.archived ?? false })),
    components: doc.components.map((c) => ({
      id: fromBinary(c.id),
      name: c.name,
      description: c.description ?? null,
      groupId: c.groupId === null || c.groupId === undefined ? null : fromBinary(c.groupId),
      visibility: c.visibility === null || c.visibility === undefined ? null : visibilityOf(c.visibility),
      archived: c.archived ?? false,
    })),
  });

export class MongoServiceCatalogRepository implements ServiceCatalogRepository {
  constructor(
    private readonly catalogs: TenantScopedCollection<ServiceCatalogDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByTenant(tenantId: string): Promise<Option<ServiceCatalog>> {
    const doc = await this.catalogs.findOne({ _id: toBinary(tenantId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  /** The increment is what makes the two transactions write the same document: the one that loses is run again by `withTransaction`, over what the other left. */
  async findToName(tenantId: string): Promise<Option<ServiceCatalog>> {
    const doc = await this.catalogs.findOneAndUpdate({ _id: toBinary(tenantId) }, { $inc: { namings: 1 } });
    return doc === null ? None : Some(toAggregate(doc));
  }

  /** Throws `TenantIsolationError` for a catalog named after another organization (its id is the tenant's): a bug of the caller, refused before any write. */
  async save(catalog: ServiceCatalog): Promise<Result<void, ConcurrencyError>> {
    const s = catalog.toSnapshot();
    if (s.id !== this.catalogs.tenantId()) throw new TenantIsolationError('A service catalog is saved in its own tenant only');
    const document = {
      _id: toBinary(s.id),
      groups: s.groups.map((g) => ({ id: toBinary(g.id), name: g.name, visibility: visibilityDocOf(g.visibility), archived: g.archived })),
      components: s.components.map((c) => ({
        id: toBinary(c.id),
        name: c.name,
        description: c.description,
        groupId: c.groupId === null ? null : toBinary(c.groupId),
        visibility: c.visibility === null ? null : visibilityDocOf(c.visibility),
        archived: c.archived,
      })),
    };
    return await this.writer.saveAggregate(this.catalogs, catalog, { aggregateType: 'ServiceCatalog', document });
  }
}
