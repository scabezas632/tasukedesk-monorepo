import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { firstStepsSchema, identityProviderCreatedSchema, identityProviderListSchema, justInTimeEnabledSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { GuardedFetch } from '../src/shared/infrastructure/jose/guarded-jwks-fetch.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { CreateTeam } from '../src/products/application/create-team.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const ISSUER = 'https://login.acme.example.com';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const oidcFetch: GuardedFetch = (url) => {
  const origin = new URL(ISSUER).origin;
  const document = { issuer: ISSUER, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, jwks_uri: `${origin}/keys`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'] };
  return Promise.resolve(url === `${ISSUER}/.well-known/openid-configuration` ? new Response(JSON.stringify(document), { status: 200 }) : new Response('not found', { status: 404 }));
};

/** SP-13d through the real app: the «Primeros pasos» of a claimed self-hosted installation, each step from the organization's real state, and the one-click JIT. */
describe('the first steps of the installation: /v1/installation/first-steps', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let admin: Headers;
  let adminId: string;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, oidcFetch, secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } } });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const connection = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string, email?: string): Promise<string> => expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName, ...(email === undefined ? {} : { email }) })).agentId;
  const steps = async (headers: Headers = admin) => firstStepsSchema.parse((await http.get('/v1/installation/first-steps').set(headers).expect(200)).body);
  const doneOf = async (): Promise<Record<string, boolean>> => Object.fromEntries((await steps()).steps.map((step) => [step.id, step.done]));

  beforeEach(async () => {
    await Promise.all(['agents', 'agent_identity_providers', 'products', 'teams', 'platform_admin_guard', 'installation_settings', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    adminId = await anAgent('Installer', 'Ana@Acme.Example.com');
    await connection().collection('agents').updateOne({ displayName: 'Installer' }, { $set: { tenantAdmin: true } });
    admin = await tokenOf(adminId);
  });

  it('starts all pending, with the administrator\'s e-mail domain and never the address', async () => {
    const res = await http.get('/v1/installation/first-steps').set(admin).expect(200);

    expect(firstStepsSchema.parse(res.body)).toEqual({
      dismissed: false,
      steps: ['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS'].map((id) => ({ id, done: false })),
      justInTime: { emailDomain: 'acme.example.com', publicDomain: false, providers: [] },
    });
    expect(JSON.stringify(res.body).toLowerCase()).not.toContain('ana@');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('follows the organization: a product, a colleague with a role and a team mark their steps done', async () => {
    const { productId } = expectOk(await app.get(CreateProduct).execute({ actor: root, name: 'Billing', prefix: 'BIL', ownerMembership: false, timeZone: 'America/Santiago' }));
    expect(await doneOf()).toMatchObject({ CREATE_PRODUCT: true, REVIEW_TRIAGE: false, INVITE_AGENTS: false });

    const colleague = await anAgent('Colleague');
    expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId: colleague, productId, role: 'PRODUCT_ADMIN' }));
    expect(await doneOf()).toMatchObject({ INVITE_AGENTS: true, REVIEW_TRIAGE: false });

    const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: colleague, tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] };
    const { teamId } = expectOk(await app.get(CreateTeam).execute({ actor: productAdmin, productId, name: 'Specialists', level: 2 }));
    expectOk(await app.get(AddTeamMember).execute({ actor: productAdmin, teamId, agentId: colleague }));
    expect(await doneOf()).toMatchObject({ REVIEW_TRIAGE: true });
  });

  it('turns just-in-time sign-in on for the administrator\'s domain in one click, keeping the provider as it was', async () => {
    const created = await http
      .post('/v1/identity-providers')
      .set(admin)
      .send({ kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme staff', issuer: ISSUER, clientId: 'tasuke', clientSecret: 'CANARY', redirectUris: ['https://desk.example.com/auth/oidc/callback'] })
      .expect(201);
    const providerId = identityProviderCreatedSchema.parse(created.body).id;
    expect((await steps()).justInTime.providers).toEqual([{ id: providerId, slug: 'acme-entra', displayName: 'Acme staff', kind: 'OIDC', managedBy: 'TENANT', jitEnabled: false, eligible: true }]);

    const enabled = await http.post('/v1/installation/first-steps/just-in-time').set(admin).send({ providerId }).expect(200);

    expect(justInTimeEnabledSchema.parse(enabled.body)).toEqual({ domain: 'acme.example.com' });
    const [provider] = identityProviderListSchema.parse((await http.get('/v1/identity-providers').set(admin).expect(200)).body).items;
    expect(provider).toMatchObject({ jit: { enabled: true, allowedDomains: ['acme.example.com'] }, clientId: 'tasuke', redirectUris: ['https://desk.example.com/auth/oidc/callback'] });
    expect(await doneOf()).toMatchObject({ ENABLE_JIT: true });
  });

  it('refuses the click for an administrator without an e-mail (409) and for an unknown provider (404)', async () => {
    const withoutEmail = await anAgent('No mail');
    await connection().collection('agents').updateOne({ displayName: 'No mail' }, { $set: { tenantAdmin: true } });

    const created = await http
      .post('/v1/identity-providers')
      .set(admin)
      .send({ kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme staff', issuer: ISSUER, clientId: 'tasuke', clientSecret: 'CANARY', redirectUris: ['https://desk.example.com/auth/oidc/callback'] })
      .expect(201);
    const providerId = identityProviderCreatedSchema.parse(created.body).id;
    const unknownDomain = await http.post('/v1/installation/first-steps/just-in-time').set(await tokenOf(withoutEmail)).send({ providerId });
    const unknownProvider = await http.post('/v1/installation/first-steps/just-in-time').set(admin).send({ providerId: '00000000-0000-7000-8000-000000000999' });

    expect([unknownDomain.status, problemDetailsSchema.parse(unknownDomain.body).code]).toEqual([409, 'OWN_EMAIL_DOMAIN_UNKNOWN']);
    expect([unknownProvider.status, problemDetailsSchema.parse(unknownProvider.body).code]).toEqual([404, 'IDENTITY_PROVIDER_NOT_FOUND']);
  });

  it('stays dismissed once an administrator dismisses it', async () => {
    await http.post('/v1/installation/first-steps/dismissal').set(admin).expect(204);
    await http.post('/v1/installation/first-steps/dismissal').set(admin).expect(204);

    expect((await steps()).dismissed).toBe(true);
  });

  it('is the organization administrator\'s only (403 for an agent, 401 for nobody)', async () => {
    const agent = await tokenOf(await anAgent('Agent'));

    for (const res of [await http.get('/v1/installation/first-steps').set(agent), await http.post('/v1/installation/first-steps/dismissal').set(agent)]) {
      expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([403, 'INSUFFICIENT_ROLE']);
    }
    expect((await http.get('/v1/installation/first-steps')).status).toBe(401);
    expect(await connection().collection('installation_settings').countDocuments()).toBe(0);
  });
});

describe('the first steps in hosted mode', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('do not exist: 404 to everyone', async () => {
    const http = request(app.app.getHttpServer());
    for (const res of [await http.get('/v1/installation/first-steps'), await http.post('/v1/installation/first-steps/dismissal'), await http.post('/v1/installation/first-steps/just-in-time').send({ providerId: 'x' })]) {
      expect(res.status).toBe(404);
    }
  });
});
