import type { Model } from 'mongoose';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import type { ProductRepository } from '../../domain/product.repository.js';
import type { ProductDoc } from './product.schema.js';

export class MongoProductRepository implements ProductRepository {
  constructor(
    private readonly model: Model<ProductDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Product>> {
    const doc = await this.model.findById(toBinary(id)).lean<ProductDoc>().exec();
    return doc === null ? None : Some(Product.fromSnapshot({
      id: fromBinary(doc._id),
      version: doc.version,
      name: doc.name,
      prefix: doc.prefix,
      active: doc.active,
      customerIdentity: doc.customerIdentity === null || doc.customerIdentity === undefined ? null : { ...doc.customerIdentity, algorithms: [...doc.customerIdentity.algorithms] },
    }));
  }

  async save(product: Product): Promise<Result<void, ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError>> {
    const s = product.toSnapshot();
    try {
      return await this.writer.saveAggregate(this.model, product, {
        aggregateType: 'Product',
        document: { _id: toBinary(s.id), name: s.name, prefix: s.prefix, active: s.active, customerIdentity: s.customerIdentity === null ? null : { ...s.customerIdentity } },
      });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the prefix and issuer indexes mean.
      if (isDuplicateKeyOn(error, 'prefix')) return Err(new ProductPrefixTakenError(s.prefix));
      if (isDuplicateKeyOn(error, 'customerIdentity.issuer')) return Err(new CustomerIssuerTakenError());
      throw error;
    }
  }
}
