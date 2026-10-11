import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { agentSessionSchema, identityProviderListSchema, oidcAuthorizationSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../src/config/env.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { AgentAuthConfig, AgentIdentityProviderConfig } from '../src/identity/infrastructure/config/agent-auth.config.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp, uriFor } from './support/app.js';
import type { TestApp } from './support/app.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/** The OIDC face of the dev identity provider: on this machine, plain http, its own issuer next to the bridge's (`http://localhost:4010`). */
const ISSUER = 'http://localhost:4010/oidc';
const CALLBACK = 'http://localhost:3001/auth/oidc/callback';
const SECRET = 'CANARY-ENV-CLIENT-SECRET';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const BRIDGE = { name: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/.well-known/jwks.json', audience: 'tasuke-agent' } as const;
const OIDC: AgentIdentityProviderConfig = {
  kind: 'OIDC', name: 'dev-oidc', displayName: 'Dev OIDC', issuer: ISSUER, clientId: 'tasuke-dev', clientSecret: SECRET, clientAuthMethod: 'client_secret_basic',
  redirectUris: [CALLBACK], allowedDomains: [], jit: { enabled: false, allowedDomains: [] },
};
const auth = (...providers: AgentAuthConfig['providers']): AgentAuthConfig => ({ providers, tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } });
const db = (app: TestApp): Connection => app.get<Connection>(MONGO_CONNECTION);
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };

/**
 * F38: single mode can sign agents in through OIDC with config-as-code. An OIDC entry of `AGENT_IDENTITY_PROVIDERS` becomes a provider of the default tenant managed by the
 * environment, its secret sealed at boot, its issuer discovered under the installation's URL rule (so local development reaches the dev identity provider on loopback http),
 * read-only through the API. Without a master key the boot fails naming the variables only.
 */
describe('OIDC providers of the environment (single mode, F38)', () => {
  const apps: TestApp[] = [];
  afterAll(async () => {
    for (const app of apps.reverse()) await app.close().catch(() => undefined);
  });

  it('sign an agent in through the code flow on loopback http, and are read-only through the API', async () => {
    const clock = new FakeClock(TTL_SAFE_EPOCH);
    const idp = await OidcTestProvider.start(ISSUER, clock);
    idp.register({ clientId: 'tasuke-dev', method: 'client_secret_basic', secret: SECRET });
    const app = await createTestApp({ clock, agentAuth: auth(BRIDGE, OIDC), secretSealing: sealing, oidcFetch: idp.fetch });
    apps.push(app);
    const http = request(app.app.getHttpServer());
    const { agentId: adminId } = expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName: 'Tenant Admin' }));
    const admin = { Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(adminId, TEST_TENANT_ID)).accessToken}` };
    await db(app).collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });

    const items = identityProviderListSchema.parse((await http.get('/v1/identity-providers').set(admin).expect(200)).body).items;
    const listed = items.find((item) => item.slug === 'dev-oidc');
    expect(listed).toMatchObject({ kind: 'OIDC', managedBy: 'ENVIRONMENT', enabled: true, issuer: ISSUER, redirectUris: [CALLBACK], tokenEndpoint: 'http://localhost:4010/token' });
    expect(JSON.stringify(items)).not.toContain(SECRET);
    for (const edit of [
      await http.put(`/v1/identity-providers/${listed?.id ?? ''}`).set(admin).send({ displayName: 'Mine', issuer: ISSUER, clientId: 'tasuke-dev', redirectUris: [CALLBACK] }),
      await http.delete(`/v1/identity-providers/${listed?.id ?? ''}/enabled`).set(admin),
    ]) expect([edit.status, problemDetailsSchema.parse(edit.body).code]).toEqual([409, 'IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT']);

    const { agentId: adaId } = expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName: 'Ada' }));
    expectOk(await app.get(LinkAgentIdentity).execute({ actor: root, agentId: adaId, provider: 'dev-oidc', subject: 'subject-of-ada' }));
    const { authorizationUrl } = oidcAuthorizationSchema.parse((await http.post('/v1/auth/oidc/authorizations').send({ provider: 'dev-oidc', redirectUri: CALLBACK }).expect(201)).body);
    const { code, state } = idp.authorize(authorizationUrl, { subject: 'subject-of-ada' });
    const session = agentSessionSchema.parse((await http.post('/v1/auth/oidc/sessions').send({ state, code }).expect(201)).body);
    expect((await http.get('/v1/me').set({ Authorization: `Bearer ${session.accessToken}` }).expect(200)).body).toMatchObject({ kind: 'AGENT', id: adaId });
    expect(idp.requests).toEqual(expect.arrayContaining([`GET ${ISSUER}/.well-known/openid-configuration`, 'POST http://localhost:4010/token']));
  });

  it('keep the boot writing nothing new when nothing changed, the stored sealed secret kept', async () => {
    const idp = await OidcTestProvider.start(ISSUER, new FakeClock(TTL_SAFE_EPOCH));
    const first = await createTestApp({ agentAuth: auth(OIDC), secretSealing: sealing, oidcFetch: idp.fetch });
    apps.push(first);
    const stored = await db(first).collection('agent_identity_providers').findOne({ slug: 'dev-oidc' });
    const again = await createTestApp({ agentAuth: auth(OIDC), secretSealing: sealing, oidcFetch: idp.fetch, uri: uriFor(first.dbName) });
    apps.push(again);
    const reread = await db(again).collection('agent_identity_providers').findOne({ slug: 'dev-oidc' });
    expect([reread?.['version'], reread?.['oidc']?.clientSecret]).toEqual([stored?.['version'], stored?.['oidc']?.clientSecret]);
    expect(String(reread?.['oidc']?.clientSecret)).not.toContain(SECRET);
  });

  it('fail the boot naming the variables only when there is no master key', async () => {
    const idp = await OidcTestProvider.start(ISSUER, new FakeClock(TTL_SAFE_EPOCH));
    const failure = await createTestApp({ agentAuth: auth(BRIDGE, OIDC), oidcFetch: idp.fetch }).then(
      (app) => {
        apps.push(app);
        return undefined;
      },
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(InvalidEnvironmentError);
    expect((failure as Error).message).toBe('Invalid environment configuration: AGENT_IDENTITY_PROVIDERS, SECRET_SEALING_KEYS, SECRET_SEALING_ACTIVE_KEY_ID');
  });
});
