import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { TagCatalog } from '../../domain/tag-catalog.js';
import type { TagColor, TagSnapshot } from '../../domain/tag-catalog.js';
import type { TagCatalogRepository } from '../../domain/tag-catalog.repository.js';
import type { TagCatalogDoc, TagDoc } from './tag-catalog.schema.js';

/** A stored tag as the domain sees it: ids in canonical text. A missing color is no color. The aggregate checks the color is of the palette. */
export const tagOf = (doc: TagDoc): TagSnapshot => ({
  id: fromBinary(doc.id),
  name: doc.name,
  color: (doc.color ?? null) as TagColor | null,
  archived: doc.archived,
});

const toAggregate = (doc: TagCatalogDoc): TagCatalog => TagCatalog.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, tags: doc.tags.map(tagOf) });

export class MongoTagCatalogRepository implements TagCatalogRepository {
  constructor(
    private readonly catalogs: TenantScopedCollection<TagCatalogDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByProduct(productId: string): Promise<Option<TagCatalog>> {
    const doc = await this.catalogs.findOne({ _id: toBinary(productId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByTag(tagId: string): Promise<Option<TagCatalog>> {
    const doc = await this.catalogs.findOne({ 'tags.id': toBinary(tagId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  save(catalog: TagCatalog): Promise<Result<void, ConcurrencyError>> {
    const s = catalog.toSnapshot();
    const document = { _id: toBinary(s.id), tags: s.tags.map((t) => ({ id: toBinary(t.id), name: t.name, color: t.color, archived: t.archived })) };
    return this.writer.saveAggregate(this.catalogs, catalog, { aggregateType: 'TagCatalog', document });
  }
}
