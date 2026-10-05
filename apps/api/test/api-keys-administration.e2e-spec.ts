import { Logger } from '@nestjs/common';
import { apiKeyCreatedSchema, apiKeyListSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetPlatformAdmin } from '../src/identity/application/set-platform-admin.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { LETTERED_KEY, storeApiKey } from './support/lettered-ids.js';
import { admin, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';


/**
 * The administration of service API keys through the real app (ADR-0016, ADR-0017, golden rule 10): who may, what is stored, and above all what is never said again.
 * The plaintext key (`tsk_<prefix>_<secret>`) exists ONLY in the creation response: only its hash is stored, and neither the secret nor the hash is in a list, an
 * event, the audit trail or a log line.
 */
describe('API key administration through the app: /v1/api-keys', () => {
  const w = ticketingWorld();
  let owner: Headers; // a platform admin without a membership anywhere: the world's `root`, marked
  const lines: string[] = [];

  beforeEach(async () => {
    expectOk(await w.app.get(SetPlatformAdmin).execute({ actor: admin, agentId: w.root, platformAdmin: true }));
    owner = w.agent(w.root);
    await w.dispatcher.drain();
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const create = (who: Headers, body: unknown) => w.as(w.http.post('/v1/api-keys'), who).send(body as object);
  const list = (who: Headers, query = '') => w.as(w.http.get(`/v1/api-keys${query}`), who);
  const revoke = (who: Headers, id: string) => w.as(w.http.post(`/v1/api-keys/${id}/revocation`), who);
  const body = (overrides: Record<string, unknown> = {}) => ({ productId: w.productA, label: 'iBuilder backoffice', scopes: ['tickets:create'], ...overrides });
  const created = async (overrides: Record<string, unknown> = {}): Promise<{ id: string; key: string }> => (await create(owner, body(overrides)).expect(201)).body as { id: string; key: string };
  const storedKey = (id: string) => w.connection.collection('api_keys').findOne({ _id: toBinary(id) });
  /** What follows `tsk_<prefix>_`: the secret is base64url, so it may hold underscores of its own (a split on them would cut it, and could even answer an empty text). */
  const secretOf = (key: string): string => key.split('_').slice(2).join('_');
  const pageOf = async (who: Headers, query = '') => {
    const res = await list(who, query).expect(200);
    expect(apiKeyListSchema.parse(res.body)).toEqual(res.body);
    return res.body as { items: Array<{ id: string; productId: string }>; nextCursor: string | null };
  };
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId)).accessToken}` });
  const productAdmin = async (): Promise<Headers> => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Product Admin' }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    return tokenOf(agentId);
  };
  const outsiders = async (): Promise<Headers[]> => [w.agent(w.ada), w.agent(w.sam), w.agent(w.bob), await productAdmin()];
  /** A key authenticates when a product backend can open a ticket with it. */
  const opensTicketWith = (key: string) => w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: 'My invoice is wrong', requester: { email: 'jane@acme.example.com' } });

  describe('creating a key', () => {
    it('answers 201 with its id and the plaintext key, never cached, and the key authenticates what its scopes allow', async () => {
      const res = await create(owner, body()).expect(201);
      expect(apiKeyCreatedSchema.parse(res.body)).toEqual(res.body);
      expect(res.headers['cache-control']).toBe('no-store'); // a secret is not kept by a cache
      const { id, key } = res.body as { id: string; key: string };
      expect(key).toMatch(/^tsk_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
      await opensTicketWith(key).expect(201);
      expect((await storedKey(id))?.['productId']).toEqual(toBinary(w.productA));
    });

    it('stores only the hash of the secret: the plaintext and the secret are nowhere in the document', async () => {
      const { id, key } = await created();
      const doc = await storedKey(id);
      expect(doc).toMatchObject({ label: 'iBuilder backoffice', scopes: ['tickets:create'], revokedAt: null, lastUsedAt: null, createdBy: toBinary(w.root) });
      expect(doc?.['secretHash']).toMatch(/^[0-9a-f]{64}$/);
      const text = JSON.stringify(doc);
      expect(text).not.toContain(key);
      expect(text).not.toContain(secretOf(key));
    });

    it('gives every key its own prefix and secret, and the label may be a name someone chose', async () => {
      const [a, b] = [await created(), await created({ label: '  Backoffice de Ventas  ' })];
      expect(a.key).not.toBe(b.key);
      expect(a.key.split('_')[1]).not.toBe(b.key.split('_')[1]);
      expect((await storedKey(b.id))?.['label']).toBe('Backoffice de Ventas'); // trimmed, as the domain keeps it
    });

    // Golden rule 10: the secret and its hash leave nowhere but the one response that carries the plaintext.
    it('says the secret nowhere else: not in the list, an event, the audit trail, a log line, or a later answer', async () => {
      const { id, key } = await created();
      const hash = (await storedKey(id))?.['secretHash'] as string;
      await w.dispatcher.drain();
      const afterwards = [
        (await list(owner).expect(200)).body,
        w.problem(await create(owner, body({ scopes: [] })).expect(422)),
        await w.connection.collection('outbox').find().toArray(),
        await w.connection.collection('audit_entries').find().toArray(),
        lines,
      ];
      const text = JSON.stringify(afterwards);
      for (const secret of [key, secretOf(key), hash]) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/tsk_/);
    });

    it('audits the creation with the ids, the prefix and the acting admin: never the label, the secret or the hash', async () => {
      const { id, key } = await created();
      await w.dispatcher.drain();
      const entries = await w.audit.listByAggregate('ApiKey', id);
      expect(entries.map((e) => [e.eventType, e.facts, e.productId, e.actor])).toEqual([
        ['identity.api-key-created', { apiKeyId: id, productId: w.productA, prefix: key.split('_')[1] }, w.productA, { type: 'AGENT', id: w.root }],
      ]);
      expect(JSON.stringify(entries)).not.toContain('iBuilder backoffice');
    });

    it('answers 422 INVALID_API_KEY_DATA for a product that does not exist, naming the field, minting and storing nothing', async () => {
      const keys = await w.count('api_keys');
      const res = await create(owner, body({ productId: '00000000-0000-7000-8000-0000000000ee' })).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_API_KEY_DATA', status: 422, detail: 'Invalid API key data: productId' });
      expect(await w.count('api_keys')).toBe(keys);
    });

    it.each([
      ['no scopes', { scopes: [] }],
      ['a scope that is not in the catalog', { scopes: ['tickets:delete'] }],
      ['a blank label', { label: '   ' }],
      ['a product that is not an id', { productId: 'ibuilder' }],
      ['a prefix of one\'s choosing', { prefix: '0123456789abcdef' }],
      ['a secret of one\'s choosing', { secret: 'chosen' }],
      ['an expiry', { expiresAt: '2027-01-01T00:00:00.000Z' }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), storing nothing', async (_, overrides) => {
      const keys = await w.count('api_keys');
      expect(w.problem(await create(owner, body(overrides)).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await w.count('api_keys')).toBe(keys);
    });

    it('refuses every agent that is not a platform admin, a PRODUCT_ADMIN of the product included (403), minting and storing nothing', async () => {
      const keys = await w.count('api_keys');
      for (const who of await outsiders()) expect(w.problem(await create(who, body()).expect(403))).toMatchObject({ code: 'INSUFFICIENT_ROLE', status: 403 });
      expect((await create(await productAdmin(), body({ productId: '00000000-0000-7000-8000-0000000000ee' })).expect(403)).status).toBe(403); // no oracle for the products that exist
      expect(await w.count('api_keys')).toBe(keys);
    });

    it('is the agents\' alone: a customer token, an API key (even one that holds every scope) and no credentials are refused at the door (401)', async () => {
      const { key } = await created({ scopes: ['tickets:create', 'tickets:read', 'analytics:read'] });
      const keys = await w.count('api_keys');
      await create(await w.customer(), body()).expect(401);
      await create(w.service(key), body()).expect(401);
      await w.http.post('/v1/api-keys').send(body()).expect(401);
      expect(await w.count('api_keys')).toBe(keys);
    });
  });

  describe('listing the keys', () => {
    it('lists the keys newest first, with what they are for, their scopes and prefix, and never a secret', async () => {
      const first = await created({ label: 'First' });
      const second = await created({ productId: w.productB, label: 'Second', scopes: ['analytics:read', 'tickets:read'] });
      const page = await pageOf(owner);
      const ids = page.items.map((i) => i.id);
      expect(ids.slice(0, 2)).toEqual([second.id, first.id]);
      expect(page.items[0]).toEqual({
        id: second.id,
        productId: w.productB,
        label: 'Second',
        scopes: ['analytics:read', 'tickets:read'],
        prefix: second.key.split('_')[1],
        createdBy: w.root,
        createdAt: w.clock.now().toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      });
      expect(JSON.stringify(page)).not.toMatch(new RegExp(`${secretOf(first.key)}|${secretOf(second.key)}|secretHash|tsk_`));
    });

    it('lists the keys the world created (a backend, a reader, another product) and narrows to a product', async () => {
      expect((await pageOf(owner)).items).toHaveLength(3);
      const ofA = await pageOf(owner, `?productId=${w.productA}`);
      expect(ofA.items).toHaveLength(2);
      expect(new Set(ofA.items.map((i) => i.productId))).toEqual(new Set([w.productA]));
      expect((await pageOf(owner, `?productId=${w.productB}`)).items).toHaveLength(1);
      expect((await pageOf(owner, `?productId=${w.productEmpty}`)).items).toEqual([]);
    });

    it('walks the list a page at a time: every key once, newest first, and the last page promises no more', async () => {
      for (let i = 0; i < 4; i += 1) await created({ label: `Key ${i}` });
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 10; guard += 1) {
        const page = await pageOf(owner, `?limit=3${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
        seen.push(...page.items.map((i) => i.id));
        if (page.nextCursor === null) break;
        expect(page.items).toHaveLength(3);
        cursor = page.nextCursor;
      }
      expect(seen).toHaveLength(7);
      expect(new Set(seen).size).toBe(7);
    });

    it('says when a key was last used, with a minute\'s resolution, and when it was revoked', async () => {
      const { id, key } = await created();
      await opensTicketWith(key).expect(201);
      await vi.waitFor(async () => expect((await storedKey(id))?.['lastUsedAt']).toEqual(w.clock.now())); // the write is fire and forget
      const used = (await pageOf(owner)).items.find((i) => i.id === id) as unknown as { lastUsedAt: string };
      expect(used.lastUsedAt).toBe(w.clock.now().toISOString());
    });

    it.each([
      ['a limit of zero', '?limit=0'],
      ['a limit over 100', '?limit=101'],
      ['a product that is not an id', '?productId=ibuilder'],
      ['a parameter nobody declared', '?scope=tickets:read'],
    ])('refuses %s with a 422, listing nothing', async (_, query) => {
      expect(w.problem(await list(owner, query).expect(422))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    });

    it('answers 422 INVALID_LIST_QUERY for a cursor that is not one the API made, naming no value', async () => {
      const res = await list(owner, '?cursor=bm90IGEgY3Vyc29y').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_LIST_QUERY', detail: 'Invalid list query: cursor' });
    });

    it('refuses every agent that is not a platform admin, a PRODUCT_ADMIN of the product included (403)', async () => {
      for (const who of await outsiders()) expect(w.problem(await list(who).expect(403))).toMatchObject({ code: 'INSUFFICIENT_ROLE', status: 403 });
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await list(await w.customer()).expect(401);
      await list(w.service(w.readOnlyKeyA)).expect(401);
      await w.http.get('/v1/api-keys').expect(401);
    });
  });

  describe('revoking a key', () => {
    it('revokes it: 204 with nothing in the body, the list says when, and the key stops authenticating at once (the generic 401)', async () => {
      const { id, key } = await created();
      await opensTicketWith(key).expect(201);
      w.clock.advance({ minutes: 5 });
      const res = await revoke(owner, id).expect(204);
      expect([res.text, res.headers['content-type']]).toEqual(['', undefined]);
      expect((await pageOf(owner)).items.find((i) => i.id === id)).toMatchObject({ revokedAt: w.clock.now().toISOString() });
      const refused = await opensTicketWith(key).expect(401);
      expect(w.problem(refused)).toMatchObject({ code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    });

    it('audits the revocation once, with the acting admin, and is idempotent: a second call writes nothing', async () => {
      const { id } = await created();
      await revoke(owner, id).expect(204);
      await w.dispatcher.drain();
      const events = await w.count('outbox');
      await revoke(owner, id).expect(204);
      expect(await w.count('outbox')).toBe(events);
      expect((await w.audit.listByAggregate('ApiKey', id)).filter((e) => e.eventType === 'identity.api-key-revoked').map((e) => [e.facts, e.actor])).toEqual([
        [{ apiKeyId: id, productId: w.productA }, { type: 'AGENT', id: w.root }],
      ]);
    });

    it('finds the key by any spelling of its id', async () => {
      await storeApiKey(w.app, LETTERED_KEY, w.productA, w.root); // an id with letters: its upper case is another text for the same id
      await revoke(owner, LETTERED_KEY.toUpperCase()).expect(204);
      expect((await pageOf(owner)).items.find((i) => i.id === LETTERED_KEY)).toMatchObject({ revokedAt: w.clock.now().toISOString() });
    });

    it.each([['a key that does not exist', '00000000-0000-7000-8000-0000000000ee'], ['text that is not an id', 'ada%40example.test']])('answers 404 API_KEY_NOT_FOUND for %s, without repeating it', async (_, id) => {
      const res = await revoke(owner, id).expect(404);
      expect(w.problem(res)).toMatchObject({ code: 'API_KEY_NOT_FOUND', status: 404 });
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('refuses every agent that is not a platform admin (403) before it is known whether the key exists, and leaves the key working', async () => {
      const { id, key } = await created();
      for (const who of await outsiders()) {
        expect(w.problem(await revoke(who, id).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect((await revoke(who, '00000000-0000-7000-8000-0000000000ee').expect(403)).status).toBe(403);
      }
      await opensTicketWith(key).expect(201);
    });

    it('is the agents\' alone: a customer token, an API key (not even the one being revoked) and no credentials are refused at the door (401)', async () => {
      const { id, key } = await created();
      await revoke(await w.customer(), id).expect(401);
      await revoke(w.service(key), id).expect(401);
      await w.http.post(`/v1/api-keys/${id}/revocation`).expect(401);
      await opensTicketWith(key).expect(201);
    });
  });
});
