import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { fromBinary, toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and the shape of a task as they were when it was written, never imported from code that may change. */
const RULES = 'automation_rules';
const TASKS = 'scheduled_tasks';
const TASK = 'automations.run-time-rules';

/**
 * ADR-0085 §4: the hourly check of a product's rules by time is scheduled when one of its rules by time is created, edited or enabled. A rule enabled before
 * that check existed (the API took rules by time since chunk A) never had it scheduled: every product of the location with at least one enabled rule by time
 * gets its check, due now, as the scheduler writes it (`automations.run-time-rules`, payload the product, dedupe key per product). The upsert on the dedupe
 * key, which an active task holds, never adds a second task where one is pending or running; once the check runs it reschedules or ends itself.
 */
export const automationTimeRulesSchedule: Migration = {
  id: '2026-10-25-003-automation-time-rules-schedule',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const products = await db
      .collection(RULES)
      .aggregate<{ _id: { tenantId: Binary; productId: Binary } }>([{ $match: { enabled: true, 'trigger.type': 'TIME' } }, { $group: { _id: { tenantId: '$tenantId', productId: '$productId' } } }])
      .toArray();
    const ids = new UuidV7IdGenerator();
    for (const { _id: owner } of products) {
      const productId = fromBinary(owner.productId);
      const now = new Date();
      await db.collection(TASKS).updateOne(
        { tenantId: owner.tenantId, dedupeKey: `${TASK}:${productId}` },
        {
          $setOnInsert: {
            _id: toBinary(ids.next()),
            type: TASK,
            payload: { productId },
            runAt: now,
            status: 'PENDING',
            attempts: 0,
            claimedBy: null,
            leaseUntil: null,
            lastError: null,
            createdAt: now,
            finishedAt: null,
          },
        },
        { upsert: true },
      );
    }
  },
};
