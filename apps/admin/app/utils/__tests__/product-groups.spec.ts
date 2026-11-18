import { describe, expect, it, vi } from 'vitest';
import { aliasCountOf, createProductGroup, membersOf, nonMembersOf } from '../product-groups';

const refusal = (code: string) => Object.assign(new Error(code), { statusCode: 422, data: { data: { code } } });
const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p2', name: 'Alfa', prefix: 'ALF', active: true },
  { id: 'p3', name: 'Zeta', prefix: 'ZET', active: false },
];

describe('creating a product group (ADR-0116 §1)', () => {
  it('sends its name and answers the id of the new group', async () => {
    const api = vi.fn().mockResolvedValue({ id: 'g9' });
    expect(await createProductGroup(api, 'Suite')).toEqual({ ok: true, id: 'g9' });
    expect(api).toHaveBeenCalledWith('/api/product-groups', { method: 'POST', body: { name: 'Suite' } });
  });

  it('says why the API refused', async () => {
    expect(await createProductGroup(vi.fn().mockRejectedValue(refusal('INVALID_PRODUCT_GROUP_DATA')), 'Suite')).toEqual({ ok: false, code: 'INVALID_PRODUCT_GROUP_DATA' });
  });

  it('treats an answer without an id as unknown', async () => {
    expect(await createProductGroup(vi.fn().mockResolvedValue({}), 'Suite')).toEqual({ ok: false, code: 'UNKNOWN' });
  });
});

describe('the members of a group', () => {
  it('are its products by name, an unknown id kept as one with no name', () => {
    expect(membersOf(['p1', 'gone', 'p2'], products).map((member) => [member.id, member.product?.name])).toEqual([
      ['p2', 'Alfa'],
      ['p1', 'iBuilder'],
      ['gone', undefined],
    ]);
  });

  it('leave the other products of the organization to add, by name', () => {
    expect(nonMembersOf(['p1'], products).map((product) => product.id)).toEqual(['p2', 'p3']);
  });

  it('count the aliases of one product in the group', () => {
    const aliases = [{ productId: 'p1' }, { productId: 'p2' }, { productId: 'p1' }];
    expect(aliasCountOf(aliases, 'p1')).toBe(2);
    expect(aliasCountOf(aliases, 'p3')).toBe(0);
  });
});
