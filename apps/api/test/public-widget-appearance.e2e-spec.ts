import { generateKeyPairSync } from 'node:crypto';
import { problemDetailsSchema, publicWidgetAppearanceSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConfigureOrganizationWidgetAppearance } from '../src/installation/application/organization-widget-appearance.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { ConfigureCustomerIdentity } from '../src/products/application/configure-customer-identity.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { ConfigureProductGroupCustomerIdentity, CreateProductGroup } from '../src/products/application/product-group-administration.js';
import { ConfigureProductGroupWidgetAppearance } from '../src/products/application/product-group-widget-appearance.js';
import { RenameProduct } from '../src/products/application/rename-product.js';
import { ConfigureProductWidgetAppearance } from '../src/products/application/product-widget-appearance.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { TenantId } from '../src/shared/kernel/tenant-id.js';
import { DEFAULT_WIDGET_APPEARANCE } from '../src/shared/kernel/widget-appearance.js';
import { Tenant } from '../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../src/tenancy/tenancy.tokens.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const PATH = '/v1/widget/appearance';
const PAGE = 'https://app.acme.example.com';
const OTHER_PAGE = 'https://evil.example.org';
const UNKNOWN_KEY = '019a0000-0000-7000-8000-0000000000ee';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const productAdminOf = (productId: string, tenantId: TenantId = TEST_TENANT_ID): ActorRef => ({ ...root, tenantId, tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }] });

/** The answer every refusal of the key gets: one 404, the same detail, nothing of the key repeated but the path. */
const expectUnknownProduct = (res: request.Response): void => {
  expect(res.status).toBe(404);
  expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
  expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 404, code: 'PRODUCT_NOT_FOUND', detail: 'The product does not exist', instance: PATH });
};

