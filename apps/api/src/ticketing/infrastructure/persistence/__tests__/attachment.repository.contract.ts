import { beforeEach, describe, expect, it } from 'vitest';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../../domain/attachment.js';
import type { AttachmentRepository } from '../../../domain/attachment.repository.js';

export interface AttachmentRepositoryWorld {
  readonly repository: AttachmentRepository;
  reset(): Promise<void>;
}

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const OTHER_MESSAGE = '00000000-0000-7000-8000-0000000000d2';
const T0 = new Date('2026-10-11T12:00:00.000Z');
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);

/** The suite both the in-memory and the Mongo attachment repository must pass. */
export function attachmentRepositoryContract(make: () => Promise<AttachmentRepositoryWorld>): void {
  let world: AttachmentRepositoryWorld;
  let next = 0;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const upload = (uploadedAt = T0, filename = 'Cotización final.pdf'): Attachment =>
    expectOk(
      Attachment.upload(
        { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, ticketId: TICKET, agentId: ADA, filename, type: 'pdf', size: 1234, sha256: 'b'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt },
        AttachmentLimits.DEFAULTS,
      ),
    );
  const added = async (uploadedAt = T0): Promise<Attachment> => {
    const attachment = upload(uploadedAt);
    await world.repository.add(attachment);
    return attachment;
  };
  const linked = async (attachment: Attachment, messageId = MESSAGE): Promise<boolean> => {
    expectOk(attachment.linkTo(messageId, { ticketId: TICKET, agentId: ADA }));
    return world.repository.link(attachment);
  };

  describe('AttachmentRepository contract', () => {
    it('persists a file received by e-mail, linked at once, and a derived one with its mark (ADR-0048 §6)', async () => {
      for (const derived of [false, true]) {
        const received = expectOk(
          Attachment.received(
            { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, ticketId: TICKET, messageId: MESSAGE, contactId: ADA, filename: 'mensaje.txt', type: 'txt', size: 10, sha256: 'c'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, receivedAt: T0, derived },
            AttachmentLimits.DEFAULTS,
          ),
        );
        await world.repository.add(received);
        expect((await world.repository.findById(received.id)).unwrap().toSnapshot()).toEqual(received.toSnapshot());
      }
      expect((await world.repository.findByMessages([MESSAGE])).map((file) => file.isDerived)).toEqual([false, true]);
    });

    it('persists and reloads every field, the name included', async () => {
      const attachment = await added();
      expect((await world.repository.findById(attachment.id)).unwrap().toSnapshot()).toEqual(attachment.toSnapshot());
      expect((await world.repository.findById(attachment.id.toUpperCase())).isSome()).toBe(true);
      expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
    });

    it('finds the rows of a list of ids that exist, and ignores what is not an id', async () => {
      const [a, b] = [await added(), await added()];
      const found = await world.repository.findByIds([b.id, 'nope', a.id, '00000000-0000-7000-8000-0000000009ff']);
      expect(found.map((attachment) => attachment.id).sort()).toEqual([a.id, b.id].sort());
    });

    it('links a pending upload once: a second message never takes it', async () => {
      const attachment = await added();
      expect(await linked(attachment)).toBe(true);
      const again = (await world.repository.findById(attachment.id)).unwrap();
      expect(again.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, messageId: MESSAGE });
      const stale = upload();
      await world.repository.add(stale);
      expect(await world.repository.claimForDeletion(stale.id)).toBe(true);
      expect(await linked(stale, OTHER_MESSAGE)).toBe(false); // the cleanup claimed it first
    });

    it('lists the files of messages in the order they were uploaded', async () => {
      const [first, second, other] = [await added(at(2)), await added(at(1)), await added(at(3))];
      await linked(first);
      await linked(second);
      await linked(other, OTHER_MESSAGE);
      expect((await world.repository.findByMessages([MESSAGE])).map((attachment) => attachment.id)).toEqual([second.id, first.id]);
      expect(await world.repository.findByMessages(['nope'])).toEqual([]);
    });

    it('hands the cleanup the stale pending uploads, oldest first, and the ones it left half done', async () => {
      const fresh = await added(at(30));
      const old = await added(at(0));
      const older = await added(at(-10));
      const linkedOld = await added(at(-20));
      await linked(linkedOld);
      const half = await added(at(25));
      expect(await world.repository.claimForDeletion(half.id)).toBe(true);
      expect((await world.repository.findPurgeable(at(5), 10)).map((attachment) => attachment.id)).toEqual([older.id, old.id, half.id]);
      expect((await world.repository.findPurgeable(at(5), 1)).map((attachment) => attachment.id)).toEqual([older.id]);
      expect(await world.repository.claimForDeletion(linkedOld.id)).toBe(false);
      expect((await world.repository.oldestPendingUploadedAt()).unwrap()).toEqual(at(-10));
      for (const attachment of [old, older]) await world.repository.remove(attachment.id);
      expect((await world.repository.oldestPendingUploadedAt()).unwrap()).toEqual(fresh.toSnapshot().uploadedAt);
      expect((await world.repository.findById(old.id)).isNone()).toBe(true);
    });

    it('answers no oldest pending upload when there is none', async () => {
      expect((await world.repository.oldestPendingUploadedAt()).isNone()).toBe(true);
    });
  });

  describe('AttachmentRepository isolation between tenants (ADR-0030)', () => {
    it('never shows nor changes a row of another tenant', async () => {
      const attachment = await added();
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findById(attachment.id)).isNone()).toBe(true);
        expect(await world.repository.findByIds([attachment.id])).toEqual([]);
        expect(await world.repository.findPurgeable(at(60 * 24 * 365), 10)).toEqual([]);
        expect(await world.repository.claimForDeletion(attachment.id)).toBe(false);
        await world.repository.remove(attachment.id);
      });
      expect((await world.repository.findById(attachment.id)).unwrap().toSnapshot().state).toBe(AttachmentState.PENDING);
    });
  });
}
