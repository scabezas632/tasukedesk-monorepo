import { describe, expect, it } from 'vitest';
import type { LinearConnectionState, LinearProductLinkSummary } from '@tasuke/sdk';
import { connectionStanding, linearCallbackAnswerOf, linkedProductRows, rememberLinearReturn, takeLinearReturn } from '../linear';

const connection = (status: 'CONNECTED' | 'REVOKED') => ({ workspace: { id: 'w1', name: 'Acme', urlKey: 'acme' }, status, connectedAt: '2026-11-26T12:00:00.000Z', connectedBy: null });

class MemoryStore {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

describe('the standing of the Linear connection (ADR-0124 §1)', () => {
  it.each<[string, LinearConnectionState, ReturnType<typeof connectionStanding>]>([
    ['an installation without a Linear app', { configured: false, connection: null }, 'notConfigured'],
    ['an organization that never connected', { configured: true, connection: null }, 'disconnected'],
    ['a working connection', { configured: true, connection: connection('CONNECTED') }, 'connected'],
    ['a connection Linear revoked', { configured: true, connection: connection('REVOKED') }, 'revoked'],
  ])('reads %s', (_label, state, standing) => {
    expect(connectionStanding(state)).toBe(standing);
  });

  it('keeps a connection the installation can no longer renew visible: the app is gone, the link stays to disconnect', () => {
    expect(connectionStanding({ configured: false, connection: connection('CONNECTED') })).toBe('connected');
  });
});

describe('the answer Linear brings back to the callback page', () => {
  it('submits the state and the code', () => {
    expect(linearCallbackAnswerOf({ state: 's', code: 'c' })).toEqual({ kind: 'SUBMIT', state: 's', code: 'c' });
  });

  it.each([
    ['a refusal of the consent', { error: 'access_denied', state: 's' }, 'LINEAR_CONSENT_DENIED'],
    ['another error of Linear', { error: 'server_error' }, 'LINEAR_CONNECTION_FAILED'],
    ['no code', { state: 's' }, 'LINEAR_CONNECTION_FAILED'],
    ['a repeated parameter', { state: ['s', 't'], code: 'c' }, 'LINEAR_CONNECTION_FAILED'],
  ])('fails with %s', (_label, query, code) => {
    expect(linearCallbackAnswerOf(query)).toEqual({ kind: 'FAILED', code });
  });
});

describe('the way back from Linear', () => {
  it('returns once to the screen that started the connection, and to the organization page otherwise', () => {
    const store = new MemoryStore();
    rememberLinearReturn(store, '/platform/linear?tab=1');
    expect(takeLinearReturn(store)).toBe('/platform/linear?tab=1');
    expect(takeLinearReturn(store)).toBe('/platform/linear');
  });

  it('never returns to another site', () => {
    const store = new MemoryStore();
    rememberLinearReturn(store, '//evil.example.com');
    expect(takeLinearReturn(store)).toBe('/platform/linear');
    store.setItem('tasuke.linear-connect.return', 'https://evil.example.com');
    expect(takeLinearReturn(store)).toBe('/platform/linear');
  });
});

describe('the products of the organization page', () => {
  const summary = (productId: string): LinearProductLinkSummary => ({ productId, team: { id: 't1', name: 'Infraestructura', key: 'INF' }, project: { id: 'p1', name: 'Soporte interno' }, commentMode: 'INTERNAL_NOTE', workspaceMismatch: false });

  it('lists every product by name, with its link or none, linked ones first', () => {
    const rows = linkedProductRows([{ id: 'b', name: 'Mesa de ayuda' }, { id: 'a', name: 'TI' }, { id: 'c', name: 'Atención' }], [summary('a')]);
    expect(rows.map((row) => [row.productName, row.link?.team.key ?? null])).toEqual([
      ['TI', 'INF'],
      ['Atención', null],
      ['Mesa de ayuda', null],
    ]);
  });

  it('keeps a link whose product the catalog no longer lists, by its id, so it is not hidden', () => {
    expect(linkedProductRows([], [summary('gone')])).toEqual([{ productId: 'gone', productName: 'gone', link: summary('gone') }]);
  });
});
