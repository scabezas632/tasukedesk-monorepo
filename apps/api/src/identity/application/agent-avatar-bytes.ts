import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ScheduleTask, Scheduler } from '../../shared/application/scheduler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { AgentAvatarCleanups, AgentAvatarKey, AgentAvatarStore } from './ports/agent-avatars.js';

/** The scheduler task that deletes the avatar bytes no agent names any more (ADR-0102 §9.3). Its payload is empty: it works on the tenant it runs in. */
export const SWEEP_ORPHAN_AVATARS_TASK = 'identity.sweep-orphan-avatars';

/**
 * How long a noted key waits before the sweep looks at it: longer than any unit of work that writes avatar bytes takes, so the sweep never judges a version
 * whose save is still in flight.
 */
export const ORPHAN_AVATAR_GRACE_MS = 15 * 60 * 1000;

/** One sweep per tenant at a time (dedupe key), due when the key noted at `at` has waited its grace. */
export const sweepOrphanAvatarsTaskOf = (at: Date): ScheduleTask => ({
  type: SWEEP_ORPHAN_AVATARS_TASK,
  payload: {},
  runAt: new Date(at.getTime() + ORPHAN_AVATAR_GRACE_MS),
  dedupeKey: SWEEP_ORPHAN_AVATARS_TASK,
});

/** The class of a fault, for a log line: a constant of the code (`MongoServerError`, `S3ServiceException`), never its message, which may echo a key or a host. */
export const faultClassOf = (error: unknown): string => {
  const name = error instanceof Error ? error.name : '';
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : 'UnknownFault';
};

/**
 * ADR-0102 §9.3: what happens to bytes no agent should name. Best effort both ways: the agent's change already committed (or rolled back), so a store that fails
 * here never fails the request; what is left is noted for the scheduled sweep, which deletes it once no agent names its version. Logs carry ids only.
 */
export class AgentAvatarBytes {
  constructor(
    private readonly store: AgentAvatarStore,
    private readonly cleanups: AgentAvatarCleanups,
    private readonly scheduler: Scheduler,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  /** Deletes the bytes of a version that is certainly nobody's current one (the one just replaced, removed or erased); a failure leaves them to the sweep. */
  async discard(key: AgentAvatarKey): Promise<void> {
    try {
      await this.store.delete(key);
    } catch (error) {
      this.logger.warn('agent_avatar_delete_failed', { agentId: key.agentId, avatarVersion: key.version, cause: faultClassOf(error) });
      await this.leaveForSweep(key);
    }
  }

  /**
   * Leaves the bytes of a version to the sweep without deleting them now: a unit of work that wrote them and did not commit cannot know whether a concurrent
   * change commits the same version later, and only the sweep (after its grace) compares the version with the agent's current one.
   */
  async leaveForSweep(key: AgentAvatarKey): Promise<void> {
    try {
      const now = this.clock.now();
      await this.cleanups.note(key, now);
      await this.scheduler.schedule(sweepOrphanAvatarsTaskOf(now));
    } catch (error) {
      this.logger.error('agent_avatar_cleanup_not_noted', { agentId: key.agentId, avatarVersion: key.version, cause: faultClassOf(error) });
    }
  }
}
