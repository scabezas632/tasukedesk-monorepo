import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AttachmentTooLargeError, ScanStatus } from '../../../shared/kernel/attachment-file.js';
import { AttachmentLimits, AttachmentState } from '../../domain/attachment.js';
import { AttachmentNotAvailableError } from '../../domain/ticketing.errors.js';
import { CopyIntoPendingAttachment } from '../copy-into-pending-attachment.js';
import type { PendingCopySource } from '../copy-into-pending-attachment.js';

const TICKET = '00000000-0000-7000-8000-0000000000d1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const SOURCE = '00000000-0000-7000-8000-000000000101';
const COPY = '00000000-0000-7000-8000-000000000201';
const BYTES = Buffer.from('%PDF-1.7 the quotation');
const T0 = new Date('2026-10-22T12:00:00.000Z');

const source = (overrides: Partial<PendingCopySource> = {}): PendingCopySource => ({
  storeId: SOURCE,
  filename: 'Cotización.pdf',
  type: 'pdf',
  size: BYTES.length,
  sha256: createHash('sha256').update(BYTES).digest('hex'),
  scanStatus: ScanStatus.CLEAN,
  ...overrides,
});

/** The copy of a stored file into a pending upload of a ticket (ADR-0076 §4, ADR-0080 §7): a row first, then its bytes, verified against the source. */
describe('CopyIntoPendingAttachment', () => {
  const make = async () => {
    const attachments = new InMemoryAttachmentRepository();
    const store = new InMemoryAttachmentStore();
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    await store.put({ tenantId: TEST_TENANT_ID, attachmentId: SOURCE }, [BYTES]);
    const copier = new CopyIntoPendingAttachment({ attachments, store, scheduler, limits: AttachmentLimits.DEFAULTS, clock: new FakeClock(T0), unitOfWork: new InMemoryUnitOfWork() });
    return { attachments, store, scheduler, copier };
  };
  const command = (overrides: Partial<Parameters<CopyIntoPendingAttachment['execute']>[0]> = {}) => ({ tenantId: TEST_TENANT_ID, copyId: COPY, ticketId: TICKET, agentId: ADA, source: source(), ...overrides });

  it('writes a pending upload of the agent on the ticket with the facts of its source, schedules its cleanup, then copies the bytes', async () => {
    const { attachments, store, scheduler, copier } = await make();
    expectOk(await copier.execute(command()));
    const copy = (await attachments.findById(COPY)).unwrap().toSnapshot();
    expect(copy).toMatchObject({ id: COPY, ticketId: TICKET, uploadedBy: ADA, state: AttachmentState.PENDING, filename: 'Cotización.pdf', type: 'pdf', size: BYTES.length, sha256: source().sha256, scanStatus: 'CLEAN', uploadedAt: T0 });
    expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: COPY })).toBe(true);
    expect(scheduler.pending().map((task) => task.type).sort()).toEqual(['ticketing.expire-attachments', 'ticketing.purge-pending-attachments']);
  });

  it('writes the bytes again over a row a run already wrote (a retry after a failure in between)', async () => {
    const { attachments, store, copier } = await make();
    expectOk(await copier.execute(command()));
    await store.delete({ tenantId: TEST_TENANT_ID, attachmentId: COPY });
    expectOk(await copier.execute(command({ rowWritten: true })));
    expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: COPY })).toBe(true);
    expect(await attachments.findByIds([COPY])).toHaveLength(1);
  });

  it('answers not available when the source has no bytes, leaving the row for the cleanup of pending uploads', async () => {
    const { attachments, store, copier } = await make();
    await store.delete({ tenantId: TEST_TENANT_ID, attachmentId: SOURCE });
    expectErr(await copier.execute(command()), AttachmentNotAvailableError);
    expect((await attachments.findById(COPY)).isSome()).toBe(true);
    expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: COPY })).toBe(false);
  });

  it('refuses a source the model refuses (over the per-file limit) and writes nothing', async () => {
    const { attachments, copier } = await make();
    expectErr(await copier.execute(command({ source: source({ size: AttachmentLimits.DEFAULTS.maxFileBytes + 1 }) })), AttachmentTooLargeError);
    expect((await attachments.findById(COPY)).isNone()).toBe(true);
  });

  it('fails, for a retry, when the bytes kept do not match the source', async () => {
    const { copier } = await make();
    await expect(copier.execute(command({ source: source({ sha256: 'b'.repeat(64) }) }))).rejects.toThrow('does not match');
  });
});
