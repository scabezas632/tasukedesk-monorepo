import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { FREEZE_MISSING_TICKETS_TASK } from '../../application/freezing.js';
import type { FreezeMissingTickets } from '../../application/freezing.js';

/** The scheduler's handler of the tickets that were being opened while their person was frozen (ADR-0191 §5). */
export class FreezeMissingTicketsTaskHandler implements ScheduledTaskHandler {
  readonly type = FREEZE_MISSING_TICKETS_TASK;

  constructor(
    private readonly freezeMissing: Pick<FreezeMissingTickets, 'execute'>,
    private readonly clock: Clock,
  ) {}

  async handle(): Promise<TaskOutcome> {
    await this.freezeMissing.execute(this.clock.now());
    return TaskOutcome.completed();
  }
}
