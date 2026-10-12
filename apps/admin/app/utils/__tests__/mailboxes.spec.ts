import { describe, expect, it } from 'vitest';
import type { Mailbox } from '@tasuke/sdk';
import { aliasesOf, callbackAnswerOf, connectReturnPath, mailboxRows, takeConnectReturnPath } from '../mailboxes';

const PRODUCT = '1a0e6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a77';
const base: Mailbox = { id: 'm1', address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT, isDefault: false, plusAddressing: true, mode: 'ACTIVE', status: 'NOT_CONNECTED', connectedAt: null, disconnectedAt: null, disconnectReason: null, lastSyncAt: null };

describe('the rows of the mailboxes screen (ADR-0048)', () => {
  it('names the product, or says the default mailbox goes to triage', () => {
    const rows = mailboxRows([base, { ...base, id: 'm2', productId: null, isDefault: true }], [{ id: PRODUCT, name: 'iBuilder', prefix: 'IBU' }]);
    expect(rows.map((row) => [row.id, row.productLabel, row.isDefault])).toEqual([
      ['m1', 'iBuilder (IBU)', false],
      ['m2', undefined, true],
    ]);
  });

  it('asks to reconnect when Google revoked the grant, and offers to connect otherwise', () => {
    const [revoked, never, connected] = mailboxRows(
      [
        { ...base, status: 'DISCONNECTED', disconnectReason: 'REVOKED', disconnectedAt: '2026-10-12T10:00:00.000Z' },
        base,
        { ...base, id: 'm3', status: 'CONNECTED' },
      ],
      [],
    );
    expect([revoked?.action, revoked?.warning]).toEqual(['reconnect', 'revoked']);
    expect([never?.action, never?.warning]).toEqual(['connect', undefined]);
    expect([connected?.action, connected?.warning]).toEqual(['disconnect', undefined]);
  });

  it('reads aliases typed one per line or separated by commas, without blanks or repeats', () => {
    expect(aliasesOf(' ayuda@acme.example.com,\nAyuda@acme.example.com\n\n info@acme.example.com ')).toEqual(['ayuda@acme.example.com', 'info@acme.example.com']);
    expect(aliasesOf('   ')).toEqual([]);
  });

  it('remembers where the connection started, once, and only a path of this panel', () => {
    const storage = new Map<string, string>();
    const store = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value), removeItem: (key: string) => void storage.delete(key) };
    connectReturnPath(store, '/product/mailbox');
    expect(takeConnectReturnPath(store)).toBe('/product/mailbox');
    expect(takeConnectReturnPath(store)).toBe('/platform/mailboxes');
    connectReturnPath(store, 'https://evil.example.com/');
    expect(takeConnectReturnPath(store)).toBe('/platform/mailboxes');
    connectReturnPath(store, '//evil.example.com/');
    expect(takeConnectReturnPath(store)).toBe('/platform/mailboxes');
  });

  // Review round 2: what Google sent back to the callback page, read once and said in words.
  it.each<[string, Record<string, unknown>, unknown]>([
    ['a code and its state', { state: 's1', code: 'c1', scope: 'x' }, { kind: 'SUBMIT', state: 's1', code: 'c1' }],
    ['a person who cancelled the consent', { error: 'access_denied', state: 's1' }, { kind: 'FAILED', code: 'MAILBOX_CONSENT_DENIED' }],
    ['an organization that blocks the app', { error: 'admin_policy_enforced' }, { kind: 'FAILED', code: 'MAILBOX_CONSENT_BLOCKED' }],
    ['any other error of Google', { error: 'server_error' }, { kind: 'FAILED', code: 'MAILBOX_CONNECTION_FAILED' }],
    ['a state without a code', { state: 's1' }, { kind: 'FAILED', code: 'MAILBOX_CONNECTION_FAILED' }],
    ['a parameter given twice', { state: ['s1', 's2'], code: 'c1' }, { kind: 'FAILED', code: 'MAILBOX_CONNECTION_FAILED' }],
  ])('reads %s', (_, query, expected) => {
    expect(callbackAnswerOf(query)).toEqual(expected);
  });
});
