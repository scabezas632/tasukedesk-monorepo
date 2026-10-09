import { describe, expect, it } from 'vitest';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { Agent } from '../../domain/agent.js';
import { AgentAdministrationPolicy } from '../agent-administration.policy.js';
import { RegisterAgent } from '../register-agent.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

/** The driver re-runs the callback after a transient error: here the first attempt "fails" after `work` ran. */
class RetryingUnitOfWork implements UnitOfWork {
  attempts = 0;
  async run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    this.attempts += 1;
    await work(); // rolled back by the transient error: its Result is discarded
    this.attempts += 1;
    return work();
  }
  afterCommit(callback: () => void): void {
    callback();
  }
}

class RecordingAgents extends InMemoryAgentRepository {
  readonly saves: Array<{ id: string; pendingEvents: number }> = [];
  override save(agent: Agent): ReturnType<InMemoryAgentRepository['save']> {
    this.saves.push({ id: agent.id, pendingEvents: agent.peekEvents().length });
    return super.save(agent);
  }
}

describe('RegisterAgent when the driver re-runs the transaction callback', () => {
  it('builds the aggregate per attempt: every attempt saves a fresh agent with its own pending events', async () => {
    const agents = new RecordingAgents();
    const unitOfWork = new RetryingUnitOfWork();
    const register = new RegisterAgent(agents, new AgentAdministrationPolicy(), unitOfWork, new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()));
    const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'admin-1', platformAdmin: true, memberships: [], teamIds: [] } as const;

    const { agentId } = expectOk(await register.execute({ actor: admin, displayName: 'Ada' }));

    expect(unitOfWork.attempts).toBe(2);
    expect(agents.saves).toHaveLength(2);
    expect(agents.saves.map((s) => s.pendingEvents)).toEqual([1, 1]); // a reused aggregate would arrive drained
    expect(agentId).toBe(agents.saves[1]?.id); // the id answered is the committed attempt's
    expect(agents.saves[0]?.id).not.toBe(agentId);
  });
});
