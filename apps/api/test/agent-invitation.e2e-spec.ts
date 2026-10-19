import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { agentInvitationIssuedSchema, agentSchema, agentSessionSchema, identityProviderCreatedSchema, oidcAuthorizationSchema, problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { INVITATION_RATE_LIMIT } from '../src/identity/agent-invitation.providers.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_INVITATION_TTL_SECONDS } from '../src/identity/application/agent-invitations.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { clearDirectory } from './support/directory.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;

const ISSUER = 'https://login.acme.example.com';
const CALLBACK = 'https://acme.desk.example.com/auth/callback';
const SECRET = 'CANARY-CLIENT-SECRET';
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const digestOf = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * An agent invitation through the real app (ADR-0069): the admin issues it, the panel starts a sign-in with it. The start checks the invitation (live, of the provider asked
 * for, of an active agent) and keeps its digest with the attempt; any invitation that is not valid is the generic 401 of every failed sign-in. The return redeems it: the
 * verified identity is linked to the invited agent and its session opens, or an identity of another agent is a 409 of its own and the invitation stays live.
 */
describe('agent invitations through the sign-in: /v1/auth/oidc/authorizations and /v1/auth/oidc/sessions', () => {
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
      // ADR-0069 §8: the real values, on the app's clock (each test starts an hour later, past the window).
      invitationRateLimiter: new InMemoryRateLimiter(clock, INVITATION_RATE_LIMIT),
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  const directory = (): Connection => testApp.get<Connection>(DIRECTORY_CONNECTION);
  beforeEach(async () => {
    clock.advance({ seconds: 3_600 });
    // The world keeps the providers and the invitations of other files: this one forgets them itself.
    await Promise.all(['agents', 'agent_identity_providers', 'agent_invitations', 'platform_admin_guard', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    await clearDirectory(testApp);
    await Promise.all(['agent_sessions', 'agent_sign_in_attempts'].map((name) => directory().collection(name).deleteMany({})));
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Tenant Admin' }));
    await connection().collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });
    admin = { Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
    adaId = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Ada' })).agentId;
  });

  const configure = async (slug = 'acme-entra'): Promise<void> => {
    idp.register({ clientId: `tasuke-${slug}`, method: 'client_secret_basic', secret: SECRET });
    const body = { kind: 'OIDC', slug, displayName: 'Acme staff', issuer: ISSUER, clientId: `tasuke-${slug}`, clientAuthMethod: 'client_secret_basic', clientSecret: SECRET, redirectUris: [CALLBACK] };
    identityProviderCreatedSchema.parse((await http.post('/v1/identity-providers').set(admin).send(body).expect(201)).body);
  };
  const invite = async (provider = 'acme-entra'): Promise<string> =>
    agentInvitationIssuedSchema.parse((await http.post(`/v1/agents/${adaId}/invitations`).set(admin).send({ provider }).expect(201)).body).invitation;
  const startWith = (invitation: string, provider = 'acme-entra') => http.post('/v1/auth/oidc/authorizations').send({ provider, redirectUri: CALLBACK, invitation });
  const attempts = () => directory().collection('agent_sign_in_attempts').find({}).toArray();
  const generic401 = (res: request.Response): void => {
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([401, 'AUTHENTICATION_FAILED']);
  };

  it('starts a sign-in with a valid invitation and keeps only its digest with the attempt; the invitation stays alive for the return', async () => {
    await configure();
    const invitation = await invite();
    const res = await startWith(invitation).expect(201);
    expect(oidcAuthorizationSchema.parse(res.body).authorizationUrl).not.toContain(invitation);
    const kept = await attempts();
    expect(kept.map((attempt) => attempt['invitationHash'] as unknown)).toEqual([digestOf(invitation)]);
    expect(JSON.stringify(kept)).not.toContain(invitation);
    expect(await connection().collection('agent_invitations').countDocuments()).toBe(1);
  });

  it.each<[string, (invitation: string) => Promise<string>]>([
    ['an unknown invitation', () => Promise.resolve('x'.repeat(43))],
    ['an expired invitation', (invitation) => { clock.advance({ seconds: AGENT_INVITATION_TTL_SECONDS }); return Promise.resolve(invitation); }],
    ['an invitation of an agent no longer active', async (invitation) => {
      await connection().collection('agents').updateOne({ displayName: 'Ada' }, { $set: { active: false } }); // as if deactivated without the burn: the start still checks
      return invitation;
    }],
  ])('refuses %s with the generic 401, keeping no attempt', async (_, arrange) => {
    await configure();
    const invitation = await arrange(await invite());
    generic401(await startWith(invitation));
    expect(await attempts()).toEqual([]);
  });

  it('refuses an invitation brought to another provider than the one it was issued for, with the generic 401', async () => {
    await configure();
    const invitation = await invite();
    // One issuer serves one provider here: the invitation is bound to another provider of the organization instead.
    await connection().collection('agent_invitations').updateOne({}, { $set: { providerId: toBinary(randomUUID()) } });
    generic401(await startWith(invitation));
    expect(await attempts()).toEqual([]);
  });

  it('refuses a start that brings a setup code and an invitation together (422 on the invitation field)', async () => {
    await configure();
    const invitation = await invite();
    const res = await http.post('/v1/auth/oidc/authorizations').send({ provider: 'acme-entra', redirectUri: CALLBACK, setupCode: 'ABCDE-FGHIJ', invitation });
    expect(res.status).toBe(422);
    const problem = validationProblemDetailsSchema.parse(res.body);
    expect(problem.errors.map((error) => error.pointer)).toEqual(['#/invitation']);
    expect(JSON.stringify(res.body)).not.toContain(invitation);
    expect(await attempts()).toEqual([]);
  });

  it('limits the starts with an invitation per address, right or wrong: the eleventh in 15 minutes is a 429 with Retry-After', async () => {
    await configure();
    const invitation = await invite();
    for (let start = 0; start < 9; start++) generic401(await startWith('y'.repeat(43)));
    await startWith(invitation).expect(201);
    const braked = await startWith(invitation);
    expect([braked.status, problemDetailsSchema.parse(braked.body).code, Number(braked.headers['retry-after']) > 0]).toEqual([429, 'RATE_LIMITED', true]);
    await http.post('/v1/auth/oidc/authorizations').send({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201); // a start without an invitation spends nothing of it
  });

  describe('the return redeems the invitation (ADR-0069 §7)', () => {
    /** Start with the invitation, sign in at the provider as `subject`, come back. Answers the return's response. */
    const redeem = async (invitation: string, subject = 'subject-of-ada'): Promise<request.Response> => {
      const { authorizationUrl } = oidcAuthorizationSchema.parse((await startWith(invitation).expect(201)).body);
      const { code, state } = idp.authorize(authorizationUrl, { subject });
      return http.post('/v1/auth/oidc/sessions').send({ state, code });
    };
    const ada = async () => agentSchema.parse((await http.get(`/v1/agents/${adaId}`).set(admin).expect(200)).body);
    const live = async (): Promise<number> => connection().collection('agent_invitations').countDocuments();
    /** Grace already holds the identity Ada signs in with. */
    const graceHolds = async (subject: string): Promise<string> => {
      const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Grace' }));
      expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: root, agentId, provider: 'acme-entra', subject }));
      return agentId;
    };
    const linkedElsewhere = (res: request.Response): void => {
      expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([409, 'IDENTITY_LINKED_TO_ANOTHER_AGENT']);
      expect(JSON.stringify(res.body)).not.toMatch(/subject-of-ada|Grace/);
    };

    it('links the identity to the invited agent and opens its session; the invitation is burned and the redeem recorded without the value', async () => {
      await configure();
      const invitation = await invite();
      const res = await redeem(invitation);
      expect(res.status).toBe(201);
      agentSessionSchema.parse(res.body);
      expect(await ada()).toEqual(expect.objectContaining({ identities: [{ provider: 'acme-entra' }], invitation: null }));
      const [event] = await connection().collection('outbox').find({ type: 'identity.agent-invitation-redeemed' }).toArray();
      expect(event?.['payload']).toMatchObject({ agentId: adaId, provider: 'acme-entra', issuedBy: expect.any(String) as string });
      expect(await connection().collection('outbox').countDocuments({ type: 'identity.identity-linked' })).toBe(1);
      expect(JSON.stringify(await connection().collection('outbox').find({}).toArray())).not.toMatch(new RegExp(`${invitation}|${digestOf(invitation)}|subject-of-ada`));
      generic401(await startWith(invitation)); // the same link again: burned
    });

    it('admits an agent that already holds the identity, burning the invitation', async () => {
      await configure();
      expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: root, agentId: adaId, provider: 'acme-entra', subject: 'subject-of-ada' }));
      const invitation = await invite();
      expect((await redeem(invitation)).status).toBe(201);
      expect(await live()).toBe(0);
    });

    it.each<[string, (graceId: string) => Promise<void>]>([
      ['an active agent', () => Promise.resolve()],
      ['a deactivated agent', async (graceId) => {
        expect((await connection().collection('agents').updateOne({ _id: toBinary(graceId) }, { $set: { active: false } })).modifiedCount).toBe(1);
      }],
    ])('refuses an identity %s of the organization holds with 409 IDENTITY_LINKED_TO_ANOTHER_AGENT, and keeps the invitation live', async (_, arrange) => {
      await configure();
      await arrange(await graceHolds('subject-of-ada'));
      const invitation = await invite();
      linkedElsewhere(await redeem(invitation));
      expect(await live()).toBe(1);
      expect(await ada()).toEqual(expect.objectContaining({ identities: [] }));
      expect((await redeem(invitation, 'subject-of-ada-2')).status).toBe(201); // another account of the person: the same invitation still works
    });

    it('refuses the return when the invitation was revoked after the start, with the generic 401', async () => {
      await configure();
      const invitation = await invite();
      const { authorizationUrl } = oidcAuthorizationSchema.parse((await startWith(invitation).expect(201)).body);
      await http.delete(`/v1/agents/${adaId}/invitations`).set(admin).expect(204);
      const { code, state } = idp.authorize(authorizationUrl, { subject: 'subject-of-ada' });
      generic401(await http.post('/v1/auth/oidc/sessions').send({ state, code }));
      expect(await ada()).toEqual(expect.objectContaining({ identities: [] }));
    });
  });
});
