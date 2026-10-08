import { describe, expect, it } from 'vitest';
import { navigation, pickProduct, searchProducts, VIEWS } from '../navigation';
import type { AgentMe } from '@tasuke/sdk';

const P1 = 'p1';
const P2 = 'p2';
const me = (overrides: Partial<AgentMe> = {}): AgentMe => ({ kind: 'AGENT', id: 'a', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: P1, role: 'AGENT' }], teamIds: [], ...overrides });

describe('the views of the queue', () => {
  it('are the inbox, what is assigned to me, what is unassigned and what was discarded, in that order', () => {
    expect(VIEWS).toEqual(['inbox', 'assigned', 'unassigned', 'discarded']);
  });
});

describe('the navigation by role', () => {
  it('gives every agent the queue and nothing else', () => {
    expect(navigation(me(), P1)).toEqual({ product: null, platform: null });
  });

  it('gives the product section to the admin of THIS product only', () => {
    const admin = me({ memberships: [{ productId: P1, role: 'AGENT' }, { productId: P2, role: 'PRODUCT_ADMIN' }] });
    expect(navigation(admin, P1).product).toBeNull();
    expect(navigation(admin, P2).product?.map((item) => item.id)).toEqual(['teams', 'statuses', 'workflow', 'topics', 'identity']);
  });

  it('gives the platform section to the platform admin, whatever the product', () => {
    expect(navigation(me({ platformAdmin: true }), P1).platform?.map((item) => item.id)).toEqual(['products', 'agents', 'apiKeys', 'companies']);
  });

  it('does not mistake a supervisor for an admin', () => {
    expect(navigation(me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] }), P1).product).toBeNull();
  });

  it('marks the entries whose screens are not built yet as unavailable, never as links', () => {
    const { product, platform } = navigation(me({ platformAdmin: true, memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1);
    expect([...(product ?? []), ...(platform ?? [])].every((item) => item.available === false)).toBe(true);
  });
});

describe('the product in use', () => {
  const products = [
    { id: P1, name: 'iBuilder', prefix: 'IBU' },
    { id: P2, name: 'Alfa', prefix: 'ALF' },
  ];

  it('is the one the agent chose last, when they still have it', () => {
    expect(pickProduct(products, P2)).toBe(P2);
  });

  it('is the first one when the choice is gone or there is none, and none when there are no products', () => {
    expect(pickProduct(products, 'gone')).toBe(P1);
    expect(pickProduct(products, undefined)).toBe(P1);
    expect(pickProduct([], P1)).toBeUndefined();
  });

  it('is found by name or prefix, ignoring case and accents', () => {
    const catalog = [...products, { id: 'p3', name: 'Facturación', prefix: 'FAC' }];
    expect(searchProducts(catalog, 'ibu').map((p) => p.id)).toEqual([P1]);
    expect(searchProducts(catalog, 'FACTURACION').map((p) => p.id)).toEqual(['p3']);
    expect(searchProducts(catalog, '  ').map((p) => p.id)).toEqual([P1, P2, 'p3']);
    expect(searchProducts(catalog, 'zzz')).toEqual([]);
  });
});
