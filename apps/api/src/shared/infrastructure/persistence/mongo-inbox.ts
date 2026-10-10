import type { Model } from 'mongoose';
import type { Inbox, InboxOutcome } from '../../application/inbox.js';
import type { UnitOfWork } from '../../application/unit-of-work.js';
import type { Clock } from '../../kernel/clock.js';
import { Ok } from '../../kernel/result.js';
import type { InboxDoc } from './inbox.schema.js';
import { isDuplicateKey } from './mongo-errors.js';
import { readyFor } from './tenant-models.js';
import { toBinary } from './uuid-binary.js';

/** Thrown only by the inbox insert, so a duplicate key raised by the handler's own writes is never mistaken for it. */
class AlreadyProcessed extends Error {}

/** Transactional dedupe by (consumer, eventId). Effects written by `work` commit with the inbox row, in the location of the tenant in context. */
export class MongoInbox implements Inbox {
  constructor(
    private readonly tx: UnitOfWork,
    private readonly inbox: Model<InboxDoc>,
    private readonly clock: Clock,
  ) {}

  async runOnce(consumer: string, event: { readonly id: string; readonly type: string }, work: () => Promise<void>): Promise<InboxOutcome> {
    const _id = `${consumer}:${event.id}`;
    await readyFor(this.inbox); // the inbox of the location of the event's tenant, where the handler's effects are written too (ADR-0030 §2)

    // Fast path for the common redelivery: no transaction.
    if ((await this.inbox.exists({ _id })) !== null) return 'duplicate';

    try {
      await this.tx.run(async () => {
        // Insert FIRST: a concurrent duplicate fails here and aborts before any effect is written. The loser of
        // a write conflict is re-run by the driver, sees the committed row and ends up here as a duplicate key.
        try {
          await this.inbox.create([{ _id, consumer, eventId: toBinary(event.id), eventType: event.type, processedAt: this.clock.now() }]);
        } catch (error) {
          if (isDuplicateKey(error)) throw new AlreadyProcessed();
          throw error;
        }
        await work();
        return Ok(undefined); // faults throw (rollback); a business rejection handled inside `work` is a normal outcome
      });
      return 'processed';
    } catch (error) {
      if (error instanceof AlreadyProcessed) return 'duplicate'; // someone else finished first
      throw error;
    }
  }
}
