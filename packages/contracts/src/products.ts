import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();

/**
 * What an administrator reads of a product (ADR-0017): its name, its immutable prefix (ADR-0018), whether it takes tickets and HOW it verifies its customers (ADR-0023): the
 * issuer of their tokens, the HOST that publishes the keys and the algorithms, `null` until a PRODUCT_ADMIN configures it. A response schema is an allowlist: the URL of the
 * key set (its query string may hold a secret) is not declared, so it never leaves, whatever a use case hands over.
 */
export const productSchema = z
  .object({
    id,
    name: z.string(),
    prefix: z.string(),
    active: z.boolean(),
    customerIdentity: z.object({ issuer: z.string(), jwksHost: z.string(), algorithms: z.array(z.string()) }).nullable(),
  })
  .meta({ id: 'Product' });
export type Product = z.infer<typeof productSchema>;

/** The page of `GET /v1/products`: the products the caller may read, newest first. STRICT: a parameter nobody declared is refused, not ignored. */
export const listProductsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

/** One page of `GET /v1/products`: the products, newest first, and where the next page begins (`null` when this one was the last). */
export const productListSchema = z.object({ items: z.array(productSchema), nextCursor: z.string().nullable() }).meta({ id: 'ProductList' });
export type ProductList = z.infer<typeof productListSchema>;

/**
 * `POST /v1/products` (ADR-0017, ADR-0018): a platform admin creates a product with a name and an immutable prefix of two to five capital letters, which numbers its
 * tickets (`IBU-1042`). STRICT on purpose: the id, the statuses and the first workflow are the system's (`CreateProduct` seeds them in one transaction), so nothing else
 * rides along. The name is trimmed as the domain keeps it; `apps/api/test/products-contract-limits.spec.ts` ties both limits to the domain's. The reserved prefix `TRI` is the
 * domain's to refuse (INVALID_PRODUCT_DATA).
 */
export const createProductRequestSchema = z.strictObject({ name: z.string().trim().min(1).max(100), prefix: z.string().regex(/^[A-Z]{2,5}$/) }).meta({ id: 'CreateProductRequest' });
export type CreateProductRequest = z.infer<typeof createProductRequestSchema>;

/** What creating a product answers: its id. */
export const productCreatedSchema = z.object({ id }).meta({ id: 'ProductCreated' });
export type ProductCreated = z.infer<typeof productCreatedSchema>;

