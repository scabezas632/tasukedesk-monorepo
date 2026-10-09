import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryApiKeyReader } from '../../../../test/in-memory/in-memory-api-key.reader.js';
import { InMemoryApiKeyRepository } from '../../../../test/in-memory/in-memory-api-key.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ApiKey } from '../../domain/api-key.js';
import { InsufficientRoleError, InvalidListQueryError } from '../../domain/identity.errors.js';
import { ApiKeyAdministrationPolicy } from '../api-key-administration.policy.js';
import { ListApiKeys } from '../list-api-keys.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, platformAdmin: true, memberships: [], teamIds: [] };
const SECRET_HASH = 'ab'.repeat(32);

describe('ListApiKeys (ADR-0017: PLATFORM_ADMIN only; golden rule 10: no secret, no hash)', () => {
  let repository: InMemoryApiKeyRepository;
  let reader: InMemoryApiKeyReader;
  let list: ListApiKeys;
  let counter = 0;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryApiKeyRepository();
    reader = new InMemoryApiKeyReader(repository);
    list = new ListApiKeys(reader, new ApiKeyAdministrationPolicy());
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const seed = async (productId = PRODUCT): Promise<string> => {
    counter += 1;
    const key = expectOk(ApiKey.issue({ productId, label: `Key ${counter}`, scopes: ['tickets:read'], prefix: counter.toString(16).padStart(16, '0'), secretHash: SECRET_HASH, createdBy: ADMIN_ID }, ctx));
    expectOk(await repository.save(key));
    return key.id;
  };

  it.each<[string, ActorRef]>([
    ['an AGENT', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] }],
    ['a SUPERVISOR', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], teamIds: [] }],
    ['a PRODUCT_ADMIN of the product (the keys of their own product are not theirs to read)', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }],
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: PRODUCT, companyScope: false }],
    ['a service, whatever its scopes: a key cannot read the keys', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
  ])('refuses %s, before the store is asked', async (_, actor) => {
    await seed();
    const asked = vi.spyOn(reader, 'page');
    expect(expectErr(await list.execute({ actor, productId: PRODUCT }), InsufficientRoleError).required).toBe('PLATFORM_ADMIN');
    expect(asked).not.toHaveBeenCalled();
  });

  it('answers the keys newest first, a page at a time, with a cursor to the rest and none after the last page', async () => {
    const [a, b, c] = [await seed(), await seed(), await seed()];
    const first = expectOk(await list.execute({ actor: admin, limit: 2 }));
    expect(first.items.map((row) => row.id)).toEqual([c, b]);
    expect(first.nextCursor).toBe(encodeIdCursor(b));
    const last = expectOk(await list.execute({ actor: admin, limit: 2, cursor: first.nextCursor as string }));
    expect(last.items.map((row) => row.id)).toEqual([a]);
    expect(last.nextCursor).toBeNull();
  });

  it('is 25 a page by default, and asks the store for one more than it shows', async () => {
    for (let i = 0; i < 26; i += 1) await seed();
    const page = vi.spyOn(reader, 'page');
    const first = expectOk(await list.execute({ actor: admin }));
    expect([first.items.length, first.nextCursor === null]).toEqual([25, false]);
    expect(page.mock.calls[0]?.[0]).toMatchObject({ limit: 26 });
  });

  it('narrows to the keys of a product, the id spelled however the caller did', async () => {
    await seed(OTHER_PRODUCT);
    const a = await seed(PRODUCT);
    expect(expectOk(await list.execute({ actor: admin, productId: PRODUCT.toUpperCase() })).items.map((row) => row.id)).toEqual([a]);
  });

  it.each<[string, { limit?: number; cursor?: string; productId?: string }, string]>([
    ['a limit of zero', { limit: 0 }, 'limit'],
    ['a limit over 100', { limit: 101 }, 'limit'],
    ['a cursor the API did not make', { cursor: 'bm90IGEgY3Vyc29y' }, 'cursor'],
    ['a product that is not an id', { productId: 'iBuilder' }, 'productId'],
  ])('refuses %s with an error that names the field and not the value', async (_, query, field) => {
    const refused = expectErr(await list.execute({ actor: admin, ...query }), InvalidListQueryError);
    expect(refused.field).toBe(field);
    expect(refused.message).not.toContain('iBuilder');
  });

  it('says nothing secret: no hash of a secret, no plaintext', async () => {
    await seed();
    const text = JSON.stringify(expectOk(await list.execute({ actor: admin })));
    expect(text).toContain('"label":"Key ');
    expect(text).not.toContain(SECRET_HASH);
    expect(text).not.toMatch(/secret|tsk_/i);
  });
});
