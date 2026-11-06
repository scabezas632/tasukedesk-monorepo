import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentAvatarCleanups, InMemoryAgentAvatarStore } from '../../../../../test/fakes/fake-agent-avatar-ports.js';
import { InMemoryAgentRepository } from '../../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun, TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { EventHandlerRegistry } from '../../../../shared/infrastructure/messaging/event-handler-registry.js';
import { ScheduledTaskHandlerRegistry } from '../../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { AgentProfileRegistration } from '../../../agent-profile.providers.js';
import { AgentAvatarBytes, SWEEP_ORPHAN_AVATARS_TASK } from '../../../application/agent-avatar-bytes.js';
import { EraseDeactivatedAgentProfile } from '../../../application/erase-deactivated-agent-profile.js';
import { SweepOrphanAgentAvatars } from '../../../application/sweep-orphan-agent-avatars.js';
import { EraseDeactivatedAgentProfileHandler } from '../../messaging/erase-deactivated-agent-profile.handler.js';
import { SweepOrphanAvatarsTaskHandler } from '../sweep-orphan-avatars.task-handler.js';

const runOf = (tenantId: TenantId, payload: Record<string, unknown> = {}): ScheduledTaskRun => ({ id: 't1', type: SWEEP_ORPHAN_AVATARS_TASK, tenantId, payload, attempt: 1, runAt: new Date(0) });

/** A sweep that answers what it was asked, so the handler's delegation is what is looked at. */
class RecordingSweep {
  readonly tenants: TenantId[] = [];
  execute(tenantId: TenantId): Promise<TaskOutcome> {
    this.tenants.push(tenantId);
    return Promise.resolve({ kind: 'RESCHEDULED', runAt: new Date(1) } as TaskOutcome);
  }
}

describe('SweepOrphanAvatarsTaskHandler (ADR-0102 §9.3)', () => {
  it('sweeps in the tenant of the task and answers the sweep outcome', async () => {
    const sweep = new RecordingSweep();
    const handler = new SweepOrphanAvatarsTaskHandler(sweep as unknown as SweepOrphanAgentAvatars);
    expect(await handler.handle(runOf(OTHER_TENANT_ID))).toEqual({ kind: 'RESCHEDULED', runAt: new Date(1) });
    expect(sweep.tenants).toEqual([OTHER_TENANT_ID]);
  });

  it('refuses a task with a payload as permanent, without sweeping', async () => {
    const sweep = new RecordingSweep();
    const handler = new SweepOrphanAvatarsTaskHandler(sweep as unknown as SweepOrphanAgentAvatars);
    const refused = await handler.handle(runOf(TEST_TENANT_ID, { agentId: 'x' })).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PermanentHandlerError);
    expect((refused as PermanentHandlerError).code).toBe('INVALID_PAYLOAD');
    expect(sweep.tenants).toEqual([]);
  });
});

describe('AgentProfileRegistration', () => {
  it('registers the orphan sweep task handler and the erasure consumer of identity.agent-deactivated', () => {
    const clock = new FakeClock();
    const [agents, store, cleanups, logger] = [new InMemoryAgentRepository(), new InMemoryAgentAvatarStore(), new InMemoryAgentAvatarCleanups(), new FakeAppLogger()];
    const bytes = new AgentAvatarBytes(store, cleanups, new InMemoryScheduler(new FakeIdGenerator()), clock, logger);
    const erase = new EraseDeactivatedAgentProfile(agents, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()), bytes);
    const sweep = new SweepOrphanAgentAvatars({ agents, cleanups, store, clock, logger });
    const [events, tasks] = [new EventHandlerRegistry(), new ScheduledTaskHandlerRegistry()];
    new AgentProfileRegistration(events, tasks, erase, sweep).onModuleInit();
    expect(tasks.handlerFor(SWEEP_ORPHAN_AVATARS_TASK)).toBeInstanceOf(SweepOrphanAvatarsTaskHandler);
    expect(events.handlersFor('identity.agent-deactivated').map((handler) => handler.constructor)).toEqual([EraseDeactivatedAgentProfileHandler]);
  });
});
