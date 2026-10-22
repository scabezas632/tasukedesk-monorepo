import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None } from '../../../shared/kernel/result.js';
import type { AuditEntry } from '../../domain/audit-entry.js';
import type { AuditEntryRepository } from '../../domain/audit-entry.repository.js';
import { AuditCannedResponseHistory } from '../canned-response-history.js';

const REPLY = '00000000-0000-7000-8000-0000000000a1';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const entry = (eventType: string, minute: number, aggregateType = 'CannedResponse'): AuditEntry => ({
  eventId: `00000000-0000-7000-8000-0000000001${String(minute).padStart(2, '0')}`,
  eventType,
  aggregateType,
  aggregateId: REPLY,
  aggregateVersion: minute,
  tenantId: TEST_TENANT_ID,
  productId: null,
  actor: { type: 'AGENT', id: ADA },
  occurredAt: new Date(`2026-10-22T12:${String(minute).padStart(2, '0')}:00.000Z`),
  correlationId: 'c',
  facts: {},
});

/** ADR-0078 §10 as amended: the history of a quick reply is a read of its audit entries, newest first, without any text. */
describe('AuditCannedResponseHistory', () => {
  it('answers the changes of one reply, newest first, by kind, actor and instant, skipping what is not a quick reply change', async () => {
    const asked: [string, string][] = [];
    const entries: AuditEntryRepository = {
      findByEventId: () => Promise.resolve(None),
      listByActor: () => Promise.resolve([]),
      listByAggregate: (aggregateType, aggregateId) => {
        asked.push([aggregateType, aggregateId]);
        return Promise.resolve([
          entry('canned-responses.canned-response-created', 1),
          entry('canned-responses.canned-response-updated', 2),
          entry('canned-responses.something-else', 3),
          entry('canned-responses.canned-response-archived', 4),
          entry('canned-responses.canned-response-restored', 5),
        ]);
      },
    };
    const history = await new AuditCannedResponseHistory(entries).entriesOf(REPLY.toUpperCase());
    expect(asked).toEqual([['CannedResponse', REPLY]]);
    expect(history.map((row) => [row.change, row.occurredAt.toISOString()])).toEqual([
      ['RESTORED', '2026-10-22T12:05:00.000Z'],
      ['ARCHIVED', '2026-10-22T12:04:00.000Z'],
      ['UPDATED', '2026-10-22T12:02:00.000Z'],
      ['CREATED', '2026-10-22T12:01:00.000Z'],
    ]);
    expect(history[0]?.actor).toEqual({ type: 'AGENT', id: ADA });
    expect(await new AuditCannedResponseHistory(entries).entriesOf('not-an-id')).toEqual([]);
  });
});
