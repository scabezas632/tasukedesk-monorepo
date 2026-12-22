import { generateKeyPairSync } from 'node:crypto';
import { problemDetailsSchema, publicWidgetAppearanceSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChangeOrganizationWidgetLogo } from '../src/installation/application/organization-widget-appearance-logo.js';
import { ConfigureCustomerIdentity } from '../src/products/application/configure-customer-identity.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { ConfigureProductGroupCustomerIdentity, CreateProductGroup, DeleteProductGroup } from '../src/products/application/product-group-administration.js';
import { ChangeProductGroupWidgetLogo } from '../src/products/application/product-group-widget-logo.js';
import { ChangeProductWidgetLogo } from '../src/products/application/product-widget-logo.js';
import { WIDGET_APPEARANCE_RATE_LIMITER, WIDGET_LOGO_RATE_LIMITER } from '../src/products/products.tokens.js';
import type { RateLimiter } from '../src/shared/application/rate-limiter.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { TenantId } from '../src/shared/kernel/tenant-id.js';
import { Tenant } from '../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../src/tenancy/tenancy.tokens.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const API = 'https://desk.example.com';
const PAGE = 'https://app.acme.example.com';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const productAdminOf = (productId: string, tenantId: TenantId = TEST_TENANT_ID): ActorRef => ({ ...root, tenantId, tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }] });
const pngOf = (seed: number): Promise<Buffer> => sharp({ create: { width: 120, height: 40, channels: 4, background: { r: seed, g: 118, b: 110, alpha: 1 } } }).png().toBuffer();

/** The public path of a logo URL the appearance answers (ADR-0107 §21): the API's public URL, the product and the reference. */
const pathOf = (url: string | null): string => {
  expect(url).not.toBeNull();
  const parsed = new URL(String(url));
  expect(parsed.origin).toBe(API);
  return parsed.pathname;
};

const expectNotServed = (res: request.Response): void => {
  expect(res.status).toBe(404);
  expect(problemDetailsSchema.parse(res.body)).toMatchObject({ code: 'WIDGET_LOGO_NOT_FOUND', detail: 'Widget logo not found' });
};

