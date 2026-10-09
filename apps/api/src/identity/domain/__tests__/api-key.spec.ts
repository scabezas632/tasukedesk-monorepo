import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { ApiKey } from '../api-key.js';
import type { IssueApiKeyInput } from '../api-key.js';
import { InvalidApiKeyDataError } from '../api-key.errors.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const HASH = 'a'.repeat(64);
const PREFIX = '0123456789abcdef';

describe('ApiKey', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, platformAdmin: true, memberships: [], teamIds: [] },
    });
  });
  const input = (overrides: Partial<IssueApiKeyInput> = {}): IssueApiKeyInput => ({
    productId: PRODUCT,
    label: 'iBuilder backoffice',
    scopes: ['analytics:read'],
    prefix: PREFIX,
    secretHash: HASH,
    createdBy: ADMIN,
    ...overrides,
  });

  describe('issue', () => {
    it('starts active and never used, remembering who created it and when', () => {
      const key = expectOk(ApiKey.issue(input(), ctx));
      expect(key.toSnapshot()).toEqual({
        id: key.id, version: 0, productId: PRODUCT, label: 'iBuilder backoffice', scopes: ['analytics:read'], prefix: PREFIX, secretHash: HASH,
        createdBy: ADMIN, createdAt: new Date('2026-06-01T12:00:00.000Z'), lastUsedAt: null, revokedAt: null,
      });
    });

    it('records one event with ids, scopes and the lookup prefix, and never the label, the secret or its hash', () => {
      const key = expectOk(ApiKey.issue(input(), ctx));
      const events = key.peekEvents();
      expect(events.map((e) => [e.type, e.payload, e.productId, e.actor])).toEqual([
        ['identity.api-key-created', { apiKeyId: key.id, productId: PRODUCT, scopes: ['analytics:read'], prefix: PREFIX }, PRODUCT, { type: 'AGENT', id: ADMIN }],
      ]);
      expect(JSON.stringify(events)).not.toMatch(/iBuilder|a{64}/);
    });

    it('trims the label and keeps the scopes in the order they were given', () => {
      const key = expectOk(ApiKey.issue(input({ label: '  Backoffice  ', scopes: ['tickets:read', 'tickets:create'] }), ctx));
      expect(key.toSnapshot()).toMatchObject({ label: 'Backoffice', scopes: ['tickets:read', 'tickets:create'] });
    });

    it.each([
      ['an empty label', { label: '   ' }, 'label'],
      ['a label over 100 characters', { label: 'x'.repeat(101) }, 'label'],
      ['no scopes', { scopes: [] }, 'scopes'],
      ['a scope outside the closed set', { scopes: ['tickets:read', 'tickets:delete'] }, 'scopes'],
      ['a scope twice (a request that lists one is wrong, not tidied)', { scopes: ['tickets:read', 'tickets:create', 'tickets:read'] }, 'scopes'],
      ['a product id that is not a UUID', { productId: 'product-1' }, 'productId'],
      ['a creator that is not a UUID', { createdBy: 'admin' }, 'createdBy'],
      ['no creator (what the use case passes for a non-agent actor)', { createdBy: '' }, 'createdBy'],
      ['a prefix that is not 16 hex characters', { prefix: 'abc' }, 'prefix'],
      ['a secret hash that is not a SHA-256 hex digest', { secretHash: 'plaintext-secret' }, 'secretHash'],
    ] as const)('rejects %s', (_, overrides, field) => {
      expect(expectErr(ApiKey.issue(input(overrides as Partial<IssueApiKeyInput>), ctx), InvalidApiKeyDataError).field).toBe(field);
    });

    it('never echoes the rejected value in the error', () => {
      const error = expectErr(ApiKey.issue(input({ secretHash: 'super-secret-value' }), ctx), InvalidApiKeyDataError);
      expect(error.message).not.toContain('super-secret-value');
    });
  });

  describe('revoke', () => {
    it('stamps the revocation time and records one event', () => {
      const key = expectOk(ApiKey.issue(input(), ctx));
      key.acknowledgeEvents(key.peekEvents());
      expectOk(key.revoke(ctx));
      expect(key.toSnapshot().revokedAt).toEqual(new Date('2026-06-01T12:00:00.000Z'));
      expect(key.isActive()).toBe(false);
      expect(key.peekEvents().map((e) => [e.type, e.payload])).toEqual([['identity.api-key-revoked', { apiKeyId: key.id, productId: PRODUCT }]]);
    });

    it('is idempotent: a second revocation changes nothing and records nothing', () => {
      const key = expectOk(ApiKey.issue(input(), ctx));
      expectOk(key.revoke(ctx));
      key.acknowledgeEvents(key.peekEvents());
      const before = key.toSnapshot();
      expectOk(key.revoke(ctx));
      expect(key.toSnapshot()).toEqual(before);
      expect(key.peekEvents()).toEqual([]);
    });
  });

  it('rebuilds from a snapshot without recording events', () => {
    const key = expectOk(ApiKey.issue(input(), ctx));
    const rebuilt = ApiKey.fromSnapshot({ ...key.toSnapshot(), version: 3, lastUsedAt: new Date('2026-06-02T00:00:00.000Z') });
    expect(rebuilt.peekEvents()).toEqual([]);
    expect(rebuilt.toSnapshot()).toMatchObject({ version: 3, lastUsedAt: new Date('2026-06-02T00:00:00.000Z') });
    expect(rebuilt.isActive()).toBe(true);
  });
});
