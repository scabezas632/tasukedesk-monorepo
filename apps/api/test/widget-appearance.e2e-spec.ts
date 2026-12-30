import { generateKeyPairSync } from 'node:crypto';
import { meSchema, organizationBrandSchema, organizationPublicPagesSchema, productBrandSchema, productPublicPagesSchema,
  organizationWidgetAppearanceSchema,
  problemDetailsSchema,
  publicWidgetAppearanceSchema,
  productWidgetAppearanceSchema,
  productGroupWidgetAppearanceSchema,
  validationProblemDetailsSchema,
} from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { contrastRatio, parseHexColor } from '../src/shared/kernel/color-contrast.js';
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

type Headers = Record<string, string>;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** The two events of a saved appearance; the seeding of each test records others (agents, the product). */
const WIDGET_EVENTS = ['products.widget-appearance-configured', 'installation.widget-appearance-configured'];

/** A lighter ink with an edge that keeps its 3:1; alone it misses 4.5:1 only on the customer tint (ADR-0119 §5). */
const LIGHTER_INK = { colors: { light: { ink: '#666666', edge: '#767676' } } };
/** A product's own surface: fine over the Tasuke defaults, below 4.5:1 under the lighter ink. */
const GREY_SURFACE = { colors: { light: { surface: '#DDDDDD' } } };
/** ADR-0119 §5: an organization ink that passes every pair alone, the customer tint included, and a product surface on which it misses 4.5:1. */
const DARKER_INK = { colors: { light: { ink: '#4d4d4d', edge: '#767676' } } };
const DARKER_GREY_SURFACE = { colors: { light: { surface: '#bbbbbb' } } };

