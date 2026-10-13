import { isTaskType } from '../../application/scheduler.js';
import type { Clock } from '../../kernel/clock.js';
import { GAUGE_QUERY_MAX_MS, OTHER_LABEL_VALUE } from '../../application/metrics.js';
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
 * index, grouped by type: never a document, a payload or a tenant id leaves the database.
 */
export class MongoSchedulerGauges {
  constructor(
    private readonly locations: TaskLocations,
    private readonly clock: Clock,
  ) {}

  async read(): Promise<SchedulerSnapshot> {
    const at = this.clock.now();
    const due = new Map<string, { due: number; oldestRunAt: Date }>();
    const failed = new Map<string, number>();
    for (const location of await this.locations.all()) {
      const tasks = await this.locations.tasksAt(location);
      const dueRows = await tasks
        .aggregate<{ _id: unknown; due: number; oldestRunAt: Date }>([
          { $match: { status: ScheduledTaskStatus.PENDING, runAt: { $lte: at } } },
          { $group: { _id: '$type', due: { $sum: 1 }, oldestRunAt: { $min: '$runAt' } } },
        ])
        .option({ maxTimeMS: GAUGE_QUERY_MAX_MS })
        .exec();
      for (const row of dueRows) {
        const key = typeKey(row._id);
        const known = due.get(key);
        due.set(key, known === undefined ? { due: row.due, oldestRunAt: row.oldestRunAt } : { due: known.due + row.due, oldestRunAt: known.oldestRunAt < row.oldestRunAt ? known.oldestRunAt : row.oldestRunAt });
      }
      const failedRows = await tasks
        .aggregate<{ _id: unknown; failed: number }>([{ $match: { status: ScheduledTaskStatus.FAILED } }, { $group: { _id: '$type', failed: { $sum: 1 } } }])
        .option({ maxTimeMS: GAUGE_QUERY_MAX_MS })
        .exec();
      for (const row of failedRows) failed.set(typeKey(row._id), (failed.get(typeKey(row._id)) ?? 0) + row.failed);
    }
    return {
      at,
      due: [...due].map(([type, value]) => ({ type, ...value })),
      failed: [...failed].map(([type, count]) => ({ type, failed: count })),
    };
  }
}
