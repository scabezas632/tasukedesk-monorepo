import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentInvitationStore } from '../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, DomainError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { Agent } from '../../domain/agent.js';
import type { AgentRepository } from '../../domain/agent.repository.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { OidcSettings } from '../../domain/agent-identity-provider.js';
import type { IdentityAlreadyLinkedError } from '../../domain/identity.errors.js';
import { IdentityLinkedToAnotherAgentError } from '../../domain/identity.errors.js';
import { invitingAgentOf, RedeemAgentInvitation } from '../agent-invitation-redemption.js';
import { AGENT_INVITATION_REDEEMED, AGENT_INVITATION_TTL_SECONDS } from '../agent-invitations.js';
import type { AgentOfIdentity, SignInAdmission } from '../complete-oidc-sign-in.js';
import type { IdTokenClaims } from '../ports/oidc-sign-in.js';

const ISSUER = 'https://login.acme.example.com';
const DIGEST = 'digest-of-the-link';
const INVITATION_ID = '00000000-0000-7000-8000-0000000001a1';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const SUBJECT = 'subject-of-ada';

/**
 * ADR-0069 §7: the return of a sign-in that started with an invitation links the verified identity to the invited agent, in one unit of work, and burns the invitation.
 * Roles come from Tasuke (golden rule 9): the agent gets in with what the administrator already gave it.
 */
