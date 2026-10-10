import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { Agent } from '../../domain/agent.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { CreateOidcProviderInput, OidcSettings } from '../../domain/agent-identity-provider.js';
import { GOOGLE_ISSUER } from '../../domain/oidc-settings.js';
import type { IdTokenClaims } from '../ports/oidc-sign-in.js';
import { jitAgentOf } from '../provision-agent-just-in-time.js';

const ISSUER = 'https://login.acme.example.com';
const SUBJECT = 'subject-of-grace';

describe('JIT provisioning (ADR-0046 §13)', () => {
  let ctx: DomainContext;
  let agents: InMemoryAgentRepository;
  let agentOf: ReturnType<typeof jitAgentOf>;

  beforeEach(() => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(TTL_SAFE_EPOCH), new FakeIdGenerator());
    ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    agents = new InMemoryAgentRepository();
    agentOf = jitAgentOf(agents, agents, new InMemoryUnitOfWork(), contexts);
  });

  const provider = (overrides: Partial<CreateOidcProviderInput> = {}): AgentIdentityProvider =>
    expectOk(AgentIdentityProvider.createOidc({
      kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 's' as SealedSecret },
      redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: { enabled: true, allowedDomains: ['acme.example.com'] },
      endpoints: { authorizationEndpoint: `${ISSUER}/a`, tokenEndpoint: `${ISSUER}/t`, jwksUri: `${ISSUER}/k` }, ...overrides,
    }, ctx));
  const google = (jit = { enabled: true, allowedDomains: ['acme.example.com'] }): AgentIdentityProvider =>
    provider({ kind: 'GOOGLE_WORKSPACE', slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com', 'acme.example.org'], jit });
  const claims = (overrides: Partial<IdTokenClaims> = {}): IdTokenClaims => ({
    subject: SUBJECT, nonce: 'n', email: 'grace@acme.example.com', emailVerified: true, hostedDomain: undefined, name: 'Grace Hopper', ...overrides,
  });
  const signIn = async (of: AgentIdentityProvider, with_: IdTokenClaims) => agentOf({ provider: of, settings: of.oidc() as OidcSettings, claims: with_, tenantId: TEST_TENANT_ID });
  const stored = () => agents.snapshots();

  it('creates an agent with no roles, no teams and no admin mark, linked to the identity, recorded by the system', async () => {
    const admitted = await signIn(provider(), claims());
    expect(admitted).toEqual(expect.objectContaining({ tenantAdmin: false, memberships: [], provider: 'acme-entra', subject: SUBJECT }));
    expect(stored()).toEqual([expect.objectContaining({ id: admitted?.agentId, displayName: 'Grace Hopper', email: 'grace@acme.example.com', active: true, tenantAdmin: false, memberships: [], identities: [{ provider: 'acme-entra', subject: SUBJECT }] })]);
    const events = agents.outbox.map((event) => [event.type, event.payload, event.actor]);
    expect(events).toEqual([
      ['identity.agent-registered', { agentId: admitted?.agentId, platformAdmin: false }, { type: 'SYSTEM', id: 'jit-provisioning' }],
      ['identity.identity-linked', { agentId: admitted?.agentId, provider: 'acme-entra' }, { type: 'SYSTEM', id: 'jit-provisioning' }],
      ['identity.agent-provisioned', { agentId: admitted?.agentId, provider: 'acme-entra' }, { type: 'SYSTEM', id: 'jit-provisioning' }],
    ]);
    expect(JSON.stringify(agents.outbox)).not.toContain('grace@');
  });

  it('signs in the agent it created the next time, creating nothing more', async () => {
    const first = await signIn(provider(), claims());
    const second = await signIn(provider(), claims());
    expect(second?.agentId).toBe(first?.agentId);
    expect(stored()).toHaveLength(1);
  });

  it.each<[string, Partial<IdTokenClaims>]>([
    ['an e-mail of another domain', { email: 'grace@other.example.com' }],
    ['an e-mail the provider did not verify', { emailVerified: false }],
    ['no e-mail', { email: undefined }],
    ['a subdomain of an allowed domain', { email: 'grace@eu.acme.example.com' }],
  ])('creates nobody for %s (generic OIDC: a verified e-mail of an allowed domain)', async (_, overrides) => {
    expect(await signIn(provider(), claims(overrides))).toBeNull();
    expect(stored()).toEqual([]);
  });

  it('creates nobody when JIT is off (the default)', async () => {
    expect(await signIn(provider({ jit: { enabled: false, allowedDomains: ['acme.example.com'] } }), claims())).toBeNull();
    expect(stored()).toEqual([]);
  });

  it('takes Google\'s `hd`, not the e-mail, and only a JIT domain among the Workspace\'s', async () => {
    expect(await signIn(google(), claims({ hostedDomain: 'acme.example.com', email: 'grace@personal.example.com', emailVerified: false }))).not.toBeNull();
    expect(await signIn(google(), claims({ subject: 'other', hostedDomain: 'acme.example.org' }))).toBeNull(); // a Workspace domain that may sign in, not be provisioned
  });

  it('never revives a deactivated agent that holds the identity, and creates no second one', async () => {
    const agent = expectOk(Agent.register({ displayName: 'Grace' }, ctx));
    expectOk(agent.linkIdentity({ provider: 'acme-entra', subject: SUBJECT }, ctx));
    expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    expect(await signIn(provider(), claims())).toBeNull();
    expect(stored()).toEqual([expect.objectContaining({ id: agent.id, active: false })]);
  });
});
