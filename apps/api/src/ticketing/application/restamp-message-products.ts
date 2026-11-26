import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../shared/kernel/clock.js';

/**
 * ADR-0104 §6: the follow-up of the backfill `2026-11-26-001-message-product-id`. During a rolling update a replica of the previous version still writes
 * messages without their product after the migration ran; nothing would stamp them again, so a search restricted to some products (the MCP's) would never
 * match them. This task stamps them later, in the organization it runs in. Its payload is `{ until }`, an ISO instant: it runs every `RESTAMP_EVERY_MS`
 * until then, and ends.
 */
export const RESTAMP_MESSAGE_PRODUCTS_TASK = 'ticketing.restamp-message-products';

/** One hour between runs: a rolling update lasts minutes, and a message it left unstamped is found by the next run. */
export const RESTAMP_EVERY_MS = 3_600_000;

/** A day of runs after the migration: far longer than any rolling update, then the task ends (a new message is always stamped by the current code). */
export const RESTAMP_FOR_MS = 24 * 3_600_000;

/**
 * The messages without a product whose ticket has one: each gets it, in bounded pages, only where the field is still absent (a write of the current code
 * keeps what it set). A message of a triage ticket, or of a ticket that is gone, keeps no product (the classification stamps the first). Answers how many
 * messages it stamped.
 */
export interface MessageProductStamper {
  stampMissing(): Promise<number>;
}

export interface RestampMessageProductsDeps {
  readonly stamper: MessageProductStamper;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/** One run: stamps what the previous version left, then runs again in an hour while `until` has not passed. Idempotent: a repeated run stamps nothing new. */
export class RestampMessageProducts {
  constructor(private readonly deps: RestampMessageProductsDeps) {}

  async execute(until: Date): Promise<TaskOutcome> {
    const { stamper, clock, logger } = this.deps;
    const stamped = await stamper.stampMissing();
    if (stamped > 0) logger.info('message_products_restamped', { count: stamped });
    const now = clock.now();
    return now.getTime() >= until.getTime() ? TaskOutcome.completed() : TaskOutcome.rescheduled(new Date(now.getTime() + RESTAMP_EVERY_MS));
  }
}
