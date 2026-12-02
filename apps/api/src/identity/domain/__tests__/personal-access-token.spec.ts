import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { PersonalAccessToken } from '../personal-access-token.js';
import type { IssuePersonalAccessTokenInput } from '../personal-access-token.js';
import { InvalidPersonalAccessTokenDataError } from '../personal-access-token.errors.js';

const AGENT = '00000000-0000-7000-8000-00000000a901';
const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const HASH = 'a'.repeat(64);
const PREFIX = '0123456789abcdef';
const NOW = new Date('2026-06-01T12:00:00.000Z');
const IN_90_DAYS = new Date('2026-08-30T12:00:00.000Z');

describe('PersonalAccessToken (ADR-0131)', () => {
  let ctx: DomainContext;
  let clock: FakeClock;
  beforeEach(() => {
    clock = new FakeClock(NOW);
    ctx = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [] } });
  });
  const input = (overrides: Partial<IssuePersonalAccessTokenInput> = {}): IssuePersonalAccessTokenInput => ({
    agentId: AGENT, name: 'deploy script', prefix: PREFIX, secretHash: HASH, expiresAt: IN_90_DAYS, ...overrides,
  });

  describe('issue', () => {
    it('starts usable and never used, remembering its owner, its expiry and when it was created', () => {
      const token = expectOk(PersonalAccessToken.issue(input(), ctx));
      expect(token.toSnapshot()).toEqual({
        id: token.id, version: 0, agentId: AGENT, name: 'deploy script', prefix: PREFIX, secretHash: HASH, createdAt: NOW, expiresAt: IN_90_DAYS, lastUsedAt: null, revokedAt: null,
      });
      expect(token.isUsableAt(NOW)).toBe(true);
    });

    it('allows no expiry', () => {
      const token = expectOk(PersonalAccessToken.issue(input({ expiresAt: null }), ctx));
      expect(token.toSnapshot().expiresAt).toBeNull();
      expect(token.isUsableAt(new Date('2099-01-01T00:00:00.000Z'))).toBe(true);
    });

    it('records one event with ids and the expiry, and never the name, the secret or its hash', () => {
      const token = expectOk(PersonalAccessToken.issue(input(), ctx));
      const events = token.peekEvents();
      expect(events.map((e) => [e.type, e.aggregateType, e.productId, e.payload, e.actor])).toEqual([
        ['identity.personal-access-token-created', 'PersonalAccessToken', null, { personalAccessTokenId: token.id, agentId: AGENT, expiresAt: IN_90_DAYS.toISOString() }, { type: 'AGENT', id: AGENT }],
      ]);
      expect(JSON.stringify(events)).not.toMatch(/deploy script|a{64}|tsp_/);
    });

    it('records a null expiry as null', () => {
      const token = expectOk(PersonalAccessToken.issue(input({ expiresAt: null }), ctx));
      expect(token.peekEvents()[0]?.payload).toEqual({ personalAccessTokenId: token.id, agentId: AGENT, expiresAt: null });
    });

    it('trims the name', () => {
      expect(expectOk(PersonalAccessToken.issue(input({ name: '  my laptop  ' }), ctx)).toSnapshot().name).toBe('my laptop');
    });

    it.each([
      ['an empty name', { name: '   ' }, 'name'],
      ['a name over 100 characters', { name: 'x'.repeat(101) }, 'name'],
      ['an owner that is not a UUID', { agentId: 'agent-1' }, 'agentId'],
      ['a prefix that is not 16 hex characters', { prefix: 'abc' }, 'prefix'],
      ['a secret hash that is not a SHA-256 hex digest', { secretHash: 'plaintext-secret' }, 'secretHash'],
      ['an expiry that is not in the future', { expiresAt: NOW }, 'expiresAt'],
    ] as const)('rejects %s', (_, overrides, field) => {
      expect(expectErr(PersonalAccessToken.issue(input(overrides as Partial<IssuePersonalAccessTokenInput>), ctx), InvalidPersonalAccessTokenDataError).field).toBe(field);
    });

    it('never echoes the rejected value in the error', () => {
      const error = expectErr(PersonalAccessToken.issue(input({ secretHash: 'super-secret-value' }), ctx), InvalidPersonalAccessTokenDataError);
      expect(error.message).not.toContain('super-secret-value');
    });
  });

  describe('isUsableAt', () => {
    it('is false from the expiry instant on, and true before it', () => {
      const token = expectOk(PersonalAccessToken.issue(input(), ctx));
      expect(token.isUsableAt(new Date(IN_90_DAYS.getTime() - 1))).toBe(true);
      expect(token.isUsableAt(IN_90_DAYS)).toBe(false);
      expect(token.isUsableAt(new Date(IN_90_DAYS.getTime() + 1))).toBe(false);
    });

    it('is false once revoked, however far the expiry is', () => {
      const token = expectOk(PersonalAccessToken.issue(input({ expiresAt: null }), ctx));
      expectOk(token.revoke(ctx));
      expect(token.isUsableAt(NOW)).toBe(false);
    });
  });

  describe('revoke', () => {
    it('stamps the revocation time and records one event naming the token and its owner, with the actor that revoked it', () => {
      const token = expectOk(PersonalAccessToken.issue(input(), ctx));
      token.acknowledgeEvents(token.peekEvents());
      const admin = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } });
      expectOk(token.revoke(admin));
      expect(token.toSnapshot().revokedAt).toEqual(NOW);
      expect(token.isRevoked()).toBe(true);
      expect(token.peekEvents().map((e) => [e.type, e.payload, e.actor])).toEqual([['identity.personal-access-token-revoked', { personalAccessTokenId: token.id, agentId: AGENT }, { type: 'AGENT', id: ADMIN }]]);
    });

    it('is idempotent: a second revocation changes nothing and records nothing', () => {
      const token = expectOk(PersonalAccessToken.issue(input(), ctx));
      expectOk(token.revoke(ctx));
      token.acknowledgeEvents(token.peekEvents());
      const before = token.toSnapshot();
      clock.advance({ minutes: 1 });
      expectOk(token.revoke(ctx));
      expect(token.toSnapshot()).toEqual(before);
      expect(token.peekEvents()).toEqual([]);
    });
  });

  it('rebuilds from a snapshot without recording events', () => {
    const token = expectOk(PersonalAccessToken.issue(input(), ctx));
    const rebuilt = PersonalAccessToken.fromSnapshot({ ...token.toSnapshot(), version: 3, lastUsedAt: new Date('2026-06-02T00:00:00.000Z') });
    expect(rebuilt.peekEvents()).toEqual([]);
    expect(rebuilt.toSnapshot()).toMatchObject({ version: 3, lastUsedAt: new Date('2026-06-02T00:00:00.000Z') });
    expect(rebuilt.agentId).toBe(AGENT);
  });
});
