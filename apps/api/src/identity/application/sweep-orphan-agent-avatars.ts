import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { ORPHAN_AVATAR_GRACE_MS } from './agent-avatar-bytes.js';
import { namesAvatar } from './ports/agent-avatars.js';
import type { AgentAvatarCleanups, AgentAvatarStore } from './ports/agent-avatars.js';

/** How many noted keys one run looks at before it lets another task run (it is rescheduled at once when there are more). */
export const SWEEP_BATCH = 100;
/** With nothing noted, the sweep looks again after this long: a recurring task, never completed (see `execute`). */
export const SWEEP_IDLE_MS = 24 * 60 * 60 * 1000;

/**
 * ADR-0102 §9.3: deletes the avatar bytes that no agent names, in the tenant of the run. For each key noted longer than the grace ago: when it is the agent's
 * current image (version and storage id), the row is dropped and the bytes kept; otherwise (another version, no image, no agent) the bytes are deleted, then the row. Idempotent: a store
 * that fails throws, the row stays, and the task is retried. Never by age while the version is current (§9.3).
 */
export class SweepOrphanAgentAvatars {
  constructor(
    private readonly deps: {
      readonly agents: Pick<AgentRepository, 'findById'>;
      readonly cleanups: AgentAvatarCleanups;
      readonly store: AgentAvatarStore;
      readonly clock: Clock;
      readonly logger: AppLogger;
    },
  ) {}

  async execute(tenantId: TenantId): Promise<TaskOutcome> {
    const { agents, cleanups, store, clock, logger } = this.deps;
    const now = clock.now();
    const due = await cleanups.due(new Date(now.getTime() - ORPHAN_AVATAR_GRACE_MS), SWEEP_BATCH);
    let deleted = 0;
    for (const key of due) {
      const agent = await agents.findById(key.agentId);
      // The same version is not enough: a rolled-back attempt and a later committed change may share it, never their storage id, so the sweep never deletes committed bytes.
      if (!namesAvatar(key, agent.isSome() ? agent.unwrap().toSnapshot().avatar : null)) {
        await store.delete({ ...key, tenantId });
        deleted += 1;
      }
      await cleanups.forget(key);
    }
    if (due.length > 0) logger.info('orphan_agent_avatars_swept', { checked: due.length, deleted });
    if (due.length === SWEEP_BATCH) return TaskOutcome.rescheduled(now);
    // Never "completed": a key noted while this run decides would find this task still running and schedule nothing. With nothing noted it looks again later.
    const oldest = await cleanups.oldest();
    return TaskOutcome.rescheduled(oldest.isSome() ? new Date(Math.max(now.getTime(), oldest.unwrap().getTime() + ORPHAN_AVATAR_GRACE_MS)) : new Date(now.getTime() + SWEEP_IDLE_MS));
  }
}
