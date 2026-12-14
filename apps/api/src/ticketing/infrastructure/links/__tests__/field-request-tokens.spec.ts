import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryFieldRequestLinkStore } from '../../../../../test/in-memory/in-memory-field-request-link.store.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { createKeyedHasher } from '../../../../shared/infrastructure/secrets/keyed-hasher.js';
import { createFieldRequestTokens } from '../field-request-tokens.js';

const REQUEST = '00000000-0000-7000-8000-0000000000e1';
const expiresAt = new Date('2099-01-01T00:00:00.000Z');
const input = { requestId: REQUEST, tenantId: TEST_TENANT_ID, expiresAt };
const aHasher = () => createKeyedHasher({ keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } });

describe('the token of a field request (ADR-0145 §9)', () => {
  it('is short, and names one request of one organization', async () => {
    const tokens = createFieldRequestTokens(aHasher(), new InMemoryFieldRequestLinkStore());
    expect(tokens.available).toBe(true);
    const token = await tokens.issue(input);
    expect(token).toMatch(/^[\w-]{22}$/);
    expect(await tokens.verify(token)).toEqual({ requestId: REQUEST, tenantId: TEST_TENANT_ID });
  });

  it('is the same every time the e-mail of a request is tried, and another for any other request, organization or key', async () => {
    const [hasher, links] = [aHasher(), new InMemoryFieldRequestLinkStore()];
    const token = await createFieldRequestTokens(hasher, links).issue(input);
    expect(await createFieldRequestTokens(hasher, links).issue({ ...input, expiresAt: new Date('2099-02-01T00:00:00.000Z') })).toBe(token);
    expect(links.entries.size).toBe(1);
    const others = [
      await createFieldRequestTokens(hasher, links).issue({ ...input, requestId: '00000000-0000-7000-8000-0000000000e2' }),
      await createFieldRequestTokens(hasher, links).issue({ ...input, tenantId: OTHER_TENANT_ID }),
      await createFieldRequestTokens(aHasher(), links).issue(input),
    ];
    expect(new Set([token, ...others]).size).toBe(4);
  });

  it('is kept only as its hash', async () => {
    const links = new InMemoryFieldRequestLinkStore();
    const token = await createFieldRequestTokens(aHasher(), links).issue(input);
    expect([...links.entries.values()]).toEqual([{ tokenHash: createHash('sha256').update(token).digest('hex'), ...input }]);
  });

  it('keeps working after the sealing key changes, or goes', async () => {
    const links = new InMemoryFieldRequestLinkStore();
    const token = await createFieldRequestTokens(aHasher(), links).issue(input);
    for (const hasher of [aHasher(), createKeyedHasher({ keyring: undefined })]) expect(await createFieldRequestTokens(hasher, links).verify(token)).toEqual({ requestId: REQUEST, tenantId: TEST_TENANT_ID });
  });

  it('answers nothing for what is not one, and does not look for what cannot be one', async () => {
    const links = new InMemoryFieldRequestLinkStore();
    const tokens = createFieldRequestTokens(aHasher(), links);
    const token = await tokens.issue(input);
    const asked: string[] = [];
    const find = links.find.bind(links);
    links.find = (hash) => (asked.push(hash), find(hash));
    for (const other of ['', 'nope', token.slice(0, -1), `${token}A`, `${token}\n`, ` ${token}`, 'a.b.c', 'ñ'.repeat(22), 'x'.repeat(5000)]) expect([other, await tokens.verify(other)]).toEqual([other, undefined]);
    expect(asked).toEqual([]);
    expect(await tokens.verify('A'.repeat(22))).toBeUndefined();
    expect(asked).toHaveLength(1);
  });

  it('cannot be made without a sealing key, and nothing is kept', async () => {
    const links = new InMemoryFieldRequestLinkStore();
    const tokens = createFieldRequestTokens(createKeyedHasher({ keyring: undefined }), links);
    expect(tokens.available).toBe(false);
    await expect(tokens.issue(input)).rejects.toThrow('sealing key');
    expect(links.entries.size).toBe(0);
  });
});
