import type { Model } from 'mongoose';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import type { SyncRole } from '../../domain/status-catalog.js';
import type { StatusCatalogRepository } from '../../domain/status-catalog.repository.js';
import type { StatusCatalogDoc } from './status-catalog.schema.js';

// `category` and `syncRole` come back as the strings the schema's `enum` let in: the cast is the mapper's job, not a guess.
const toAggregate = (doc: StatusCatalogDoc): StatusCatalog =>
  StatusCatalog.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    defaultNewStatusId: fromBinary(doc.defaultNewStatusId),
    statuses: doc.statuses.map((s) => ({ id: fromBinary(s.id), name: s.name, category: s.category as StatusCategory, archived: s.archived, syncRole: s.syncRole as SyncRole | null })),
  });

export class MongoStatusCatalogRepository implements StatusCatalogRepository {
  constructor(
    private readonly model: Model<StatusCatalogDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByProduct(productId: string): Promise<Option<StatusCatalog>> {
    const doc = await this.model.findById(toBinary(productId)).lean<StatusCatalogDoc>().exec();
    return doc === null ? None : Some(toAggregate(doc));
  }

  save(catalog: StatusCatalog): Promise<Result<void, ConcurrencyError>> {
    const s = catalog.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      defaultNewStatusId: toBinary(s.defaultNewStatusId),
      statuses: s.statuses.map((status) => ({ id: toBinary(status.id), name: status.name, category: status.category, archived: status.archived, syncRole: status.syncRole })),
    };
    return this.writer.saveAggregate(this.model, catalog, { aggregateType: 'StatusCatalog', document });
  }
}