/** ADR-0107 §21 through the real app: the logos of a widget at their public, content-addressed URL, named by the public appearance. */
describe('the public widget logos: GET /v1/widget/logos/{productId}/{ref}', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let productId: string;
  let issuers = 0;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, apiPublicUrl: API });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const connection = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const uploadProduct = async (seed: number, theme: 'light' | 'dark' = 'light'): Promise<string> =>
    String(expectOk(await app.get<ChangeProductWidgetLogo>(ChangeProductWidgetLogo).execute({ actor: productAdminOf(productId), productId, theme, bytes: await pngOf(seed) })).options.logo?.[theme]);
  const uploadOrganization = async (seed: number): Promise<string> => String(expectOk(await app.get<ChangeOrganizationWidgetLogo>(ChangeOrganizationWidgetLogo).execute({ actor: root, theme: 'light', bytes: await pngOf(seed) })).options.logo?.light);
  const appearance = async (): Promise<request.Response> => http.get('/v1/widget/appearance').set('product-key', productId).expect(200);

  beforeEach(async () => {
    await Promise.all(['products', 'product_groups', 'widget_appearance_settings', 'outbox', 'widget_logos.files', 'widget_logos.chunks'].map((name) => connection().collection(name).deleteMany({})));
    ({ productId } = expectOk(await app.get(CreateProduct).execute({ actor: root, name: 'Billing', prefix: 'BIL', ownerMembership: false, timeZone: 'America/Santiago' })));
    const configured = await app.get(ConfigureCustomerIdentity).execute({ actor: productAdminOf(productId), productId, issuer: `https://auth-logo-${(issuers += 1)}.acme.example.com`, jwksUri: 'https://keys.acme.example.com/jwks.json', allowedOrigins: [PAGE] });
    if (configured.isErr()) throw new Error(configured.unwrapErr().code);
  });

  it('is named by the public appearance with absolute URLs on the API\'s public URL, the dark one falling back to the light', async () => {
    const before = String((await appearance()).headers['etag']);
    const ref = await uploadProduct(10);
    const res = await appearance();
    const body = publicWidgetAppearanceSchema.parse(res.body);
    expect(pathOf(body.logo.light)).toBe(`/v1/widget/logos/${productId}/${ref}`);
    expect(body.logo.dark).toBe(body.logo.light);
    expect(String(res.headers['etag'])).not.toBe(before); // a new logo is a new appearance
  });

  it('serves the bytes to any page, without a key or a token, cacheable forever and never read as anything but an image', async () => {
    await uploadProduct(10);
    const url = publicWidgetAppearanceSchema.parse((await appearance()).body).logo.light;
    const res = await http.get(pathOf(url)).set('Origin', 'https://anywhere.example.org').buffer(true).expect(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['content-disposition']).toBe('inline');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'");
    expect((await sharp(res.body as Buffer).metadata()).format).toBe('webp');
  });

  it('serves the organization logo a product inherits, in either theme, until the product has its own', async () => {
    const inherited = await uploadOrganization(20);
    const body = publicWidgetAppearanceSchema.parse((await appearance()).body);
    expect(pathOf(body.logo.dark)).toBe(`/v1/widget/logos/${productId}/${inherited}`);
    await http.get(pathOf(body.logo.light)).expect(200);
    await uploadProduct(30);
    expectNotServed(await http.get(`/v1/widget/logos/${productId}/${inherited}`)); // overridden: not the product's logo any more
  });

  it('serves the organization logo a product group shows, at the URL its public appearance names with the group id (ADR-0116 §5)', async () => {
    const { groupId } = expectOk(await app.get(CreateProductGroup).execute({ actor: root, name: 'Acme suite' }));
    const configured = await app.get(ConfigureProductGroupCustomerIdentity).execute({ actor: root, groupId, issuer: `https://auth-logo-${(issuers += 1)}.acme.example.com`, jwksUri: 'https://keys.acme.example.com/jwks.json', allowedOrigins: [PAGE] });
    if (configured.isErr()) throw new Error(configured.unwrapErr().code);
    const replaced = await uploadOrganization(40);
    const current = await uploadOrganization(41);
    const body = publicWidgetAppearanceSchema.parse((await http.get('/v1/widget/appearance').set('group-key', groupId).expect(200)).body);
    expect(pathOf(body.logo.light)).toBe(`/v1/widget/logos/${groupId}/${current}`);
    const res = await http.get(pathOf(body.logo.light)).buffer(true).expect(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expectNotServed(await http.get(`/v1/widget/logos/${groupId}/${replaced}`));
  });

  it('serves a product group\'s own logo over the organization\'s, and the organization\'s again once it is removed (ADR-0116 §5)', async () => {
    const { groupId } = expectOk(await app.get(CreateProductGroup).execute({ actor: root, name: 'Acme suite' }));
    const configured = await app.get(ConfigureProductGroupCustomerIdentity).execute({ actor: root, groupId, issuer: `https://auth-logo-${(issuers += 1)}.acme.example.com`, jwksUri: 'https://keys.acme.example.com/jwks.json', allowedOrigins: [PAGE] });
    if (configured.isErr()) throw new Error(configured.unwrapErr().code);
    const inherited = await uploadOrganization(50);
    const own = String(expectOk(await app.get(ChangeProductGroupWidgetLogo).execute({ actor: root, groupId, theme: 'light', bytes: await pngOf(51) })).options.logo?.light);
    const groupAppearance = async () => publicWidgetAppearanceSchema.parse((await http.get('/v1/widget/appearance').set('group-key', groupId).expect(200)).body);
    const body = await groupAppearance();
    expect([pathOf(body.logo.light), pathOf(body.logo.dark)]).toEqual([`/v1/widget/logos/${groupId}/${own}`, `/v1/widget/logos/${groupId}/${own}`]);
    await http.get(pathOf(body.logo.light)).expect(200);
    expectNotServed(await http.get(`/v1/widget/logos/${groupId}/${inherited}`)); // overridden: not the group's logo any more
    expectOk(await app.get(ChangeProductGroupWidgetLogo).execute({ actor: root, groupId, theme: 'light', bytes: null }));
    expect(pathOf((await groupAppearance()).logo.light)).toBe(`/v1/widget/logos/${groupId}/${inherited}`);
    expectNotServed(await http.get(`/v1/widget/logos/${groupId}/${own}`));
  });

  it('deletes a product group\'s own logos with the group, keeping the organization\'s (ADR-0116 §5, ADR-0107 §21)', async () => {
    const { groupId } = expectOk(await app.get(CreateProductGroup).execute({ actor: root, name: 'Acme suite' }));
    const configured = await app.get(ConfigureProductGroupCustomerIdentity).execute({ actor: root, groupId, issuer: `https://auth-logo-${(issuers += 1)}.acme.example.com`, jwksUri: 'https://keys.acme.example.com/jwks.json', allowedOrigins: [PAGE] });
    if (configured.isErr()) throw new Error(configured.unwrapErr().code);
    await uploadOrganization(60);
    const upload = async (theme: 'light' | 'dark', seed: number) =>
      String(expectOk(await app.get(ChangeProductGroupWidgetLogo).execute({ actor: root, groupId, theme, bytes: await pngOf(seed) })).options.logo?.[theme]);
    const [light, dark] = [await upload('light', 61), await upload('dark', 62)];
    await http.get(`/v1/widget/logos/${groupId}/${light}`).expect(200);
    const files = () => connection().collection('widget_logos.files').countDocuments({});
    expect(await files()).toBe(3);
    expectOk(await app.get(DeleteProductGroup).execute({ actor: root, groupId }));
    expectNotServed(await http.get(`/v1/widget/logos/${groupId}/${light}`));
    expectNotServed(await http.get(`/v1/widget/logos/${groupId}/${dark}`));
    expect(await files()).toBe(1); // the organization's logo, which the products still inherit
    expect(await connection().collection('widget_logos.chunks').countDocuments({})).toBe(1);
  });

  it('answers the same 404 for a replaced logo, an unknown reference, another product, an inactive product and a key that is not an id', async () => {
    const replaced = await uploadProduct(10);
    const current = await uploadProduct(11);
    expectNotServed(await http.get(`/v1/widget/logos/${productId}/${replaced}`));
    expectNotServed(await http.get(`/v1/widget/logos/${productId}/${'0'.repeat(32)}-${'0'.repeat(16)}`));
    expectNotServed(await http.get(`/v1/widget/logos/019a0000-0000-7000-8000-0000000000ee/${current}`));
    expectNotServed(await http.get(`/v1/widget/logos/not-a-product/${current}`));
    await http.get(`/v1/widget/logos/${productId.toUpperCase()}/${current}`).expect(200);
    await connection().collection('products').updateOne({ _id: toBinary(productId) }, { $set: { active: false } });
    expectNotServed(await http.get(`/v1/widget/logos/${productId}/${current}`));
  });

  it('answers the same 404 for a reference that cannot be one', async () => {
    await uploadProduct(10);
    for (const ref of ['a.b', '..%2Favatars', 'x'.repeat(200)]) expectNotServed(await http.get(`/v1/widget/logos/${productId}/${ref}`));
  });

  it('answers the same 404, never a validation problem, for a product or a reference longer than any can be', async () => {
    const current = await uploadProduct(10);
    expectNotServed(await http.get(`/v1/widget/logos/${'a'.repeat(101)}/${current}`));
    expectNotServed(await http.get(`/v1/widget/logos/${productId}/${'x'.repeat(201)}`));
  });
});

