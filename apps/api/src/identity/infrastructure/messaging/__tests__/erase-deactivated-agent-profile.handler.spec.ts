import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAgentAvatarCleanups, InMemoryAgentAvatarStore } from '../../../../../test/fakes/fake-agent-avatar-ports.js';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { AgentAvatarBytes } from '../../../application/agent-avatar-bytes.js';
import { EraseDeactivatedAgentProfile } from '../../../application/erase-deactivated-agent-profile.js';
import { avatarKeyOf } from '../../../application/ports/agent-avatars.js';
import { Agent } from '../../../domain/agent.js';
import { EraseDeactivatedAgentProfileHandler } from '../erase-deactivated-agent-profile.handler.js';

const deactivated = (payload: Record<string, unknown>): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000e2',
  type: 'identity.agent-deactivated',
  schemaVersion: 1,
  occurredAt: new Date('2026-06-01T12:00:00.000Z'),
  aggregateType: 'Agent',
  aggregateId: String(payload['agentId']),
  aggregateVersion: 4,
  tenantId: TEST_TENANT_ID,
  productId: null,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-00000000ad01' },
  correlationId: 'corr-2',
  causationId: 'cause-2',
  payload,
});

describe('EraseDeactivatedAgentProfileHandler (ADR-0102 §9.2: identity.agent-deactivated)', () => {
  let agents: InMemoryAgentRepository;
  let avatars: InMemoryAgentAvatarStore;
  let handler: EraseDeactivatedAgentProfileHandler;
  let contexts: DefaultDomainContextFactory;

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    avatars = new InMemoryAgentAvatarStore();
    const clock = new FakeClock();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const bytes = new AgentAvatarBytes(avatars, new InMemoryAgentAvatarCleanups(), new InMemoryScheduler(new FakeIdGenerator()), clock, new FakeAppLogger());
    handler = new EraseDeactivatedAgentProfileHandler(new EraseDeactivatedAgentProfile(agents, new InMemoryUnitOfWork(), contexts, bytes));
  });

  it('erases the image of the deactivated agent, its bytes and its preferences, caused by the event', async () => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    const avatar = expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
    expectOk(agent.deactivate(ctx));
    expectOk(await agents.save(agent));
    await avatars.put(avatarKeyOf(TEST_TENANT_ID, agent.id, avatar), { webp256: Uint8Array.of(1), webp64: Uint8Array.of(2) });
    agents.outbox.length = 0;
    await handler.handle(deactivated({ agentId: agent.id }));
    expect((await agents.findById(agent.id)).unwrap().toSnapshot().avatar).toBeNull();
    expect(avatars.keys()).toEqual([]);
    expect(agents.outbox.map((event) => [event.type, event.causationId])).toEqual([['identity.agent-avatar-removed', '00000000-0000-7000-8000-0000000000e2']]);
  });

  it('fails for good on a payload outside the contract, never echoing it', async () => {
    const error = await handler.handle(deactivated({ agentId: 'ada@example.test' })).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PermanentHandlerError);
    expect(String((error as Error).message)).not.toContain('ada@example.test');
  });

  it('keeps a stable consumer name (the inbox key)', () => {
    expect([handler.consumer, handler.eventTypes]).toEqual(['identity-profile-erasure-on-deactivation', ['identity.agent-deactivated']]);
  });
});
