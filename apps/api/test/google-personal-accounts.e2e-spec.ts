import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { agentSessionSchema, identityProviderCreatedSchema, oidcAuthorizationSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const CALLBACK = 'https://solo.desk.example.com/auth/callback';
const SECRET = 'CANARY-GOOGLE-SECRET';
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

/**
 * F52, ADR-0047: an organization of one person who works with Gmail signs in through the GOOGLE kind (personal Google accounts): Google's issuer, no Workspace `hd`. The
 * generic OIDC kind refuses Google's issuer (so `hd` cannot be bypassed), and JIT never provisions by a public e-mail domain: such an agent enters once an admin links it.
 */
describe('personal Google accounts through the app (F52, ADR-0047)', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let idp: OidcTestProvider;
  let admin: Record<string, string>;

  beforeAll(async () => {
    const clock = new FakeClock(TTL_SAFE_EPOCH);
    idp = await OidcTestProvider.start('https://accounts.google.com', clock); // the in-process provider plays Google's issuer
    idp.register({ clientId: '1.apps.googleusercontent.com', method: 'client_secret_basic', secret: SECRET });
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
      oidcFetch: idp.fetch,
    });
    http = request(testApp.app.getHttpServer());
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Tenant Admin' }));
    await testApp.get<Connection>(MONGO_CONNECTION).collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });
    admin = { Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  });
  afterAll(async () => {
    await testApp.close();
  });

  const google = { kind: 'GOOGLE', slug: 'google', displayName: 'Google', clientId: '1.apps.googleusercontent.com', clientSecret: SECRET, redirectUris: [CALLBACK] };

  it('refuses Google\'s issuer on a generic OIDC provider, pointing to the Google kinds', async () => {
    for (const issuer of ['https://accounts.google.com', 'https://accounts.google.com/']) {
      const res = await http.post('/v1/identity-providers').set(admin).send({ ...google, kind: 'OIDC', slug: 'sneaky', issuer });
      const problem = problemDetailsSchema.parse(res.body);
      expect([res.status, problem.code, problem.detail]).toEqual([422, 'INVALID_IDENTITY_PROVIDER_DATA', expect.stringMatching(/GOOGLE .*GOOGLE_WORKSPACE/)]);
    }
  });

  // F60: JIT is not available on GOOGLE at all, not even for a corporate domain: anybody can open a personal account on a corporate address.
  it.each([['a public e-mail domain', 'gmail.com'], ['a corporate domain', 'acme.example.com']])('refuses JIT by %s', async (_, domain) => {
    const res = await http.post('/v1/identity-providers').set(admin).send({ ...google, slug: 'google-jit', jit: { enabled: true, allowedDomains: [domain] } });
    const problem = problemDetailsSchema.parse(res.body);
    expect([res.status, problem.code, problem.detail]).toEqual([422, 'INVALID_IDENTITY_PROVIDER_DATA', expect.stringMatching(/^Invalid identity provider data: jit\./)]);
  });

  it('signs in a personal Google account once an admin linked it, with no hd anywhere', async () => {
    identityProviderCreatedSchema.parse((await http.post('/v1/identity-providers').set(admin).send(google).expect(201)).body);
    const signIn = async (): Promise<request.Response> => {
      const { authorizationUrl } = oidcAuthorizationSchema.parse((await http.post('/v1/auth/oidc/authorizations').send({ provider: 'google', redirectUri: CALLBACK }).expect(201)).body);
      expect(new URL(authorizationUrl).searchParams.has('hd')).toBe(false);
      const { code, state } = idp.authorize(authorizationUrl, { subject: 'gmail-subject', claims: { email: 'solo@gmail.com', email_verified: true, name: 'Solo' } });
      return http.post('/v1/auth/oidc/sessions').send({ state, code });
    };
    expect((await signIn()).status).toBe(401); // nobody holds the identity, and JIT cannot provision a gmail.com address
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Solo' }));
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: root, agentId, provider: 'google', subject: 'gmail-subject' }));
    const session = agentSessionSchema.parse((await signIn().then((res) => { expect(res.status).toBe(201); return res; })).body);
    expect((await http.get('/v1/me').set({ Authorization: `Bearer ${session.accessToken}` }).expect(200)).body).toMatchObject({ kind: 'AGENT', id: agentId });
  });
});
