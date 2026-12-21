import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { ClockCalendar } from '../../shared/kernel/sla-clock.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';
import { levelAtRiskAtOf } from '../domain/level-sla.js';
import { clockCalendarOf } from './escalation-sla-keeper.js';
import type { EscalationQueueOrderRepairs } from './ports/escalation-queue-order-repairs.js';
import type { LevelSlaTermsDirectory } from './ports/level-sla-terms.directory.js';
import type { RefreshEscalationQueueOrder } from './refresh-escalation-queue-order.js';

/**
 * ADR-0161 §10: the follow-up of the backfill `2026-12-21-001-escalation-queue-order`. During a rolling update a replica of the previous version still opens, moves and closes escalations after the
 * migration ran, and it does not know what the new filters and orders read: when they are breached and at risk, and the copy of their first ticket. Its payload is `{ until }`, an ISO instant: it runs
 * every `REPAIR_EVERY_MS` until then, in the organization of the task, and ends.
 */
export const REPAIR_QUEUE_ORDER_TASK = 'escalations.repair-queue-order';

/** One hour between runs, for a day after the migration: a rolling update lasts minutes. */
export const REPAIR_EVERY_MS = 3_600_000;

const PAGE_SIZE = 100;

export interface RepairEscalationQueueOrderDeps {
  readonly escalations: Pick<EscalationRepository, 'findById'>;
  readonly repairs: EscalationQueueOrderRepairs;
  readonly terms: LevelSlaTermsDirectory;
  readonly refresh: Pick<RefreshEscalationQueueOrder, 'forEscalation'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * One run: looks at every escalation an older replica may have left behind and corrects what differs, with the aggregate's own functions. Idempotent: a repeated run writes nothing.
 * An escalation it cannot read or repair is skipped and counted, so one bad row never holds back the ones after it; the next run tries it again. A store that does not
 * answer for a page fails the run, and the scheduler retries it.
 */
export class RepairEscalationQueueOrder {
  constructor(private readonly deps: RepairEscalationQueueOrderDeps) {}

  async execute(until: Date): Promise<TaskOutcome> {
    const { clock, logger } = this.deps;
    const { repaired, skipped } = await this.repairAll();
    if (repaired > 0) logger.info('escalation_queue_order_repaired', { count: repaired });
    if (skipped > 0) logger.warn('escalation_queue_order_repair_skipped', { count: skipped });
    const now = clock.now();
    return now.getTime() >= until.getTime() ? TaskOutcome.completed() : TaskOutcome.rescheduled(new Date(now.getTime() + REPAIR_EVERY_MS));
  }

  private async repairAll(): Promise<{ readonly repaired: number; readonly skipped: number }> {
    const calendars = new Map<string, ClockCalendar | null>();
    let repaired = 0;
    let skipped = 0;
    let after: string | undefined;
    for (;;) {
      const ids = await this.deps.repairs.idsToRepair(PAGE_SIZE, after);
      for (const id of ids) {
        try {
          const [instants, copy] = [await this.repairInstants(id, calendars), await this.deps.refresh.forEscalation(id)];
          if (instants || copy.refreshed > 0) repaired += 1;
        } catch {
          skipped += 1; // stored clocks or terms it cannot read: only the count is logged, never the row
        }
      }
      after = ids.at(-1);
      if (ids.length < PAGE_SIZE || after === undefined) return { repaired, skipped };
    }
  }

  private async repairInstants(id: string, calendars: Map<string, ClockCalendar | null>): Promise<boolean> {
    const found = await this.deps.escalations.findById(id);
    if (found.isNone()) return false;
    const snapshot = found.unwrap().toSnapshot();
    const sla = snapshot.legs.at(-1)?.sla ?? null;
    const calendar = sla === null ? null : await this.calendarOf(snapshot.productId, calendars);
    return this.deps.repairs.writeSlaInstants({ ...snapshot, levelSlaAtRiskAt: sla === null || calendar === null ? null : levelAtRiskAtOf(sla, calendar) });
  }

  private async calendarOf(productId: string, calendars: Map<string, ClockCalendar | null>): Promise<ClockCalendar | null> {
    const known = calendars.get(productId);
    if (known !== undefined) return known;
    const terms = await this.deps.terms.termsOf(productId, null); // the calendar: every policy shares it (ADR-0060 §2)
    const calendar = terms.isSome() ? clockCalendarOf(terms.unwrap()) : null;
    calendars.set(productId, calendar);
    return calendar;
  }
}
