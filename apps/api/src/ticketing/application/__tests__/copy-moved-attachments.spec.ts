import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { CopyMovedAttachments } from '../copy-moved-attachments.js';
import type { CopyMovedAttachmentsPayload } from '../move-ticket-to-product.js';

const ORIGIN = '00000000-0000-7000-8000-0000000000a1';
const MOVED = '00000000-0000-7000-8000-0000000000a2';
const THIRD = '00000000-0000-7000-8000-0000000000a3';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const SOURCE_MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const COPIED_MESSAGE = '00000000-0000-7000-8000-0000000000d2';
const UPLOADED_AT = new Date('2026-11-10T09:00:00.000Z');
const NOW = new Date('2026-11-14T12:00:00.000Z');
const BYTES = Buffer.from('%PDF-1.7 the invoice of October');
const SHA = 'f'.repeat(64);

/** ADR-0095 §4: the scheduler task that copies the bytes of the files of a moved ticket, idempotent per file. */
describe('CopyMovedAttachments (ADR-0095 §4)', () => {
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let logger: FakeAppLogger;
  let copyFiles: CopyMovedAttachments;
  let next: number;

  beforeEach(() => {
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    logger = new FakeAppLogger();
    copyFiles = new CopyMovedAttachments({ attachments, store, clock: new FakeClock(NOW), logger });
    next = 0;
  });

  const id = (): string => `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`;

  /** A file of the origin with its bytes in the store, and its copy COPYING on the moved ticket. */
  const fileAndCopy = async (bytes: Buffer | null = BYTES, toTicketId = MOVED): Promise<{ readonly source: Attachment; readonly copy: Attachment }> => {
    const stored = bytes === null ? { size: 1, sha256: SHA } : await store.put({ tenantId: TEST_TENANT_ID, attachmentId: 'probe' }, [bytes], { contentType: 'application/pdf' });
    const source = expectOk(Attachment.upload({ id: id(), ticketId: ORIGIN, agentId: ADA, filename: 'Factura Jane.pdf', type: 'pdf', size: stored.size, sha256: stored.sha256, scanStatus: ScanStatus.CLEAN, uploadedAt: UPLOADED_AT }, AttachmentLimits.DEFAULTS));
    expectOk(source.linkTo(SOURCE_MESSAGE, { ticketId: ORIGIN, agentId: ADA }));
    await attachments.add(source);
    if (bytes !== null) await store.put({ tenantId: TEST_TENANT_ID, attachmentId: source.id }, [bytes], { contentType: 'application/pdf' });
    const copy = expectOk(Attachment.copyOf(source, { id: id(), ticketId: toTicketId, messageId: COPIED_MESSAGE, copiedAt: NOW }));
    await attachments.add(copy);
    return { source, copy };
  };
  const payloadOf = (...pairs: ReadonlyArray<{ readonly source: Attachment; readonly copy: Attachment }>): CopyMovedAttachmentsPayload => ({
    fromTicketId: ORIGIN,
    toTicketId: MOVED,
    copies: pairs.map(({ source, copy }) => ({ sourceAttachmentId: source.id, attachmentId: copy.id, messageId: COPIED_MESSAGE })),
  });
  const stateOf = async (attachmentId: string) => (await attachments.findById(attachmentId)).unwrap().toSnapshot();
  const bytesOf = async (attachmentId: string): Promise<string | undefined> => {
    const content = await store.open({ tenantId: TEST_TENANT_ID, attachmentId });
    if (content.isNone()) return undefined;
    const parts: Buffer[] = [];
    for await (const part of content.unwrap()) parts.push(Buffer.from(part));
    return Buffer.concat(parts).toString();
  };

  it('copies the bytes of each file under its copy, with its type, and marks the copy LINKED: the source keeps its own', async () => {
    const first = await fileAndCopy();
    const second = await fileAndCopy(Buffer.from('%PDF-1.7 the screenshot'));
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(first, second))).toEqual(TaskOutcome.completed());
    expect(await bytesOf(first.copy.id)).toBe(BYTES.toString());
    expect(await bytesOf(second.copy.id)).toBe('%PDF-1.7 the screenshot');
    expect(store.contentTypes.get(`${TEST_TENANT_ID}/${first.copy.id}`)).toBe('application/pdf');
    expect((await stateOf(first.copy.id)).state).toBe(AttachmentState.LINKED);
    expect((await stateOf(second.copy.id)).state).toBe(AttachmentState.LINKED);
    expect((await stateOf(first.source.id)).state).toBe(AttachmentState.LINKED);
    expect(await bytesOf(first.source.id)).toBe(BYTES.toString());
  });

  it('copies a file of a FILE field, which is in no message and in a field (ADR-0143 §9), keeping its field and no message', async () => {
    const FIELD = '00000000-0000-7000-8000-0000000000fa';
    const { source } = await fileAndCopy();
    const copy = expectOk(Attachment.copyOf(source, { id: id(), ticketId: MOVED, messageId: null, customFieldId: FIELD, copiedAt: NOW }));
    await attachments.add(copy);
    const payload: CopyMovedAttachmentsPayload = { fromTicketId: ORIGIN, toTicketId: MOVED, copies: [{ sourceAttachmentId: source.id, attachmentId: copy.id, messageId: null }] };
    expect(await copyFiles.execute(TEST_TENANT_ID, payload)).toEqual(TaskOutcome.completed());
    expect(await bytesOf(copy.id)).toBe(BYTES.toString());
    expect(await stateOf(copy.id)).toMatchObject({ state: AttachmentState.LINKED, messageId: null, customFieldId: FIELD, ticketId: MOVED });
  });

  it.each([ScanStatus.PENDING, ScanStatus.INFECTED])('keeps the copy of a file the scanner says is %s held back, before and after its bytes are copied (ADR-0194 §2)', async (scanStatus) => {
    const { source } = await fileAndCopy();
    const held = Attachment.fromSnapshot({ ...source.toSnapshot(), id: id(), scanStatus });
    await attachments.add(held);
    await store.put({ tenantId: TEST_TENANT_ID, attachmentId: held.id }, [BYTES], { contentType: 'application/pdf' });
    const copy = expectOk(Attachment.copyOf(held, { id: id(), ticketId: MOVED, messageId: COPIED_MESSAGE, copiedAt: NOW }));
    await attachments.add(copy);
    expect(copy.isAvailable).toBe(false);
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf({ source: held, copy }))).toEqual(TaskOutcome.completed());
    expect(await stateOf(copy.id)).toMatchObject({ state: AttachmentState.LINKED, scanStatus });
    expect((await attachments.findById(copy.id)).unwrap().isAvailable).toBe(false);
  });

  it('is idempotent per file: a run again copies only what is still COPYING', async () => {
    const first = await fileAndCopy();
    const second = await fileAndCopy();
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(first))).toEqual(TaskOutcome.completed());
    const put = vi.spyOn(store, 'put');
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(first, second))).toEqual(TaskOutcome.completed());
    expect(put.mock.calls.map(([key]) => key.attachmentId)).toEqual([second.copy.id]);
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(first, second))).toEqual(TaskOutcome.completed());
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('finishes a copy whose bytes an earlier run wrote before it died', async () => {
    const pair = await fileAndCopy();
    await store.put({ tenantId: TEST_TENANT_ID, attachmentId: pair.copy.id }, [BYTES], { contentType: 'application/pdf' });
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(pair))).toEqual(TaskOutcome.completed());
    expect((await stateOf(pair.copy.id)).state).toBe(AttachmentState.LINKED);
  });

  it('expires the copy of a file whose bytes are gone, and still copies the others', async () => {
    const lost = await fileAndCopy(null);
    const kept = await fileAndCopy();
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(lost, kept))).toEqual(TaskOutcome.completed());
    expect(await stateOf(lost.copy.id)).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: NOW });
    expect(await bytesOf(lost.copy.id)).toBeUndefined();
    expect((await stateOf(kept.copy.id)).state).toBe(AttachmentState.LINKED);
  });

  it('expires the copy of a file that expired, or whose row is gone, since the move', async () => {
    const expired = await fileAndCopy();
    expect(await attachments.claimForExpiry(expired.source.id)).toBe(true);
    expect(await attachments.markExpired(expired.source.id, NOW)).toBe(true);
    const removed = await fileAndCopy();
    await attachments.remove(removed.source.id);
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(expired, removed))).toEqual(TaskOutcome.completed());
    expect((await stateOf(expired.copy.id)).state).toBe(AttachmentState.EXPIRED);
    expect((await stateOf(removed.copy.id)).state).toBe(AttachmentState.EXPIRED);
    expect(await bytesOf(expired.copy.id)).toBeUndefined();
  });

  it('waits for a source that is itself still being copied (a ticket moved twice), copying the others meanwhile', async () => {
    const first = await fileAndCopy();
    const twice = expectOk(Attachment.copyOf(first.copy, { id: id(), ticketId: THIRD, messageId: COPIED_MESSAGE, copiedAt: NOW }));
    await attachments.add(twice);
    const other = await fileAndCopy(BYTES, THIRD);
    const payload: CopyMovedAttachmentsPayload = {
      fromTicketId: MOVED,
      toTicketId: THIRD,
      copies: [
        { sourceAttachmentId: first.copy.id, attachmentId: twice.id, messageId: COPIED_MESSAGE },
        { sourceAttachmentId: other.source.id, attachmentId: other.copy.id, messageId: COPIED_MESSAGE },
      ],
    };
    expect((await copyFiles.execute(TEST_TENANT_ID, payload)).kind).toBe('RETRY');
    expect((await stateOf(twice.id)).state).toBe(AttachmentState.COPYING);
    expect((await stateOf(other.copy.id)).state).toBe(AttachmentState.LINKED);
    expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(first))).toEqual(TaskOutcome.completed());
    expect(await copyFiles.execute(TEST_TENANT_ID, payload)).toEqual(TaskOutcome.completed());
    expect(await bytesOf(twice.id)).toBe(BYTES.toString());
  });

  it('throws (the scheduler retries) before the last attempt when the store fails or keeps bytes that do not match the source, leaving the copy COPYING', async () => {
    const pair = await fileAndCopy();
    vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('S3 is down'));
    await expect(copyFiles.execute(TEST_TENANT_ID, payloadOf(pair))).rejects.toThrow('S3 is down');
    vi.spyOn(store, 'put').mockResolvedValueOnce({ size: 1, sha256: SHA });
    await expect(copyFiles.execute(TEST_TENANT_ID, payloadOf(pair))).rejects.toThrow();
    expect((await stateOf(pair.copy.id)).state).toBe(AttachmentState.COPYING);
  });

  describe('never leaves a copy COPYING for good', () => {
    const LAST = { lastAttempt: true } as const;
    const writingWrongBytes = (): void => {
      const put = store.put.bind(store);
      vi.spyOn(store, 'put').mockImplementation(async (key, content, options) => {
        await put(key, content, options);
        return { size: 1, sha256: SHA }; // a broken store: bytes that do not match the source
      });
    };

    it('expires, on the last attempt, a copy the store keeps failing, and still copies the others', async () => {
      const failing = await fileAndCopy();
      const kept = await fileAndCopy();
      const put = store.put.bind(store);
      vi.spyOn(store, 'put').mockImplementation((key, content, options) => (key.attachmentId === failing.copy.id ? Promise.reject(new Error('S3 is down')) : put(key, content, options)));
      await expect(copyFiles.execute(TEST_TENANT_ID, payloadOf(failing, kept))).rejects.toThrow('S3 is down');
      expect((await stateOf(failing.copy.id)).state).toBe(AttachmentState.COPYING);
      expect((await stateOf(kept.copy.id)).state).toBe(AttachmentState.LINKED); // a failing file never holds back the others
      expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(failing, kept), LAST)).toEqual(TaskOutcome.completed());
      expect(await stateOf(failing.copy.id)).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: NOW });
      expect(logger.warnings).toContainEqual({ event: 'moved_attachment_copy_given_up', fields: { attachmentId: failing.copy.id, ticketId: MOVED } });
    });

    it('expires, on the last attempt, a copy whose bytes keep not matching the source, and deletes what it wrote', async () => {
      const pair = await fileAndCopy();
      writingWrongBytes();
      await expect(copyFiles.execute(TEST_TENANT_ID, payloadOf(pair))).rejects.toThrow();
      expect((await stateOf(pair.copy.id)).state).toBe(AttachmentState.COPYING);
      expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(pair), LAST)).toEqual(TaskOutcome.completed());
      expect((await stateOf(pair.copy.id)).state).toBe(AttachmentState.EXPIRED);
      expect(await bytesOf(pair.copy.id)).toBeUndefined();
      expect(await bytesOf(pair.source.id)).toBe(BYTES.toString());
    });

    it('expires, on the last attempt, a copy whose source is a copy still COPYING (its own task gave up), instead of waiting for good', async () => {
      const first = await fileAndCopy();
      const twice = expectOk(Attachment.copyOf(first.copy, { id: id(), ticketId: THIRD, messageId: COPIED_MESSAGE, copiedAt: NOW }));
      await attachments.add(twice);
      const payload: CopyMovedAttachmentsPayload = { fromTicketId: MOVED, toTicketId: THIRD, copies: [{ sourceAttachmentId: first.copy.id, attachmentId: twice.id, messageId: COPIED_MESSAGE }] };
      expect((await copyFiles.execute(TEST_TENANT_ID, payload)).kind).toBe('RETRY');
      expect(await copyFiles.execute(TEST_TENANT_ID, payload, LAST)).toEqual(TaskOutcome.completed());
      expect((await stateOf(twice.id)).state).toBe(AttachmentState.EXPIRED);
      expect((await stateOf(first.copy.id)).state).toBe(AttachmentState.COPYING); // its own task decides it
    });

    it('expires the copy of a source whose own task gave up on it (EXPIRED), without waiting', async () => {
      const first = await fileAndCopy();
      const twice = expectOk(Attachment.copyOf(first.copy, { id: id(), ticketId: THIRD, messageId: COPIED_MESSAGE, copiedAt: NOW }));
      await attachments.add(twice);
      const failing = vi.spyOn(store, 'put').mockRejectedValue(new Error('S3 is down'));
      expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(first), LAST)).toEqual(TaskOutcome.completed());
      failing.mockRestore();
      const payload: CopyMovedAttachmentsPayload = { fromTicketId: MOVED, toTicketId: THIRD, copies: [{ sourceAttachmentId: first.copy.id, attachmentId: twice.id, messageId: COPIED_MESSAGE }] };
      expect(await copyFiles.execute(TEST_TENANT_ID, payload)).toEqual(TaskOutcome.completed());
      expect((await stateOf(twice.id)).state).toBe(AttachmentState.EXPIRED);
    });

    it('deletes the bytes an earlier run wrote under a copy it then expires, and the bytes of the run that gives up', async () => {
      const earlier = await fileAndCopy(null);
      await store.put({ tenantId: TEST_TENANT_ID, attachmentId: earlier.copy.id }, [BYTES], { contentType: 'application/pdf' }); // a run that died after writing
      expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(earlier))).toEqual(TaskOutcome.completed());
      expect((await stateOf(earlier.copy.id)).state).toBe(AttachmentState.EXPIRED);
      expect(await bytesOf(earlier.copy.id)).toBeUndefined();
      expect(store.deleted).toContainEqual({ tenantId: TEST_TENANT_ID, attachmentId: earlier.copy.id });
    });

    it('keeps a copy COPYING while the bytes under it cannot be deleted, and expires it anyway on the last attempt', async () => {
      const pair = await fileAndCopy(null);
      vi.spyOn(store, 'delete').mockRejectedValue(new Error('S3 is down'));
      await expect(copyFiles.execute(TEST_TENANT_ID, payloadOf(pair))).rejects.toThrow('S3 is down');
      expect((await stateOf(pair.copy.id)).state).toBe(AttachmentState.COPYING);
      expect(await copyFiles.execute(TEST_TENANT_ID, payloadOf(pair), LAST)).toEqual(TaskOutcome.completed());
      expect((await stateOf(pair.copy.id)).state).toBe(AttachmentState.EXPIRED);
      expect(logger.warnings).toContainEqual({ event: 'moved_attachment_copy_bytes_left', fields: { attachmentId: pair.copy.id } });
    });
  });

  it('skips a copy that does not exist or is not on the ticket and message of the task', async () => {
    const pair = await fileAndCopy();
    const put = vi.spyOn(store, 'put');
    const payload: CopyMovedAttachmentsPayload = {
      fromTicketId: ORIGIN,
      toTicketId: MOVED,
      copies: [
        { sourceAttachmentId: pair.source.id, attachmentId: id(), messageId: COPIED_MESSAGE },
        { sourceAttachmentId: pair.source.id, attachmentId: pair.copy.id, messageId: SOURCE_MESSAGE },
      ],
    };
    expect(await copyFiles.execute(TEST_TENANT_ID, payload)).toEqual(TaskOutcome.completed());
    expect(put).not.toHaveBeenCalled();
    expect((await stateOf(pair.copy.id)).state).toBe(AttachmentState.COPYING);
    expect(logger.warnings.map((line) => line.event)).toEqual(['moved_attachment_copy_mismatch']);
  });

  it('logs ids and counts only, never a file name', async () => {
    const lost = await fileAndCopy(null);
    const kept = await fileAndCopy();
    await copyFiles.execute(TEST_TENANT_ID, payloadOf(lost, kept));
    expect(logger.infos).toEqual([{ event: 'moved_attachments_copied', fields: { ticketId: MOVED, copied: 1, lost: 1 } }]);
    expect(JSON.stringify(logger.lines())).not.toMatch(/Factura|Jane|pdf/i);
  });
});