/** ADR-0030 §3: in the hosted version the product names its organization; another organization's logo is never reachable through it. */
describe('the public widget logos in the hosted version', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, apiPublicUrl: API, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('serves each organization\'s logo through its own products only', async () => {
    const http = request(app.app.getHttpServer());
    const seeded = async (id: string, slug: string, prefix: string): Promise<{ productId: string; ref: string }> => {
      const tenantId = TenantId(id);
      expectOk(await app.get<TenantRepository>(TENANT_REPOSITORY).save(expectOk(Tenant.create({ id: tenantId, slug, name: slug }, app.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)))));
      const actor: ActorRef = { ...root, tenantId };
      return app.get<TenantContext>(TENANT_CONTEXT).run(tenantId, async () => {
        const { productId } = expectOk(await app.get(CreateProduct).execute({ actor, name: slug, prefix, ownerMembership: false, timeZone: 'America/Santiago' }));
        const view = expectOk(await app.get<ChangeOrganizationWidgetLogo>(ChangeOrganizationWidgetLogo).execute({ actor, theme: 'light', bytes: await pngOf(prefix.charCodeAt(0)) }));
        return { productId, ref: String(view.options.logo?.light) };
      });
    };
    const a = await seeded('00000000-0000-7000-a000-0000000000f1', 'logo-a', 'LGA');
    const b = await seeded('00000000-0000-7000-a000-0000000000f2', 'logo-b', 'LGB');
    await http.get(`/v1/widget/logos/${a.productId}/${a.ref}`).expect(200);
    await http.get(`/v1/widget/logos/${b.productId}/${b.ref}`).expect(200);
    expectNotServed(await http.get(`/v1/widget/logos/${a.productId}/${b.ref}`));
  });
});

/**
 * ADR-0107 §18, §21: both public widget routes are flood-guarded per client address. Past the limit they answer 429 `RATE_LIMITED` with `Retry-After`, before
 * any store is read. The limiter of this app is exhausted for the test client's address (supertest connects from 127.0.0.1) instead of sending hundreds of requests.
 */
describe('the flood guards of the public widget routes', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, apiPublicUrl: API });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const exhaust = async (token: symbol): Promise<void> => {
    const limiter = app.app.get<RateLimiter>(token, { strict: false });
    while ((await limiter.consume('127.0.0.1')).allowed);
  };

  it.each([
    ['GET /v1/widget/appearance', WIDGET_APPEARANCE_RATE_LIMITER, '/v1/widget/appearance'],
    ['GET /v1/widget/logos/{productId}/{ref}', WIDGET_LOGO_RATE_LIMITER, `/v1/widget/logos/019a0000-0000-7000-8000-0000000000ee/${'a'.repeat(32)}-${'b'.repeat(16)}`],
  ])('%s answers 429 RATE_LIMITED with Retry-After past its limit', async (_, token, path) => {
    await http.get(path).set('product-key', '019a0000-0000-7000-8000-0000000000ee').expect(404); // within the limit: the route answers
    await exhaust(token);
    const res = await http.get(path).set('product-key', '019a0000-0000-7000-8000-0000000000ee').expect(429);
    expect(problemDetailsSchema.parse(res.body).code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});