/** ADR-0107 §17, §20, §22 through the real app: the organization and product levels of the widget appearance, their inheritance and the contrast checks. */
describe('the widget appearance: /v1/installation/widget-appearance and /v1/products/{productId}/widget-appearance', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let admin: Headers;
  let productAdmin: Headers;
  let member: Headers;
  let productId: string;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const connection = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string): Promise<string> => expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName })).agentId;
  const productPath = (): string => `/v1/products/${productId}/widget-appearance`;

  beforeEach(async () => {
    await Promise.all(['agents', 'products', 'product_groups', 'teams', 'widget_appearance_settings', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    const adminId = await anAgent('Installer');
    await connection().collection('agents').updateOne({ displayName: 'Installer' }, { $set: { tenantAdmin: true } });
    admin = await tokenOf(adminId);
    ({ productId } = expectOk(await app.get(CreateProduct).execute({ actor: root, name: 'Billing', prefix: 'BIL', ownerMembership: false, timeZone: 'America/Santiago' })));
    const productAdminId = await anAgent('Product admin');
    expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId: productAdminId, productId, role: 'PRODUCT_ADMIN' }));
    productAdmin = await tokenOf(productAdminId);
    const memberId = await anAgent('Member');
    expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId: memberId, productId, role: 'AGENT' }));
    member = await tokenOf(memberId);
  });

  it('shows the Tasuke defaults on both levels while nothing was saved', async () => {
    const organization = await http.get('/v1/installation/widget-appearance').set(admin).expect(200);
    expect(organizationWidgetAppearanceSchema.parse(organization.body)).toEqual({ options: {}, brand: {}, resolved: DEFAULT_WIDGET_APPEARANCE, contrastWarnings: [], productContrastWarnings: [] });
    expect(organization.headers['cache-control']).toBe('no-store');
    expect(productWidgetAppearanceSchema.parse((await http.get(productPath()).set(member).expect(200)).body)).toEqual({ options: {}, organization: {}, brand: {}, organizationBrand: {}, resolved: DEFAULT_WIDGET_APPEARANCE, contrastWarnings: [] });
  });

  it('lets the organization administrator save its level, audited without the options, and products inherit it option by option', async () => {
    const saved = await http.put('/v1/installation/widget-appearance').set(admin).send({ ...LIGHTER_INK, variant: 'chat' }).expect(200);
    expect(organizationWidgetAppearanceSchema.parse(saved.body).options).toEqual({ ...LIGHTER_INK, variant: 'chat' });
    const stored = await connection().collection('widget_appearance_settings').findOne({});
    expect((stored?.['widget'] as { configuredAt: unknown }).configuredAt).toBeInstanceOf(Date);
    const events = await connection().collection('outbox').find({ type: 'installation.widget-appearance-configured' }).toArray();
    expect(events.map((event): unknown => event['payload'])).toEqual([{}]);

    const product = productWidgetAppearanceSchema.parse((await http.put(productPath()).set(productAdmin).send({ variant: 'case', radius: 4 }).expect(200)).body);
    expect(product.options).toEqual({ variant: 'case', radius: 4 });
    expect(product.organization).toEqual({ ...LIGHTER_INK, variant: 'chat' });
    expect(product.resolved).toMatchObject({ variant: 'case', radius: 4 });
    expect(product.resolved.colors.light).toMatchObject({ ink: '#666666', surface: '#ffffff' });
    expect(productWidgetAppearanceSchema.parse((await http.get(productPath()).set(member).expect(200)).body)).toEqual(product);
    expect(await connection().collection('outbox').countDocuments({ type: 'products.widget-appearance-configured' })).toBe(1);
  });

  it('dresses the widget and the product with the brand of the organization, and lets each replace it (ADR-0163 §1, §3)', async () => {
    const brand = organizationBrandSchema.parse((await http.put('/v1/installation/brand').set(admin).send({ ...LIGHTER_INK, radius: 6 }).expect(200)).body);
    expect(brand.options).toEqual({ ...LIGHTER_INK, radius: 6 });
    const own = productBrandSchema.parse((await http.put(`/v1/products/${productId}/brand`).set(productAdmin).send({ radius: 3 }).expect(200)).body);
    expect([own.organization, own.resolved.radius]).toEqual([{ ...LIGHTER_INK, radius: 6 }, 3]);
    const widget = productWidgetAppearanceSchema.parse((await http.get(productPath()).set(member).expect(200)).body);
    expect(widget).toMatchObject({ options: {}, organization: {}, brand: { radius: 3 }, resolved: { radius: 3 } });
    expect(widget.resolved.colors.light.ink).toBe('#666666');
    await http.put('/v1/installation/brand').set(productAdmin).send({}).expect(403);
    await http.put(`/v1/products/${productId}/brand`).set(member).send({}).expect(403);
    await http.put(`/v1/products/${productId}/brand`).set(productAdmin).send({ theme: 'dark' }).expect(422);

    // ADR-0163 §5: the public pages over the same brand, with their own options.
    const pages = organizationPublicPagesSchema.parse((await http.put('/v1/installation/public-pages').set(admin).send({ header: 'logo', texts: { es: { footer: ' Escríbenos. ' } } }).expect(200)).body);
    expect(pages).toMatchObject({ options: { header: 'logo', texts: { es: { footer: 'Escríbenos.' } } }, brand: { radius: 6 }, resolved: { radius: 6, header: 'logo' } });
    const ownPages = productPublicPagesSchema.parse((await http.put(`/v1/products/${productId}/public-pages`).set(productAdmin).send({ rating: 'numbers' }).expect(200)).body);
    expect(ownPages).toMatchObject({ options: { rating: 'numbers' }, organization: pages.options, resolved: { radius: 3, header: 'logo', rating: 'numbers' } });
    expect(productPublicPagesSchema.parse((await http.get(`/v1/products/${productId}/public-pages`).set(member).expect(200)).body)).toEqual(ownPages);
    await http.put('/v1/installation/public-pages').set(productAdmin).send({}).expect(403);
    await http.put(`/v1/products/${productId}/public-pages`).set(member).send({}).expect(403);
    await http.put(`/v1/products/${productId}/public-pages`).set(productAdmin).send({ texts: { es: { formTitle: 'a'.repeat(121) } } }).expect(422);
    const events = await connection().collection('outbox').find({ type: { $in: ['installation.brand-configured', 'products.brand-configured'] } }).sort({ _id: 1 }).toArray();
    expect(events.map((event): unknown => event['payload'])).toEqual([{ options: ['colors', 'radius'] }, { productId, options: ['radius'] }]);
  });

  it('shows the Tasu of the brand in the widget, and that of the organization in its panel (ADR-0185)', async () => {
    const organization = async () => {
      const me = meSchema.parse((await http.get('/v1/me').set(member).expect(200)).body);
      return me.kind === 'AGENT' ? me.tenant.tasuCategory : undefined;
    };
    const seen = async () => [
      publicWidgetAppearanceSchema.parse((await http.get('/v1/widget/appearance').set({ 'product-key': productId }).expect(200)).body).tasuCategory,
      await organization(),
    ];
    expect(await seen()).toEqual(['general', 'general']);
    await http.put('/v1/installation/brand').set(admin).send({ tasuCategory: 'construction' }).expect(200);
    expect(await seen()).toEqual(['construction', 'construction']);
    const own = productBrandSchema.parse((await http.put(`/v1/products/${productId}/brand`).set(productAdmin).send({ tasuCategory: 'general' }).expect(200)).body);
    expect([own.options, own.organization, own.resolved.tasuCategory]).toEqual([{ tasuCategory: 'general' }, { tasuCategory: 'construction' }, 'general']);
    expect(await seen()).toEqual(['general', 'construction']);
    await http.put(`/v1/products/${productId}/brand`).set(productAdmin).send({ tasuCategory: 'space' }).expect(422);
  });

  it('refuses the organization level to a product administrator (403) and the product level to a member (403)', async () => {
    expect(problemDetailsSchema.parse((await http.get('/v1/installation/widget-appearance').set(productAdmin).expect(403)).body).code).toBe('INSUFFICIENT_ROLE');
    expect(problemDetailsSchema.parse((await http.put('/v1/installation/widget-appearance').set(productAdmin).send(LIGHTER_INK).expect(403)).body).code).toBe('INSUFFICIENT_ROLE');
    expect(problemDetailsSchema.parse((await http.put(productPath()).set(member).send(GREY_SURFACE).expect(403)).body).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await http.get('/v1/installation/widget-appearance').expect(401);
  });

  it.each([
    ['/v1/installation/widget-appearance', 'admin'],
    ['product', 'productAdmin'],
  ])('answers 422 VALIDATION_FAILED for an invalid body at %s, pointing at the field and never echoing it (R3-003)', async (path, who) => {
    const res = await http
      .put(path === 'product' ? productPath() : path)
      .set(who === 'admin' ? admin : productAdmin)
      .send({ colors: { light: { accent: 'javascript:alert(1)' } }, radius: 99 })
      .expect(422);
    const problem = validationProblemDetailsSchema.parse(res.body);
    expect(problem.errors.map((error) => error.pointer).sort()).toEqual(['#/colors/light/accent', '#/radius']);
    expect(JSON.stringify(res.body)).not.toContain('javascript');
    expect(await connection().collection('outbox').countDocuments({ type: { $in: WIDGET_EVENTS } })).toBe(0);
  });

  it('saves a product appearance below its contrast and answers the warnings on the PUT and the GET (ADR-0119)', async () => {
    const res = await http.put(productPath()).set(productAdmin).send({ colors: { light: { ink: '#FFFF00' } } }).expect(200);
    const saved = productWidgetAppearanceSchema.parse(res.body);
    expect(saved.options).toEqual({ colors: { light: { ink: '#ffff00' } } });
    expect(saved.contrastWarnings).toContainEqual(expect.objectContaining({ theme: 'light', pair: 'ink/surface', required: 4.5, field: 'colors.light.ink' }));
    // The suggestion is computed: a darker yellow that passes on white.
    const ink = saved.contrastWarnings.find((warning) => warning.pair === 'ink/surface' && warning.theme === 'light');
    expect(ink?.suggestion).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrastRatio(parseHexColor(ink?.suggestion ?? '').unwrap(), parseHexColor('#ffffff').unwrap())).toBeGreaterThanOrEqual(4.5);
    expect(productWidgetAppearanceSchema.parse((await http.get(productPath()).set(member).expect(200)).body).contrastWarnings).toEqual(saved.contrastWarnings);
    expect(await connection().collection('outbox').countDocuments({ type: 'products.widget-appearance-configured' })).toBe(1);
  });

  it('checks a product on the pairs it resolves with the organization level', async () => {
    await http.put('/v1/installation/widget-appearance').set(admin).send(LIGHTER_INK).expect(200);
    const view = productWidgetAppearanceSchema.parse((await http.put(productPath()).set(productAdmin).send(GREY_SURFACE).expect(200)).body);
    expect(view.contrastWarnings.map((warning) => warning.pair)).toContain('ink/surface');
  });

  it('saves an organization change that leaves an inheriting product below its contrast, listing it on the PUT and the GET (ADR-0119)', async () => {
    await http.put(productPath()).set(productAdmin).send(DARKER_GREY_SURFACE).expect(200);
    const view = organizationWidgetAppearanceSchema.parse((await http.put('/v1/installation/widget-appearance').set(admin).send(DARKER_INK).expect(200)).body);
    expect(view.options).toEqual(DARKER_INK);
    expect(view.contrastWarnings).toEqual([]);
    expect(view.productContrastWarnings.map((product) => [product.productId, product.productName])).toEqual([[productId, 'Billing']]);
    expect(view.productContrastWarnings[0]?.contrastWarnings).toContainEqual(expect.objectContaining({ theme: 'light', pair: 'ink/surface', field: 'colors.light.ink' }));
    expect(organizationWidgetAppearanceSchema.parse((await http.get('/v1/installation/widget-appearance').set(admin).expect(200)).body).productContrastWarnings).toEqual(view.productContrastWarnings);
    expect(await connection().collection('outbox').countDocuments({ type: 'installation.widget-appearance-configured' })).toBe(1);
  });

  it('lists an inheriting product group below its contrast the same way, and answers its warnings on its own GET (ADR-0116 §5)', async () => {
    const groupId = ((await http.post('/v1/product-groups').set(admin).send({ name: 'Acme suite' }).expect(201)).body as { id: string }).id;
    await http.put(`/v1/product-groups/${groupId}/widget-appearance`).set(admin).send(DARKER_GREY_SURFACE).expect(200);
    const view = organizationWidgetAppearanceSchema.parse((await http.put('/v1/installation/widget-appearance').set(admin).send(DARKER_INK).expect(200)).body);
    expect(view.productContrastWarnings.map((product) => [product.productId, product.productName])).toEqual([[groupId, 'Acme suite']]);
    const group = productGroupWidgetAppearanceSchema.parse((await http.get(`/v1/product-groups/${groupId}/widget-appearance`).set(admin).expect(200)).body);
    expect(group.contrastWarnings.map((warning) => warning.pair)).toContain('ink/surface');
  });

  it('records nothing when a level is saved unchanged, and goes back to inheriting with an empty body', async () => {
    await http.put(productPath()).set(productAdmin).send(GREY_SURFACE).expect(200);
    await http.put(productPath()).set(productAdmin).send({ colors: { light: { surface: '#dddddd' } } }).expect(200);
    expect(await connection().collection('outbox').countDocuments({ type: 'products.widget-appearance-configured' })).toBe(1);
    expect(productWidgetAppearanceSchema.parse((await http.put(productPath()).set(productAdmin).send({}).expect(200)).body).options).toEqual({});
    expect(productWidgetAppearanceSchema.parse((await http.get(productPath()).set(member).expect(200)).body).resolved).toEqual(DEFAULT_WIDGET_APPEARANCE);
  });
});

