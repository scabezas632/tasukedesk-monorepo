import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../shared/kernel/result.js';
import type { ProductGroup } from '../../domain/product-group.js';
import type { Product } from '../../domain/product.js';
import { ProductsAcademyPortalOwners } from '../products-academy-portal-owners.js';

const [PRODUCT, GROUP, OTHER] = ['00000000-0000-7000-8000-0000000000aa', '00000000-0000-7000-8000-0000000000ba', '00000000-0000-7000-8000-0000000000bb'];
const identity = { issuer: 'https://issuer.example.test' };

// ADR-0176 §1: a portal says the name of its owner and whether it signs its customers, never who signs them.
describe('ProductsAcademyPortalOwners', () => {
  const asked: string[] = [];
  const owners = (customerIdentity: object | null, active = true) =>
    new ProductsAcademyPortalOwners(
      { findById: (id) => Promise.resolve((asked.push(id), id === PRODUCT ? Some({ name: 'iBuilder Obras', customerIdentity, active } as unknown as Product) : None)) },
      {
        findById: (id) => Promise.resolve((asked.push(id), id === GROUP ? Some({ name: 'iBuilder', customerIdentity, members: [PRODUCT, OTHER] } as unknown as ProductGroup) : None)),
        findAll: () => Promise.resolve([{ id: OTHER, members: [] }, { id: GROUP, members: [PRODUCT] }] as unknown as ProductGroup[]),
      },
    );

  it('answers the name and whether its customers are identified and whether it is turned on, which a group always is', async () => {
    expect((await owners(identity, false).find({ productId: PRODUCT })).unwrap()).toMatchObject({ active: false });
    expect((await owners(identity).find({ productId: PRODUCT })).unwrap()).toEqual({ name: 'iBuilder Obras', identified: true, active: true });
    expect((await owners(null).find({ groupId: GROUP.toUpperCase() })).unwrap()).toEqual({ name: 'iBuilder', identified: false, active: true });
  });

  it('answers the groups that have the product', async () => {
    expect(await owners(identity).groupsWith(PRODUCT.toUpperCase())).toEqual([GROUP]);
    expect(await owners(identity).groupsWith(GROUP)).toEqual([]);
  });

  it('answers the products whose articles its academy has: itself, or those of the group that are on', async () => {
    const all = (active: boolean) => owners(identity, active);
    expect(await all(true).productsOf({ productId: PRODUCT.toUpperCase() })).toEqual([PRODUCT]);
    expect(await all(true).productsOf({ groupId: GROUP })).toEqual([PRODUCT]);
    expect(await all(false).productsOf({ groupId: GROUP })).toEqual([]);
    expect([await all(true).productsOf({ groupId: PRODUCT }), await all(true).productsOf({ groupId: 'nada' })]).toEqual([[], []]);
  });

  it('finds neither a group among the products, a product among the groups, nor what is not an id', async () => {
    asked.length = 0;
    expect((await owners(identity).find({ productId: GROUP })).isNone()).toBe(true);
    expect((await owners(identity).find({ groupId: PRODUCT })).isNone()).toBe(true);
    expect((await owners(identity).find({ productId: 'nada' })).isNone()).toBe(true);
    expect(asked).toEqual([GROUP, PRODUCT]); // a store of BSON UUIDs would throw on the last one
  });
});
