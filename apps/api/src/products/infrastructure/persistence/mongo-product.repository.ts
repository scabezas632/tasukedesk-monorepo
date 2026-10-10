import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import type { StoredCustomerIdentity } from '../../domain/product.js';
import type { ProductRepository } from '../../domain/product.repository.js';
import { PREFIX_INDEX_KEY } from './product.schema.js';
import type { ProductDoc } from './product.schema.js';

/** The identity of a stored product; a document of before ADR-0044 has a key set URL and no keys. Only the public members of each key are read back. */
const identityOf = (doc: ProductDoc['customerIdentity'] | undefined): StoredCustomerIdentity | null =>
  doc === null || doc === undefined
    ? null
    : {
        issuer: doc.issuer,
        jwksUri: doc.jwksUri ?? null,
        publicKeys: (doc.publicKeys ?? []).map(({ kid, kty, crv, x, y, n, e }) => ({ kid, kty, ...(crv == null ? {} : { crv }), ...(x == null ? {} : { x }), ...(y == null ? {} : { y }), ...(n == null ? {} : { n }), ...(e == null ? {} : { e }) })),
        algorithms: [...doc.algorithms],
        allowedOrigins: [...(doc.allowedOrigins ?? [])],
      };

export class MongoProductRepository implements ProductRepository {
  constructor(
    private readonly products: TenantScopedCollection<ProductDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Product>> {
    const doc = await this.products.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(Product.fromSnapshot({
      id: fromBinary(doc._id),
      version: doc.version,
      name: doc.name,
      prefix: doc.prefix,
      active: doc.active,
      customerIdentity: identityOf(doc.customerIdentity),
    }));
  }

  async save(product: Product): Promise<Result<void, ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError>> {
    const s = product.toSnapshot();
    try {
      return await this.writer.saveAggregate(this.products, product, {
        aggregateType: 'Product',
        // jwksUri null and publicKeys [] are written, never left out: an update that left a field out would keep the other key source.
        document: { _id: toBinary(s.id), name: s.name, prefix: s.prefix, active: s.active, customerIdentity: s.customerIdentity === null ? null : { ...s.customerIdentity, publicKeys: s.customerIdentity.publicKeys.map((key) => ({ ...key })) } },
      });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the prefix and issuer indexes mean.
      if (isDuplicateKeyOn(error, ...(Object.keys(PREFIX_INDEX_KEY) as [string, ...string[]]))) return Err(new ProductPrefixTakenError(s.prefix));
      if (isDuplicateKeyOn(error, 'customerIdentity.issuer')) return Err(new CustomerIssuerTakenError());
      throw error;
    }
  }
}
