import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import {
  DEFAULT_ZENDESK_REQUESTS_PER_MINUTE,
  ZENDESK_IMPORT_CONNECTED,
  ZENDESK_IMPORT_DISCONNECTED,
  ZendeskImportConnection,
} from '../zendesk-import-connection.js';
import type { ZendeskImportConnectionInput } from '../zendesk-import-connection.js';
import { InvalidZendeskConnectionError } from '../zendesk-import.errors.js';

const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const OTHER_ADMIN = '00000000-0000-7000-8000-0000000000e2';
const TOKEN = 'sealed(zendesk-import:tenant)secret-token' as SealedSecret;

const clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctxOf = (agentId = ADMIN) => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: true, memberships: [], teamIds: [] } });
const input = (overrides: Partial<ZendeskImportConnectionInput> = {}): ZendeskImportConnectionInput => ({
  subdomain: 'Acme',
  email: 'admin@acme.example.com',
  token: TOKEN,
  requestsPerMinute: undefined,
  testedAt: new Date('2026-10-23T11:59:00.000Z'),
  ...overrides,
});

/** ADR-0079 §2: the Zendesk connection of an organization, its token sealed, never in an event. */
describe('ZendeskImportConnection', () => {
  it('connects with a lowercased subdomain, the default request budget and a passed test, recording ids and the subdomain only', () => {
    const connection = expectOk(ZendeskImportConnection.connect(input(), ctxOf()));

    expect(connection.toSnapshot()).toMatchObject({
      version: 0,
      subdomain: 'acme',
      email: 'admin@acme.example.com',
      token: TOKEN,
      requestsPerMinute: DEFAULT_ZENDESK_REQUESTS_PER_MINUTE,
      connectedAt: clock.now(),
      connectedBy: ADMIN,
      lastTest: { at: new Date('2026-10-23T11:59:00.000Z'), outcome: 'OK' },
    });
    expect(connection.isConnected).toBe(true);
    const events = connection.pullEvents();
    expect(events.map((event) => [event.type, event.payload])).toEqual([[ZENDESK_IMPORT_CONNECTED, { connectionId: connection.id, subdomain: 'acme' }]]);
    expect(JSON.stringify(events)).not.toContain('secret-token');
    expect(JSON.stringify(events)).not.toContain('admin@acme');
  });

  it.each([
    ['a subdomain with a dot', { subdomain: 'acme.evil.com' }, 'subdomain'],
    ['a subdomain that ends in a hyphen', { subdomain: 'acme-' }, 'subdomain'],
    ['an empty subdomain', { subdomain: ' ' }, 'subdomain'],
    ['an address without a domain', { email: 'admin' }, 'email'],
    ['an empty token', { token: '' as SealedSecret }, 'apiToken'],
    ['no requests per minute', { requestsPerMinute: 0 }, 'requestsPerMinute'],
    ['more requests per minute than any plan', { requestsPerMinute: 2501 }, 'requestsPerMinute'],
    ['a fraction of a request', { requestsPerMinute: 10.5 }, 'requestsPerMinute'],
  ] as const)('refuses %s, naming the field', (_, overrides, field) => {
    const error = expectErr(ZendeskImportConnection.connect(input(overrides), ctxOf()), InvalidZendeskConnectionError);
    expect(error.problemField).toEqual({ field });
  });

  it('keeps a request budget in range', () => {
    expect(expectOk(ZendeskImportConnection.connect(input({ requestsPerMinute: 700 }), ctxOf())).toSnapshot().requestsPerMinute).toBe(700);
  });

  it('reconnects with new credentials, keeping its id, and records a new connection', () => {
    const connection = expectOk(ZendeskImportConnection.connect(input(), ctxOf()));
    connection.pullEvents();
    const later = new Date('2026-10-24T08:00:00.000Z');
    const token = 'sealed(x)other' as SealedSecret;

    expectOk(connection.reconnect(input({ subdomain: 'globex', token, requestsPerMinute: 400, testedAt: later }), ctxOf(OTHER_ADMIN)));

    expect(connection.toSnapshot()).toMatchObject({ subdomain: 'globex', token, requestsPerMinute: 400, connectedBy: OTHER_ADMIN, lastTest: { at: later, outcome: 'OK' } });
    expect(connection.pullEvents().map((event) => [event.type, event.payload])).toEqual([[ZENDESK_IMPORT_CONNECTED, { connectionId: connection.id, subdomain: 'globex' }]]);
  });

  it('refuses invalid credentials on a reconnection and changes nothing', () => {
    const connection = expectOk(ZendeskImportConnection.connect(input(), ctxOf()));
    connection.pullEvents();

    expectErr(connection.reconnect(input({ subdomain: 'not a subdomain' }), ctxOf()), InvalidZendeskConnectionError);
    expect(connection.toSnapshot().subdomain).toBe('acme');
    expect(connection.pullEvents()).toEqual([]);
  });

  it('keeps the outcome of a later test without recording an event', () => {
    const connection = expectOk(ZendeskImportConnection.connect(input(), ctxOf()));
    connection.pullEvents();
    const at = new Date('2026-10-25T00:00:00.000Z');

    connection.recordTest('UNAUTHORIZED', at);

    expect(connection.toSnapshot().lastTest).toEqual({ at, outcome: 'UNAUTHORIZED' });
    expect(connection.pullEvents()).toEqual([]);
  });

  it('forgets the sealed token and the credentials on disconnect, once, recording it', () => {
    const connection = expectOk(ZendeskImportConnection.connect(input(), ctxOf()));
    connection.pullEvents();

    expect(connection.disconnect(ctxOf())).toBe(true);

    expect(connection.isConnected).toBe(false);
    expect(connection.toSnapshot()).toMatchObject({ subdomain: null, email: null, token: null, connectedAt: null, connectedBy: null, lastTest: null });
    expect(connection.pullEvents().map((event) => [event.type, event.payload])).toEqual([[ZENDESK_IMPORT_DISCONNECTED, { connectionId: connection.id, subdomain: 'acme' }]]);
    expect(connection.disconnect(ctxOf())).toBe(false);
    expect(connection.pullEvents()).toEqual([]);
  });

  it('rebuilds itself from a snapshot', () => {
    const snapshot = expectOk(ZendeskImportConnection.connect(input(), ctxOf())).toSnapshot();

    expect(ZendeskImportConnection.fromSnapshot({ ...snapshot, version: 3 }).toSnapshot()).toEqual({ ...snapshot, version: 3 });
  });
});
