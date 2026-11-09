import { mcpEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { InvalidMcpGrantDataError, McpGrantTokenRejectedError } from '../mcp-grant.errors.js';
import { MAX_RETIRED_HASHES, MCP_GRANT_ISSUED, MCP_GRANT_MAX_SECONDS, MCP_GRANT_REVOKED, MCP_REFRESH_GRACE_SECONDS, MCP_REFRESH_IDLE_SECONDS, McpGrant } from '../mcp-grant.js';
import type { IssueMcpGrantInput } from '../mcp-grant.js';

const START = new Date('2026-11-08T12:00:00.000Z');
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const hash = (n: number): string => n.toString(16).padStart(64, '0');
const input: IssueMcpGrantInput = {
  agentId: AGENT,
  mcpClient: 'claude',
  clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
  provider: 'acme-entra',
  subject: 'subject-that-stays-out-of-events',
  scopes: ['mcp:tickets'],
  tokenHash: hash(1),
};

const world = () => {
  const clock = new FakeClock(START);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  return { clock, ctx };
};
const seconds = (from: Date, s: number): Date => new Date(from.getTime() + s * 1000);

describe('McpGrant (ADR-0103 §3: one grant per agent and client, its refresh token rotated with reuse detection)', () => {
  it('is issued with the identity it was authorized with, 30 days idle and 90 days of life, and records mcp.grant-issued without the subject', () => {
    const { ctx } = world();
    const grant = expectOk(McpGrant.issue(input, ctx()));
    expect(grant.toSnapshot()).toMatchObject({ agentId: AGENT, mcpClient: 'claude', provider: 'acme-entra', subject: input.subject, scopes: ['mcp:tickets'], tokenHash: hash(1), retiredHashes: [], rotatedAt: null, revokedAt: null, revokedReason: null, createdAt: START, idleExpiresAt: seconds(START, MCP_REFRESH_IDLE_SECONDS), absoluteExpiresAt: seconds(START, MCP_GRANT_MAX_SECONDS) });
    const [event] = grant.pullEvents();
    expect(event?.type).toBe(MCP_GRANT_ISSUED);
    expect(event?.payload).toEqual({ grantId: grant.id, agentId: AGENT, client: 'claude', provider: 'acme-entra', scopes: ['mcp:tickets'] });
    expect(JSON.stringify(event)).not.toContain(input.subject);
    expect(mcpEventSchemas[MCP_GRANT_ISSUED].safeParse(event?.payload).success).toBe(true);
  });

  it.each<[string, Partial<IssueMcpGrantInput>]>([
    ['agentId', { agentId: 'not-a-uuid' }],
    ['provider', { provider: 'Bad Slug' }],
    ['subject', { subject: '' }],
    ['tokenHash', { tokenHash: 'short' }],
    ['scopes', { scopes: [] }],
    ['clientId', { clientId: '' }],
    ['clientId', { clientId: 'has a space' }],
    ['clientId', { clientId: `https://claude.ai/${'x'.repeat(256)}` }],
  ])('refuses a grant with an invalid %s', (field, override) => {
    const { ctx } = world();
    expect(expectErr(McpGrant.issue({ ...input, ...override }, ctx()), InvalidMcpGrantDataError).field).toBe(field);
  });

  it('never slides the idle expiry past the absolute one: a refresh in the last 30 days ends at the 90th day', () => {
    const { clock, ctx } = world();
    const grant = expectOk(McpGrant.issue(input, ctx()));
    for (let n = 1; n <= 3; n += 1) {
      clock.advance({ minutes: 25 * 24 * 60 });
      expectOk(grant.rotate(hash(n), hash(n + 1), ctx())); // days 25, 50 and 75
    }
    expect(grant.toSnapshot().idleExpiresAt).toEqual(seconds(START, MCP_GRANT_MAX_SECONDS));
  });

  it('remembers the last 200 retired tokens only: an older one is unknown, not a reuse', () => {
    const { ctx } = world();
    const grant = expectOk(McpGrant.issue(input, ctx()));
    for (let n = 1; n <= MAX_RETIRED_HASHES + 1; n += 1) expectOk(grant.rotate(hash(n), hash(n + 1), ctx()));
    const { retiredHashes } = grant.toSnapshot();
    expect(retiredHashes).toHaveLength(MAX_RETIRED_HASHES);
    expect([retiredHashes[0], retiredHashes.at(-1)]).toEqual([hash(2), hash(MAX_RETIRED_HASHES + 1)]);
    expect(grant.verdictFor(hash(1), ctx().now)).toBe('UNKNOWN');
    expect(grant.verdictFor(hash(2), ctx().now)).toBe('REUSED');
  });

  it('rotates the current refresh token and slides the idle expiry, never the absolute one', () => {
    const { clock, ctx } = world();
    const grant = expectOk(McpGrant.issue(input, ctx()));
    clock.advance({ seconds: 600 });
    expectOk(grant.rotate(hash(1), hash(2), ctx()));
    const snapshot = grant.toSnapshot();
    expect([snapshot.tokenHash, snapshot.retiredHashes, snapshot.rotatedAt, snapshot.idleExpiresAt, snapshot.absoluteExpiresAt]).toEqual([hash(2), [hash(1)], clock.now(), seconds(clock.now(), MCP_REFRESH_IDLE_SECONDS), seconds(START, MCP_GRANT_MAX_SECONDS)]);
    expect(expectErr(grant.rotate(hash(1), hash(3), ctx()), McpGrantTokenRejectedError).verdict).toBe('ROTATED_RECENTLY');
  });

  it('tells the token retired a moment ago (30 s) from a reuse, and only that one', () => {
    const { clock, ctx } = world();
    const grant = expectOk(McpGrant.issue(input, ctx()));
    expectOk(grant.rotate(hash(1), hash(2), ctx()));
    clock.advance({ seconds: 5 });
    expectOk(grant.rotate(hash(2), hash(3), ctx()));
    expect(grant.verdictFor(hash(3), clock.now())).toBe('REFRESHABLE');
    expect(grant.verdictFor(hash(2), seconds(clock.now(), MCP_REFRESH_GRACE_SECONDS))).toBe('ROTATED_RECENTLY');
    expect(grant.verdictFor(hash(2), seconds(clock.now(), MCP_REFRESH_GRACE_SECONDS + 1))).toBe('REUSED');
    expect(grant.verdictFor(hash(1), clock.now())).toBe('REUSED'); // not the immediately previous one
    expect(grant.verdictFor(hash(9), clock.now())).toBe('UNKNOWN');
  });

  it('confirms a replay inside the grace window only when the current token is the derived successor', () => {
    const { ctx, clock } = world();
    const grant = expectOk(McpGrant.issue(input, ctx()));
    expectOk(grant.rotate(hash(1), hash(2), ctx()));
    expectOk(grant.confirmGraceReplay(hash(1), hash(2), clock.now()));
    expect(expectErr(grant.confirmGraceReplay(hash(1), hash(7), clock.now()), McpGrantTokenRejectedError).verdict).toBe('SUCCESSOR_MISMATCH');
    expect(expectErr(grant.confirmGraceReplay(hash(1), hash(2), seconds(clock.now(), MCP_REFRESH_GRACE_SECONDS + 1)), McpGrantTokenRejectedError).verdict).toBe('REUSED');
  });

  it('expires 30 days after its last refresh and 90 days after the authorization, however often it is refreshed', () => {
    const { clock, ctx } = world();
    const idle = expectOk(McpGrant.issue(input, ctx()));
    expect(idle.verdictFor(hash(1), seconds(START, MCP_REFRESH_IDLE_SECONDS - 1))).toBe('REFRESHABLE');
    expect(idle.verdictFor(hash(1), seconds(START, MCP_REFRESH_IDLE_SECONDS))).toBe('EXPIRED');
    const busy = expectOk(McpGrant.issue(input, ctx()));
    for (let n = 1; n <= 4; n += 1) {
      clock.advance({ minutes: 25 * 24 * 60 });
      expectOk(busy.rotate(hash(n), hash(n + 1), ctx())); // days 25, 50 and 75
      if (n === 3) break;
    }
    expect(busy.verdictFor(hash(4), seconds(START, MCP_GRANT_MAX_SECONDS - 1))).toBe('REFRESHABLE');
    expect(busy.verdictFor(hash(4), seconds(START, MCP_GRANT_MAX_SECONDS))).toBe('EXPIRED');
  });

  it('is revoked once, with mcp.grant-revoked and the reason; a revoked grant refreshes nothing', () => {
    const { ctx, clock } = world();
    const grant = expectOk(McpGrant.issue(input, ctx()));
    grant.pullEvents();
    grant.revoke('REUSE_DETECTED', ctx());
    grant.revoke('CLIENT_DISABLED', ctx());
    const events = grant.pullEvents();
    expect(events.map((event) => [event.type, event.payload])).toEqual([[MCP_GRANT_REVOKED, { grantId: grant.id, agentId: AGENT, client: 'claude', reason: 'REUSE_DETECTED' }]]);
    expect(mcpEventSchemas[MCP_GRANT_REVOKED].safeParse(events[0]?.payload).success).toBe(true);
    expect(grant.verdictFor(hash(1), clock.now())).toBe('REVOKED');
    expect(grant.isLive(clock.now())).toBe(false);
  });
});
