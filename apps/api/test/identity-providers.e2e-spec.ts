import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { agentSessionSchema, identityProviderCreatedSchema, identityProviderListSchema, problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { JoseExternalTokenVerifier } from '../src/identity/infrastructure/jose-external-token.verifier.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { DIRECTORY_COLLECTIONS } from '../src/shared/infrastructure/directory/directory.schema.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { clearDirectory } from './support/directory.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { lazyUsedTokenStore } from './support/lazy-used-token-store.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;

const ENV_ISSUER = 'http://localhost:4010';
const ACME_ISSUER = 'https://login.acme.example.com';
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const BRIDGE = { kind: 'BRIDGE', slug: 'acme-sso', displayName: 'Acme staff', issuer: ACME_ISSUER, jwksUri: `${ACME_ISSUER}/jwks`, ssoUrl: `${ACME_ISSUER}/tasuke/sso` } as const;

/**
 * The agent identity providers of an organization through the real app (ADR-0046 §11, §12): a TENANT_ADMIN administers them under `/v1/identity-providers`, the environment's
 * are read-only, nobody can lock the organization out, and a disabled provider signs nobody in and ends the sessions opened through it. Single mode: the default tenant, with
 * the environment's provider `dev-idp`. Every key set is local (no network).
 */
describe('identity provider administration through the app: /v1/identity-providers', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let clock: FakeClock;
  let idpKey: CryptoKey;
  let admin: Headers;
  let adminId: string;
  let productAdmin: Headers;

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    const pair = await generateKeyPair('ES256');
    idpKey = pair.privateKey;
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'idp-1', alg: 'ES256', use: 'sig' }] }); // every provider of this file signs with it
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [{ name: 'dev-idp', issuer: ENV_ISSUER, jwksUri: `${ENV_ISSUER}/jwks`, audience: 'tasuke-agent' }], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => keys),
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string, identities: readonly string[], tenantAdmin = false): Promise<string> => {
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName }));
    for (const provider of identities) expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: root, agentId, provider, subject: `${agentId}@${provider}` }));
    if (tenantAdmin) await connection().collection('agents').updateOne({ displayName }, { $set: { tenantAdmin: true } }); // as the bootstrap would have made it
    return agentId;
  };

  beforeEach(async () => {
    clock.advance({ seconds: 3_600 }); // a window of its own for every test (the tokens below are issued after it)
    await Promise.all(['agents', 'agent_identity_providers', 'products', 'teams', 'platform_admin_guard', 'outbox'].map((name) => connection().collection(name).deleteMany({ ...(name === 'agent_identity_providers' ? { managedBy: 'TENANT' } : {}) })));
    await clearDirectory(testApp);
    await Promise.all([DIRECTORY_COLLECTIONS.agentSessions, 'agent_used_tokens'].map((name) => testApp.get<Connection>(DIRECTORY_CONNECTION).collection(name).deleteMany({})));
    adminId = await anAgent('Tenant Admin', ['dev-idp'], true);
    admin = await tokenOf(adminId);
    const { productId } = expectOk(await testApp.get(CreateProduct).execute({ actor: root, name: 'Acme', prefix: 'ACM', ownerMembership: false, timeZone: 'America/Santiago' }));
    const productAdminId = await anAgent('Product Admin', []);
    expectOk(await testApp.get(GrantProductRole).execute({ actor: root, agentId: productAdminId, productId, role: 'PRODUCT_ADMIN' }));
    productAdmin = await tokenOf(productAdminId);
  });

  const list = async (who: Headers = admin) => identityProviderListSchema.parse((await http.get('/v1/identity-providers').set(who).expect(200)).body).items;
  const create = (body: object = BRIDGE, who: Headers = admin) => http.post('/v1/identity-providers').set(who).send(body);
  const created = async (body: object = BRIDGE): Promise<string> => identityProviderCreatedSchema.parse((await create(body).expect(201)).body).id;
  const problem = (res: request.Response, status: number, code: string): void => {
    expect([res.status, res.headers['content-type']]).toEqual([status, expect.stringMatching(/^application\/problem\+json/)]);
    expect(problemDetailsSchema.parse(res.body).code).toBe(code);
  };
  const providerToken = async (iss: string, sub: string): Promise<string> => {
    const now = Math.floor(clock.now().getTime() / 1000);
    return new SignJWT({ iss, aud: 'tasuke-agent', sub, jti: randomUUID(), iat: now, exp: now + 60 }).setProtectedHeader({ alg: 'ES256', kid: 'idp-1' }).sign(idpKey);
  };

  it('lists the environment\'s provider of single mode, read-only, then the organization\'s own', async () => {
    expect(await list()).toEqual([expect.objectContaining({ slug: 'dev-idp', kind: 'BRIDGE', managedBy: 'ENVIRONMENT', enabled: true, displayName: 'dev-idp', ssoUrl: null })]);
    const id = await created();
    expect((await list()).map((p) => [p.id, p.slug, p.managedBy])).toEqual([[expect.any(String), 'dev-idp', 'ENVIRONMENT'], [id, 'acme-sso', 'TENANT']]);
  });

  it('creates a provider (201 with its id), refusing data that breaks the rules (422), a taken slug or issuer (409) and a body with keys it does not take (422)', async () => {
    await created();
    const invalid = await create({ ...BRIDGE, slug: 'other', jwksUri: 'https://127.0.0.1/jwks' }).expect(422);
    expect(problemDetailsSchema.parse(invalid.body)).toMatchObject({ code: 'INVALID_IDENTITY_PROVIDER_DATA', detail: 'Invalid identity provider data: jwksUri' });
    problem(await create({ ...BRIDGE, issuer: 'https://other.example.com' }), 409, 'IDENTITY_PROVIDER_SLUG_TAKEN');
    problem(await create({ ...BRIDGE, slug: 'dev-idp', issuer: 'https://other.example.com' }), 409, 'IDENTITY_PROVIDER_SLUG_TAKEN');
    problem(await create({ ...BRIDGE, slug: 'other' }), 409, 'IDENTITY_PROVIDER_ISSUER_TAKEN');
    validationProblemDetailsSchema.parse((await create({ ...BRIDGE, slug: 'other', issuer: 'https://x.example.com', requireJti: false }).expect(422)).body);
    // A field of the OIDC kinds on a bridge: refused naming it, never ignored.
    expect(problemDetailsSchema.parse((await create({ ...BRIDGE, slug: 'other', issuer: 'https://x.example.com', clientSecret: 's3cr3t' }).expect(422)).body).detail).toBe('Invalid identity provider data: clientSecret');
  });

  it('edits, disables, enables and deletes an organization provider (204 each); a deleted one is gone (404), its slug kept', async () => {
    const id = await created();
    await http.put(`/v1/identity-providers/${id.toUpperCase()}`).set(admin).send({ displayName: 'Acme', issuer: ACME_ISSUER, jwksUri: 'https://keys.acme.example.com/jwks', ssoUrl: BRIDGE.ssoUrl }).expect(204);
    await http.delete(`/v1/identity-providers/${id}/enabled`).set(admin).expect(204);
    expect((await list()).find((p) => p.id === id)).toMatchObject({ displayName: 'Acme', jwksUri: 'https://keys.acme.example.com/jwks', enabled: false });
    await http.put(`/v1/identity-providers/${id}/enabled`).set(admin).expect(204);
    await http.delete(`/v1/identity-providers/${id}`).set(admin).expect(204);
    expect((await list()).map((p) => p.slug)).toEqual(['dev-idp']);
    problem(await http.delete(`/v1/identity-providers/${id}`).set(admin), 404, 'IDENTITY_PROVIDER_NOT_FOUND');
    problem(await http.put(`/v1/identity-providers/not-an-id/enabled`).set(admin), 404, 'IDENTITY_PROVIDER_NOT_FOUND');
    problem(await create(), 409, 'IDENTITY_PROVIDER_SLUG_TAKEN');
    const types = (await connection().collection('outbox').find({ aggregateId: toBinary(id) }).toArray()).map((row) => row['type'] as string);
    expect(types).toEqual([
      'identity.identity-provider-created', 'identity.identity-provider-updated', 'identity.identity-provider-disabled', 'identity.identity-provider-enabled', 'identity.identity-provider-deleted',
    ]);
  });

  // ADR-0102 §4.3: the account management link an agent's profile shows, set and cleared by an edit; only the field's name reaches the outbox.
  it('sets the account management link of a provider through an edit, reads it back, clears it, and refuses http or credentials (422)', async () => {
    const id = await created();
    const edit = { displayName: BRIDGE.displayName, issuer: ACME_ISSUER, jwksUri: BRIDGE.jwksUri, ssoUrl: BRIDGE.ssoUrl };
    const account = 'https://account.acme.example.com/security';
    await http.put(`/v1/identity-providers/${id}`).set(admin).send({ ...edit, accountManagementUrl: account }).expect(204);
    expect((await list()).find((p) => p.id === id)).toMatchObject({ accountManagementUrl: account });
    const updated = await connection().collection('outbox').findOne({ aggregateId: toBinary(id), type: 'identity.identity-provider-updated' });
    expect(updated?.['payload']).toEqual({ providerId: id, slug: BRIDGE.slug, fields: ['accountManagementUrl'] });

    for (const refused of ['http://account.acme.example.com/security', 'https://admin:s3cret@account.acme.example.com/security']) {
      const res = await http.put(`/v1/identity-providers/${id}`).set(admin).send({ ...edit, accountManagementUrl: refused });
      problem(res, 422, 'INVALID_IDENTITY_PROVIDER_DATA');
      expect(problemDetailsSchema.parse(res.body).detail).toBe('Invalid identity provider data: accountManagementUrl');
      expect(JSON.stringify(res.body)).not.toContain('s3cret');
    }
    expect((await list()).find((p) => p.id === id)).toMatchObject({ accountManagementUrl: account });

    await http.put(`/v1/identity-providers/${id}`).set(admin).send({ ...edit, accountManagementUrl: null }).expect(204);
    expect((await list()).find((p) => p.id === id)).toMatchObject({ accountManagementUrl: null });
  });

  it('keeps the issuer of a provider for ever: an edit that changes it is 409 IDENTITY_PROVIDER_ISSUER_IMMUTABLE', async () => {
    const id = await created();
    problem(await http.put(`/v1/identity-providers/${id}`).set(admin).send({ displayName: 'Acme', issuer: 'https://other.example.com', jwksUri: BRIDGE.jwksUri, ssoUrl: BRIDGE.ssoUrl }), 409, 'IDENTITY_PROVIDER_ISSUER_IMMUTABLE');
    expect((await list()).find((p) => p.id === id)).toMatchObject({ issuer: ACME_ISSUER, displayName: 'Acme staff' });
  });

  it('keeps the environment\'s provider read-only: 409 IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT', async () => {
    const env = (await list()).find((p) => p.slug === 'dev-idp')?.id ?? '';
    problem(await http.put(`/v1/identity-providers/${env}`).set(admin).send({ displayName: 'Mine', issuer: ACME_ISSUER, jwksUri: BRIDGE.jwksUri, ssoUrl: BRIDGE.ssoUrl }), 409, 'IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT');
    problem(await http.delete(`/v1/identity-providers/${env}/enabled`).set(admin), 409, 'IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT');
    problem(await http.delete(`/v1/identity-providers/${env}`).set(admin), 409, 'IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT');
  });

  it('refuses to disable or delete the last provider through which an active tenant admin can sign in: 409 LAST_ADMIN_SIGN_IN_PROVIDER', async () => {
    const id = await created();
    await connection().collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { identities: [{ provider: 'acme-sso', subject: 'admin@acme' }] } }); // the admin signs in through acme-sso only
    problem(await http.delete(`/v1/identity-providers/${id}/enabled`).set(admin), 409, 'LAST_ADMIN_SIGN_IN_PROVIDER');
    problem(await http.delete(`/v1/identity-providers/${id}`).set(admin), 409, 'LAST_ADMIN_SIGN_IN_PROVIDER');
    expect((await list()).find((p) => p.id === id)?.enabled).toBe(true);
  });

  // The agent side of the guard (ADR-0046 §11): changing the admins cannot lock the organization out either.
  it('refuses deactivating, or taking the mark from, the only admin who can sign in through an enabled provider: 409 LAST_SIGNING_IN_TENANT_ADMIN', async () => {
    const secondId = await anAgent('Second Admin', [], true); // an admin with no identity: no way in
    const second = await tokenOf(secondId);
    problem(await http.post(`/v1/agents/${adminId}/deactivation`).set(second), 409, 'LAST_SIGNING_IN_TENANT_ADMIN');
    problem(await http.delete(`/v1/agents/${adminId}/platform-admin`).set(second), 409, 'LAST_SIGNING_IN_TENANT_ADMIN');
    await http.delete(`/v1/agents/${secondId}/platform-admin`).set(admin).expect(204); // the one who signs in through nothing may go
  });

  it('is the tenant admin\'s only: a PRODUCT_ADMIN gets 403 INSUFFICIENT_ROLE, an API key or nobody 401', async () => {
    const id = await created();
    problem(await http.get('/v1/identity-providers').set(productAdmin), 403, 'INSUFFICIENT_ROLE');
    problem(await create({ ...BRIDGE, slug: 'mine' }, productAdmin), 403, 'INSUFFICIENT_ROLE');
    problem(await http.delete(`/v1/identity-providers/${id}`).set(productAdmin), 403, 'INSUFFICIENT_ROLE');
    expect((await http.get('/v1/identity-providers')).status).toBe(401);
    expect((await http.get('/v1/identity-providers').set('x-api-key', 'tsk_0123456789abcdef_nothing')).status).toBe(401);
  });

  // ADR-0046 §7, §12: the providers decide sign-in at runtime, per organization.
  it('signs an agent in through a provider the organization just configured, and a disabled one signs nobody in and ends the sessions opened through it', async () => {
    const id = await created();
    const agentId = await anAgent('Staff Member', []);
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: root, agentId, provider: 'acme-sso', subject: 'staff@acme' }));
    await http.post('/v1/auth/exchange').send({ subjectToken: await providerToken(ACME_ISSUER, 'staff@acme') }).expect(200);
    const session = agentSessionSchema.parse((await http.post('/v1/auth/sessions').send({ subjectToken: await providerToken(ACME_ISSUER, 'staff@acme') }).expect(201)).body);

    await http.delete(`/v1/identity-providers/${id}/enabled`).set(admin).expect(204);
    problem(await http.post('/v1/auth/exchange').send({ subjectToken: await providerToken(ACME_ISSUER, 'staff@acme') }), 401, 'AUTHENTICATION_FAILED');
    problem(await http.post('/v1/auth/sessions/refresh').send({ refreshToken: session.refreshToken }), 401, 'AUTHENTICATION_FAILED');
    const revoked = await testApp.get<Connection>(DIRECTORY_CONNECTION).collection(DIRECTORY_COLLECTIONS.agentSessions).findOne({});
    expect(revoked).toMatchObject({ revokedReason: 'PROVIDER_DISABLED' });
  });
});
