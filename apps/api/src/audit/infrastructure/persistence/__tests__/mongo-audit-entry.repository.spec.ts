import type { Model } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { AuditEntry } from '../../../domain/audit-entry.js';
import type { AuditEntryDoc } from '../audit-entry.schema.js';
import { MongoAuditEntryRepository } from '../mongo-audit-entry.repository.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

const entry: AuditEntry = {
  eventId: '00000000-0000-7000-8000-000000000001',
  eventType: 'sample.created',
  aggregateType: 'Sample',
  aggregateId: '00000000-0000-7000-8000-0000000000aa',
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: null,
  actor: { type: 'SYSTEM', id: 'test' },
  occurredAt: new Date('2026-01-01T00:00:00.000Z'),
  correlationId: 'corr-1',
  facts: {},
};

/** Only the write the adapter performs, failing the way the driver would. */
const failingWith = (error: Error) => new MongoAuditEntryRepository({ updateOne: () => Promise.reject(error) } as unknown as Model<AuditEntryDoc>);

describe('MongoAuditEntryRepository.append failures', () => {
  it('turns a write the server will reject on every attempt into a PermanentHandlerError, without echoing its message', async () => {
    const cause = Object.assign(new Error('Document failed validation: canary@example.test'), { code: 121 });
    const error = await failingWith(cause).append(entry).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermanentHandlerError);
    expect(error).toMatchObject({ name: 'PermanentHandlerError', code: 121, cause });
    expect((error as Error).message).not.toContain('canary');
  });

  it.each([
    ['a network fault', Object.assign(new Error('connection lost'), { code: 'ECONNREFUSED' })],
    ['a duplicate key from a concurrent upsert', Object.assign(new Error('E11000'), { code: 11000 })],
  ])('lets %s propagate unchanged so the dispatcher retries it', async (_, cause) => {
    await expect(failingWith(cause).append(entry)).rejects.toBe(cause);
  });
});
