import { describe, expect, it } from 'vitest';
import type { ProductListCriteria, ProductRow } from '../../application/ports/product.reader.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { ProductSla } from '../../application/ports/product-sla.reader.js';
import { ProductsKnowledgeCalendar, ProductsKnowledgeProductDirectory } from '../products-knowledge-product.directory.js';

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

// ADR-0170 §7: a certificate names the day it was where the product is. It is written for good, so a product that cannot be read is no reason to write another one.
describe('ProductsKnowledgeCalendar', () => {
  it('answers the zone of the calendar of the product, active or not; UTC for one that does not exist', async () => {
    const calendar = BusinessCalendar.create({ timeZone: 'America/Santiago', weeklySchedule: { MONDAY: [{ start: '09:00', end: '18:00' }] } }).unwrap();
    const zones = new ProductsKnowledgeCalendar({ slaOf: (productId) => Promise.resolve(productId === A ? Some({ calendar } as ProductSla) : None) });
    expect([await zones.timeZoneOf(A), await zones.timeZoneOf('00000000-0000-7000-8000-0000000000ff')]).toEqual(['America/Santiago', 'UTC']);
    await expect(new ProductsKnowledgeCalendar({ slaOf: () => Promise.reject(new Error('down')) }).timeZoneOf(A)).rejects.toThrow('down');
  });
});
