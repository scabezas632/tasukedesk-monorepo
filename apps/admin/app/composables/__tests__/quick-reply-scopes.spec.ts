import { describe, expect, it } from 'vitest';
import type { AgentMe } from '@tasuke/sdk';
import { quickRepliesAddress, quickReplyScopes, scopeOf } from '../quick-reply-scopes';

const me = (role?: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN'): AgentMe => ({
  kind: 'AGENT', id: 'a', displayName: 'Ada', active: true, platformAdmin: false, memberships: role === undefined ? [] : [{ productId: 'p1', role }], teamIds: [],
  tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' },
});

describe('the scopes of the quick replies page', () => {
  it('are Producto, Equipo and Mías for the administrator of the product, Equipo and Mías for anyone else', () => {
    expect(quickReplyScopes(me('PRODUCT_ADMIN'), 'p1')).toEqual(['product', 'team', 'mine']);
    expect(quickReplyScopes(me('SUPERVISOR'), 'p1')).toEqual(['team', 'mine']);
    expect(quickReplyScopes(me('PRODUCT_ADMIN'), 'p2')).toEqual(['team', 'mine']);
    expect(quickReplyScopes(undefined, 'p1')).toEqual(['team', 'mine']);
  });

  it('follow the address when it names one the agent may have, else start on the first', () => {
    expect(scopeOf({ scope: 'mine' }, ['product', 'team', 'mine'])).toBe('mine');
    expect(scopeOf({ scope: ['team', 'mine'] }, ['product', 'team', 'mine'])).toBe('team');
    expect(scopeOf({ scope: 'product' }, ['team', 'mine'])).toBe('team');
    expect(scopeOf({ scope: 'nonsense' }, ['product', 'team', 'mine'])).toBe('product');
    expect(scopeOf({}, ['team', 'mine'])).toBe('team');
  });

  it('put the scope in the address of the page, keeping the other parameters', () => {
    expect(quickRepliesAddress('team', { product: 'p1', scope: 'mine' })).toEqual({ path: '/product/quick-replies', query: { product: 'p1', scope: 'team' } });
    expect(quickRepliesAddress('mine')).toEqual({ path: '/product/quick-replies', query: { scope: 'mine' } });
  });
});