describe('redeeming an agent invitation (ADR-0069)', () => {
  let clock: FakeClock;
  let agents: InMemoryAgentRepository;
  let invitations: InMemoryAgentInvitationStore;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let contexts: DefaultDomainContextFactory;
  let fallbackCalls: number;
  let agentOf: SignInAdmission;

  beforeEach(() => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    agents = new InMemoryAgentRepository();
    invitations = new InMemoryAgentInvitationStore();
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    fallbackCalls = 0;
    const fallback: AgentOfIdentity = () => {
      fallbackCalls++;
      return Promise.resolve(null);
    };
    agentOf = invitingAgentOf(redeemer(), fallback);
  });

  const redeemer = () => new RedeemAgentInvitation(agents, agents, invitations, events, new InMemoryUnitOfWork(), contexts, logger);
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const theProvider = expectOk(AgentIdentityProvider.createOidc({
    kind: 'GOOGLE', slug: 'google', displayName: 'Google', issuer: 'https://accounts.google.com', clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 's' as SealedSecret },
    redirectUris: ['https://desk.example.com/auth/oidc/callback'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] },
    endpoints: { authorizationEndpoint: `${ISSUER}/a`, tokenEndpoint: `${ISSUER}/t`, jwksUri: `${ISSUER}/k` },
  }, new DefaultDomainContextFactory(new FakeClock(TTL_SAFE_EPOCH), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
  const claims = (subject = SUBJECT): IdTokenClaims => ({ subject, nonce: 'n', email: 'ada@gmail.com', emailVerified: true, hostedDomain: undefined, name: 'Ada Lovelace', picture: undefined });
  const signIn = (invitationHash: string | undefined, subject = SUBJECT, of = agentOf) =>
    of({ provider: theProvider, settings: theProvider.oidc() as OidcSettings, claims: claims(subject), tenantId: TEST_TENANT_ID, ...(invitationHash === undefined ? {} : { invitationHash }) });

  const anAgent = async (options: { active?: boolean; identity?: string; tenantAdmin?: boolean } = {}): Promise<Agent> => {
    const agent = options.identity === undefined
      ? expectOk(Agent.register({ displayName: 'Ada', tenantAdmin: options.tenantAdmin ?? false }, ctx()))
      : expectOk(Agent.provision({ displayName: 'Ada', identity: { provider: 'google', subject: options.identity } }, ctx()));
    if (options.active === false) expectOk(agent.deactivate(ctx()));
    expectOk(await agents.save(agent));
    agents.outbox.length = 0;
    return agent;
  };
  const anInvitation = async (agentId: string, providerId = theProvider.id): Promise<void> => {
    expectOk(await invitations.issue({
      digest: DIGEST, id: INVITATION_ID, agentId, providerId, issuedBy: ADMIN_ID, createdAt: clock.now(), expiresAt: new Date(clock.now().getTime() + AGENT_INVITATION_TTL_SECONDS * 1000),
    }));
  };
  const isLive = async (): Promise<boolean> => (await invitations.findValid(DIGEST, clock.now())).isSome();
  const refusals = () => logger.warnings.filter((line) => line.event === 'agent_invitation_refused').map((line) => line.fields);

  it('links the identity to the invited agent, burns the invitation and admits the agent with the roles Tasuke gave it, recorded by the system', async () => {
    const agent = await anAgent({ tenantAdmin: true });
    await anInvitation(agent.id);
    const admitted = await signIn(DIGEST);
    expect(admitted).toEqual(expect.objectContaining({ agentId: agent.id, tenantAdmin: true, memberships: [], provider: 'google', subject: SUBJECT }));
    expect(agents.snapshots()[0]?.identities).toEqual([{ provider: 'google', subject: SUBJECT }]);
    expect(agents.outbox.map((event) => [event.type, event.actor])).toEqual([['identity.identity-linked', { type: 'SYSTEM', id: 'agent-invitation' }]]);
    expect(events.events.map((event) => [event.type, event.actor, event.payload])).toEqual([
      [AGENT_INVITATION_REDEEMED, { type: 'SYSTEM', id: 'agent-invitation' }, { agentId: agent.id, invitationId: INVITATION_ID, provider: 'google', issuedBy: ADMIN_ID }],
    ]);
    expect(await isLive()).toBe(false);
    expect(JSON.stringify(logger.lines())).not.toMatch(new RegExp(`${DIGEST}|${SUBJECT}|ada@|Lovelace`));
  });

  it('adds the identity to an agent that already has others', async () => {
    const agent = await anAgent({ identity: 'an-older-subject' });
    await anInvitation(agent.id);
    expect(await signIn(DIGEST)).not.toBeNull();
    expect(agents.snapshots()[0]?.identities).toEqual([{ provider: 'google', subject: 'an-older-subject' }, { provider: 'google', subject: SUBJECT }]);
  });

  it('admits an agent that already holds the identity without an error, and burns the invitation', async () => {
    const agent = await anAgent({ identity: SUBJECT });
    await anInvitation(agent.id);
    expect(await signIn(DIGEST)).toEqual(expect.objectContaining({ agentId: agent.id }));
    expect(agents.outbox).toEqual([]);
    expect(events.events.map((event) => event.type)).toEqual([AGENT_INVITATION_REDEEMED]);
    expect(await isLive()).toBe(false);
  });

  it('refuses an identity an active agent of the organization already holds with its own outcome, and keeps the invitation', async () => {
    await anAgent({ identity: SUBJECT });
    const invited = await anAgent();
    await anInvitation(invited.id);
    expect(await signIn(DIGEST)).toBeInstanceOf(IdentityLinkedToAnotherAgentError);
    expect(await isLive()).toBe(true);
    expect(agents.snapshots().find((row) => row.id === invited.id)?.identities).toEqual([]);
    expect(events.events).toEqual([]);
    expect(refusals()).toEqual([{ provider: 'google', outcome: 'IDENTITY_OF_ANOTHER_AGENT' }]);
  });

  it('refuses an identity a deactivated agent holds with the same outcome, and keeps the invitation (the store refuses the second holder)', async () => {
    await anAgent({ identity: SUBJECT, active: false });
    const invited = await anAgent();
    await anInvitation(invited.id);
    expect(await signIn(DIGEST)).toBeInstanceOf(IdentityLinkedToAnotherAgentError);
    expect(await isLive()).toBe(true);
    expect(events.events).toEqual([]);
    expect(refusals()).toEqual([{ provider: 'google', outcome: 'IDENTITY_OF_ANOTHER_AGENT' }]);
  });

  it.each<[string, () => Promise<void>]>([
    ['an unknown invitation', () => Promise.resolve()],
    ['an expired invitation', async () => {
      await anInvitation((await anAgent()).id);
      clock.advance({ seconds: AGENT_INVITATION_TTL_SECONDS });
    }],
  ])('refuses %s with the generic refusal', async (_, arrange) => {
    await arrange();
    expect(await signIn(DIGEST)).toBeNull();
    expect(refusals()).toEqual([{ provider: 'google', outcome: 'UNKNOWN_OR_EXPIRED' }]);
    expect(fallbackCalls).toBe(0);
  });

  it('refuses an invitation of another provider', async () => {
    await anInvitation((await anAgent()).id, 'another-provider-id');
    expect(await signIn(DIGEST)).toBeNull();
    expect(await isLive()).toBe(true);
    expect(refusals()).toEqual([{ provider: 'google', outcome: 'PROVIDER_MISMATCH' }]);
  });

  it('never reactivates a deactivated agent: refused, nothing linked', async () => {
    const agent = await anAgent({ active: false });
    await anInvitation(agent.id);
    expect(await signIn(DIGEST)).toBeNull();
    expect(agents.snapshots()[0]).toEqual(expect.objectContaining({ active: false, identities: [] }));
    expect(refusals()).toEqual([{ provider: 'google', outcome: 'AGENT_INACTIVE' }]);
  });

  it('refuses an invitation whose agent is gone with its own outcome', async () => {
    await anInvitation('00000000-0000-7000-8000-00000000dead');
    expect(await signIn(DIGEST)).toBeNull();
    expect(await isLive()).toBe(true);
    expect(refusals()).toEqual([{ provider: 'google', outcome: 'AGENT_NOT_FOUND' }]);
  });

  it('refuses an identity the agent cannot hold: generic refusal, nothing linked, the invitation stays', async () => {
    const agent = await anAgent();
    await anInvitation(agent.id);
    expect(await signIn(DIGEST, '   ')).toBeNull();
    expect(await isLive()).toBe(true);
    expect(agents.snapshots()[0]?.identities).toEqual([]);
    expect(events.events).toEqual([]);
    expect(refusals()).toEqual([{ provider: 'google', outcome: 'INVALID_CLAIMS' }]);
  });

  it.each<[string, (agentId: string) => DomainError, string]>([
    ['a concurrent write of the agent', (agentId) => new ConcurrencyError('Agent', agentId), 'CONCURRENT_REDEEM'],
    ['any other failure of the store', () => new (class extends DomainError { readonly code = 'UNEXPECTED'; })('boom'), 'SAVE_FAILED'],
  ])('refuses a link the store does not save (%s) with its own outcome, and keeps the invitation', async (_, failure, outcome) => {
    const agent = await anAgent();
    await anInvitation(agent.id);
    const failing: AgentRepository = {
      findById: (id) => agents.findById(id),
      countActiveTenantAdmins: () => agents.countActiveTenantAdmins(),
      lockTenantAdministration: () => agents.lockTenantAdministration(),
      signInProvidersOfActiveTenantAdmins: (exceptAgentId) => agents.signInProvidersOfActiveTenantAdmins(exceptAgentId),
      save: (): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>> => Promise.resolve(Err(failure(agent.id) as ConcurrencyError)),
    };
    const redeem = new RedeemAgentInvitation(failing, agents, invitations, events, new InMemoryUnitOfWork(), contexts, logger);
    expect(await signIn(DIGEST, SUBJECT, invitingAgentOf(redeem, () => Promise.resolve(null)))).toBeNull();
    expect(await isLive()).toBe(true);
    expect(events.events).toEqual([]);
    expect(refusals()).toEqual([{ provider: 'google', outcome }]);
  });

  it('lets one of two concurrent redeems of the same link win', async () => {
    const agent = await anAgent();
    await anInvitation(agent.id);
    const other = invitingAgentOf(redeemer(), () => Promise.resolve(null));
    const outcomes = await Promise.all([signIn(DIGEST), signIn(DIGEST, SUBJECT, other)]);
    expect(outcomes.filter((outcome) => outcome !== null)).toHaveLength(1);
    expect(agents.snapshots()[0]?.identities).toEqual([{ provider: 'google', subject: SUBJECT }]);
    expect(events.events.map((event) => event.type)).toEqual([AGENT_INVITATION_REDEEMED]);
  });

  it('refuses the same link a second time: it was burned', async () => {
    const agent = await anAgent();
    await anInvitation(agent.id);
    expect(await signIn(DIGEST)).not.toBeNull();
    expect(await signIn(DIGEST, 'subject-of-eve')).toBeNull();
    expect(agents.snapshots()[0]?.identities).toEqual([{ provider: 'google', subject: SUBJECT }]);
  });

  it('leaves a sign-in without an invitation to the usual way in', async () => {
    expect(await signIn(undefined)).toBeNull();
    expect(fallbackCalls).toBe(1);
  });
});