/** ADR-0107 §22: each organization styles its own widget, so its level answers in the hosted version too, where the «Instalación» pages answer 404. */
describe('the organization widget appearance in the hosted version', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('is read and saved by the organization administrator, while the installation pages answer 404', async () => {
    const http = request(app.app.getHttpServer());
    await http.get('/v1/installation/attachment-retention').expect(404);
    const tenantId = TenantId('00000000-0000-7000-a000-0000000000e7');
    expectOk(await app.get<TenantRepository>(TENANT_REPOSITORY).save(expectOk(Tenant.create({ id: tenantId, slug: 'acme-widget', name: 'Acme' }, app.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)))));
    const actor: ActorRef = { ...root, tenantId };
    const { agentId } = await app.get<TenantContext>(TENANT_CONTEXT).run(tenantId, async () => expectOk(await app.get(RegisterAgent).execute({ actor, displayName: 'Hosted admin' })));
    await app.get<Connection>(MONGO_CONNECTION).collection('agents').updateOne({ displayName: 'Hosted admin' }, { $set: { tenantAdmin: true } });
    const admin = { Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, tenantId)).accessToken}` };

    expect(organizationWidgetAppearanceSchema.parse((await http.get('/v1/installation/widget-appearance').set(admin).expect(200)).body).options).toEqual({});
    expect(organizationWidgetAppearanceSchema.parse((await http.put('/v1/installation/widget-appearance').set(admin).send({ radius: 16 }).expect(200)).body).resolved.radius).toBe(16);
  });
});
