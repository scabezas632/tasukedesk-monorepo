import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { identityProviderCreatedSchema, identityProviderListSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { GuardedFetch } from '../src/shared/infrastructure/jose/guarded-jwks-fetch.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { clearDirectory } from './support/directory.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;

const ISSUER = 'https://login.acme.example.com';
const CALLBACK = 'https://acme.desk.example.com/auth/callback';
const SECRET = 'CANARY-CLIENT-SECRET';
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const OIDC = { kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme staff', issuer: ISSUER, clientId: 'tasuke-staff', clientSecret: SECRET, redirectUris: [CALLBACK] } as const;
const GOOGLE = { kind: 'GOOGLE_WORKSPACE', slug: 'google', displayName: 'Google', clientId: '1.apps.googleusercontent.com', clientSecret: SECRET, redirectUris: [CALLBACK], allowedDomains: ['acme.example.com'] } as const;

/** The discovery documents of the issuers this file knows, served without a network; anything else is a 404. */
function discoveryOf(issuer: string): Record<string, unknown> {
  const origin = new URL(issuer).origin;
  return { issuer, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, jwks_uri: `${origin}/keys`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'] };
}
const requested: string[] = [];
const oidcFetch: GuardedFetch = async (url) => {
  requested.push(url);
  const documents: Record<string, Record<string, unknown>> = {
    [`${ISSUER}/.well-known/openid-configuration`]: discoveryOf(ISSUER),
    'https://accounts.google.com/.well-known/openid-configuration': discoveryOf('https://accounts.google.com'),
  };
  const document = documents[url];
  return Promise.resolve(document === undefined ? new Response('not found', { status: 404 }) : new Response(JSON.stringify(document), { status: 200 }));
};

/**
 * The OIDC and Google Workspace providers of an organization through the real app (ADR-0046 §1-§4, §11): the API discovers the issuer through its guarded fetch (here a
 * local one), seals the client secret with the installation's master key and never shows it again; without a master key it refuses them and keeps serving bridges.
 */
describe.each<[string, boolean]>([
  ['with a master key', true],
  ['without a master key', false],
])('OIDC identity providers through the app, %s', (_, withKey) => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let admin: Headers;

  beforeAll(async () => {
    testApp = await createTestApp({
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      secretSealing: { keyring: withKey ? { activeKeyId: 'k2026', keys: [{ id: 'k2026', key: randomBytes(32) }] } : undefined },
      oidcFetch,
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  beforeEach(async () => {
    requested.length = 0;
    await Promise.all(['agents', 'agent_identity_providers', 'platform_admin_guard', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    await clearDirectory(testApp);
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Tenant Admin' }));
    await connection().collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });
    admin = { Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  });

  const create = (body: object) => http.post('/v1/identity-providers').set(admin).send(body);
  const problem = (res: request.Response, status: number, code: string): void => {
    expect([res.status, res.headers['content-type']]).toEqual([status, expect.stringMatching(/^application\/problem\+json/)]);
    expect(problemDetailsSchema.parse(res.body).code).toBe(code);
  };

  if (!withKey) {
    it('refuses the OIDC kinds with 409 SECRET_SEALING_NOT_CONFIGURED, asking the issuer nothing, and still creates a bridge', async () => {
      problem(await create(OIDC), 409, 'SECRET_SEALING_NOT_CONFIGURED');
      problem(await create(GOOGLE), 409, 'SECRET_SEALING_NOT_CONFIGURED');
      expect(requested).toEqual([]);
      await create({ kind: 'BRIDGE', slug: 'acme-sso', displayName: 'Acme', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` }).expect(201);
    });
    return;
  }

  it('creates an OIDC provider from its issuer\'s discovery, lists its settings and never its secret, and keeps the secret only sealed', async () => {
    const res = await create(OIDC).expect(201);
    const { id } = identityProviderCreatedSchema.parse(res.body);
    expect(requested).toEqual([`${ISSUER}/.well-known/openid-configuration`]);
    const listed = await http.get('/v1/identity-providers').set(admin).expect(200);
    expect(identityProviderListSchema.parse(listed.body).items).toEqual([
      {
        id, slug: 'acme-entra', kind: 'OIDC', displayName: 'Acme staff', managedBy: 'TENANT', enabled: true, issuer: ISSUER, jwksUri: 'https://login.acme.example.com/keys', ssoUrl: null,
        createdAt: expect.any(String) as string, clientId: 'tasuke-staff', clientAuthMethod: 'client_secret_basic', redirectUris: [CALLBACK], allowedDomains: [],
        jit: { enabled: false, allowedDomains: [] }, authorizationEndpoint: 'https://login.acme.example.com/authorize', tokenEndpoint: 'https://login.acme.example.com/token',
        accountManagementUrl: null,
      },
    ]);
    expect(JSON.stringify([res.body, listed.body])).not.toContain(SECRET);
    const stored = JSON.stringify(await connection().collection('agent_identity_providers').findOne({ slug: 'acme-entra' }));
    expect(stored).not.toContain(SECRET);
    expect(stored).toMatch(/"clientSecret":"v1\.k2026\./);
    expect(JSON.stringify(await connection().collection('outbox').find({}).toArray())).not.toContain(SECRET);
  });

  it('creates a Google Workspace provider on Google\'s issuer', async () => {
    await create(GOOGLE).expect(201);
    expect(requested).toEqual(['https://accounts.google.com/.well-known/openid-configuration']);
  });

  it('replaces the settings keeping the sealed secret when none is sent, and refuses another issuer (409)', async () => {
    const { id } = identityProviderCreatedSchema.parse((await create(OIDC).expect(201)).body);
    const before = await connection().collection('agent_identity_providers').findOne({ slug: 'acme-entra' });
    const settings = { displayName: OIDC.displayName, issuer: OIDC.issuer, clientId: OIDC.clientId, redirectUris: OIDC.redirectUris };
    await http.put(`/v1/identity-providers/${id}`).set(admin).send({ ...settings, displayName: 'Acme people', clientAuthMethod: 'client_secret_post' }).expect(204);
    const after = await connection().collection('agent_identity_providers').findOne({ slug: 'acme-entra' });
    expect([after?.['displayName'], after?.['oidc']?.clientAuthMethod, after?.['oidc']?.clientSecret]).toEqual(['Acme people', 'client_secret_post', before?.['oidc']?.clientSecret]);
    problem(await http.put(`/v1/identity-providers/${id}`).set(admin).send({ ...settings, issuer: 'https://login.other.example.com' }), 409, 'IDENTITY_PROVIDER_ISSUER_IMMUTABLE');
  });

  it.each<[string, object, number, string]>([
    ['an issuer whose discovery cannot be read', { ...OIDC, issuer: 'https://login.unknown.example.com' }, 422, 'IDENTITY_PROVIDER_DISCOVERY_FAILED'],
    ['no client secret', { ...OIDC, clientSecret: undefined }, 422, 'INVALID_IDENTITY_PROVIDER_DATA'],
    ['a redirect URI on plain http', { ...OIDC, redirectUris: ['http://acme.desk.example.com/cb'] }, 422, 'INVALID_IDENTITY_PROVIDER_DATA'],
    ['a Google provider without a Workspace domain', { ...GOOGLE, allowedDomains: [] }, 422, 'INVALID_IDENTITY_PROVIDER_DATA'],
  ])('refuses %s', async (_, body, status, code) => {
    problem(await create(body), status, code);
    expect(await connection().collection('agent_identity_providers').countDocuments({ managedBy: 'TENANT' })).toBe(0);
  });
});
