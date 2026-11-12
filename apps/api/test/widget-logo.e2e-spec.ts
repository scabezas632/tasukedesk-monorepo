import { generateKeyPairSync } from 'node:crypto';
import { organizationWidgetAppearanceSchema, problemDetailsSchema, productWidgetAppearanceSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import sharp from 'sharp';
import type { Color } from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const STORED_REF = /^[0-9a-f]{32}-[0-9a-f]{16}$/;

const imageOf = (width: number, height: number, format: 'png' | 'jpeg' | 'webp' | 'gif' = 'png', background: Color = { r: 15, g: 118, b: 110, alpha: 1 }): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 4, background } }).toFormat(format).toBuffer();

/** ADR-0107 §21, §22 through the real app: uploading, replacing and removing the widget logos of a product and of the organization, and every refusal. */
describe('the widget logos: /v1/products/{productId}/widget-appearance/logos/{theme} and /v1/installation/widget-appearance/logos/{theme}', () => {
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
  const storedFiles = (): Promise<number> => connection().collection('widget_logos.files').countDocuments();
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string): Promise<string> => expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName })).agentId;
  const productLogo = (theme = 'light'): string => `/v1/products/${productId}/widget-appearance/logos/${theme}`;
  const organizationLogo = (theme = 'light'): string => `/v1/installation/widget-appearance/logos/${theme}`;
  const put = (path: string, as: Headers, file: Buffer, filename = 'logo.png', contentType = 'image/png') => http.put(path).set(as).attach('file', file, { filename, contentType });

  const expectProblem = (res: request.Response, status: number, code: string): void => {
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(problemDetailsSchema.parse(res.body).code).toBe(code);
  };

  beforeEach(async () => {
    await Promise.all(['agents', 'products', 'teams', 'widget_appearance_settings', 'outbox', 'widget_logos.files', 'widget_logos.chunks'].map((name) => connection().collection(name).deleteMany({})));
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

  describe('a product\'s logo', () => {
    it('is uploaded by the PRODUCT_ADMIN, re-encoded as WebP, and answered with the same view as the GET', async () => {
      const res = await put(productLogo(), productAdmin, await imageOf(320, 64)).expect(200);
      const view = productWidgetAppearanceSchema.parse(res.body);
      expect(view.options.logo?.light).toMatch(STORED_REF);
      expect(view.resolved.logo).toEqual({ light: view.options.logo?.light, dark: view.options.logo?.light });
      expect((await http.get(`/v1/products/${productId}/widget-appearance`).set(member).expect(200)).body).toEqual(res.body);
      expect(await storedFiles()).toBe(1);
      const outbox = await connection().collection('outbox').find({ type: 'products.widget-appearance-configured' }).toArray();
      expect(outbox).toHaveLength(1);
    });

    it('is streamed to the readers of the product for the preview, with the safe image headers', async () => {
      await put(productLogo(), productAdmin, await imageOf(320, 64, 'jpeg'), 'logo.jpg', 'image/jpeg').expect(200);
      const res = await http.get(productLogo('dark')).set(member).buffer(true).expect(200); // the dark one falls back to the light
      expect(res.headers['content-type']).toBe('image/webp');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-disposition']).toBe('inline');
      expect(res.headers['content-security-policy']).toBe("default-src 'none'");
      expect(res.headers['cache-control']).toBe('private, no-cache');
      const meta = await sharp(res.body as Buffer).metadata();
      expect([meta.format, meta.width, meta.height, meta.exif]).toEqual(['webp', 320, 64, undefined]);
    });

    it('is replaced by a new upload, whose bytes are kept alone', async () => {
      const first = productWidgetAppearanceSchema.parse((await put(productLogo(), productAdmin, await imageOf(100, 40)).expect(200)).body).options.logo?.light;
      const second = productWidgetAppearanceSchema.parse((await put(productLogo(), productAdmin, await imageOf(100, 40, 'webp', { r: 0, g: 0, b: 0, alpha: 0 })).expect(200)).body).options.logo?.light;
      expect(second).not.toBe(first);
      expect(await connection().collection('widget_logos.files').find().map((file) => file['filename'] as string).toArray()).toEqual([second]);
    });

    it('is removed per theme, the theme inheriting the organization\'s again, and its bytes deleted', async () => {
      await put(organizationLogo(), admin, await imageOf(80, 80)).expect(200);
      await put(productLogo(), productAdmin, await imageOf(100, 40)).expect(200);
      const res = await http.delete(productLogo()).set(productAdmin).expect(200);
      const view = productWidgetAppearanceSchema.parse(res.body);
      expect(view.options.logo).toBeUndefined();
      expect(view.resolved.logo.light).toBe(view.organization.logo?.light);
      expect(await storedFiles()).toBe(1); // the organization's only
      await http.delete(productLogo()).set(productAdmin).expect(200); // nothing left: no error
      await http.get(productLogo()).set(member).expect(200); // the inherited one
    });

    it('is kept when the options PUT sends no logo, or another one', async () => {
      const ref = productWidgetAppearanceSchema.parse((await put(productLogo(), productAdmin, await imageOf(100, 40)).expect(200)).body).options.logo?.light;
      const res = await http.put(`/v1/products/${productId}/widget-appearance`).set(productAdmin).send({ radius: 4, logo: { light: 'chosen-by-hand' } }).expect(200);
      expect(productWidgetAppearanceSchema.parse(res.body).options).toEqual({ radius: 4, logo: { light: ref } });
    });

    it('is not uploaded, removed or streamed by an agent without the role, nor for a missing logo', async () => {
      expectProblem(await put(productLogo(), member, await imageOf(100, 40)), 403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expectProblem(await http.delete(productLogo()).set(member), 403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expectProblem(await http.get(productLogo()).set(member), 404, 'WIDGET_LOGO_NOT_FOUND');
      expectProblem(await http.get(productLogo()), 401, 'AUTHENTICATION_FAILED');
      expect(await storedFiles()).toBe(0);
    });
  });

  describe('the refusals of an upload, each a problem with its code and nothing stored', () => {
    it.each([
      ['over 256 KB', async () => Buffer.concat([await imageOf(10, 10), Buffer.alloc(256 * 1024)]), 413, 'WIDGET_LOGO_TOO_LARGE'],
      ['an SVG, whatever its name and declared type', () => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), 415, 'UNSUPPORTED_WIDGET_LOGO_TYPE'],
      ['a GIF', () => imageOf(40, 40, 'gif'), 415, 'UNSUPPORTED_WIDGET_LOGO_TYPE'],
      ['over 1024 px on the longer side', () => imageOf(1025, 40), 422, 'WIDGET_LOGO_DIMENSIONS_TOO_LARGE'],
      ['animated', async () => sharp([await imageOf(40, 40), await imageOf(40, 40, 'png', { r: 0, g: 0, b: 255, alpha: 1 })], { join: { animated: true } }).webp({ loop: 0 }).toBuffer(), 422, 'WIDGET_LOGO_ANIMATED'],
      ['not decodable', async () => Buffer.concat([(await imageOf(40, 40)).subarray(0, 8), Buffer.alloc(100, 7)]), 422, 'INVALID_WIDGET_LOGO_IMAGE'],
    ])('%s', async (_, make, status, code) => {
      expectProblem(await put(productLogo(), productAdmin, await make(), 'logo.png', 'image/png'), status, code);
      expectProblem(await put(organizationLogo(), admin, await make(), 'logo.png', 'image/png'), status, code);
      expect(await storedFiles()).toBe(0);
    });

    it('a request without the file', async () => {
      expectProblem(await http.put(productLogo()).set(productAdmin), 422, 'INVALID_WIDGET_LOGO_IMAGE');
    });

    it('a theme that does not exist', async () => {
      expectProblem(await put(productLogo('sepia'), productAdmin, await imageOf(40, 40)), 422, 'VALIDATION_FAILED');
    });

    it('accepts a PNG sent with an SVG name and type: the bytes decide', async () => {
      await put(productLogo(), productAdmin, await imageOf(40, 40), 'logo.svg', 'image/svg+xml').expect(200);
    });
  });

  describe('the organization\'s logo', () => {
    it('is uploaded by the TENANT_ADMIN, audited, inherited by the products and streamed for its preview', async () => {
      const view = organizationWidgetAppearanceSchema.parse((await put(organizationLogo('dark'), admin, await imageOf(64, 64)).expect(200)).body);
      const ref = view.options.logo?.dark;
      expect(ref).toMatch(STORED_REF);
      expect(view.resolved.logo).toEqual({ light: null, dark: ref });
      expect(await connection().collection('outbox').countDocuments({ type: 'installation.widget-appearance-configured' })).toBe(1);
      const product = productWidgetAppearanceSchema.parse((await http.get(`/v1/products/${productId}/widget-appearance`).set(member).expect(200)).body);
      expect(product.resolved.logo.dark).toBe(ref);
      const res = await http.get(organizationLogo('dark')).set(admin).buffer(true).expect(200);
      expect([res.headers['content-type'], res.headers['x-content-type-options']]).toEqual(['image/webp', 'nosniff']);
      expectProblem(await http.get(organizationLogo('light')).set(admin), 404, 'WIDGET_LOGO_NOT_FOUND');
    });

    it('is replaced and removed, leaving no bytes behind', async () => {
      await put(organizationLogo(), admin, await imageOf(64, 64)).expect(200);
      await put(organizationLogo(), admin, await imageOf(32, 32)).expect(200);
      expect(await storedFiles()).toBe(1);
      expect(organizationWidgetAppearanceSchema.parse((await http.delete(organizationLogo()).set(admin).expect(200)).body).options).toEqual({});
      expect(await storedFiles()).toBe(0);
    });

    it('is refused to anybody but the TENANT_ADMIN, the PRODUCT_ADMIN included', async () => {
      expectProblem(await put(organizationLogo(), productAdmin, await imageOf(64, 64)), 403, 'INSUFFICIENT_ROLE');
      expectProblem(await http.delete(organizationLogo()).set(productAdmin), 403, 'INSUFFICIENT_ROLE');
      expectProblem(await http.get(organizationLogo()).set(productAdmin), 403, 'INSUFFICIENT_ROLE');
      expect(await storedFiles()).toBe(0);
    });
  });
});
