import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { MS_PER_DAY } from '../../shared/kernel/zoned-time.js';
import { cutsOf } from '../domain/data-retention.js';
import type { RetentionCuts } from '../domain/data-retention.js';
import type { DataRetentionRepository } from '../domain/data-retention.repository.js';

/** The scheduled task that deletes, every day, what is kept for longer than its period (ADR-0191 §6). */
export const APPLY_RETENTION_TASK = 'privacy.apply-retention';
/** One for each organization, from the day somebody saves the periods: asking for it again while there is one changes nothing. */
export const retentionTaskOf = (runAt: Date): ScheduleTask => ({ type: APPLY_RETENTION_TASK, payload: {}, runAt, dedupeKey: APPLY_RETENTION_TASK });

export type RetentionKind = 'TICKETS' | 'CONTACTS' | 'EVENTS' | 'AUDIT';

export interface RetentionStepInput {
  readonly cuts: RetentionCuts;
  readonly at: Date;
  /** The tickets the run before chose, or did not finish. Only for the step of the tickets. */
  readonly begun: readonly string[];
}

export interface RetentionStepOutcome {
  readonly deleted: number;
  /** There is more to delete today. */
  readonly more: boolean;
  readonly begun?: readonly string[];
}

/** One batch of one kind of data. Said again after a run that was cut short, it goes on. */
export interface RetentionStep {
  readonly kind: RetentionKind;
  run(input: RetentionStepInput): Promise<RetentionStepOutcome>;
}

export interface ApplyRetentionDeps {
  readonly retention: Pick<DataRetentionRepository, 'current'>;
  readonly steps: readonly RetentionStep[];
  readonly events: EventRecorder;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
}

export interface RetentionRun {
  readonly begun: readonly string[];
  readonly runAt: Date;
}

/** Nothing failed, and something of it is still there: the next run tries again. */
export const SOMETHING_LEFT = 'SOMETHING_LEFT';

/** What a log line may say of a failure: its message could name the person. */
export const failureOf = (failure: unknown): string => (failure instanceof Error ? failure.name : 'unknown');

/**
 * Deletes what is over its period (ADR-0191 §6), with the periods saved by then, a batch at a time and one kind after the other, and says when to come back: at once while there is
 * more, and the next day otherwise. A kind that fails waits for the next day and never stops the others. What was deleted is told only in numbers.
 */
export class ApplyRetention {
  constructor(private readonly deps: ApplyRetentionDeps) {}

  async execute({ tenantId, begun }: { readonly tenantId: TenantId; readonly begun: readonly string[] }): Promise<RetentionRun> {
    const { retention, steps, events, contexts, logger } = this.deps;
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'data-retention' } });
    const tomorrow = new Date(ctx.now.getTime() + MS_PER_DAY);
    const current = await retention.current();
    if (current.configuredAt === null) return { begun, runAt: tomorrow };
    const cuts = cutsOf(current.terms, ctx.now);
    let left = begun;
    for (const step of steps) {
      const { kind } = step;
      const ofTickets = kind === 'TICKETS';
      try {
        const done = await step.run({ cuts, at: ctx.now, begun: ofTickets ? begun : [] });
        if (done.deleted > 0) {
          logger.info('retention_applied', { kind, deleted: done.deleted });
          await events.record([eventOf('privacy.retention-applied', { type: 'DataRetention', id: current.id, productId: null }, { kind, deleted: done.deleted }, ctx)]);
        }
        if (ofTickets) left = done.begun ?? []; // only once it is told: what was erased goes again otherwise, which changes nothing, and is told then
        if (done.more) return { begun: left, runAt: ctx.now };
      } catch (error) {
        logger.error('retention_step_failed', { kind, reason: failureOf(error) });
      }
    }
    return { begun: left, runAt: tomorrow };
  }
}
