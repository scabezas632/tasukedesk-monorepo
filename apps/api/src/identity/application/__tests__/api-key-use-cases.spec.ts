import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryApiKeyRepository } from '../../../../test/in-memory/in-memory-api-key.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeApiKeySecrets } from '../../../../test/fakes/fake-api-key-secrets.js';
import { FakeProductExistence } from '../../../../test/fakes/fake-product-existence.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ApiKey } from '../../domain/api-key.js';
import { ApiKeyNotFoundError, InvalidApiKeyDataError } from '../../domain/api-key.errors.js';
import { InsufficientRoleError } from '../../domain/identity.errors.js';
import { ApiKeyAdministrationPolicy } from '../api-key-administration.policy.js';
import { CreateApiKey } from '../create-api-key.js';
import { RevokeApiKey } from '../revoke-api-key.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';

describe('API key use cases (ADR-0017: PLATFORM_ADMIN only, audited through events)', () => {
  let keys: InMemoryApiKeyRepository;
  let create: CreateApiKey;
  let revoke: RevokeApiKey;
  let admin: ActorRef;
  const secrets = new FakeApiKeySecrets();

  beforeEach(() => {
    keys = new InMemoryApiKeyRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const uow = new InMemoryUnitOfWork();
    create = new CreateApiKey(keys, secrets, new FakeProductExistence([PRODUCT]), new ApiKeyAdministrationPolicy(), uow, contexts);
    revoke = new RevokeApiKey(keys, new ApiKeyAdministrationPolicy(), uow, contexts);
    admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, platformAdmin: true, memberships: [], teamIds: [] };
  });
  const command = (overrides: Record<string, unknown> = {}) => ({ actor: admin, productId: PRODUCT, label: 'Backoffice', scopes: ['analytics:read'] as const, ...overrides });

  describe('CreateApiKey', () => {
    it('answers the plaintext key once and stores only its hash', async () => {
      const created = expectOk(await create.execute(command()));
      expect(created.key).toMatch(/^tsk_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
      const stored = (await keys.findById(created.apiKeyId)).unwrap().toSnapshot();
      expect(JSON.stringify(stored)).not.toContain(created.key);
      expect(JSON.stringify(stored)).not.toContain(created.key.split('_')[2]);
      expect(stored).toMatchObject({ productId: PRODUCT, label: 'Backoffice', scopes: ['analytics:read'], createdBy: ADMIN_ID, revokedAt: null, lastUsedAt: null });
      expect(secrets.parse(created.key)).toEqual({ prefix: stored.prefix, secretHash: stored.secretHash });
    });

    it('audits the creation with an event that carries no secret, hash or label', async () => {
      const created = expectOk(await create.execute(command()));
      expect(keys.outbox.map((e) => [e.type, e.actor])).toEqual([['identity.api-key-created', { type: 'AGENT', id: ADMIN_ID }]]);
      expect(JSON.stringify(keys.outbox)).not.toContain(created.key.split('_')[2]);
      expect(JSON.stringify(keys.outbox)).not.toContain('Backoffice');
    });

    it('gives every key its own prefix and secret', async () => {
      const [a, b] = [expectOk(await create.execute(command())), expectOk(await create.execute(command()))];
      expect(a.key).not.toBe(b.key);
      expect(a.apiKeyId).not.toBe(b.apiKeyId);
    });

    it.each([
      ['an agent that is not a platform admin', { actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a-2', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } }],
      ['a service', { actor: { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k-1', scopes: ['tickets:create'] } }],
    ])('refuses %s and writes nothing', async (_, overrides) => {
      expectErr(await create.execute(command(overrides)), InsufficientRoleError);
      expect(keys.outbox).toEqual([]);
    });

    it('rejects a product that does not exist, before storing anything or minting a secret', async () => {
      const mint = vi.spyOn(secrets, 'generate');
      const error = expectErr(await create.execute(command({ productId: '00000000-0000-7000-8000-0000000000ee' })), InvalidApiKeyDataError);
      expect(error.field).toBe('productId');
      expect(keys.outbox).toEqual([]);
      expect(mint).not.toHaveBeenCalled(); // the title promises it: no secret ever existed for a key that cannot be created
      mint.mockRestore();
    });

    it('takes the product id in any letter case and keeps the canonical one: UUID text is case insensitive', async () => {
      const created = expectOk(await create.execute(command({ productId: PRODUCT.toUpperCase() })));
      expect((await keys.findById(created.apiKeyId)).unwrap().toSnapshot().productId).toBe(PRODUCT);
    });

    it('asks about the product only after the policy: a non-admin learns nothing about which products exist', async () => {
      const productAdmin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a-2', platformAdmin: false, memberships: [], teamIds: [] } as const;
      expectErr(await create.execute(command({ actor: productAdmin, productId: '00000000-0000-7000-8000-0000000000ee' })), InsufficientRoleError);
    });

    it('rejects invalid data before storing anything', async () => {
      expectErr(await create.execute(command({ scopes: ['tickets:delete'] })), InvalidApiKeyDataError);
      expectErr(await create.execute(command({ label: '' })), InvalidApiKeyDataError);
      expect(keys.outbox).toEqual([]);
    });
  });

  describe('RevokeApiKey', () => {
    it('revokes the key and audits it', async () => {
      const { apiKeyId } = expectOk(await create.execute(command()));
      expectOk(await revoke.execute({ actor: admin, apiKeyId }));
      expect((await keys.findById(apiKeyId)).unwrap().isActive()).toBe(false);
      expect(keys.outbox.map((e) => e.type)).toEqual(['identity.api-key-created', 'identity.api-key-revoked']);
    });

    it('is idempotent: revoking twice succeeds and audits once', async () => {
      const { apiKeyId } = expectOk(await create.execute(command()));
      expectOk(await revoke.execute({ actor: admin, apiKeyId }));
      expectOk(await revoke.execute({ actor: admin, apiKeyId }));
      expect(keys.outbox.filter((e) => e.type === 'identity.api-key-revoked')).toHaveLength(1);
    });

    it('answers not found for an unknown key', async () => {
      expectErr(await revoke.execute({ actor: admin, apiKeyId: '00000000-0000-7000-8000-0000000000ff' }), ApiKeyNotFoundError);
    });

    // The id of the key arrives as text in a path: UUID text is case insensitive, and a value that is not an id must never reach a store whose ids are BSON UUIDs (it would
    // throw: a 500 for a typing mistake). Like `loadAgent`, the use case is where that is decided, and the error never repeats what was typed.
    it('finds the key by any spelling of its id', async () => {
      const LETTERS = '00000000-0000-7000-8000-00000000abcd'; // an id with letters in it: its upper case spelling is another text for the same id
      expectOk(
        await keys.save(
          ApiKey.fromSnapshot({ id: LETTERS, version: 0, productId: PRODUCT, label: 'Backoffice', scopes: ['tickets:read'], prefix: 'a'.repeat(16), secretHash: 'b'.repeat(64), createdBy: ADMIN_ID, createdAt: new Date(), lastUsedAt: null, revokedAt: null }),
        ),
      );
      expectOk(await revoke.execute({ actor: admin, apiKeyId: LETTERS.toUpperCase() }));
      expect((await keys.findById(LETTERS)).unwrap().isActive()).toBe(false);
    });

    it.each([['an e-mail address', 'ada@example.test'], ['a name', 'Backoffice'], ['an empty id', '']])('answers not found for %s without asking the store, and does not repeat it', async (_, typed) => {
      const find = vi.spyOn(keys, 'findById');
      const refused = expectErr(await revoke.execute({ actor: admin, apiKeyId: typed }), ApiKeyNotFoundError);
      expect(find).not.toHaveBeenCalled();
      expect(refused.message).not.toContain(typed === '' ? 'never-empty' : typed);
      find.mockRestore();
    });

    it('refuses anybody but a platform admin, before even looking the key up', async () => {
      const { apiKeyId } = expectOk(await create.execute(command()));
      const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a-2', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };
      expectErr(await revoke.execute({ actor: productAdmin, apiKeyId }), InsufficientRoleError);
      expectErr(await revoke.execute({ actor: productAdmin, apiKeyId: 'unknown' }), InsufficientRoleError); // not a "not found" oracle
      expect((await keys.findById(apiKeyId)).unwrap().isActive()).toBe(true);
    });
  });
});
