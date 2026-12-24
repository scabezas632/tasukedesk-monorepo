import { describe, expect, it } from 'vitest';
import type { ProductListCriteria, ProductRow } from '../../application/ports/product.reader.js';
import { None } from '../../../shared/kernel/result.js';
import { ProductsKnowledgeProductDirectory } from '../products-knowledge-product.directory.js';

const A = '00000000-0000-7000-8000-0000000000aa';
const row: ProductRow = {
  id: A, name: 'Mesa de ayuda', prefix: 'MDA', active: true,
  customerIdentity: { issuer: 'https://issuer.example.test', keySource: 'JWKS', jwksHost: 'keys.example.test', publicKeyIds: [], algorithms: ['ES256'], allowedOrigins: [] },
};

// ADR-0170 §9: a person with only a Dojo role reads the name of the product, never how it verifies its customers nor its prefix.
describe('ProductsKnowledgeProductDirectory', () => {
  it('answers the id, the name and whether the product is active, and nothing else', async () => {
    const asked: ProductListCriteria[] = [];
    const directory = new ProductsKnowledgeProductDirectory({ page: (criteria) => Promise.resolve((asked.push(criteria), [row])), findById: () => Promise.resolve(None) });
    expect(await directory.findMany([A])).toEqual([{ id: A, name: 'Mesa de ayuda', active: true }]);
    expect(asked).toEqual([{ productIds: [A], limit: 1 }]);
  });
});
