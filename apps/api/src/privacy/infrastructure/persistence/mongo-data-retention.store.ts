import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import { DataRetention } from '../../domain/data-retention.js';
import type { DataRetentionRepository } from '../../domain/data-retention.repository.js';
import type { DataRetentionDoc } from './data-retention.schema.js';

export class MongoDataRetentionStore implements DataRetentionRepository {
  constructor(
    private readonly retentions: TenantScopedCollection<DataRetentionDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async current(): Promise<DataRetention> {
    const doc = await this.retentions.findOne({});
    if (doc === null) return DataRetention.none(this.retentions.tenantId());
    const { version, ticketMonths, auditMonths, products, configuredAt, configuredBy } = doc;
    return DataRetention.fromSnapshot({
      id: fromBinary(doc._id),
      version,
      ticketMonths,
      auditMonths,
      products: products.map((product) => ({ productId: fromBinary(product.productId), ticketMonths: product.ticketMonths })),
      configuredAt,
      configuredBy: fromBinary(configuredBy),
    });
  }

  async save(retention: DataRetention): Promise<Result<void, ConcurrencyError>> {
    const { id, ticketMonths, auditMonths, products, configuredAt, configuredBy } = retention.toSnapshot();
    if (configuredAt === null || configuredBy === null) throw new Error('What nobody configured is not stored');
    const document = { _id: toBinary(id), ticketMonths, auditMonths, products: products.map((product) => ({ ...product, productId: toBinary(product.productId) })), configuredAt, configuredBy: toBinary(configuredBy) };
    return this.writer.saveAggregate(this.retentions, retention, { aggregateType: 'DataRetention', document });
  }
}