/** ADR-0107 §18, §22, ADR-0044 through the real app: the widget reads its resolved appearance by its product-key, across origins, revalidated by ETag. */
describe('the public widget appearance: GET /v1/widget/appearance', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let productId: string;
  let issuers = 0; // one issuer belongs to one product, and the global directory keeps it: each test's product has its own

  beforeAll(async () => {
    app = await createTestApp({ agentAuth });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const connection = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const read = (headers: Record<string, string> = { 'product-key': productId }) => http.get(PATH).set(headers);

  beforeEach(async () => {
    await Promise.all(['agents', 'products', 'product_groups', 'widget_appearance_settings', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    ({ productId } = expectOk(await app.get(CreateProduct).execute({ actor: root, name: 'Billing', prefix: 'BIL', ownerMembership: false, timeZone: 'America/Santiago' })));
    const configured = await app.get(ConfigureCustomerIdentity).execute({ actor: productAdminOf(productId), productId, issuer: `https://auth-${(issuers += 1)}.acme.example.com`, jwksUri: 'https://keys.acme.example.com/jwks.json', allowedOrigins: [PAGE] });
    if (configured.isErr()) throw new Error(configured.unwrapErr().code);
  });

  describe('the answer', () => {
    it('is the Tasuke defaults while nobody configured anything, with logos as null URLs and the product\'s name', async () => {
      const res = await read().expect(200);
      expect(res.body).toEqual({ ...DEFAULT_WIDGET_APPEARANCE, logo: { light: null, dark: null }, productName: 'Billing' });
    });

    it('is resolved product over organization over the defaults, with no id, author or logo reference in it', async () => {
      expectOk(await app.get(ConfigureOrganizationWidgetAppearance).execute({ actor: root, options: { radius: 16, variant: 'chat', colors: { light: { accent: '#0f766e' } }, logo: { light: 'org-logo-1' } } }));
      expectOk(await app.get(ConfigureProductWidgetAppearance).execute({ actor: productAdminOf(productId), productId, options: { radius: 4, tasu: false } }));
      const res = await read().expect(200);
      const body = publicWidgetAppearanceSchema.parse(res.body);
      expect(res.body).toEqual(body); // nothing beyond the public schema
      expect([body.radius, body.variant, body.tasu, body.font, body.colors.light.accent, body.colors.light.headerBackground]).toEqual([4, 'chat', false, 'brand', '#0f766e', '#0f766e']);
      expect(body.logo).toEqual({ light: null, dark: null }); // a logo in the options body is ignored: logos are uploaded (public-widget-logo.e2e-spec.ts)
      expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${productId}|${root.agentId}|org-logo-1`));
    });

    it('is cacheable only with revalidation: a strong ETag, no-cache, and varying by Origin', async () => {
      const res = await read().expect(200);
      expect(res.headers['etag']).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.headers['vary']).toMatch(/Origin/);
    });

    it('needs no token: a customer\'s bearer is not read and an unknown one changes nothing', async () => {
      await read({ 'product-key': productId, Authorization: 'Bearer not-a-token' }).expect(200);
    });
  });

  describe('revalidation by ETag', () => {
    it('answers 304 without a body to the ETag the widget holds, also marked weak', async () => {
      const etag = String((await read().expect(200)).headers['etag']);
      for (const ifNoneMatch of [etag, `W/${etag}`, `"older", ${etag}`]) {
        const res = await read({ 'product-key': productId, 'If-None-Match': ifNoneMatch }).expect(304);
        expect(res.text ?? '').toBe('');
        expect(res.headers['etag']).toBe(etag);
      }
    });

    it('changes the ETag after an administrator saves the organization or the product, and answers the new body to the old one', async () => {
      const first = String((await read().expect(200)).headers['etag']);
      const { agentId } = expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName: 'Installer' }));
      await connection().collection('agents').updateOne({ _id: toBinary(agentId) }, { $set: { tenantAdmin: true } });
      const admin = { Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
      await http.put('/v1/installation/widget-appearance').set(admin).send({ radius: 12 }).expect(200);

      const afterOrganization = await read({ 'product-key': productId, 'If-None-Match': first }).expect(200);
      expect(afterOrganization.body.radius).toBe(12);
      const second = String(afterOrganization.headers['etag']);
      expect(second).not.toBe(first);

      expectOk(await app.get(ConfigureProductWidgetAppearance).execute({ actor: productAdminOf(productId), productId, options: { radius: 2 } }));
      const third = String((await read({ 'product-key': productId, 'If-None-Match': second }).expect(200)).headers['etag']);
      expect(third).not.toBe(second);
      // A save that changes nothing resolved keeps the tag: the widget keeps its 304.
      expectOk(await app.get(ConfigureProductWidgetAppearance).execute({ actor: productAdminOf(productId), productId, options: { radius: 2 } }));
      await read({ 'product-key': productId, 'If-None-Match': third }).expect(304);
    });

    it('changes the ETag after the product is renamed, and answers the new name to the old tag (ADR-0107 §21)', async () => {
      const first = String((await read().expect(200)).headers['etag']);
      expectOk(await app.get(RenameProduct).execute({ actor: root, productId, name: 'Cobranza' }));
      const renamed = await read({ 'product-key': productId, 'If-None-Match': first }).expect(200);
      expect(renamed.body.productName).toBe('Cobranza');
      expect(String(renamed.headers['etag'])).not.toBe(first);
    });
  });

  describe('across origins (ADR-0044)', () => {
    it('lets the browser ask from an allowed origin, with If-None-Match', async () => {
      const res = await http.options(PATH).set('Origin', PAGE).set('Access-Control-Request-Method', 'GET').set('Access-Control-Request-Headers', 'product-key,if-none-match').expect(204);
      expect(res.headers['access-control-allow-origin']).toBe(PAGE);
      expect(res.headers['access-control-allow-headers']).toContain('if-none-match');
    });

    it('serves a page of the product, exposing the ETag to it', async () => {
      const res = await read({ 'product-key': productId, Origin: PAGE }).expect(200);
      expect(res.headers['access-control-allow-origin']).toBe(PAGE);
      expect(res.headers['access-control-expose-headers']).toBe('ETag');
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });

    it('refuses a page of another origin with 403 ORIGIN_NOT_ALLOWED, showing nothing of the appearance', async () => {
      const res = await read({ 'product-key': productId, Origin: OTHER_PAGE }).expect(403);
      expect(problemDetailsSchema.parse(res.body).code).toBe('ORIGIN_NOT_ALLOWED');
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('radius');
    });
  });

  describe('the group-key (ADR-0116 §5)', () => {
    let groupId: string;
    beforeEach(async () => {
      ({ groupId } = expectOk(await app.get(CreateProductGroup).execute({ actor: root, name: 'Acme suite' })));
      const configured = await app.get(ConfigureProductGroupCustomerIdentity).execute({ actor: root, groupId, issuer: `https://auth-${(issuers += 1)}.acme.example.com`, jwksUri: 'https://keys.acme.example.com/jwks.json', allowedOrigins: [PAGE] });
      if (configured.isErr()) throw new Error(configured.unwrapErr().code);
    });

    it('answers the group over the organization over the defaults, named by the group, to a page of the group', async () => {
      expectOk(await app.get(ConfigureOrganizationWidgetAppearance).execute({ actor: root, options: { radius: 16, variant: 'chat' } }));
      expectOk(await app.get(ConfigureProductGroupWidgetAppearance).execute({ actor: root, groupId, options: { radius: 4 } }));
      const res = await read({ 'group-key': groupId.toUpperCase(), Origin: PAGE }).expect(200);
      const body = publicWidgetAppearanceSchema.parse(res.body);
      expect([body.radius, body.variant, body.productName]).toEqual([4, 'chat', 'Acme suite']);
      expect(res.headers['access-control-allow-origin']).toBe(PAGE);
      expect(res.headers['etag']).toMatch(/^"/);
    });

    it('answers the 404 of an unknown key for a group-key that names no group, and for a request with both keys', async () => {
      expectUnknownProduct(await read({ 'group-key': UNKNOWN_KEY }));
      expectUnknownProduct(await read({ 'group-key': 'not-an-id' }));
      expectUnknownProduct(await read({ 'group-key': groupId, 'product-key': productId }));
    });
  });

  describe('the product-key', () => {
    it('is required: without it the answer is the 404 of an unknown product', async () => {
      expectUnknownProduct(await read({}));
    });

    it.each([
      ['a key that names no product', UNKNOWN_KEY],
      ['a key that is not an id', 'not-a-product-key'],
    ])('answers %s with the same 404, without repeating it', async (_, key) => {
      const res = await read({ 'product-key': key });
      expectUnknownProduct(res);
      expect(JSON.stringify(res.body)).not.toContain(key);
    });

    it('answers the same 404 for a product that was deactivated', async () => {
      await connection().collection('products').updateOne({ _id: toBinary(productId) }, { $set: { active: false } });
      expectUnknownProduct(await read());
    });

    it('accepts any letter case of the key', async () => {
      await read({ 'product-key': productId.toUpperCase() }).expect(200);
    });
  });
});

/** ADR-0107 §18, ADR-0030 §3: in the hosted version the key alone names the organization, whose own level is resolved; an unknown key names none. */
describe('the public widget appearance in the hosted version', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('resolves the product over its own organization, found by the product-key', async () => {
    const http = request(app.app.getHttpServer());
    const tenantId = TenantId('00000000-0000-7000-a000-0000000000e8');
    expectOk(await app.get<TenantRepository>(TENANT_REPOSITORY).save(expectOk(Tenant.create({ id: tenantId, slug: 'acme-public', name: 'Acme' }, app.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)))));
    const actor: ActorRef = { ...root, tenantId };
    const productId = await app.get<TenantContext>(TENANT_CONTEXT).run(tenantId, async () => {
      const created = expectOk(await app.get(CreateProduct).execute({ actor, name: 'Hosted', prefix: 'HOS', ownerMembership: false, timeZone: 'America/Santiago' }));
      expectOk(await app.get(ConfigureOrganizationWidgetAppearance).execute({ actor, options: { variant: 'chat', radius: 20 } }));
      expectOk(await app.get(ConfigureProductWidgetAppearance).execute({ actor: productAdminOf(created.productId, tenantId), productId: created.productId, options: { radius: 6 } }));
      return created.productId;
    });

    const body = publicWidgetAppearanceSchema.parse((await http.get(PATH).set('product-key', productId).expect(200)).body);
    expect([body.variant, body.radius]).toEqual(['chat', 6]);
    expectUnknownProduct(await http.get(PATH).set('product-key', UNKNOWN_KEY));
  });
});
