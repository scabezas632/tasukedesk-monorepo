import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { AuditEntrySchema } from '../persistence/audit-entry.schema.js';
import type { AuditEntryDoc } from '../persistence/audit-entry.schema.js';
import { AuditCannedResponseHistory } from '../canned-response-history.js';

const REPLY = '00000000-0000-7000-8000-0000000000a1';
const OTHER_REPLY = '00000000-0000-7000-8000-0000000000a2';
const ADA = '00000000-0000-7000-8000-0000000000e1';

/** ADR-0078 §10 as amended: the history of a quick reply is a read of its audit entries in the caller's organization (ADR-0030), newest first, without any text. */
describe('AuditCannedResponseHistory', () => {
  let db: TestDatabase;
  let model: Model<AuditEntryDoc>;
  let history: AuditCannedResponseHistory;
  let next = 0;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AuditEntryDoc>('AuditEntry', AuditEntrySchema);
    await model.init();
    history = new AuditCannedResponseHistory(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });

  const append = async (eventType: string, minute: number, overrides: Partial<AuditEntryDoc> = {}): Promise<void> => {
    next += 1;
    await model.collection.insertOne({
      _id: toBinary(`00000000-0000-7000-8000-${String(next).padStart(12, '0')}`),
      eventType,
      aggregateType: 'CannedResponse',
      aggregateId: toBinary(REPLY),
      aggregateVersion: minute,
      tenantId: toBinary(TEST_TENANT_ID),
      productId: null,
      actor: { type: 'AGENT', id: ADA },
      occurredAt: new Date(`2026-10-22T12:${String(minute).padStart(2, '0')}:00.000Z`),
      correlationId: 'c',
      facts: {},
      ...overrides,
    } as never);
  };

  it('answers the changes of one reply, newest first, by kind, actor and instant, and skips what is not a change of a quick reply', async () => {
    await append('canned-responses.canned-response-created', 1);
    await append('canned-responses.canned-response-updated', 2);
    await append('canned-responses.something-else', 3);
    await append('canned-responses.canned-response-archived', 4);
    await append('canned-responses.canned-response-updated', 5, { aggregateId: toBinary(OTHER_REPLY) });
    await append('canned-responses.canned-response-restored', 6, { aggregateType: 'Ticket' });
    const rows = await history.entriesOf(REPLY.toUpperCase());
    expect(rows.map((row) => [row.change, row.occurredAt.toISOString()])).toEqual([
      ['ARCHIVED', '2026-10-22T12:04:00.000Z'],
      ['UPDATED', '2026-10-22T12:02:00.000Z'],
      ['CREATED', '2026-10-22T12:01:00.000Z'],
    ]);
    expect(rows[0]?.actor).toEqual({ type: 'AGENT', id: ADA });
    expect(await history.entriesOf('not-an-id')).toEqual([]);
  });

  it('never reads the entries of another organization', async () => {
    await append('canned-responses.canned-response-created', 1, { tenantId: toBinary(OTHER_TENANT_ID) });
    expect(await history.entriesOf(REPLY)).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => history.entriesOf(REPLY))).toHaveLength(1);
  });

  it('reads through an index that leads with the tenant (ADR-0030 §2)', async () => {
    const keys = (await model.collection.indexes()).map((index) => Object.keys(index.key).join(','));
    expect(keys).toContain('tenantId,aggregateType,aggregateId,occurredAt,_id');
  });
});
