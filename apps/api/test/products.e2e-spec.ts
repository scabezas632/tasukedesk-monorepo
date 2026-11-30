import { productCreatedSchema, productListSchema, productSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_PRODUCT, storeProduct } from './support/lettered-ids.js';
import { captureLogs } from './support/log-capture.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const JWKS_SECRET = 'jwks-canary-123';

/**
 * The products through the real app (ADR-0017, ADR-0018, ADR-0023): who creates them, who reads them and who says how they verify their customers. The guard only
 * authenticates; the use case authorizes (golden rule 9). What the answer says of the key set is its host, never its URL (its query string may hold a secret).
 */
describe('products through the app: /v1/products', () => {
  const world = configurationWorld();
  const { w } = world;
  const owner = (): Headers => world.owner;
  const logs = captureLogs();

  beforeEach(() => {
    logs.start();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const create = (who: Headers, body: unknown) => w.as(w.http.post('/v1/products'), who).send(body as object);
  const list = (who: Headers, query = '') => w.as(w.http.get(`/v1/products${query}`), who);
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}`), who);
  const configure = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/customer-identity`), who).send(body as object);
  const body = (overrides: Record<string, unknown> = {}) => ({ name: 'Billing', prefix: 'BIL', timeZone: 'America/Bogota', ...overrides });
  const storedProduct = (id: string) => w.connection.collection('products').findOne({ _id: toBinary(id) });
  const customerIdentity = { issuer: 'https://login.billing.example', jwksUri: `https://keys.billing.example/.well-known/jwks.json?token=${JWKS_SECRET}`, algorithms: ['ES256'] };

  describe('creating a product (platform admins only)', () => {
    it('creates it: 201 with its id, born with its eight statuses and its first workflow, and readable at once', async () => {
      const res = await create(owner(), body()).expect(201);
      expect(productCreatedSchema.parse(res.body)).toEqual(res.body);
      const { id } = res.body as { id: string };
      expect(await storedProduct(id)).toMatchObject({ name: 'Billing', prefix: 'BIL', active: true, customerIdentity: null });
      expect(await w.count('status_catalogs', { _id: toBinary(id) })).toBe(1);
      expect(await w.count('workflows', { productId: toBinary(id) })).toBe(1);
      expect((await read(owner(), id).expect(200)).body).toEqual({ id, name: 'Billing', prefix: 'BIL', active: true, customerIdentity: null });
    });

    // ADR-0030 section 4: an organization of one person can run what it creates.
    it('makes the creator PRODUCT_ADMIN and a member of the seeded «Mesa de ayuda», both audited as the acting admin', async () => {
      const { id } = (await create(owner(), body()).expect(201)).body as { id: string };
      const me = (await w.as(w.http.get(`/v1/agents/${w.root}`), owner()).expect(200)).body as { memberships: unknown[]; platformAdmin: boolean };
      expect(me).toMatchObject({ platformAdmin: true, memberships: [{ productId: id, role: 'PRODUCT_ADMIN' }] });
      const teams = (await w.as(w.http.get(`/v1/products/${id}/teams`), owner()).expect(200)).body as { items: unknown[] };
      expect(teams.items).toEqual([expect.objectContaining({ productId: id, name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [w.root] })]);
      await w.dispatcher.drain();
      const granted = (await w.audit.listByAggregate('Agent', w.root)).filter((e) => e.eventType === 'identity.product-role-granted');
      expect(granted.map((e) => [e.facts, e.actor])).toEqual([[{ agentId: w.root, productId: id, role: 'PRODUCT_ADMIN' }, { type: 'AGENT', id: w.root }]]);
    });

    it('seeds the help desk without the creator when the request says ownerMembership: false', async () => {
      const { id } = (await create(owner(), body({ ownerMembership: false })).expect(201)).body as { id: string };
      expect(await w.connection.collection('teams').findOne({ productId: toBinary(id) })).toMatchObject({ name: 'Mesa de ayuda', level: 1, members: [] });
      const me = (await w.as(w.http.get(`/v1/agents/${w.root}`), owner()).expect(200)).body as { memberships: Array<{ productId: string }> };
      expect(me.memberships.filter((m) => m.productId === id)).toEqual([]);
      expect(w.problem(await w.as(w.http.get(`/v1/products/${id}/teams`), owner()).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    });

    it('answers 422 for an ownerMembership that is not a boolean, writing nothing', async () => {
      const products = await w.count('products');
      expect(w.problem(await create(owner(), body({ ownerMembership: 'no' })).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(await w.count('products')).toBe(products);
    });

    it('trims the name as the domain keeps it', async () => {
      const { id } = (await create(owner(), body({ name: '  Billing  ' })).expect(201)).body as { id: string };
      expect(await storedProduct(id)).toMatchObject({ name: 'Billing' });
    });

    it('audits the creation with the ids and the prefix and the acting admin, never the name', async () => {
      const { id } = (await create(owner(), body({ name: 'Secret product name' })).expect(201)).body as { id: string };
      await w.dispatcher.drain();
      const entries = await w.audit.listByAggregate('Product', id);
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([['products.product-created', { productId: id, prefix: 'BIL' }, { type: 'AGENT', id: w.root }]]);
      logs.expectLive();
      expect(JSON.stringify([entries, logs.lines])).not.toContain('Secret product name');
    });

    it('answers 409 PRODUCT_PREFIX_TAKEN for a prefix another product has, writing nothing', async () => {
      const products = await w.count('products');
      expect(w.problem(await create(owner(), body({ prefix: 'AAA' })).expect(409))).toMatchObject({ code: 'PRODUCT_PREFIX_TAKEN', status: 409 });
      expect(await w.count('products')).toBe(products);
    });

    it('answers 422 INVALID_PRODUCT_DATA for the reserved prefix, naming the field', async () => {
      expect(w.problem(await create(owner(), body({ prefix: 'TRI' })).expect(422))).toMatchObject({ code: 'INVALID_PRODUCT_DATA', detail: 'Invalid product data: prefix', field: 'prefix' });
    });

    // ADR-0058 §8: the product is born with its SLA on, the default hours and targets, in the zone the request names.
    it('seeds the SLA on in the zone of the request, readable at once', async () => {
      const { id } = (await create(owner(), body()).expect(201)).body as { id: string };
      expect((await w.as(w.http.get(`/v1/products/${id}/sla`), owner()).expect(200)).body).toMatchObject({ enabled: true, pauseOnHold: false, calendar: { timeZone: 'America/Bogota', holidays: [] } });
    });

    it.each([['an unknown zone', 'Mars/Olympus_Mons'], ['a fixed offset, which is not an IANA zone', '+03:00']])('answers 422 INVALID_PRODUCT_DATA for %s, naming the field only and writing nothing', async (_, timeZone) => {
      const products = await w.count('products');
      const res = await create(owner(), body({ timeZone })).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_PRODUCT_DATA', detail: 'Invalid product data: timeZone', field: 'timeZone' });
      expect(JSON.stringify(res.body)).not.toContain(timeZone);
      expect(await w.count('products')).toBe(products);
    });

    it.each([
      ['no name', { name: undefined }],
      ['no time zone', { timeZone: undefined }],
      ['an empty time zone', { timeZone: '' }],
      ['a blank name', { name: '   ' }],
      ['a prefix in lower case', { prefix: 'bil' }],
      ['a prefix of one letter', { prefix: 'B' }],
      ['an id of one\'s choosing', { id: UNKNOWN }],
      ['an active flag', { active: false }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), writing nothing', async (_, overrides) => {
      const products = await w.count('products');
      expect(w.problem(await create(owner(), body(overrides)).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await w.count('products')).toBe(products);
    });

    it('refuses every agent that is not a platform admin, a PRODUCT_ADMIN included (403 PRODUCT_ADMINISTRATION_NOT_ALLOWED), writing nothing', async () => {
      const products = await w.count('products');
      for (const who of [w.agent(w.ada), w.agent(w.sam), await world.productAdminOf(w.productA)]) {
        expect(w.problem(await create(who, body({ prefix: 'NEW' })).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED', status: 403 });
      }
      expect(await w.count('products')).toBe(products);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await create(await w.customer(), body()).expect(401);
      await create(w.service(w.serviceKeyA), body()).expect(401);
      await w.http.post('/v1/products').send(body()).expect(401);
    });
  });

  describe('listing and reading', () => {
    it('lists every product to a platform admin, newest first, as the schema says', async () => {
      const res = await list(owner()).expect(200);
      expect(productListSchema.parse(res.body)).toEqual(res.body);
      const page = res.body as { items: Array<{ id: string; prefix: string }>; nextCursor: string | null };
      expect(page.items.map((p) => p.prefix)).toEqual(['CCC', 'BBB', 'AAA']);
      expect(page.nextCursor).toBeNull();
    });

    it('lists only the products where an agent holds a role, whatever the role (ADR-0038)', async () => {
      const adminOfA = await world.productAdminOf(w.productA);
      const idsOf = async (who: Headers): Promise<string[]> => ((await list(who).expect(200)).body as { items: Array<{ id: string }> }).items.map((p) => p.id);
      expect(await idsOf(adminOfA)).toEqual([w.productA]);
      expect(await idsOf(w.agent(w.ada))).toEqual([w.productA]);
      expect(await idsOf(w.agent(w.sam))).toEqual([w.productA]);
      expect(await idsOf(w.agent(w.bob))).toEqual([w.productB]);
    });

    it('pages by cursor: each product once, in order, and no cursor after the last page', async () => {
      const first = (await list(owner(), '?limit=2').expect(200)).body as { items: Array<{ prefix: string }>; nextCursor: string };
      expect(first.items.map((p) => p.prefix)).toEqual(['CCC', 'BBB']);
      const second = (await list(owner(), `?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`).expect(200)).body as { items: Array<{ prefix: string }>; nextCursor: string | null };
      expect(second.items.map((p) => p.prefix)).toEqual(['AAA']);
      expect(second.nextCursor).toBeNull();
    });

    it.each([
      ['a limit of zero', '?limit=0'],
      ['a limit over 100', '?limit=101'],
      ['a parameter nobody declared', '?productId=x'],
    ])('refuses %s with a 422 VALIDATION_FAILED', async (_, query) => {
      expect(w.problem(await list(owner(), query).expect(422))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    });

    it('refuses a cursor the API did not make with a 422 INVALID_LIST_QUERY, without repeating it', async () => {
      const res = await list(owner(), '?cursor=not-a-cursor').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_LIST_QUERY', detail: 'Invalid list query: cursor' });
      expect(JSON.stringify(res.body)).not.toContain('not-a-cursor');
    });

    it('reads a product, to a platform admin without a membership and to the PRODUCT_ADMIN of it, telling the host of the keys and never their URL', async () => {
      const expected = { id: w.productA, name: 'Product AAA', prefix: 'AAA', active: true, customerIdentity: { issuer: 'https://auth.acme.example.com', keySource: 'JWKS', jwksHost: 'keys.acme.example.com', publicKeyIds: [], algorithms: ['RS256', 'ES256', 'EdDSA'], allowedOrigins: [] } };
      const res = await read(owner(), w.productA).expect(200);
      expect(productSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual(expected);
      expect((await read(await world.productAdminOf(w.productA), w.productA).expect(200)).body).toEqual(expected);
      expect(JSON.stringify(res.body)).not.toMatch(/jwks\.json|https:\/\/keys/);
    });

    it('finds the product by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR'); // an id with letters: its upper case is another text for the same id
      expect((await read(owner(), LETTERED_PRODUCT.toUpperCase()).expect(200)).body).toMatchObject({ id: LETTERED_PRODUCT, prefix: 'LTR' });
    });

    it('answers 404 PRODUCT_NOT_FOUND to a platform admin for a product that does not exist or is not an id, without repeating it', async () => {
      expect(w.problem(await read(owner(), UNKNOWN).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND', status: 404 });
      const res = await read(owner(), encodeURIComponent('ada@example.test')).expect(404);
      expect(w.problem(res).code).toBe('PRODUCT_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('reads a product to its AGENT and its SUPERVISOR without how it verifies its customers, which stays the administrators\' (ADR-0038)', async () => {
      for (const who of [w.agent(w.ada), w.agent(w.sam)]) {
        const res = await read(who, w.productA).expect(200);
        expect(productSchema.parse(res.body)).toEqual(res.body);
        expect(res.body).toEqual({ id: w.productA, name: 'Product AAA', prefix: 'AAA', active: true, customerIdentity: null });
      }
      const listed = (await list(w.agent(w.ada)).expect(200)).body as { items: Array<{ customerIdentity: unknown }> };
      expect(listed.items.map((p) => p.customerIdentity)).toEqual([null]);
    });

    it('refuses an agent of another product (403) before it is known whether the product exists', async () => {
      for (const who of [w.agent(w.bob), await world.productAdminOf(w.productB)]) {
        expect(w.problem(await read(who, w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await read(who, UNKNOWN).expect(403)).status).toBe(403); // no oracle for the products that exist
      }
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await list(await w.customer()).expect(401);
      await read(await w.customer(), w.productA).expect(401);
      await read(w.service(w.serviceKeyA), w.productA).expect(401);
      await w.http.get('/v1/products').expect(401);
      await w.http.get(`/v1/products/${w.productA}`).expect(401);
    });
  });

  describe('how the product verifies its customers (PRODUCT_ADMIN of the product)', () => {
    it('replaces the configuration: 204, and the product tells the new issuer, the host and the algorithms', async () => {
      const adminOfA = await world.productAdminOf(w.productA);
      const res = await configure(adminOfA, w.productA, customerIdentity).expect(204);
      expect([res.text, res.headers['content-type']]).toEqual(['', undefined]);
      expect((await read(adminOfA, w.productA).expect(200)).body).toMatchObject({
        customerIdentity: { issuer: 'https://login.billing.example', keySource: 'JWKS', jwksHost: 'keys.billing.example', publicKeyIds: [], algorithms: ['ES256'], allowedOrigins: [] },
      });
      expect(await storedProduct(w.productA)).toMatchObject({ customerIdentity: { jwksUri: customerIdentity.jwksUri } }); // the store keeps it: only the read model leaves it out
    });

    // ADR-0044: the origins whose pages may use the widget, configured with the rest and shown to the administrator.
    it('configures the allowed origins of the widget, normalized, and refuses one that is not an exact https origin', async () => {
      const adminOfA = await world.productAdminOf(w.productA);
      await configure(adminOfA, w.productA, { ...customerIdentity, allowedOrigins: ['HTTPS://App.Billing.example', 'http://localhost:3523'] }).expect(204);
      expect((await read(adminOfA, w.productA).expect(200)).body).toMatchObject({ customerIdentity: { allowedOrigins: ['https://app.billing.example', 'http://localhost:3523'] } });
      const res = await configure(adminOfA, w.productA, { ...customerIdentity, allowedOrigins: ['https://*.billing.example'] }).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_CUSTOMER_IDENTITY', detail: 'Invalid customer identity: allowedOrigins' });
      expect(w.problem(await configure(adminOfA, w.productA, { ...customerIdentity, allowedOrigins: Array.from({ length: 21 }, (_, i) => `https://a${i}.example`) }).expect(422)).code).toBe('VALIDATION_FAILED');
    });

    // ADR-0023 "clave pública configurada", built by ADR-0044: the keys instead of a key set URL, never both.
    describe('with configured public keys instead of a key set URL', () => {
      const key = { kid: 'ed-2026-10', kty: 'OKP', crv: 'Ed25519', x: Buffer.alloc(32, 6).toString('base64url') };
      const keyed = { issuer: customerIdentity.issuer, publicKeys: [{ ...key, alg: 'EdDSA', use: 'sig' }, { ...key, kid: 'ed-2026-11' }] };

      it('configures them: 204, the product tells the ids of the keys and no host, and the store keeps their public members only', async () => {
        const adminOfA = await world.productAdminOf(w.productA);
        await configure(adminOfA, w.productA, keyed).expect(204);
        expect((await read(adminOfA, w.productA).expect(200)).body).toMatchObject({
          customerIdentity: { issuer: customerIdentity.issuer, keySource: 'PUBLIC_KEYS', jwksHost: '', publicKeyIds: ['ed-2026-10', 'ed-2026-11'] },
        });
        expect(JSON.stringify((await read(adminOfA, w.productA)).body)).not.toContain(key.x);
        expect(await storedProduct(w.productA)).toMatchObject({ customerIdentity: { jwksUri: null, publicKeys: [key, { ...key, kid: 'ed-2026-11' }] } });
      });

      it.each([
        ['a key set URL and keys at once', { ...keyed, jwksUri: customerIdentity.jwksUri }, 'keySource'],
        ['no key source at all', { issuer: customerIdentity.issuer }, 'keySource'],
        ['a private key pasted by mistake', { issuer: customerIdentity.issuer, publicKeys: [{ ...key, d: Buffer.alloc(32, 8).toString('base64url') }] }, 'publicKeys'],
      ])('answers 422 INVALID_CUSTOMER_IDENTITY for %s, naming the field and never a key', async (_, sent, field) => {
        const res = await configure(await world.productAdminOf(w.productA), w.productA, sent).expect(422);
        expect(w.problem(res)).toMatchObject({ code: 'INVALID_CUSTOMER_IDENTITY', detail: `Invalid customer identity: ${field}` });
        expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${key.x}|${Buffer.alloc(32, 8).toString('base64url')}`));
      });
    });

    it('takes every allowed algorithm when none is given, and writes nothing for a configuration it already has', async () => {
      const adminOfA = await world.productAdminOf(w.productA);
      await configure(adminOfA, w.productA, { issuer: customerIdentity.issuer, jwksUri: customerIdentity.jwksUri }).expect(204);
      expect((await read(adminOfA, w.productA).expect(200)).body).toMatchObject({ customerIdentity: { algorithms: ['RS256', 'ES256', 'EdDSA'] } });
      await w.dispatcher.drain();
      const events = await w.count('outbox');
      await configure(adminOfA, w.productA, { issuer: customerIdentity.issuer, jwksUri: customerIdentity.jwksUri }).expect(204);
      expect(await w.count('outbox')).toBe(events);
    });

    it('audits that it changed, with the product and the acting admin, and never the issuer or the URL, in the audit trail or the log', async () => {
      const adminOfA = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      await configure(adminOfA.headers, w.productA, customerIdentity).expect(204);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.customer-identity-configured' && e.actor.id === adminOfA.id);
      expect(entries.map((e) => [e.facts, e.actor])).toEqual([[{ productId: w.productA }, { type: 'AGENT', id: adminOfA.id }]]);
      logs.expectLive();
      expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toMatch(new RegExp(`login\\.billing|${JWKS_SECRET}`));
    });

    it.each([
      ['a URL that is not https', { jwksUri: 'http://keys.billing.example/jwks.json' }, 'jwksUri'],
      ['a URL that points inside', { jwksUri: `https://127.0.0.1/jwks.json?token=${JWKS_SECRET}` }, 'jwksUri'],
      ['the issuer reserved for the agents of Tasuke', { issuer: 'tasuke' }, 'issuer'],
    ])('answers 422 INVALID_CUSTOMER_IDENTITY for %s, naming the field and never the value, storing nothing', async (_, change, field) => {
      const before = await storedProduct(w.productA);
      const res = await configure(await world.productAdminOf(w.productA), w.productA, { ...customerIdentity, ...change }).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_CUSTOMER_IDENTITY', detail: `Invalid customer identity: ${field}` });
      logs.expectLive();
      expect(JSON.stringify([res.body, logs.lines])).not.toMatch(new RegExp(`${JWKS_SECRET}|127\\.0\\.0\\.1`));
      expect(await storedProduct(w.productA)).toEqual(before);
    });

    it('answers 409 CUSTOMER_ISSUER_TAKEN for an issuer another product uses, without repeating it', async () => {
      const res = await configure(await world.productAdminOf(w.productA), w.productA, { ...customerIdentity, issuer: w.ISSUER_B }).expect(409);
      expect(w.problem(res)).toMatchObject({ code: 'CUSTOMER_ISSUER_TAKEN', status: 409 });
      expect(JSON.stringify(res.body)).not.toContain(w.ISSUER_B);
    });

    it.each([
      ['no issuer', { issuer: undefined }],
      ['an algorithm that is not asymmetric', { algorithms: ['HS256'] }],
      ['a static key of one\'s choosing', { publicKey: 'MIIB' }],
    ])('refuses %s as a body (422 VALIDATION_FAILED)', async (_, overrides) => {
      expect(w.problem(await configure(await world.productAdminOf(w.productA), w.productA, { ...customerIdentity, ...overrides }).expect(422)).code).toBe('VALIDATION_FAILED');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, before it is known whether the product exists', async () => {
      const before = await storedProduct(w.productA);
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await configure(who, w.productA, customerIdentity).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await configure(who, UNKNOWN, customerIdentity).expect(403)).status).toBe(403);
      }
      expect(await storedProduct(w.productA)).toEqual(before);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await configure(await w.customer(), w.productA, customerIdentity).expect(401);
      await configure(w.service(w.serviceKeyA), w.productA, customerIdentity).expect(401);
      await w.http.put(`/v1/products/${w.productA}/customer-identity`).send(customerIdentity).expect(401);
    });
  });

  describe('renaming a product (the tenant admin or the PRODUCT_ADMIN of the product)', () => {
    const rename = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/name`), who).send(body as object);
    const SECRET_NAME = 'Secret renamed product';

    it('lets the tenant admin rename it: 204, only the name changes and the prefix stays (ADR-0018); audited with the id only', async () => {
      const res = await rename(owner(), w.productA, { name: `  ${SECRET_NAME}  ` }).expect(204);
      expect([res.text, res.headers['content-type']]).toEqual(['', undefined]);
      expect(await storedProduct(w.productA)).toMatchObject({ name: SECRET_NAME, prefix: 'AAA' });
      expect((await read(owner(), w.productA).expect(200)).body).toMatchObject({ name: SECRET_NAME, prefix: 'AAA' });
      await w.dispatcher.drain();
      expect((await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.product-renamed').map((e) => [e.facts, e.actor])).toEqual([[{ productId: w.productA }, { type: 'AGENT', id: w.root }]]);
      logs.expectLive();
      expect(JSON.stringify([logs.lines, await w.connection.collection('outbox').find().toArray(), await w.connection.collection('audit_entries').find().toArray()])).not.toContain(SECRET_NAME);
    });

    it('lets the PRODUCT_ADMIN of the product rename it, by any spelling of its id; the same name again writes nothing', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR');
      const admin = await world.productAdminOf(LETTERED_PRODUCT);
      await rename(admin, LETTERED_PRODUCT.toUpperCase(), { name: 'Lettered Cloud' }).expect(204);
      expect(await storedProduct(LETTERED_PRODUCT)).toMatchObject({ name: 'Lettered Cloud', prefix: 'LTR' });
      const outbox = await w.count('outbox');
      await rename(admin, LETTERED_PRODUCT, { name: ' Lettered Cloud ' }).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
    });

    it.each([
      ['no name', {}],
      ['a blank name', { name: '   ' }],
      ['a name of 101 characters', { name: 'x'.repeat(101) }],
      ['a prefix, which never changes', { name: 'Billing', prefix: 'NEW' }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), changing nothing', async (_, bad) => {
      const before = await storedProduct(w.productA);
      expect(w.problem(await rename(owner(), w.productA, bad).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await storedProduct(w.productA)).toEqual(before);
    });

    it('answers 404 PRODUCT_NOT_FOUND for a product that does not exist or is not an id, without repeating it', async () => {
      expect(w.problem(await rename(owner(), UNKNOWN, { name: 'X' }).expect(404)).code).toBe('PRODUCT_NOT_FOUND');
      const res = await rename(owner(), encodeURIComponent('ada@example.test'), { name: 'X' }).expect(404);
      expect(w.problem(res).code).toBe('PRODUCT_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('refuses everybody else (403) before it is known whether the product exists: its AGENT and SUPERVISOR, an agent and the PRODUCT_ADMIN of another product', async () => {
      const before = await storedProduct(w.productA);
      const outsiders = [w.agent(w.ada), w.agent(w.sam), w.agent(w.bob), await world.productAdminOf(w.productB), await world.agentWithoutRole()];
      for (const who of outsiders) {
        expect(w.problem(await rename(who, w.productA, { name: 'Hijacked' }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await rename(who, UNKNOWN, { name: 'Hijacked' }).expect(403)).status).toBe(403);
      }
      expect(await storedProduct(w.productA)).toEqual(before);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await rename(await w.customer(), w.productA, { name: 'X' }).expect(401);
      await rename(w.service(w.serviceKeyA), w.productA, { name: 'X' }).expect(401);
      await w.http.put(`/v1/products/${w.productA}/name`).send({ name: 'X' }).expect(401);
    });
  });
});
