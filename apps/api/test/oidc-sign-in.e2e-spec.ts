import { createHash, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { agentSessionSchema, clientJwksSchema, signInOptionsSchema, clientKeyCreatedSchema, identityProviderCreatedSchema, identityProviderListSchema, oidcAuthorizationSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { ClientJwks } from '@tasuke/contracts';
import type { JSONWebKeySet } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_TOKENS, CLIENT_KEY_FACTORY } from '../src/identity/identity.tokens.js';
import type { ClientKeyFactory } from '../src/identity/application/ports/client-keys.js';
import { AgentIdentityProvider } from '../src/identity/domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../src/identity/domain/agent-identity-provider.repository.js';
import { CLIENT_KEY_PUBLISH_GRACE_SECONDS, NO_JIT } from '../src/identity/domain/oidc-settings.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { clearDirectory } from './support/directory.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';
import type { TestSignIn } from './support/oidc-test-provider.js';
import { expectOk } from './support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from './support/tenant.js';
import { Tenant } from '../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../src/tenancy/tenancy.tokens.js';

type Headers = Record<string, string>;

const ISSUER = 'https://login.acme.example.com';
const CALLBACK = 'https://acme.desk.example.com/auth/callback';
const SECRET = 'CANARY-CLIENT-SECRET';
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

/**
 * The authorization code sign-in through an organization's OIDC provider, end to end through the real app (ADR-0046 §3, ADR-0040): the BFF asks where to send the browser,
 * the person signs in at the provider (a provider of the tests, reached through the app's guarded fetch), and the BFF hands back the state and the code to get the usual panel
 * session. PKCE S256, a single-use attempt, the client authentication of the provider and an ID token bound to the attempt by its nonce.
 */
describe('OIDC sign-in through the app: /v1/auth/oidc', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let clock: FakeClock;
  let idp: OidcTestProvider;
  let admin: Headers;
  let adaId: string;

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    idp = await OidcTestProvider.start(ISSUER, clock);
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
      oidcFetch: idp.fetch,
      apiPublicUrl: 'https://api.desk.example.com',
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  beforeEach(async () => {
    clock.advance({ seconds: 3_600 });
    await Promise.all(['agents', 'agent_identity_providers', 'platform_admin_guard', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    await clearDirectory(testApp);
    await Promise.all(['agent_sessions', 'agent_sign_in_attempts'].map((name) => testApp.get<Connection>(DIRECTORY_CONNECTION).collection(name).deleteMany({})));
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Tenant Admin' }));
    await connection().collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });
    admin = { Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
    adaId = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Ada' })).agentId;
  });

  const configure = async (method: 'client_secret_basic' | 'client_secret_post', slug = 'acme-entra'): Promise<string> => {
    idp.register({ clientId: `tasuke-${slug}`, method, secret: SECRET });
    const body = { kind: 'OIDC', slug, displayName: 'Acme staff', issuer: ISSUER, clientId: `tasuke-${slug}`, clientAuthMethod: method, clientSecret: SECRET, redirectUris: [CALLBACK] };
    return identityProviderCreatedSchema.parse((await http.post('/v1/identity-providers').set(admin).send(body).expect(201)).body).id;
  };
  const link = async (slug: string, subject: string): Promise<void> => {
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: root, agentId: adaId, provider: slug, subject }));
  };
  const startSignIn = (body: object) => http.post('/v1/auth/oidc/authorizations').send(body);
  /** The whole dance: start, sign in at the provider, come back. Answers the return's response. */
  const signIn = async (signInAs: TestSignIn, provider = 'acme-entra'): Promise<request.Response> => {
    const { authorizationUrl } = oidcAuthorizationSchema.parse((await startSignIn({ provider, redirectUri: CALLBACK }).expect(201)).body);
    const { code, state } = idp.authorize(authorizationUrl, signInAs);
    return http.post('/v1/auth/oidc/sessions').send({ state, code });
  };
  const generic401 = (res: request.Response): void => {
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([401, 'AUTHENTICATION_FAILED']);
  };

  it.each(['client_secret_basic', 'client_secret_post'] as const)('signs an agent in with %s and opens the usual panel session, which refreshes', async (method) => {
    await configure(method);
    await link('acme-entra', 'subject-of-ada');
    const res = await signIn({ subject: 'subject-of-ada' });
    expect([res.status, res.headers['cache-control']]).toEqual([201, 'no-store']);
    const session = agentSessionSchema.parse(res.body);
    const me = await http.get('/v1/me').set({ Authorization: `Bearer ${session.accessToken}` }).expect(200);
    expect(me.body).toMatchObject({ kind: 'AGENT', id: adaId });
    await http.post('/v1/auth/sessions/refresh').send({ refreshToken: session.refreshToken }).expect(200);
    expect(idp.requests).toContain('POST https://login.acme.example.com/token');
  });

  // F41: a sign-in that starts more than a day after the issuer was last discovered reads its document again (through the guarded fetch) and keeps the time.
  it('reads the discovery document again when it is a day old, at the start of a sign-in', async () => {
    await configure('client_secret_basic');
    await link('acme-entra', 'subject-of-ada');
    const discovery = `GET ${ISSUER}/.well-known/openid-configuration`;
    const count = (): number => idp.requests.filter((line) => line === discovery).length;
    const before = count();
    expect((await signIn({ subject: 'subject-of-ada' })).status).toBe(201);
    expect(count()).toBe(before);
    clock.advance({ seconds: 24 * 3600 + 60 });
    expect((await signIn({ subject: 'subject-of-ada' })).status).toBe(201);
    expect(count()).toBe(before + 1);
    const stored = await connection().collection('agent_identity_providers').findOne({ slug: 'acme-entra' });
    expect(stored?.['oidc']?.discoveredAt).toEqual(clock.now());
  });

  // F48: the attempt is single use and spent before the provider is asked, so a 503 means "start a new sign-in", never "retry the same return".
  it('answers a 503 that says to start the sign-in again when the provider cannot answer; the same return then is a 401, a new sign-in works', async () => {
    await configure('client_secret_basic');
    await link('acme-entra', 'subject-of-ada');
    const { authorizationUrl } = oidcAuthorizationSchema.parse((await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201)).body);
    const { code, state } = idp.authorize(authorizationUrl, { subject: 'subject-of-ada' });
    idp.tokenEndpointDown = true;
    try {
      const down = await http.post('/v1/auth/oidc/sessions').send({ state, code });
      const problem = problemDetailsSchema.parse(down.body);
      expect([down.status, problem.code, problem.title]).toEqual([503, 'SIGN_IN_RESTART_REQUIRED', 'Sign in must be started again']);
    } finally {
      idp.tokenEndpointDown = false;
    }
    generic401(await http.post('/v1/auth/oidc/sessions').send({ state, code }));
    expect((await signIn({ subject: 'subject-of-ada' })).status).toBe(201);
    const openapi = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8')) as { paths: Record<string, Record<string, { responses: Record<string, { description: string }> }>> };
    expect(openapi.paths['/v1/auth/oidc/sessions']?.['post']?.responses['503']?.description).toMatch(/start a new sign-in/);
  });

  // F63: what the login page offers before anybody signs in, public: the enabled providers by slug, name and kind, never their configuration. An organization nobody
  // knows answers the same empty list as one without providers.
  it('offers the login page the enabled providers of an organization by slug, name and kind only, the same empty list for an unknown one', async () => {
    await configure('client_secret_basic');
    const old = { kind: 'BRIDGE', slug: 'acme-old', displayName: 'Old SSO', issuer: 'https://old.acme.example.com', jwksUri: 'https://old.acme.example.com/jwks', ssoUrl: 'https://old.acme.example.com/sso' };
    const disabledId = identityProviderCreatedSchema.parse((await http.post('/v1/identity-providers').set(admin).send(old).expect(201)).body).id;
    await http.delete(`/v1/identity-providers/${disabledId}/enabled`).set(admin).expect(204);
    const offered = await http.get('/v1/auth/sign-in-options').expect(200);
    expect(offered.headers['cache-control']).toBe('public, max-age=60');
    expect(signInOptionsSchema.parse(offered.body)).toEqual({ items: [{ slug: 'acme-entra', displayName: 'Acme staff', kind: 'OIDC' }] });
    expect(JSON.stringify(offered.body)).not.toMatch(/login\.acme|tasuke-acme|callback|jit|Domains/);
    // S9: a reserved slug never names an organization, the default one's own included: only the request without a slug reaches it.
    expect((await http.get('/v1/auth/sign-in-options?tenant=default').expect(200)).body).toEqual({ items: [] });
    expect((await http.get('/v1/auth/sign-in-options?tenant=nobody').expect(200)).body).toEqual({ items: [] });
    // F68: an enabled bridge comes with its ssoUrl, where its users are sent to sign in: public by nature, and all the panel needs for its button.
    await http.put(`/v1/identity-providers/${disabledId}/enabled`).set(admin).expect(204);
    expect(signInOptionsSchema.parse((await http.get('/v1/auth/sign-in-options').expect(200)).body).items).toEqual([
      { slug: 'acme-entra', displayName: 'Acme staff', kind: 'OIDC' },
      { slug: 'acme-old', displayName: 'Old SSO', kind: 'BRIDGE', ssoUrl: 'https://old.acme.example.com/sso' },
    ]);
    // F65: a provider with a client secret publishes no key set: no URL to register.
    expect(identityProviderListSchema.parse((await http.get('/v1/identity-providers').set(admin).expect(200)).body).items.map((item) => item.keySetUrl)).toEqual([undefined, undefined]);
  });

  describe('private_key_jwt (RFC 7523)', () => {
    /** What the provider fetches: Tasuke's public client keys, at the public URL of the organization (single mode: `default`) and the provider. */
    const published = async (): Promise<ClientJwks> => clientJwksSchema.parse((await http.get('/v1/auth/oidc/default/acme-okta/jwks').expect(200)).body);

    beforeEach(() => {
      idp.register({ clientId: 'tasuke-okta', method: 'private_key_jwt', jwks: async (): Promise<JSONWebKeySet> => {
        await published(); // the contract holds
        return (await http.get('/v1/auth/oidc/default/acme-okta/jwks').expect(200)).body as JSONWebKeySet; // what the provider reads: the JSON as served
      } });
    });
    const configurePkj = async (): Promise<string> =>
      identityProviderCreatedSchema.parse((await http.post('/v1/identity-providers').set(admin).send({ kind: 'OIDC', slug: 'acme-okta', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke-okta', clientAuthMethod: 'private_key_jwt', redirectUris: [CALLBACK] }).expect(201)).body).id;

    it('signs in with an assertion signed by the key Tasuke generated and publishes, publicly and cacheable', async () => {
      await configurePkj();
      await link('acme-okta', 'subject-of-ada');
      const jwks = await http.get('/v1/auth/oidc/default/acme-okta/jwks').expect(200);
      expect(jwks.headers['cache-control']).toBe('public, max-age=300');
      expect(clientJwksSchema.parse(jwks.body).keys).toEqual([expect.objectContaining({ kty: 'RSA', alg: 'RS256', use: 'sig' })]);
      expect(JSON.stringify(jwks.body)).not.toMatch(/"d"|"p"|"q"/);
      expect((await signIn({ subject: 'subject-of-ada' }, 'acme-okta')).status).toBe(201);
    });

    it('rotates: the new key is published at once and signs after its grace (F50), the old one stays published until removed', async () => {
      const id = await configurePkj();
      await link('acme-okta', 'subject-of-ada');
      const [first] = (await published()).keys;
      const { kid } = clientKeyCreatedSchema.parse((await http.post(`/v1/identity-providers/${id}/client-keys`).set(admin).expect(201)).body);
      expect((await published()).keys.map((key) => key.kid)).toEqual([kid, first?.kid]);
      expect((await signIn({ subject: 'subject-of-ada' }, 'acme-okta')).status).toBe(201); // the old key still signs
      const oldInUse = await http.delete(`/v1/identity-providers/${id}/client-keys/${first?.kid ?? ''}`).set(admin);
      expect([oldInUse.status, problemDetailsSchema.parse(oldInUse.body).code]).toEqual([409, 'CLIENT_KEY_IN_USE']);
      clock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS });
      expect((await signIn({ subject: 'subject-of-ada' }, 'acme-okta')).status).toBe(201); // the new key signs now
      const listed = identityProviderListSchema.parse((await http.get('/v1/identity-providers').set(admin).expect(200)).body).items[0]?.clientKeys;
      expect(listed?.map((key) => [key.kid, key.signing])).toEqual([[kid, true], [first?.kid, false]]); // F64: which key signs now
      expect(listed?.[0]?.signsFrom).toBe(clock.now().toISOString()); // its grace ended just now
      // F65: the URL to register at the provider, said by the API from its public URL; a provider with a client secret has none.
      expect(identityProviderListSchema.parse((await http.get('/v1/identity-providers').set(admin).expect(200)).body).items[0]?.keySetUrl).toBe('https://api.desk.example.com/v1/auth/oidc/default/acme-okta/jwks');
      const inUse = await http.delete(`/v1/identity-providers/${id}/client-keys/${kid}`).set(admin);
      expect([inUse.status, problemDetailsSchema.parse(inUse.body).code]).toEqual([409, 'CLIENT_KEY_IN_USE']);
      await http.delete(`/v1/identity-providers/${id}/client-keys/${first?.kid ?? ''}`).set(admin).expect(204);
      expect((await published()).keys.map((key) => key.kid)).toEqual([kid]);
    });

    // F39: Entra ID takes an uploaded certificate. Each key is certified by itself: `x5c` in the key set, and a PEM for the TENANT_ADMIN to download.
    it('certifies each client key: x5c and its thumbprint in the key set, the PEM to the tenant admin only', async () => {
      const id = await configurePkj();
      const [key] = (await published()).keys;
      const der = Buffer.from(key?.x5c?.[0] ?? '', 'base64');
      const fromKeySet = new X509Certificate(der);
      expect(fromKeySet.publicKey.export({ format: 'jwk' })).toMatchObject({ kty: 'RSA', n: key?.n, e: key?.e });
      expect(key?.['x5t#S256']).toBe(createHash('sha256').update(der).digest('base64url'));
      const pem = await http.get(`/v1/identity-providers/${id}/client-keys/${key?.kid ?? ''}/certificate`).set(admin).buffer(true).parse((res, done) => {
        let text = '';
        res.on('data', (chunk: Buffer) => { text += chunk.toString('utf8'); });
        res.on('end', () => done(null, text));
      });
      expect([pem.status, pem.headers['content-type'], pem.headers['content-disposition']]).toEqual([200, expect.stringMatching(/^application\/x-pem-file/), `attachment; filename="acme-okta-${key?.kid ?? ''}.pem"`]);
      expect(new X509Certificate(String(pem.body)).fingerprint256).toBe(fromKeySet.fingerprint256);
      expect(new X509Certificate(String(pem.body)).subject).toBe(`O=Tasuke Desk\nOU=${key?.kid ?? ''}\nCN=acme-okta`);
      const listed = identityProviderListSchema.parse((await http.get('/v1/identity-providers').set(admin).expect(200)).body).items[0]?.clientKeys?.[0];
      expect(listed?.certificateExpiresAt).toBe(new Date(fromKeySet.validTo).toISOString());
      const unknown = await http.get(`/v1/identity-providers/${id}/client-keys/nope/certificate`).set(admin);
      expect([unknown.status, unknown.headers['content-type'], problemDetailsSchema.parse(unknown.body).code]).toEqual([404, expect.stringMatching(/^application\/problem\+json/), 'CLIENT_KEY_NOT_FOUND']);
      // F56: the document says what the route answers: the certificate as PEM, every failure as Problem Details.
      const openapi = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8')) as { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, unknown> }> }>> };
      const documented = Object.entries(openapi.paths['/v1/identity-providers/{id}/client-keys/{kid}/certificate']?.['get']?.responses ?? {}).map(([status, response]) => [status, Object.keys(response.content ?? {})]);
      expect(documented).toEqual(['200', '401', '403', '404', '422', '500'].map((status) => [status, [status === '200' ? 'application/x-pem-file' : 'application/problem+json']]));
      const ada = { Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(adaId, TEST_TENANT_ID)).accessToken}` };
      const refused = await http.get(`/v1/identity-providers/${id}/client-keys/${key?.kid ?? ''}/certificate`).set(ada);
      expect(refused.status).toBe(403);
    });

    it('publishes nothing for an organization, a provider or a method that has no client keys: 404', async () => {
      await configure('client_secret_basic');
      for (const path of ['/v1/auth/oidc/nobody/acme-okta/jwks', '/v1/auth/oidc/default/acme-okta/jwks', '/v1/auth/oidc/default/acme-entra/jwks']) {
        const res = await http.get(path);
        expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([404, 'IDENTITY_PROVIDER_NOT_FOUND']);
      }
    });

    // F49: the URL's organization decides. Only Globex has a provider with this slug and published keys: a lookup that ignored the organization would serve them under
    // the default organization's URL, so that URL answering 404 while Globex's answers 200 is what tells the two apart.
    it('serves a provider\'s keys under its own organization\'s URL only, never under another organization\'s', async () => {
      expectOk(await testApp.get<TenantRepository>(TENANT_REPOSITORY).save(expectOk(Tenant.create({ id: OTHER_TENANT_ID, slug: 'globex', name: 'Globex' }, testApp.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)))));
      await testApp.get<TenantContext>(TENANT_CONTEXT).run(OTHER_TENANT_ID, async () => {
        const ctx = testApp.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } });
        const key = expectOk(await testApp.get<ClientKeyFactory>(CLIENT_KEY_FACTORY).create({ tenantId: OTHER_TENANT_ID, slug: 'acme-okta' }, ctx.now));
        const provider = expectOk(AgentIdentityProvider.createOidc({
          kind: 'OIDC', slug: 'acme-okta', displayName: 'Globex', issuer: ISSUER, clientId: 'globex-okta', credentials: { method: 'private_key_jwt', keys: [key] }, redirectUris: [CALLBACK],
          allowedDomains: [], jit: NO_JIT, endpoints: { authorizationEndpoint: `${ISSUER}/authorize`, tokenEndpoint: `${ISSUER}/token`, jwksUri: `${ISSUER}/keys` },
        }, ctx));
        expectOk(await testApp.get<AgentIdentityProviderRepository>(AGENT_IDENTITY_PROVIDER_REPOSITORY).save(provider));
      });
      const elsewhere = await http.get('/v1/auth/oidc/default/acme-okta/jwks');
      expect([elsewhere.status, problemDetailsSchema.parse(elsewhere.body).code]).toEqual([404, 'IDENTITY_PROVIDER_NOT_FOUND']);
      const own = await http.get('/v1/auth/oidc/globex/acme-okta/jwks').expect(200);
      expect(clientJwksSchema.parse(own.body).keys).toHaveLength(1);
    });
  });

  describe('JIT provisioning (ADR-0046 §13)', () => {
    const withJit = async (enabled: boolean): Promise<void> => {
      idp.register({ clientId: 'tasuke-jit', method: 'client_secret_post', secret: SECRET });
      await http.post('/v1/identity-providers').set(admin).send({
        kind: 'OIDC', slug: 'acme-jit', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke-jit', clientAuthMethod: 'client_secret_post', clientSecret: SECRET, redirectUris: [CALLBACK],
        jit: { enabled, allowedDomains: ['acme.example.com'] },
      }).expect(201);
    };
    const grace = { subject: 'subject-of-grace', claims: { email: 'grace@acme.example.com', email_verified: true, name: 'Grace Hopper' } };

    it('creates the agent of a first sign-in with an allowed, verified domain: no roles, no teams, no admin mark; the next sign-in finds it', async () => {
      await withJit(true);
      const session = agentSessionSchema.parse((await signIn(grace, 'acme-jit')).body);
      const me = await http.get('/v1/me').set({ Authorization: `Bearer ${session.accessToken}` }).expect(200);
      expect(me.body).toMatchObject({ kind: 'AGENT', displayName: 'Grace Hopper', platformAdmin: false, memberships: [] });
      await signIn(grace, 'acme-jit').then((res) => expect(res.status).toBe(201));
      expect(await connection().collection('agents').countDocuments({ displayName: 'Grace Hopper' })).toBe(1);
      const events = await connection().collection('outbox').find({ type: 'identity.agent-provisioned' }).toArray();
      expect(events).toHaveLength(1);
      expect(JSON.stringify(await connection().collection('outbox').find({}).toArray())).not.toContain('grace@');
    });

    // F51 (d): on the real replica set, two first sign-ins of one person at once create one agent and both open a session for it.
    it('creates one agent for two concurrent first sign-ins, and both sign in as it', async () => {
      await withJit(true);
      const returns = [];
      for (let n = 0; n < 2; n += 1) {
        const { authorizationUrl } = oidcAuthorizationSchema.parse((await startSignIn({ provider: 'acme-jit', redirectUri: CALLBACK }).expect(201)).body);
        returns.push(idp.authorize(authorizationUrl, grace));
      }
      const results = await Promise.all(returns.map(({ state, code }) => http.post('/v1/auth/oidc/sessions').send({ state, code })));
      expect(results.map((res) => res.status)).toEqual([201, 201]);
      const ids = await Promise.all(results.map(async (res) => (await http.get('/v1/me').set({ Authorization: `Bearer ${agentSessionSchema.parse(res.body).accessToken}` }).expect(200)).body.id as string));
      expect(ids[0]).toBe(ids[1]);
      expect(await connection().collection('agents').countDocuments({ displayName: 'Grace Hopper' })).toBe(1);
    });

    it('creates nobody when JIT is off (the default)', async () => {
      await withJit(false);
      generic401(await signIn(grace, 'acme-jit'));
      expect(await connection().collection('agents').countDocuments()).toBe(2); // the tenant admin and Ada of every test
    });

    it('creates nobody for another domain, or for an e-mail the provider did not verify', async () => {
      await withJit(true);
      generic401(await signIn({ subject: 's-1', claims: { email: 'mallory@other.example.com', email_verified: true } }, 'acme-jit'));
      generic401(await signIn({ subject: 's-2', claims: { email: 'mallory@acme.example.com', email_verified: false } }, 'acme-jit'));
      expect(await connection().collection('agents').countDocuments()).toBe(2);
    });
  });

  it('sends the browser to the provider with PKCE S256, a state and a nonce, and keeps nothing secret in the attempt', async () => {
    await configure('client_secret_basic');
    const res = await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201);
    const url = new URL(oidcAuthorizationSchema.parse(res.body).authorizationUrl);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: 'code', client_id: 'tasuke-acme-entra', redirect_uri: CALLBACK, code_challenge_method: 'S256', scope: 'openid email profile' });
    const [stored] = await testApp.get<Connection>(DIRECTORY_CONNECTION).collection('agent_sign_in_attempts').find({}).toArray();
    const text = JSON.stringify(stored);
    for (const name of ['state', 'nonce']) expect(text).not.toContain(url.searchParams.get(name) ?? '?');
    expect(text).not.toContain(SECRET);
  });

  it('asks the provider for its account chooser only when the start says so, with the fixed value select_account (T4)', async () => {
    await configure('client_secret_basic');
    const chooser = new URL(oidcAuthorizationSchema.parse((await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK, selectAccount: true }).expect(201)).body).authorizationUrl);
    expect(chooser.searchParams.getAll('prompt')).toEqual(['select_account']);
    const plain = new URL(oidcAuthorizationSchema.parse((await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201)).body).authorizationUrl);
    expect(plain.searchParams.has('prompt')).toBe(false);
    await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK, selectAccount: 'login' }).expect(422);
  });

  it('uses the state once: the same return again is the generic 401', async () => {
    await configure('client_secret_basic');
    await link('acme-entra', 'subject-of-ada');
    const { authorizationUrl } = oidcAuthorizationSchema.parse((await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201)).body);
    const { code, state } = idp.authorize(authorizationUrl, { subject: 'subject-of-ada' });
    await http.post('/v1/auth/oidc/sessions').send({ state, code }).expect(201);
    generic401(await http.post('/v1/auth/oidc/sessions').send({ state, code }));
  });

  it('refuses a return after the attempt expired (ten minutes)', async () => {
    await configure('client_secret_basic');
    await link('acme-entra', 'subject-of-ada');
    const { authorizationUrl } = oidcAuthorizationSchema.parse((await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201)).body);
    const { code, state } = idp.authorize(authorizationUrl, { subject: 'subject-of-ada' });
    clock.advance({ seconds: 601 });
    generic401(await http.post('/v1/auth/oidc/sessions').send({ state, code }));
  });

  it('refuses an ID token without the nonce of the attempt, and an identity no agent holds', async () => {
    await configure('client_secret_basic');
    await link('acme-entra', 'subject-of-ada');
    generic401(await signIn({ subject: 'subject-of-ada', nonce: 'a-nonce-of-another-attempt' }));
    generic401(await signIn({ subject: 'nobody-here' }));
  });

  it('refuses to start for an unknown provider, an unknown organization or a redirect URI the provider did not register, with the same generic 401', async () => {
    await configure('client_secret_basic');
    generic401(await startSignIn({ provider: 'unknown', redirectUri: CALLBACK }));
    generic401(await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK, tenant: 'globex' }));
    generic401(await startSignIn({ provider: 'acme-entra', redirectUri: 'https://evil.example.com/auth/callback' }));
    expect(await testApp.get<Connection>(DIRECTORY_CONNECTION).collection('agent_sign_in_attempts').countDocuments()).toBe(0);
  });

  // F83a: single mode reaches the default organization only without a slug; its reserved slug `default` names none (S9).
  it('refuses to start for the slug of the default organization with the same generic 401, and starts without a slug', async () => {
    await configure('client_secret_basic');
    generic401(await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK, tenant: 'default' }));
    expect(await testApp.get<Connection>(DIRECTORY_CONNECTION).collection('agent_sign_in_attempts').countDocuments()).toBe(0);
    await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201);
  });

  it('never takes an ID token of an OIDC provider at the token exchange or the session opening: it is bound to an attempt', async () => {
    await configure('client_secret_basic');
    await link('acme-entra', 'subject-of-ada');
    const idToken = await idp.idTokenFor('tasuke-acme-entra', 'subject-of-ada'); // signed by the provider, for this client, for an agent who exists
    generic401(await http.post('/v1/auth/exchange').send({ subjectToken: idToken }));
    generic401(await http.post('/v1/auth/sessions').send({ subjectToken: idToken }));
  });

  it('ends the sessions opened through the provider when it is disabled (ADR-0046 §12)', async () => {
    const id = await configure('client_secret_basic');
    await link('acme-entra', 'subject-of-ada');
    const session = agentSessionSchema.parse((await signIn({ subject: 'subject-of-ada' })).body);
    await http.delete(`/v1/identity-providers/${id}/enabled`).set(admin).expect(204);
    generic401(await http.post('/v1/auth/sessions/refresh').send({ refreshToken: session.refreshToken }));
    generic401(await startSignIn({ provider: 'acme-entra', redirectUri: CALLBACK }));
  });

  // ADR-0102 §4.4: the agent links another account through the same code flow, bound to the agent of the session; no session is opened.
  describe('linking another identity: POST /v1/me/identities/link and its callback', () => {
    const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
    const startLink = async (who: Headers): Promise<string> => {
      const res = await http.post('/v1/me/identities/link').set(who).send({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201);
      expect(res.headers['cache-control']).toBe('no-store');
      return oidcAuthorizationSchema.parse(res.body).authorizationUrl;
    };

    it('links the account Ada proves at the provider, with the account chooser, and she signs in with it afterwards', async () => {
      await configure('client_secret_basic');
      const ada = await tokenOf(adaId);
      const authorizationUrl = await startLink(ada);
      expect(new URL(authorizationUrl).searchParams.get('prompt')).toBe('select_account');
      const { code, state } = idp.authorize(authorizationUrl, { subject: 'ada-linked-subject' });
      await http.post('/v1/me/identities/link/callback').set(ada).send({ state, code }).expect(204);
      expect((await signIn({ subject: 'ada-linked-subject' })).status).toBe(201);
    });

    it('refuses the return to another agent than the one that started it, and the attempt is spent', async () => {
      await configure('client_secret_basic');
      const ada = await tokenOf(adaId);
      const grace = await tokenOf(expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Grace' })).agentId);
      const { code, state } = idp.authorize(await startLink(ada), { subject: 'ada-linked-subject' });
      const refused = await http.post('/v1/me/identities/link/callback').set(grace).send({ state, code }).expect(422);
      expect(problemDetailsSchema.parse(refused.body).code).toBe('IDENTITY_LINK_REFUSED');
      await http.post('/v1/me/identities/link/callback').set(ada).send({ state, code }).expect(422);
      generic401(await signIn({ subject: 'ada-linked-subject' })); // nothing was linked
    });

    it('never signs anybody in with the return of a link', async () => {
      await configure('client_secret_basic');
      const { code, state } = idp.authorize(await startLink(await tokenOf(adaId)), { subject: 'ada-linked-subject' });
      generic401(await http.post('/v1/auth/oidc/sessions').send({ state, code }));
    });
  });
});
