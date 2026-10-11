import type { ScheduledTaskRef, Scheduler, ScheduleTask } from '../../src/shared/application/scheduler.js';
import type { IdGenerator } from '../../src/shared/kernel/id-generator.js';

export interface InMemoryTask extends ScheduleTask {
  readonly id: string;
  status: 'PENDING' | 'CANCELLED';
}

/** The `Scheduler` port for use case tests: records what was scheduled, keeps one PENDING task per dedupe key, cancels by id or key. No runner. */
export class InMemoryScheduler implements Scheduler {
  readonly tasks: InMemoryTask[] = [];

  constructor(private readonly ids: IdGenerator) {}

  schedule(task: ScheduleTask): Promise<ScheduledTaskRef> {
    const holder = task.dedupeKey === undefined ? undefined : this.tasks.find((t) => t.dedupeKey === task.dedupeKey && t.status === 'PENDING');
    if (holder !== undefined) return Promise.resolve({ id: holder.id, created: false });
    const id = this.ids.next();
    this.tasks.push({ ...task, id, status: 'PENDING' });
    return Promise.resolve({ id, created: true });
  }

  cancel(id: string): Promise<boolean> {
    return Promise.resolve(this.cancelWhere((t) => t.id === id));
  }

  cancelByKey(dedupeKey: string): Promise<boolean> {
    return Promise.resolve(this.cancelWhere((t) => t.dedupeKey === dedupeKey));
  }

  /** What the runner would see once the task finished: its key is free again. */
  complete(dedupeKey: string): void {
    const index = this.tasks.findIndex((t) => t.dedupeKey === dedupeKey && t.status === 'PENDING');
    if (index >= 0) this.tasks.splice(index, 1);
  }

  pending(): InMemoryTask[] {
    return this.tasks.filter((t) => t.status === 'PENDING');
  }

  private cancelWhere(matches: (task: InMemoryTask) => boolean): boolean {
    const found = this.tasks.find((t) => t.status === 'PENDING' && matches(t));
    if (found === undefined) return false;
    found.status = 'CANCELLED';
    return true;
  }
}
