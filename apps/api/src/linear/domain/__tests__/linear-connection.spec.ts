import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { LINEAR_CONNECTED, LINEAR_CONNECTION_REVOKED, LINEAR_DISCONNECTED, LinearConnection, REFRESH_MARGIN_MS } from '../linear-connection.js';
import type { LinearConnectionInput } from '../linear-connection.js';
import { LinearUnexpectedResponseError } from '../linear.errors.js';

const ADMIN_ID = '00000000-0000-7000-8000-0000000000e1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const sealed = (value: string): SealedSecret => value as SealedSecret;

describe('LinearConnection (ADR-0124 §1)', () => {
  const clock = new FakeClock(new Date('2026-11-26T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: admin });
  const input = (overrides: Partial<LinearConnectionInput> = {}): LinearConnectionInput => ({
    workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' },
    appActorId: 'app-user-1',
    tokens: { accessToken: sealed('a1'), refreshToken: sealed('r1'), accessExpiresAt: new Date('2026-11-27T12:00:00.000Z') },
    ...overrides,
  });

  it('connects a workspace with its sealed tokens and records the fact with ids only', () => {
    const connection = expectOk(LinearConnection.connect(input(), ctx()));

    expect(connection.toSnapshot()).toMatchObject({ status: 'CONNECTED', workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', connectedBy: ADMIN_ID, connectedAt: clock.now(), version: 0 });
    expect(connection.peekEvents().map((event) => [event.type, event.payload])).toEqual([[LINEAR_CONNECTED, { connectionId: connection.id, workspaceId: 'org-1' }]]);
    expect(JSON.stringify(connection.peekEvents())).not.toContain('a1');
  });

  it.each([
    ['an empty workspace id', { workspace: { id: '', name: 'Acme', urlKey: 'acme' } }],
    ['a workspace id with spaces', { workspace: { id: 'org 1', name: 'Acme', urlKey: 'acme' } }],
    ['an empty workspace name', { workspace: { id: 'org-1', name: '  ', urlKey: 'acme' } }],
    ['a url key that is no slug', { workspace: { id: 'org-1', name: 'Acme', urlKey: 'ac me/' } }],
    ['an empty app actor', { appActorId: '' }],
  ] as const)('refuses %s from Linear as an unexpected response', (_, overrides) => {
    expectErr(LinearConnection.connect(input(overrides as Partial<LinearConnectionInput>), ctx()), LinearUnexpectedResponseError);
  });

  it('needs a refresh once the access token expires within the margin', () => {
    const connection = expectOk(LinearConnection.connect(input(), ctx()));
    const expiry = connection.tokens.accessExpiresAt.getTime();

    expect(connection.needsRefresh(new Date(expiry - REFRESH_MARGIN_MS - 1))).toBe(false);
    expect(connection.needsRefresh(new Date(expiry - REFRESH_MARGIN_MS))).toBe(true);
    expect(connection.needsRefresh(new Date(expiry + 1))).toBe(true);
    expect(REFRESH_MARGIN_MS).toBe(5 * 60 * 1000);
  });

  it('keeps a rotated pair without recording an event (a refresh is not an audited fact)', () => {
    const connection = expectOk(LinearConnection.connect(input(), ctx()));
    connection.pullEvents();
    const rotated = { accessToken: sealed('a2'), refreshToken: sealed('r2'), accessExpiresAt: new Date('2026-11-28T12:00:00.000Z') };

    connection.rotateTokens(rotated);

    expect(connection.tokens).toEqual(rotated);
    expect(connection.peekEvents()).toEqual([]);
  });

  it('is marked revoked once, recording it; a revoked connection keeps no rotation', () => {
    const connection = expectOk(LinearConnection.connect(input(), ctx()));
    connection.pullEvents();

    expect(connection.markRevoked(ctx())).toBe(true);
    expect(connection.markRevoked(ctx())).toBe(false);
    connection.rotateTokens({ accessToken: sealed('a2'), refreshToken: sealed('r2'), accessExpiresAt: new Date() });

    expect(connection.status).toBe('REVOKED');
    expect(connection.tokens.accessToken).toBe('a1');
    expect(connection.peekEvents().map((event) => [event.type, event.payload])).toEqual([[LINEAR_CONNECTION_REVOKED, { connectionId: connection.id, workspaceId: 'org-1' }]]);
  });

  it.each(['BY_ADMIN', 'REPLACED'] as const)('records its disconnection %s', (reason) => {
    const connection = expectOk(LinearConnection.connect(input(), ctx()));
    connection.pullEvents();

    connection.disconnect(reason, ctx());

    expect(connection.peekEvents().map((event) => [event.type, event.payload])).toEqual([[LINEAR_DISCONNECTED, { connectionId: connection.id, workspaceId: 'org-1', reason }]]);
  });

  it('round-trips through its snapshot', () => {
    const connection = expectOk(LinearConnection.connect(input(), ctx()));
    expect(LinearConnection.fromSnapshot(connection.toSnapshot()).toSnapshot()).toEqual(connection.toSnapshot());
  });
});
