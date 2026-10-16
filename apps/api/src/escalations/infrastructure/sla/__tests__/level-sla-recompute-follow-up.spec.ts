import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import type { ScheduledTaskHandler, TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRef, ScheduleTask, Scheduler } from '../../../../shared/application/scheduler.js';
import type { RecomputeLevelSlaDueInstants } from '../../../application/recompute-level-sla.js';
import { LevelSlaCalendarHandler, RecomputeLevelSlaDueFollowUpTaskHandler, RecomputeLevelSlaDueTaskHandler } from '../level-sla-recompute.handlers.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

interface Task extends ScheduleTask {
  readonly id: string;
  status: 'PENDING' | 'RUNNING' | 'DONE';
  due: Date;
}

/**
 * A scheduler with the semantics of `scheduled_tasks` that the in-memory one leaves out: a dedupe key is held while its task is PENDING or RUNNING, and the
 * runner claims every due task at once, so two tasks of the same product can run side by side.
 */
class RunningScheduler implements Scheduler {
  readonly tasks: Task[] = [];
  private readonly handlers = new Map<string, ScheduledTaskHandler>();
  private readonly inFlight: Promise<void>[] = [];
  private next = 0;

  constructor(private readonly clock: FakeClock) {}

  register(handler: ScheduledTaskHandler): void {
    this.handlers.set(handler.type, handler);
  }

  schedule(task: ScheduleTask): Promise<ScheduledTaskRef> {
    const holder = this.tasks.find((t) => t.dedupeKey === task.dedupeKey && t.status !== 'DONE');
    if (holder !== undefined) return Promise.resolve({ id: holder.id, created: false });
    const id = `t-${(this.next += 1)}`;
    this.tasks.push({ ...task, id, status: 'PENDING', due: task.runAt });
    return Promise.resolve({ id, created: true });
  }

  cancel(): Promise<boolean> {
    return Promise.resolve(false);
  }

  cancelByKey(): Promise<boolean> {
    return Promise.resolve(false);
  }

  /** Claims every due PENDING task and starts its handler; the run records its outcome whenever it ends. */
  async claimDue(): Promise<void> {
    for (const task of this.tasks.filter((t) => t.status === 'PENDING' && t.due <= this.clock.now())) {
      task.status = 'RUNNING';
      const handler = this.handlers.get(task.type);
      if (handler === undefined) throw new Error(`No handler for ${task.type}`);
      const run = handler.handle({ id: task.id, type: task.type, tenantId: TEST_TENANT_ID, payload: task.payload, attempt: 1, runAt: task.due });
      this.inFlight.push(run.then((outcome) => this.record(task, outcome)));
    }
    await flush();
  }

  /** Runs until nothing is left, moving the clock to the next due task. */
  async drain(): Promise<void> {
    for (let round = 0; round < 50; round += 1) {
      await this.claimDue();
      await Promise.all(this.inFlight.splice(0));
      const pending = this.tasks.filter((t) => t.status === 'PENDING');
      if (pending.length === 0) return;
      const nextDue = Math.min(...pending.map((t) => t.due.getTime()));
      if (nextDue > this.clock.now().getTime()) this.clock.advance({ milliseconds: nextDue - this.clock.now().getTime() });
    }
    throw new Error('The tasks never settled');
  }

  private record(task: Task, outcome: TaskOutcome): void {
    if (outcome.kind === 'COMPLETED') task.status = 'DONE';
    else if (outcome.kind === 'RESCHEDULED') Object.assign(task, { status: 'PENDING', due: outcome.runAt });
    else if (outcome.kind === 'DEFERRED') Object.assign(task, { status: 'PENDING', due: outcome.until });
    else throw new Error(`Unexpected outcome ${outcome.kind}`);
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const configured = (id: string, at: Date): EventEnvelope => ({
  id,
  type: 'products.sla-configured',
  schemaVersion: 1,
  occurredAt: at,
  aggregateType: 'Product',
  aggregateId: PRODUCT,
  aggregateVersion: 3,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000e1' },
  correlationId: id,
  causationId: id,
  payload: { productId: PRODUCT },
});

/** A recompute that reads the calendar when it starts and then holds until the test lets it finish. */
function blockingRecompute(clock: FakeClock): { recompute: RecomputeLevelSlaDueInstants; readsAt: Date[]; release: () => void } {
  const readsAt: Date[] = [];
  const gates: (() => void)[] = [];
  let released = false;
  const recompute = {
    execute: () => {
      readsAt.push(clock.now());
      if (released) return Promise.resolve({ rescheduled: 0, complete: true });
      return new Promise((resolve) => gates.push(() => resolve({ rescheduled: 0, complete: true })));
    },
  } as unknown as RecomputeLevelSlaDueInstants;
  const release = (): void => {
    released = true;
    for (const open of gates.splice(0)) open();
  };
  return { recompute, readsAt, release };
}

describe('the level SLA recompute of a product under a burst of calendar changes (ADR-0059 §3)', () => {
  it('reads the calendar again after a third change made while the task and its follow-up both exist', async () => {
    const clock = new FakeClock(new Date('2026-10-15T12:00:00.000Z'));
    const scheduler = new RunningScheduler(clock);
    const { recompute, readsAt, release } = blockingRecompute(clock);
    scheduler.register(new RecomputeLevelSlaDueTaskHandler(recompute, clock));
    scheduler.register(new RecomputeLevelSlaDueFollowUpTaskHandler(scheduler, clock));
    const calendar = new LevelSlaCalendarHandler(scheduler);

    await calendar.handle(configured('e-1', clock.now()));
    await scheduler.claimDue(); // the product task runs and has read the calendar
    clock.advance({ seconds: 1 });
    await calendar.handle(configured('e-2', clock.now())); // committed past that read: a follow-up
    await scheduler.claimDue(); // the runner claims whatever is due
    clock.advance({ seconds: 1 });
    const third = clock.now();
    await calendar.handle(configured('e-3', third)); // committed past every read so far

    release();
    await scheduler.drain();
    expect(readsAt.filter((at) => at >= third).length).toBeGreaterThanOrEqual(1);
    expect(scheduler.tasks.filter((t) => t.status !== 'DONE')).toEqual([]);
  });
});
