import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryApiKeyRepository } from '../../../../test/in-memory/in-memory-api-key.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FakeApiKeySecrets } from '../../../../test/fakes/fake-api-key-secrets.js';
import { FakeProductExistence } from '../../../../test/fakes/fake-product-existence.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AuthenticationFailedError } from '../../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../../domain/identity.errors.js';
import { ApiKeyAdministrationPolicy } from '../api-key-administration.policy.js';
import { AuthenticateApiKey, LAST_USED_INTERVAL_MS } from '../authenticate-api-key.js';
import { CreateApiKey } from '../create-api-key.js';
import { RevokeApiKey } from '../revoke-api-key.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', platformAdmin: true, memberships: [], teamIds: [] } as const;

describe('AuthenticateApiKey (golden rules 3, 7, 10: a key becomes a SERVICE ActorRef, never an agent)', () => {
  let keys: InMemoryApiKeyRepository;
  let clock: FakeClock;
  let failures: unknown[];
  let authenticate: AuthenticateApiKey;
  let revoke: RevokeApiKey;
  let create: CreateApiKey;
  let key: string;
  let apiKeyId: string;
  const secrets = new FakeApiKeySecrets();

  beforeEach(async () => {
    keys = new InMemoryApiKeyRepository();
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    failures = [];
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const uow = new InMemoryUnitOfWork();
    const policy = new ApiKeyAdministrationPolicy();
    authenticate = new AuthenticateApiKey(keys, secrets, clock, (error) => failures.push(error));
    revoke = new RevokeApiKey(keys, policy, uow, contexts);
    create = new CreateApiKey(keys, secrets, new FakeProductExistence([PRODUCT]), policy, uow, contexts); // one id sequence for every key of a test
    const created = expectOk(await create.execute({ actor: admin, productId: PRODUCT, label: 'Backoffice', scopes: ['tickets:read', 'analytics:read'] }));
    ({ key, apiKeyId } = created);
  });
  const reasonOf = async (presented: string): Promise<AuthenticationFailureReason> => expectErr(await authenticate.execute(presented, TEST_TENANT_ID), AuthenticationFailedError).reason;

  it('builds the SERVICE actor from the stored key: product, key id and scopes, nothing from the request', async () => {
    expect(expectOk(await authenticate.execute(key, OTHER_TENANT_ID))).toEqual({ type: 'SERVICE', tenantId: OTHER_TENANT_ID, productId: PRODUCT, apiKeyId, scopes: ['tickets:read', 'analytics:read'] });
  });

  it.each([
    ['a value that is not shaped like a key', 'not-a-key', 'MALFORMED_TOKEN'],
    ['an empty value', '', 'MALFORMED_TOKEN'],
  ] as const)('rejects %s as %s', async (_, presented, reason) => {
    expect(await reasonOf(presented)).toBe(reason);
  });

  it('rejects a well-formed key with an unknown prefix, and a known prefix with the wrong secret', async () => {
    expect(await reasonOf(secrets.generate().plaintext)).toBe('UNKNOWN_KEY');
    const [, prefix] = /^tsk_([0-9a-f]{16})_/.exec(key) as RegExpExecArray;
    expect(await reasonOf(`tsk_${prefix}_${'z'.repeat(43)}`)).toBe('BAD_SIGNATURE');
  });

  it('rejects a revoked key from the moment it is revoked', async () => {
    expectOk(await authenticate.execute(key, TEST_TENANT_ID));
    expectOk(await revoke.execute({ actor: admin, apiKeyId }));
    expect(await reasonOf(key)).toBe('KEY_REVOKED');
  });

  it('answers the same constant error whatever went wrong: nothing tells a revoked key from an unknown one', async () => {
    const [, prefix] = /^tsk_([0-9a-f]{16})_/.exec(key) as RegExpExecArray;
    const revoked = expectOk(await create.execute({ actor: admin, productId: PRODUCT, label: 'Old', scopes: ['tickets:read'] }));
    expectOk(await revoke.execute({ actor: admin, apiKeyId: revoked.apiKeyId }));
    const attempts = {
      malformed: 'x',
      unknownPrefix: secrets.generate().plaintext,
      wrongSecret: `tsk_${prefix}_${'z'.repeat(43)}`,
      revoked: revoked.key,
    };
    const errors = await Promise.all(Object.values(attempts).map(async (presented) => expectErr(await authenticate.execute(presented, TEST_TENANT_ID), AuthenticationFailedError)));
    expect(errors.map((e) => e.reason)).toEqual(['MALFORMED_TOKEN', 'UNKNOWN_KEY', 'BAD_SIGNATURE', 'KEY_REVOKED']); // four different reasons, for the log only
    expect(new Set(errors.map((e) => `${e.code}|${e.message}`)).size).toBe(1); // ...and one indistinguishable answer for the caller
  });

  describe('lastUsedAt, written at most once per minute per key and never on the request path', () => {
    it('records the first use, then skips every request within the interval', async () => {
      for (let i = 0; i < 20; i += 1) expectOk(await authenticate.execute(key, TEST_TENANT_ID));
      expect(keys.touches).toBe(1);
      expect((await keys.findById(apiKeyId)).unwrap().toSnapshot().lastUsedAt).toEqual(new Date('2026-06-01T12:00:00.000Z'));
    });

    it('writes again once the interval has passed', async () => {
      expectOk(await authenticate.execute(key, TEST_TENANT_ID));
      clock.advance({ milliseconds: LAST_USED_INTERVAL_MS - 1 });
      expectOk(await authenticate.execute(key, TEST_TENANT_ID));
      expect(keys.touches).toBe(1);
      clock.advance({ milliseconds: 1 });
      expectOk(await authenticate.execute(key, TEST_TENANT_ID));
      expect(keys.touches).toBe(2);
    });

    it('does not write for a stored value that is already recent, as after a restart or on another instance', async () => {
      expectOk(await authenticate.execute(key, TEST_TENANT_ID));
      const restarted = new AuthenticateApiKey(keys, secrets, clock, () => undefined); // empty in-process memory
      clock.advance({ seconds: 30 });
      expectOk(await restarted.execute(key, TEST_TENANT_ID));
      expect(keys.touches).toBe(1);
    });

    it('does not write for failed authentications', async () => {
      await authenticate.execute(`tsk_0000000000000001_${'z'.repeat(43)}`, TEST_TENANT_ID);
      expect(keys.touches).toBe(0);
    });

    it('does not make the request wait for the write, and a failing write never fails the request', async () => {
      const slowAndBroken = new InMemoryApiKeyRepository();
      slowAndBroken.touchLastUsed = () => Promise.reject(new Error('mongo down'));
      const created = expectOk(await new CreateApiKey(slowAndBroken, secrets, new FakeProductExistence([PRODUCT]), new ApiKeyAdministrationPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator())).execute({ actor: admin, productId: PRODUCT, label: 'B', scopes: ['tickets:read'] }));
      const useCase = new AuthenticateApiKey(slowAndBroken, secrets, clock, (error) => failures.push(error));
      expectOk(await useCase.execute(created.key, TEST_TENANT_ID));
      await new Promise((resolve) => setImmediate(resolve));
      expect(failures).toHaveLength(1);
    });

    it('also survives a write that throws synchronously instead of returning a rejected promise', async () => {
      const throwing = new InMemoryApiKeyRepository();
      throwing.touchLastUsed = () => {
        throw new Error('driver misuse');
      };
      const created = expectOk(await new CreateApiKey(throwing, secrets, new FakeProductExistence([PRODUCT]), new ApiKeyAdministrationPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator())).execute({ actor: admin, productId: PRODUCT, label: 'B', scopes: ['tickets:read'] }));
      const useCase = new AuthenticateApiKey(throwing, secrets, clock, (error) => failures.push(error));
      expect(expectOk(await useCase.execute(created.key, TEST_TENANT_ID)).apiKeyId).toBe(created.apiKeyId);
      await new Promise((resolve) => setImmediate(resolve));
      expect(failures).toHaveLength(1);
    });
  });
});
