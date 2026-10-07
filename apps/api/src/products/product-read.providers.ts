import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import { GetProduct } from './application/get-product.js';
import { ListProducts } from './application/list-products.js';
import type { ProductReader } from './application/ports/product.reader.js';
import { ProductReadPolicy } from './application/product-read.policy.js';
import { MongoProductReader } from './infrastructure/persistence/mongo-product.reader.js';
import type { ProductDoc } from './infrastructure/persistence/product.schema.js';
import { PRODUCT_MODEL, PRODUCT_READER } from './products.tokens.js';

/** The read side of the products context: read ports over their own projections, and the queries that use them (the policy of each decides who reads). */
export const PRODUCT_READ_PROVIDERS: readonly Provider[] = [
  { provide: ProductReadPolicy, useFactory: () => new ProductReadPolicy() },
  { provide: PRODUCT_READER, useFactory: (model: Model<ProductDoc>) => new MongoProductReader(model), inject: [PRODUCT_MODEL] },
  { provide: ListProducts, useFactory: (reader: ProductReader, policy: ProductReadPolicy) => new ListProducts(reader, policy), inject: [PRODUCT_READER, ProductReadPolicy] },
  { provide: GetProduct, useFactory: (reader: ProductReader, policy: ProductReadPolicy) => new GetProduct(reader, policy), inject: [PRODUCT_READER, ProductReadPolicy] },
];

/** Exported for the HTTP module of the products context. */
export const PRODUCT_READ_EXPORTS = [ListProducts, GetProduct];
