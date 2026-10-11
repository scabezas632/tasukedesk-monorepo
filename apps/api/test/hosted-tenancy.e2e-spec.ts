import { randomBytes, randomUUID, generateKeyPairSync } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { accessTokenSchema, agentSessionSchema, oidcAuthorizationSchema, problemDetailsSchema, signInOptionsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { AgentIdentityProvider } from '../src/identity/domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../src/identity/domain/agent-identity-provider.repository.js';
import { NO_JIT } from '../src/identity/domain/oidc-settings.js';
import { AGENT_IDENTITY_PROVIDER_REPOSITORY } from '../src/identity/identity.tokens.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import type { SealedSecret } from '../src/shared/kernel/sealed-secret.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { JoseExternalTokenVerifier } from '../src/identity/infrastructure/jose-external-token.verifier.js';
import { DIRECTORY_COLLECTIONS } from '../src/shared/infrastructure/directory/directory.schema.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { DEFAULT_TENANT_ID } from '../src/shared/infrastructure/tenancy/default-tenant.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { TenantId } from '../src/shared/kernel/tenant-id.js';
import { Tenant } from '../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../src/tenancy/tenancy.tokens.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { configureProvider } from './support/identity-providers.js';
import { lazyUsedTokenStore } from './support/lazy-used-token-store.js';
import { expectOk } from './support/result.js';

const ISSUER = 'https://accounts.example.test';
const SUBJECT = 'external-subject-must-never-leak';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

const ACME = TenantId('00000000-0000-7000-a000-0000000000d1');
const GLOBEX = TenantId('00000000-0000-7000-a000-0000000000d2');
const GONE = TenantId('00000000-0000-7000-a000-0000000000d3');
const LEGACY = TenantId('00000000-0000-7000-a000-0000000000d4');

/**
 * S9, `TENANCY_MODE=hosted`: the multi-organization service. No default tenant exists, every sign-in names its organization by slug (the panel sends its
 * subdomain), and a slug that is reserved, unknown or of a suspended organization signs in nowhere, answered exactly like any failed sign-in.
 * The organizations are created as the operator would (S10): `acme` and `globex` are ACTIVE, `gone` is SUSPENDED, `legacy` is a slug the installation reserved
 * after the organization took it (`TENANT_RESERVED_SLUGS`, Q6). The same staff identity is an agent of each (Q1).
 */
describe('hosted mode: every sign-in names its organization (S9)', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let idpKey: CryptoKey;
  let http: ReturnType<typeof request>;
  const lines: string[] = [];

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    const pair = await generateKeyPair('ES256');
    idpKey = pair.privateKey;
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'idp-1', alg: 'ES256', use: 'sig' }] });
    testApp = await createTestApp({
      clock,
      tenancy: { mode: TenancyMode.HOSTED, reservedSlugs: ['legacy'], panelBaseUrl: 'https://desk.example.com' },
      secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => jwks),
    });
    http = request(testApp.app.getHttpServer());
    const tenants = testApp.get<TenantRepository>(TENANT_REPOSITORY);
    const reserved = testApp.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS);
    for (const [id, slug, name] of [[ACME, 'acme', 'Acme Corp'], [GLOBEX, 'globex', 'Globex'], [GONE, 'gone', 'Gone Inc']] as const) {
      expectOk(await tenants.save(expectOk(Tenant.create({ id, slug, name }, reserved))));
    }
    // A slug reserved after the organization took it: no factory makes one today, the snapshot is what such a stored tenant looks like.
    expectOk(await tenants.save(Tenant.fromSnapshot({ id: LEGACY, version: 0, slug: 'legacy', name: 'Legacy Org', status: 'ACTIVE', location: { kind: 'SHARED' } })));
    await directory().collection(DIRECTORY_COLLECTIONS.tenants).updateOne({ _id: toBinary(GONE) }, { $set: { status: 'SUSPENDED' } }); // suspension arrives with S10
    for (const tenantId of [ACME, GLOBEX, GONE, LEGACY]) {
      await configureProvider(testApp, tenantId, 'google', ISSUER);
      await testApp.get<TenantContext>(TENANT_CONTEXT).run(tenantId, async () => {
        const actor: ActorRef = { type: 'AGENT', tenantId, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
        const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor, displayName: 'Ada Lovelace' }));
        expectOk(await testApp.get(LinkAgentIdentity).execute({ actor, agentId, provider: 'google', subject: SUBJECT }));
      });
    }
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(() => {
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
    clock.advance({ seconds: 120 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const directory = (): Connection => testApp.get<Connection>(DIRECTORY_CONNECTION);
  const externalToken = (): Promise<string> => {
    const now = Math.floor(clock.now().getTime() / 1000);
    return new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: SUBJECT, jti: randomUUID(), iat: now, exp: now + 60 }).setProtectedHeader({ alg: 'ES256', kid: 'idp-1' }).sign(idpKey);
  };
  const refused = async (path: string, body: object): Promise<Record<string, unknown>> => {
    const res = await http.post(path).send(body).expect(401);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    return { ...problemDetailsSchema.parse(res.body), traceId: undefined };
  };
  const sessionsOf = (tenantId: TenantId): Promise<number> => directory().collection(DIRECTORY_COLLECTIONS.agentSessions).countDocuments({ tenantId: toBinary(tenantId) });

  it('boots without a default tenant', async () => {
    expect(await directory().collection(DIRECTORY_COLLECTIONS.tenants).countDocuments({ _id: toBinary(DEFAULT_TENANT_ID) as never })).toBe(0);
  });

  it.each([
    ['/v1/auth/exchange', 'token_exchange'],
    ['/v1/auth/sessions', 'session_open'],
  ])('POST %s without an organization is the generic 401, says why only in the log, and leaves the token unspent', async (path, door) => {
    const token = await externalToken();
    const missing = await refused(path, { subjectToken: token });
    expect(missing).toEqual(await refused(path, { subjectToken: 'not.a.token', tenant: 'acme' })); // nothing tells a missing organization from a bad token
    expect(lines).toContain(`${door}_failed reason=TENANT_REQUIRED`);
    await http.post(path).send({ subjectToken: token, tenant: 'acme' }).expect(path.endsWith('exchange') ? 200 : 201);
  });

  it('POST /v1/auth/oidc/authorizations without an organization is the generic 401', async () => {
    expect(await refused('/v1/auth/oidc/authorizations', { provider: 'google', redirectUri: 'https://acme.desk.example.com/auth/oidc/callback' })).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(lines).toContain('oidc_sign_in_start_failed reason=TENANT_REQUIRED');
  });

  it.each(['gone', 'legacy', 'default', 'nobody'])('a sign-in that names %s (suspended, reserved or unknown) is the generic 401 of an unknown organization', async (slug) => {
    const token = await externalToken();
    expect(await refused('/v1/auth/exchange', { subjectToken: token, tenant: slug })).toEqual(await refused('/v1/auth/exchange', { subjectToken: token, tenant: 'nobody' }));
    expect(await refused('/v1/auth/sessions', { subjectToken: token, tenant: slug })).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(lines).toContain('token_exchange_failed reason=UNKNOWN_TENANT');
    expect(lines.some((line) => line.includes(slug))).toBe(false); // the slug is the caller's text: never logged
  });

  it('signs in to the organization the body names, and the session lives in it', async () => {
    accessTokenSchema.parse((await http.post('/v1/auth/exchange').send({ subjectToken: await externalToken(), tenant: 'globex' }).expect(200)).body);
    const [inAcme, inGlobex] = [await sessionsOf(ACME), await sessionsOf(GLOBEX)];
    const { refreshToken } = agentSessionSchema.parse((await http.post('/v1/auth/sessions').send({ subjectToken: await externalToken(), tenant: 'acme' }).expect(201)).body);
    expect([await sessionsOf(ACME), await sessionsOf(GLOBEX)]).toEqual([inAcme + 1, inGlobex]);
    // A refresh and a logout name no organization: the session that holds the token does (the directory).
    const refreshed = agentSessionSchema.parse((await http.post('/v1/auth/sessions/refresh').send({ refreshToken }).expect(200)).body);
    await http.post('/v1/auth/sessions/revocation').send({ refreshToken: refreshed.refreshToken }).expect(204);
    await http.post('/v1/auth/sessions/refresh').send({ refreshToken: refreshed.refreshToken }).expect(401);
  });

  it('a refresh token no session holds is the generic 401, and its logout a 204: there is no default tenant to look in', async () => {
    const unknown = `tsr_${randomBytes(32).toString('base64url')}`;
    expect(await refused('/v1/auth/sessions/refresh', { refreshToken: unknown })).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(lines).toContain('session_refresh_failed reason=SESSION_INVALID');
    await http.post('/v1/auth/sessions/revocation').send({ refreshToken: unknown }).expect(204);
  });

  it('lists the sign-in options of an ACTIVE organization only; without one, or for any other slug, the same empty list', async () => {
    const options = async (query: string): Promise<unknown> => signInOptionsSchema.parse((await http.get(`/v1/auth/sign-in-options${query}`).expect(200)).body);
    expect(await options('?tenant=acme')).toEqual({ items: [{ slug: 'google', displayName: 'Staff of google', kind: 'BRIDGE', ssoUrl: `${ISSUER}/sso` }] });
    for (const query of ['', '?tenant=gone', '?tenant=legacy', '?tenant=default', '?tenant=nobody']) expect(await options(query)).toEqual({ items: [] });
  });

  // F82: an OIDC sign-in returns only to the panel subdomain of its own organization (`PANEL_BASE_URL`), even to a callback the provider also registered elsewhere.
  describe('the redirect URI of an OIDC sign-in', () => {
    const ACME_CALLBACK = 'https://acme.desk.example.com/auth/oidc/callback';
    const GLOBEX_CALLBACK = 'https://globex.desk.example.com/auth/oidc/callback';

    beforeAll(async () => {
      await testApp.get<TenantContext>(TENANT_CONTEXT).run(ACME, async () => {
        const ctx = testApp.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: { type: 'SYSTEM', tenantId: ACME, reason: 'test' } });
        const issuer = 'https://login.acme.example.com';
        const provider = expectOk(AgentIdentityProvider.createOidc({
          kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme', issuer, clientId: 'tasuke-staff', credentials: { method: 'client_secret_basic', secret: 'sealed' as SealedSecret },
          redirectUris: [ACME_CALLBACK, GLOBEX_CALLBACK, 'https://desk.example.com/auth/oidc/callback'], allowedDomains: [], jit: NO_JIT,
          endpoints: { authorizationEndpoint: `${issuer}/authorize`, tokenEndpoint: `${issuer}/token`, jwksUri: `${issuer}/keys` },
        }, ctx));
        expectOk(await testApp.get<AgentIdentityProviderRepository>(AGENT_IDENTITY_PROVIDER_REPOSITORY).save(provider));
      });
    });

    it('starts with a registered redirect URI on the organization\'s own panel subdomain', async () => {
      const res = await http.post('/v1/auth/oidc/authorizations').send({ provider: 'acme-entra', redirectUri: ACME_CALLBACK, tenant: 'acme' }).expect(201);
      expect(new URL(oidcAuthorizationSchema.parse(res.body).authorizationUrl).searchParams.get('redirect_uri')).toBe(ACME_CALLBACK);
    });

    it.each([
      ['another organization\'s panel', GLOBEX_CALLBACK],
      ['the base domain', 'https://desk.example.com/auth/oidc/callback'],
    ])('refuses a registered redirect URI on %s with the generic 401', async (_, redirectUri) => {
      expect(await refused('/v1/auth/oidc/authorizations', { provider: 'acme-entra', redirectUri, tenant: 'acme' })).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
      expect(lines).toContain('oidc_sign_in_start_failed reason=REDIRECT_URI_NOT_ALLOWED provider=acme-entra');
    });
  });

  describe('GET /v1/tenants/by-slug/{slug}: the organization of a panel subdomain', () => {
    const problemOf = async (slug: string): Promise<Record<string, unknown>> => {
      const res = await http.get(`/v1/tenants/by-slug/${slug}`).expect(404);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      return { ...problemDetailsSchema.parse(res.body), traceId: undefined, instance: undefined }; // the trace and the path are the request's own
    };

    it('answers an ACTIVE organization with its slug and name only, briefly cacheable', async () => {
      const res = await http.get('/v1/tenants/by-slug/acme').expect(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      expect(res.body).toEqual({ slug: 'acme', name: 'Acme Corp' });
    });

    it('answers a suspended, reserved or unknown slug with the same 404, never naming it', async () => {
      const unknown = await problemOf('nobody');
      expect(unknown).toMatchObject({ status: 404, code: 'TENANT_NOT_FOUND' });
      for (const slug of ['gone', 'legacy', 'default']) {
        expect(await problemOf(slug)).toEqual(unknown);
      }
      expect(JSON.stringify(unknown)).not.toMatch(/nobody|gone|legacy/);
    });

    it('needs no credentials', async () => {
      await http.get('/v1/tenants/by-slug/acme').set('Authorization', 'Bearer garbage').expect(200);
    });
  });
});
