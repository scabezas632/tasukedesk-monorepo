import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentInvitationStore } from '../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryAgentSessionRepository } from '../../../../test/in-memory/in-memory-agent-session.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryPersonalAccessTokenRepository } from '../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SelfAdministrationNotAllowedError } from '../../domain/identity.errors.js';
import { PersonalAccessToken } from '../../domain/personal-access-token.js';
import { AgentAdministrationPolicy } from '../agent-administration.policy.js';
import { DeactivateAgent } from '../deactivate-agent.js';
import { RegisterAgent } from '../register-agent.js';

const NOW = new Date('2026-01-01T00:00:00.000Z');
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };

/** ADR-0131 §6, ADR-0065: deactivating an agent revokes all its personal access tokens, in the same unit of work, each with its own event. */
describe('DeactivateAgent and the personal access tokens of the agent', () => {
  let agents: InMemoryAgentRepository;
  let tokens: InMemoryPersonalAccessTokenRepository;
  let deactivate: DeactivateAgent;
  let issue: (agentId: string, options?: { expiresAt?: Date | null; revoke?: boolean }) => Promise<PersonalAccessToken>;
  const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    tokens = new InMemoryPersonalAccessTokenRepository();
    const uow = new InMemoryUnitOfWork();
    deactivate = new DeactivateAgent(agents, new AgentAdministrationPolicy(), uow, contexts, new InMemoryAgentSessionRepository(), new InMemoryAgentIdentityProviderRepository(), new InMemoryAgentInvitationStore(), new InMemoryEventRecorder(), tokens);
    let counter = 0;
    issue = async (agentId, options = {}) => {
      counter += 1;
      const ctx = contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] } });
      const token = expectOk(PersonalAccessToken.issue({ agentId, name: 'script', prefix: counter.toString(16).padStart(16, '0'), secretHash: 'a'.repeat(63) + String(counter % 10), expiresAt: options.expiresAt === undefined ? null : options.expiresAt }, ctx));
      if (options.revoke === true) expectOk(token.revoke(ctx));
      expectOk(await tokens.save(token));
      return token;
    };
  });

  const registerAgent = async (name: string): Promise<string> => {
    const register = new RegisterAgent(agents, new AgentAdministrationPolicy(), new InMemoryUnitOfWork(), contexts);
    return expectOk(await register.execute({ actor: admin, displayName: name, email: `${name}@example.test` })).agentId;
  };
  const revokedOf = async (token: PersonalAccessToken): Promise<Date | null> => (await tokens.findById(token.id)).unwrap().toSnapshot().revokedAt;

  it('revokes every token of the agent that is not revoked yet, the expired ones included, and none of another agent', async () => {
    const [ada, grace] = [await registerAgent('Ada'), await registerAgent('Grace')];
    const [live, forever, expired, hers] = [await issue(ada, { expiresAt: new Date('2026-06-01T00:00:00.000Z') }), await issue(ada), await issue(ada, { expiresAt: new Date('2026-01-01T00:00:01.000Z') }), await issue(grace)];
    tokens.outbox.length = 0;

    expectOk(await deactivate.execute({ actor: admin, agentId: ada }));

    expect([await revokedOf(live), await revokedOf(forever), await revokedOf(expired)]).toEqual([NOW, NOW, NOW]);
    expect(await revokedOf(hers)).toBeNull();
  });

  it('records one revoked event per token revoked, with the administrator that deactivated as the actor, and none for a token already revoked', async () => {
    const ada = await registerAgent('Ada');
    const [first, second] = [await issue(ada), await issue(ada)];
    const already = await issue(ada, { revoke: true });
    tokens.outbox.length = 0;

    expectOk(await deactivate.execute({ actor: admin, agentId: ada }));

    expect(tokens.outbox.map((event) => [event.type, event.payload, event.actor]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(
      [
        ['identity.personal-access-token-revoked', { personalAccessTokenId: first.id, agentId: ada }, { type: 'AGENT', id: admin.type === 'AGENT' ? admin.agentId : '' }],
        ['identity.personal-access-token-revoked', { personalAccessTokenId: second.id, agentId: ada }, { type: 'AGENT', id: admin.type === 'AGENT' ? admin.agentId : '' }],
      ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );
    expect(tokens.outbox.some((event) => event.aggregateId === already.id)).toBe(false);
  });

  it('deactivates an agent that has no tokens as before', async () => {
    const ada = await registerAgent('Ada');
    expectOk(await deactivate.execute({ actor: admin, agentId: ada }));
    expect((await agents.findById(ada)).unwrap().toSnapshot().active).toBe(false);
    expect(tokens.outbox).toEqual([]);
  });

  it('revokes nothing when the deactivation itself is refused', async () => {
    const adminId = await registerAgent('Boss');
    const token = await issue(adminId);
    const self: ActorRef = { ...admin, agentId: adminId };
    expectErr(await deactivate.execute({ actor: self, agentId: adminId }), SelfAdministrationNotAllowedError);
    expect(await revokedOf(token)).toBeNull();
  });
});
