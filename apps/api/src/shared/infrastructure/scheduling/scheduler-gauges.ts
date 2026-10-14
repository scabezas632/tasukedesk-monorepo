import { isTaskType } from '../../application/scheduler.js';
import type { AppLogger } from '../../application/app-logger.js';
import type { Clock } from '../../kernel/clock.js';
import { EachLocationReader } from '../metrics/read-each-location.js';
import { OTHER_LABEL_VALUE } from '../../application/metrics.js';
import { GAUGE_QUERY_OPTIONS } from '../metrics/gauge-query-options.js';
import type { TimeLimit } from '../../application/metrics.js';
import { ScheduledTaskStatus } from './scheduled-task.schema.js';
import type { TaskLocations } from './scheduled-task-runner.js';

export interface DueTasksOfType {
  readonly type: string;
  readonly due: number;
  /** When the oldest of them was due. */
  readonly oldestRunAt: Date;
}

export interface SchedulerSnapshot {
  /** When it was read: the ages are counted from here. */
  readonly at: Date;
  readonly due: readonly DueTasksOfType[];
  readonly failed: ReadonlyArray<{ readonly type: string; readonly failed: number }>;
}

/** A stored type is untrusted: it is a label only when it has the shape of a task type, `other` otherwise (merged into one entry). */
const typeKey = (type: unknown): string => (isTaskType(type) ? type : OTHER_LABEL_VALUE);

/**
 * The gauges of the scheduler (SP-14), read from `scheduled_tasks` of every tenant location, across tenants by design like the runner: the tasks that are due
 * and wait for a runner (and since when), and the `FAILED` ones that are kept until someone decides. Two aggregations per location on the `status, runAt`
 * index, grouped by type: never a document, a payload or a tenant id leaves the database. The locations are read at once and on their own
 * (`EachLocationReader`): one that fails or hangs is left out and logged, and the others still give their reading.
 */
export class MongoSchedulerGauges {
  private readonly reader: EachLocationReader<string>;

  constructor(
    private readonly locations: TaskLocations,
    private readonly clock: Clock,
    logger: AppLogger,
    timeLimit?: TimeLimit,
  ) {
    this.reader = new EachLocationReader('scheduler', logger, timeLimit);
  }

  async read(): Promise<SchedulerSnapshot> {
    const at = this.clock.now();
    const readings = await this.reader.read(await this.locations.all(), (location) => this.readAt(location, at));
    const due = new Map<string, { due: number; oldestRunAt: Date }>();
    const failed = new Map<string, number>();
    for (const { dueRows, failedRows } of readings) {
      for (const row of dueRows) {
        const key = typeKey(row._id);
        const known = due.get(key);
        due.set(key, known === undefined ? { due: row.due, oldestRunAt: row.oldestRunAt } : { due: known.due + row.due, oldestRunAt: known.oldestRunAt < row.oldestRunAt ? known.oldestRunAt : row.oldestRunAt });
      }
      for (const row of failedRows) failed.set(typeKey(row._id), (failed.get(typeKey(row._id)) ?? 0) + row.failed);
    }
    return {
      at,
      due: [...due].map(([type, value]) => ({ type, ...value })),
      failed: [...failed].map(([type, count]) => ({ type, failed: count })),
    };
  }

  /** One location: its two aggregations at once, each bounded by `GAUGE_QUERY_OPTIONS`. */
  private async readAt(location: string, at: Date) {
    const tasks = await this.locations.tasksAt(location);
    const [dueRows, failedRows] = await Promise.all([
      tasks
        .aggregate<{ _id: unknown; due: number; oldestRunAt: Date }>([
          { $match: { status: ScheduledTaskStatus.PENDING, runAt: { $lte: at } } },
          { $group: { _id: '$type', due: { $sum: 1 }, oldestRunAt: { $min: '$runAt' } } },
        ])
        .option(GAUGE_QUERY_OPTIONS)
        .exec(),
      tasks
        .aggregate<{ _id: unknown; failed: number }>([{ $match: { status: ScheduledTaskStatus.FAILED } }, { $group: { _id: '$type', failed: { $sum: 1 } } }])
        .option(GAUGE_QUERY_OPTIONS)
        .exec(),
    ]);
    return { dueRows, failedRows };
  }
}
