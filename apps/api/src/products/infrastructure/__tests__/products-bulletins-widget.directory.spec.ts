import { describe, expect, it } from 'vitest';
import { None } from '../../../shared/kernel/result.js';
import type { ProductRow, ProductReader } from '../../application/ports/product.reader.js';
import { ProductGroup } from '../../domain/product-group.js';
import type { ProductGroupRepository } from '../../domain/product-group.repository.js';
import { ProductsBulletinsWidgetDirectory } from '../products-bulletins-widget.directory.js';

const uuid = (n: number): string => `00000000-0000-7000-8000-${n.toString().padStart(12, '0')}`;
const IDENTITY = { issuer: 'https://x.example', keySource: 'JWKS', jwksHost: 'x', publicKeyIds: [], algorithms: ['RS256'], allowedOrigins: [] } as const;
const product = (n: number, name: string, over: Partial<ProductRow> = {}): ProductRow => ({ id: uuid(n), name, prefix: `P${n}`, active: true, customerIdentity: IDENTITY, ...over });
const group = (n: number, name: string, members: string[], configured = true): ProductGroup =>
  ProductGroup.fromSnapshot({
    id: uuid(n), version: 1, name, members, aliases: [], createdAt: new Date(0), updatedAt: new Date(0),
    customerIdentity: configured ? { issuer: 'https://g.example', jwksUri: 'https://g.example/k', publicKeys: [], algorithms: ['RS256'], allowedOrigins: [] } : null,
  });

/** Newest first, paged by the id of the last row, as the Mongo reader does. */
const reader = (rows: ProductRow[], pageSize: number): ProductReader => ({
  page: ({ after }) => Promise.resolve([...rows].sort((a, b) => (a.id < b.id ? 1 : -1)).filter((r) => after === undefined || r.id < after).slice(0, pageSize)),
  findById: () => Promise.resolve(None),
});
const groupsOf = (groups: ProductGroup[]): Pick<ProductGroupRepository, 'findAll'> => ({ findAll: () => Promise.resolve(groups) });

describe('the widgets of an organization (ADR-0173 §3)', () => {
  it('lists the active products and the groups whose customers have an identity, by name, each with the products it gathers', async () => {
    const rows = [
      product(1, 'Facturación'),
      product(2, 'Asistencia', { customerIdentity: null }),
      product(3, 'Tecnología', { active: false }),
      product(4, 'Mesa de Ayuda'),
    ];
    const directory = new ProductsBulletinsWidgetDirectory(reader(rows, 2), groupsOf([group(9, 'iBuilder', [uuid(4), uuid(2)]), group(8, 'Sin identidad', [uuid(1)], false)]));
    expect(await directory.widgets()).toEqual([
      { kind: 'PRODUCT', id: uuid(1), name: 'Facturación', products: ['Facturación'] },
      { kind: 'PRODUCT_GROUP', id: uuid(9), name: 'iBuilder', products: ['Mesa de Ayuda', 'Asistencia'] },
      { kind: 'PRODUCT', id: uuid(4), name: 'Mesa de Ayuda', products: ['Mesa de Ayuda'] },
    ]);
  });

  it('reads one after the other: a write asks inside its transaction, which takes no two reads at once', async () => {
    let open = 0;
    let most = 0;
    const reading = async <T>(value: T): Promise<T> => {
      open += 1;
      most = Math.max(most, open);
      await Promise.resolve();
      open -= 1;
      return value;
    };
    const products = reader([product(1, 'Facturación')], 2);
    const directory = new ProductsBulletinsWidgetDirectory(
      { ...products, page: async (query) => reading(await products.page(query)) },
      { findAll: () => reading([]) },
    );
    await directory.widgets();
    expect(most).toBe(1);
  });
});
