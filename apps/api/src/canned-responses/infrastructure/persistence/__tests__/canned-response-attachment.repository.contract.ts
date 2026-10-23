import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ScanStatus } from '../../../../shared/kernel/attachment-file.js';
import { CannedResponseAttachment } from '../../../domain/canned-response-attachment.js';
import type { CannedResponseAttachmentSnapshot } from '../../../domain/canned-response-attachment.js';
import type { CannedResponseAttachmentRepository } from '../../../domain/canned-response-attachment.repository.js';

export interface CannedResponseAttachmentRepositoryWorld {
  readonly repository: CannedResponseAttachmentRepository;
  reset(): Promise<void>;
}

const REPLY = '00000000-0000-7000-8000-0000000000d1';
const OTHER_REPLY = '00000000-0000-7000-8000-0000000000d2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const fileId = (n: number): string => `00000000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;

const file = (n: number, overrides: Partial<CannedResponseAttachmentSnapshot> = {}): CannedResponseAttachment =>
  CannedResponseAttachment.fromSnapshot({
    id: fileId(n),
    cannedResponseId: REPLY,
    filename: `Cotización ${n}.pdf`,
    type: 'pdf',
    size: 1000 + n,
    sha256: 'a'.repeat(64),
    scanStatus: ScanStatus.CLEAN,
    uploadedBy: ADA,
    uploadedAt: new Date('2026-10-22T12:00:00.000Z'),
    ...overrides,
  });

/** The suite both the in-memory and the Mongo store of a quick reply's own files must pass (ADR-0080 §7). */
export function cannedResponseAttachmentRepositoryContract(make: () => Promise<CannedResponseAttachmentRepositoryWorld>): void {
  let world: CannedResponseAttachmentRepositoryWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('keeps a file with its name and facts, listed by its reply in the order of its ids', async () => {
    await world.repository.add(file(2));
    await world.repository.add(file(1, { scanStatus: ScanStatus.INFECTED }));
    await world.repository.add(file(3, { cannedResponseId: OTHER_REPLY }));
    const listed = await world.repository.listOf([REPLY]);
    expect(listed.map((row) => row.toSnapshot())).toEqual([file(1, { scanStatus: ScanStatus.INFECTED }).toSnapshot(), file(2).toSnapshot()]);
    expect((await world.repository.listOf([REPLY.toUpperCase(), OTHER_REPLY])).map((row) => row.id)).toEqual([fileId(1), fileId(2), fileId(3)]);
  });

  it('lists nothing for no reply and for a value that is not an id', async () => {
    await world.repository.add(file(1));
    expect(await world.repository.listOf([])).toEqual([]);
    expect(await world.repository.listOf(['not-an-id'])).toEqual([]);
  });

  it('removes the files named, leaving the others', async () => {
    await world.repository.add(file(1));
    await world.repository.add(file(2));
    await world.repository.remove([fileId(1), 'not-an-id']);
    expect((await world.repository.listOf([REPLY])).map((row) => row.id)).toEqual([fileId(2)]);
    await world.repository.remove([]);
    expect(await world.repository.listOf([REPLY])).toHaveLength(1);
  });

  it('never shows nor removes the files of another organization', async () => {
    await world.repository.add(file(1));
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await world.repository.listOf([REPLY])).toEqual([]);
      await world.repository.remove([fileId(1)]);
    });
    expect(await world.repository.listOf([REPLY])).toHaveLength(1);
  });
}
