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
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { Err } from '../../../shared/kernel/result.js';
import { IdentityAlreadyLinkedError } from '../../domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';

const ISSUER = 'https://login.acme.example.com';
const SUBJECT = 'subject-of-grace';

describe('JIT provisioning (ADR-0046 §13)', () => {
  let ctx: DomainContext;
  let agents: InMemoryAgentRepository;
  let agentOf: ReturnType<typeof jitAgentOf>;
  let logger: FakeAppLogger;
  let contexts: DefaultDomainContextFactory;

  beforeEach(() => {
    contexts = new DefaultDomainContextFactory(new FakeClock(TTL_SAFE_EPOCH), new FakeIdGenerator());
    ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    agents = new InMemoryAgentRepository();
    logger = new FakeAppLogger();
    agentOf = jitAgentOf(agents, agents, new InMemoryUnitOfWork(), contexts, logger);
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
    subject: SUBJECT, nonce: 'n', email: 'grace@acme.example.com', emailVerified: true, hostedDomain: undefined, name: 'Grace Hopper', picture: undefined, ...overrides,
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

  it('takes Google\'s `hd`, not the e-mail\'s domain, and only a JIT domain among the Workspace\'s', async () => {
    expect(await signIn(google(), claims({ hostedDomain: 'acme.example.com', email: 'grace@personal.example.com' }))).not.toBeNull();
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

  // ADR-0046 §13: only an admin brings a deactivated agent back (ReactivateAgent). Once it is active again, its own identity signs it in: no second agent is provisioned.
  it('signs in the SAME agent once an admin reactivated it, and provisions nobody', async () => {
    const agent = expectOk(Agent.register({ displayName: 'Grace' }, ctx));
    expectOk(agent.linkIdentity({ provider: 'acme-entra', subject: SUBJECT }, ctx));
    expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    expect(await signIn(provider(), claims())).toBeNull();
    const deactivated = (await agents.findById(agent.id)).unwrap();
    expectOk(deactivated.reactivate(ctx));
    expectOk(await agents.save(deactivated));
    expect((await signIn(provider(), claims()))?.agentId).toBe(agent.id);
    expect(stored()).toEqual([expect.objectContaining({ id: agent.id, active: true })]);
  });

  // F51 (a): JIT stores only a verified address, whatever the kind: Google Workspace needs its `hd` allowed AND `email_verified`.
  it('creates nobody through Google Workspace when the provider did not verify the e-mail, even with an allowed `hd`', async () => {
    expect(await signIn(google(), claims({ hostedDomain: 'acme.example.com', emailVerified: false }))).toBeNull();
    expect(stored()).toEqual([]);
  });

  // F51 (b): a blank name is no name.
  it.each(['', '   '])('names the agent after the local part of the e-mail when the name is blank (%j)', async (name) => {
    await signIn(provider(), claims({ name }));
    expect(stored()[0]?.displayName).toBe('grace');
  });

  // ADR-0102 §3: a name claim the agent could not be renamed to (a control or format character) is no name either; nor is such an e-mail local part.
  it.each([
    ['a right-to-left override', { name: 'Grace\u202EreppoH' }, 'grace'],
    ['a line break', { name: 'Grace\nHopper' }, 'grace'],
    ['a zero-width space in the name and the local part', { name: 'Grace\u200B', email: 'gr\u200Bace@acme.example.com' }, 'acme-entra'],
  ])('names the agent after the next fallback when the name claim holds %s', async (_, overrides, expected) => {
    await signIn(provider(), claims(overrides));
    expect(stored()[0]?.displayName).toBe(expected);
  });

  // R3-name-slice-surrogate: a name claim over 255 is cut on a grapheme boundary, never through a surrogate pair or a joined emoji.
  it.each([
    ['an emoji pair astride the cut', `${'a'.repeat(254)}\u{1F600}tail`, 'a'.repeat(254)],
    ['a zero-width joiner sequence astride the cut', `${'a'.repeat(252)}\u{1F469}\u200D\u{1F4BB}`, 'a'.repeat(252)],
    ['a name of exactly 255', 'b'.repeat(255), 'b'.repeat(255)],
  ])('keeps a long name claim, cut whole, when %s', async (_, name, expected) => {
    await signIn(provider(), claims({ name }));
    expect(stored()[0]?.displayName).toBe(expected);
  });

  // F51 (c): every outcome of JIT says why in the log, a constant and the provider only (never the e-mail or the name); what is not expected is no refusal.
  it.each<[string, () => Promise<unknown>, string]>([
    ['a provisioning', () => signIn(provider(), claims()), 'PROVISIONED'],
    ['JIT off', () => signIn(provider({ jit: { enabled: false, allowedDomains: ['acme.example.com'] } }), claims()), 'DISABLED'],
    ['an e-mail not verified', () => signIn(provider(), claims({ emailVerified: false })), 'EMAIL_NOT_VERIFIED'],
    ['a domain not allowed', () => signIn(provider(), claims({ email: 'grace@other.example.com' })), 'DOMAIN_NOT_ALLOWED'],
  ])('logs %s with its reason code and nothing personal', async (_, run, outcome) => {
    await run();
    expect(logger.lines()).toEqual([{ event: 'jit_provisioning', fields: { provider: 'acme-entra', outcome } }]);
    expect(JSON.stringify(logger.lines())).not.toMatch(/grace|Hopper/i);
  });

  it('logs the identity held by a deactivated agent as a refusal (the generic 401)', async () => {
    const agent = expectOk(Agent.register({ displayName: 'Grace' }, ctx));
    expectOk(agent.linkIdentity({ provider: 'acme-entra', subject: SUBJECT }, ctx));
    expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    expect(await signIn(provider(), claims())).toBeNull();
    expect(logger.lines()).toEqual([{ event: 'jit_provisioning', fields: { provider: 'acme-entra', outcome: 'IDENTITY_TAKEN' } }]);
  });

  // F61: what the provider vouched for can still be data no agent can hold (an address with a space, one longer than an agent's): an expected refusal, the generic 401
  // with a logged reason code, never a 500.
  it.each<[string, Partial<IdTokenClaims>]>([
    ['an address with a space in its local part', { email: 'grace hopper@acme.example.com' }],
    ['an address longer than an agent holds', { email: `${'g'.repeat(300)}@acme.example.com` }],
  ])('refuses %s with the generic answer, logging the reason and the field only', async (_, overrides) => {
    expect(await signIn(provider(), claims(overrides))).toBeNull();
    expect(stored()).toEqual([]);
    expect(logger.lines()).toEqual([{ event: 'jit_provisioning', fields: { provider: 'acme-entra', outcome: 'INVALID_CLAIMS', field: 'email' } }]);
    expect(logger.errors).toEqual([]);
    expect(JSON.stringify(logger.lines())).not.toMatch(/grace|ggg/i);
  });

  it('lets a fault through instead of a refusal: an error the store did not promise is logged as one and thrown', async () => {
    const fault = new SecretSealingNotConfiguredError();
    const failing = jitAgentOf(agents, { save: () => Promise.resolve(Err(fault as unknown as IdentityAlreadyLinkedError)) }, new InMemoryUnitOfWork(), contexts, logger);
    await expect(failing({ provider: provider(), settings: provider().oidc() as OidcSettings, claims: claims(), tenantId: TEST_TENANT_ID })).rejects.toBe(fault);
    expect(logger.errors).toEqual([{ event: 'jit_provisioning_failed', fields: { provider: 'acme-entra', code: fault.code } }]);
  });

  it('lets a store that cannot answer fail the sign-in (it throws), never a refusal', async () => {
    const down = jitAgentOf(agents, { save: () => Promise.reject(new Error('database down')) }, new InMemoryUnitOfWork(), contexts, logger);
    await expect(down({ provider: provider(), settings: provider().oidc() as OidcSettings, claims: claims(), tenantId: TEST_TENANT_ID })).rejects.toThrow('database down');
  });

  // F51 (d): two first sign-ins of one person at once: exactly one agent is created and both resolve to it.
  it('resolves two concurrent first sign-ins to the one agent created', async () => {
    const [first, second] = await Promise.all([signIn(provider(), claims()), signIn(provider(), claims())]);
    expect(stored()).toHaveLength(1);
    expect([first?.agentId, second?.agentId]).toEqual([stored()[0]?.id, stored()[0]?.id]);
  });

  it('joins the agent another sign-in created when its own save loses the race', async () => {
    const winner = expectOk(Agent.provision({ displayName: 'Grace', email: 'grace@acme.example.com', identity: { provider: 'acme-entra', subject: SUBJECT } }, ctx));
    const losing = jitAgentOf(agents, {
      save: async () => {
        expectOk(await agents.save(winner)); // the other sign-in commits first
        return Err(new IdentityAlreadyLinkedError('acme-entra'));
      },
    }, new InMemoryUnitOfWork(), contexts, logger);
    const admitted = await losing({ provider: provider(), settings: provider().oidc() as OidcSettings, claims: claims(), tenantId: TEST_TENANT_ID });
    expect([admitted?.agentId, stored().length]).toEqual([winner.id, 1]);
    expect(logger.lines()).toEqual([{ event: 'jit_provisioning', fields: { provider: 'acme-entra', outcome: 'JOINED_CONCURRENT' } }]);
  });

  // F60: JIT is not available on GOOGLE (personal accounts): a consumer account can be opened on a corporate address. The provider refuses `jit.enabled` for the kind, and
  // the provisioning never runs for it either, whatever is stored.
  it('never provisions through GOOGLE, even with JIT stored on for a corporate domain', async () => {
    const created = provider({ kind: 'GOOGLE', slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: [], jit: { enabled: false, allowedDomains: [] } });
    const snapshot = created.toSnapshot();
    const personal = AgentIdentityProvider.fromSnapshot({ ...snapshot, settings: { ...snapshot.settings, jit: { enabled: true, allowedDomains: ['acme.example.com'] } } as typeof snapshot.settings });
    expect(await signIn(personal, claims({ email: 'grace@acme.example.com' }))).toBeNull();
    expect(stored()).toEqual([]);
    expect(logger.lines()).toEqual([{ event: 'jit_provisioning', fields: { provider: 'google', outcome: 'DISABLED' } }]);
  });
});
