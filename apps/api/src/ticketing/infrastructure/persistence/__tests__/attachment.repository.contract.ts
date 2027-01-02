import { beforeEach, describe, expect, it } from 'vitest';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { Attachment, AttachmentLimits, AttachmentRetentionStart, AttachmentState, ScanStatus } from '../../../domain/attachment.js';
import type { StoredAttachmentSnapshot } from '../../../domain/attachment.js';
import type { AttachmentRepository } from '../../../domain/attachment.repository.js';

export interface AttachmentRepositoryWorld {
  readonly repository: AttachmentRepository;
  reset(): Promise<void>;
}

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const OTHER_MESSAGE = '00000000-0000-7000-8000-0000000000d2';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000a2';
const THIRD_TICKET = '00000000-0000-7000-8000-0000000000a3';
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
  const upload = (uploadedAt = T0, filename = 'Cotización final.pdf', ticketId = TICKET, size = 1234): Attachment =>
    expectOk(
      Attachment.upload(
        { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, ticketId, agentId: ADA, filename, type: 'pdf', size, sha256: 'b'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt },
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

    it('persists the id an imported file had at its source, and keeps it once the file expired (ADR-0109 §1)', async () => {
      const imported = expectOk(
        Attachment.received(
          { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, ticketId: TICKET, messageId: MESSAGE, contactId: ADA, filename: 'captura.png', type: 'png', size: 10, sha256: 'c'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, receivedAt: T0, derived: false, externalId: 'zendesk:9001' },
          AttachmentLimits.DEFAULTS,
        ),
      );
      await world.repository.add(imported);
      expect((await world.repository.findById(imported.id)).unwrap().toSnapshot()).toEqual(imported.toSnapshot());
      expect((await world.repository.findByMessages([MESSAGE])).map((file) => file.toSnapshot().externalId)).toEqual(['zendesk:9001']);
      expect(await world.repository.claimForExpiry(imported.id)).toBe(true);
      expect(await world.repository.markExpired(imported.id, at(60))).toBe(true);
      expect((await world.repository.findByIds([imported.id]))[0]?.toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, externalId: 'zendesk:9001' });
      expect('externalId' in (await added()).toSnapshot()).toBe(false); // an upload has none
    });

    describe('the copies of a moved ticket (ADR-0095 §4)', () => {
      const NEW_TICKET = '00000000-0000-7000-8000-0000000000a9';
      const COPIED_MESSAGE = '00000000-0000-7000-8000-0000000000d9';
      const copyOf = async (source: Attachment): Promise<Attachment> => {
        const copy = expectOk(Attachment.copyOf(source, { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, ticketId: NEW_TICKET, messageId: COPIED_MESSAGE, copiedAt: new Date('2026-11-14T12:00:00.000Z') }));
        await world.repository.add(copy);
        return copy;
      };
      const linkedSource = async (): Promise<Attachment> => {
        const source = await added();
        expect(await linked(source)).toBe(true);
        return source;
      };

      it('persists a copy COPYING on its copied message, which the thread lists and nothing else selects', async () => {
        const copy = await copyOf(await linkedSource());
        expect((await world.repository.findById(copy.id)).unwrap().toSnapshot()).toEqual(copy.toSnapshot());
        expect((await world.repository.findByMessages([COPIED_MESSAGE])).map((file) => file.id)).toEqual([copy.id]);
        expect(await world.repository.findPurgeable(at(60 * 24 * 365), 10)).toEqual([]);
        expect(await world.repository.findExpirable({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds: [NEW_TICKET] }, 10)).toEqual([]);
        expect(await world.repository.findExpirable({ mode: AttachmentRetentionStart.UPLOADED, uploadedBefore: at(60), except: [] }, 10)).toHaveLength(1); // the source only
        expect(await world.repository.claimForExpiry(copy.id)).toBe(false);
        expect(await world.repository.claimForDeletion(copy.id)).toBe(false);
        expect(await world.repository.unlink(copy.id, COPIED_MESSAGE)).toBe(false);
      });

      it('persists the copy of an expired file as expired, with no name nor SHA-256', async () => {
        const source = await linkedSource();
        expect(await world.repository.claimForExpiry(source.id)).toBe(true);
        expect(await world.repository.markExpired(source.id, at(60))).toBe(true);
        const copy = await copyOf((await world.repository.findById(source.id)).unwrap());
        expect((await world.repository.findById(copy.id)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: at(60), ticketId: NEW_TICKET, messageId: COPIED_MESSAGE });
      });

      it('finishes a copy once (COPYING → LINKED), after which the expiry selects it like any file of its ticket', async () => {
        const copy = await copyOf(await linkedSource());
        expect(await world.repository.finishCopy(copy.id)).toBe(true);
        expect(await world.repository.finishCopy(copy.id)).toBe(false);
        expect(await world.repository.markCopyLost(copy.id, at(60))).toBe(false);
        expect((await world.repository.findById(copy.id)).unwrap().toSnapshot()).toEqual({ ...copy.toSnapshot(), state: AttachmentState.LINKED });
        expect((await world.repository.findExpirable({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds: [NEW_TICKET] }, 10)).map((file) => file.id)).toEqual([copy.id]);
      });

      it('loses a copy once (COPYING → EXPIRED), deleting its name and SHA-256', async () => {
        const copy = await copyOf(await linkedSource());
        expect(await world.repository.markCopyLost(copy.id, at(60))).toBe(true);
        expect(await world.repository.markCopyLost(copy.id, at(61))).toBe(false);
        expect(await world.repository.finishCopy(copy.id)).toBe(false);
        expect((await world.repository.findById(copy.id)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: at(60) });
      });

      it('finds no copy of another organization to finish or lose, and an id that is not one finds nothing', async () => {
        const copy = await copyOf(await linkedSource());
        await inTenant(OTHER_TENANT_ID, async () => {
          expect(await world.repository.finishCopy(copy.id)).toBe(false);
          expect(await world.repository.markCopyLost(copy.id, at(60))).toBe(false);
        });
        expect(await world.repository.finishCopy('nope')).toBe(false);
        expect(await world.repository.markCopyLost('nope', at(60))).toBe(false);
        expect((await world.repository.findById(copy.id)).unwrap().isCopying).toBe(true);
      });
    });

    describe('a contact upload (ADR-0111 §1)', () => {
      const JANE = '00000000-0000-7000-8000-0000000000c1';
      const JOHN = '00000000-0000-7000-8000-0000000000c2';
      const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
      const byContact = (contactId = JANE, uploadedAt = T0): Attachment =>
        expectOk(
          Attachment.uploadByContact(
            { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, contactId, productId: PRODUCT, filename: 'captura de Jane.png', type: 'png', size: 99, sha256: 'd'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt },
            AttachmentLimits.DEFAULTS,
          ),
        );

      it('persists a pending upload without a ticket, with its contact and product, and reloads it as it was', async () => {
        const upload = byContact();
        await world.repository.add(upload);
        const reloaded = (await world.repository.findById(upload.id)).unwrap();
        expect(reloaded.toSnapshot()).toEqual(upload.toSnapshot());
        expect(reloaded.toSnapshot()).toMatchObject({ ticketId: null, uploaderType: 'CONTACT', productId: PRODUCT });
        expect('uploaderType' in (await added()).toSnapshot()).toBe(false); // an agent's upload keeps the shape of before
      });

      // ADR-0116 §9: an upload through a group's widget is the group's until a message links it; it reloads as it was, with no product.
      it('persists a pending upload of a group\'s customer with its group and no product, and reloads it as it was', async () => {
        const GROUP = '00000000-0000-7000-8000-0000000000f1';
        const upload = expectOk(
          Attachment.uploadByContact(
            { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, contactId: JANE, groupId: GROUP, filename: 'captura.png', type: 'png', size: 99, sha256: 'd'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: T0 },
            AttachmentLimits.DEFAULTS,
          ),
        );
        await world.repository.add(upload);
        const reloaded = (await world.repository.findById(upload.id)).unwrap();
        expect(reloaded.toSnapshot()).toEqual(upload.toSnapshot());
        expect(reloaded.toSnapshot()).toMatchObject({ ticketId: null, uploaderType: 'CONTACT', groupId: GROUP });
        expect('productId' in reloaded.toSnapshot()).toBe(false);
        expectOk(reloaded.linkToCustomerMessage(MESSAGE, { ticketId: OTHER_TICKET, contactId: JANE, groupId: GROUP }));
        expect(await world.repository.link(reloaded)).toBe(true);
        expect((await world.repository.findById(upload.id)).unwrap().toSnapshot()).toMatchObject({ ticketId: OTHER_TICKET, state: AttachmentState.LINKED, groupId: GROUP });
      });

      it('takes the ticket of the message that links it, once', async () => {
        const upload = byContact();
        await world.repository.add(upload);
        expectOk(upload.linkToCustomerMessage(MESSAGE, { ticketId: OTHER_TICKET, contactId: JANE, productId: PRODUCT }));
        expect(await world.repository.link(upload)).toBe(true);
        expect((await world.repository.findById(upload.id)).unwrap().toSnapshot()).toMatchObject({ ticketId: OTHER_TICKET, state: AttachmentState.LINKED, messageId: MESSAGE, uploaderType: 'CONTACT' });
        expect((await world.repository.findByMessages([MESSAGE])).map((file) => file.id)).toEqual([upload.id]);
        expect(await world.repository.link(upload)).toBe(false);
      });

      it('counts the pending uploads of one contact only, the linked ones left out (ADR-0111 §3)', async () => {
        const [first, second, johns, linkedOne] = [byContact(), byContact(), byContact(JOHN), byContact()];
        for (const upload of [first, second, johns, linkedOne]) await world.repository.add(upload);
        await world.repository.add(upload()); // an agent's: never counted
        expectOk(linkedOne.linkToCustomerMessage(MESSAGE, { ticketId: TICKET, contactId: JANE, productId: PRODUCT }));
        await world.repository.link(linkedOne);
        expect(await world.repository.countPendingOfContact(JANE)).toBe(2);
        expect(await world.repository.countPendingOfContact(JANE.toUpperCase())).toBe(2);
        expect(await world.repository.countPendingOfContact(JOHN)).toBe(1);
        expect(await world.repository.countPendingOfContact('jane')).toBe(0);
        expect(await inTenant(OTHER_TENANT_ID, () => world.repository.countPendingOfContact(JANE))).toBe(0);
      });

      it('hands the cleanup a contact upload nobody linked, like any other (ADR-0111 §1)', async () => {
        const stale = byContact(JANE, at(-10));
        await world.repository.add(stale);
        expect((await world.repository.findPurgeable(at(0), 10)).map((file) => file.id)).toContain(stale.id);
        expect(await world.repository.claimForDeletion(stale.id)).toBe(true);
      });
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

    it('gives a linked file of a cancelled reply back pending, once, and only from that message (the undo, ADR-0087)', async () => {
      const attachment = await added();
      expect(await world.repository.unlink(attachment.id, MESSAGE)).toBe(false); // still pending: no message has it
      await linked(attachment);
      expect(await world.repository.unlink(attachment.id, OTHER_MESSAGE)).toBe(false);
      expect(await world.repository.unlink(attachment.id.toUpperCase(), MESSAGE)).toBe(true);
      expect((await world.repository.findById(attachment.id)).unwrap().toSnapshot()).toEqual({ ...attachment.toSnapshot(), state: AttachmentState.PENDING, messageId: null });
      expect(await world.repository.findByMessages([MESSAGE])).toEqual([]);
      expect(await world.repository.unlink(attachment.id, MESSAGE)).toBe(false);
      const reloaded = (await world.repository.findById(attachment.id)).unwrap();
      expect(await linked(reloaded, OTHER_MESSAGE)).toBe(true);
      expect(await world.repository.unlink('not-an-id', MESSAGE)).toBe(false);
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

  describe('AttachmentRepository files in a custom field (ADR-0143 §3)', () => {
    const FIELD = '00000000-0000-7000-8000-0000000000fa';
    const OTHER_FIELD = '00000000-0000-7000-8000-0000000000fb';
    const JANE = '00000000-0000-7000-8000-0000000000c1';
    const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
    const byContact = (uploadedAt = T0): Attachment =>
      expectOk(
        Attachment.uploadByContact(
          { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, contactId: JANE, productId: PRODUCT, filename: 'boleta de Jane.png', type: 'png', size: 99, sha256: 'd'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt },
          AttachmentLimits.DEFAULTS,
        ),
      );
    const target = { ticketId: TICKET, contactId: JANE, productId: PRODUCT };
    /** A linked file of the ticket with no message: the one the customer gives a field after opening (ADR-0143 §4). */
    const fieldOnly = async (uploadedAt = T0, customFieldId?: string): Promise<Attachment> => {
      const base = upload(uploadedAt).toSnapshot() as StoredAttachmentSnapshot; // a new upload is never expired
      const file = Attachment.fromSnapshot({ ...base, state: AttachmentState.LINKED, messageId: null, ...(customFieldId === undefined ? {} : { customFieldId }) });
      await world.repository.add(file);
      return file;
    };
    const linkedOne = async (uploadedAt = T0): Promise<Attachment> => {
      const file = upload(uploadedAt);
      await world.repository.add(file);
      expect(await linked(file)).toBe(true);
      return file;
    };

    it('links a contact upload to its message and its field at once, and reloads the field as it was', async () => {
      const file = byContact();
      await world.repository.add(file);
      expect(file.toSnapshot()).not.toHaveProperty('customFieldId');
      expectOk(file.linkToCustomerMessage(MESSAGE, target, FIELD));
      expect(await world.repository.link(file)).toBe(true);
      const reloaded = (await world.repository.findById(file.id)).unwrap();
      expect(reloaded.toSnapshot()).toEqual(file.toSnapshot());
      expect(reloaded.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, ticketId: TICKET, messageId: MESSAGE, customFieldId: FIELD });
      expect((await world.repository.findByMessages([MESSAGE])).map((found) => found.customFieldId)).toEqual([FIELD]);
    });

    it('links a contact upload to a field with no message (ADR-0143 §7), once, and lists it among the files of the ticket with no message', async () => {
      const file = byContact();
      await world.repository.add(file);
      expectOk(file.linkToCustomerField(FIELD, target));
      expect(await world.repository.link(file)).toBe(true);
      const reloaded = (await world.repository.findById(file.id)).unwrap();
      expect(reloaded.toSnapshot()).toEqual(file.toSnapshot());
      expect(reloaded.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, ticketId: TICKET, messageId: null, customFieldId: FIELD });
      expect((await world.repository.findInFields(TICKET)).map((found) => found.id)).toEqual([file.id]);
      expect((await world.repository.findWithoutMessage(TICKET)).map((found) => found.id)).toEqual([file.id]);
      expect(await world.repository.link(file)).toBe(false); // a conditional update on PENDING: a file joins one place only
    });

    it('keeps the shape of before for a file in no field: the row has no customFieldId', async () => {
      const file = await linkedOne();
      expect('customFieldId' in (await world.repository.findById(file.id)).unwrap().toSnapshot()).toBe(false);
    });

    it('puts a linked file in a field once, and in one field at most (a conditional update)', async () => {
      const file = await linkedOne();
      expect(await world.repository.putInField(file.id, FIELD)).toBe(true);
      expect(await world.repository.putInField(file.id, OTHER_FIELD)).toBe(false);
      expect(await world.repository.putInField(file.id, FIELD)).toBe(false);
      expect((await world.repository.findById(file.id)).unwrap().customFieldId).toBe(FIELD);
    });

    it('reads any spelling of the field as the same field, stored canonical (put, take out)', async () => {
      const file = await linkedOne();
      expect(await world.repository.putInField(file.id, FIELD.toUpperCase())).toBe(true);
      expect((await world.repository.findById(file.id)).unwrap().customFieldId).toBe(FIELD);
      expect(await world.repository.takeOutOfField(file.id, FIELD.toUpperCase())).toBe(true);
      expect((await world.repository.findById(file.id)).unwrap().toSnapshot()).not.toHaveProperty('customFieldId');
    });

    it('puts in a field neither a pending upload, nor a file the expiry claimed or expired, nor what is not an id', async () => {
      const pending = await added();
      expect(await world.repository.putInField(pending.id, FIELD)).toBe(false);
      const claimed = await linkedOne();
      expect(await world.repository.claimForExpiry(claimed.id)).toBe(true);
      expect(await world.repository.putInField(claimed.id, FIELD)).toBe(false);
      expect(await world.repository.markExpired(claimed.id, at(60))).toBe(true);
      expect(await world.repository.putInField(claimed.id, FIELD)).toBe(false);
      expect(await world.repository.putInField('not-an-id', FIELD)).toBe(false);
      expect(await world.repository.putInField(pending.id, 'not-an-id')).toBe(false);
      expect((await world.repository.findById(claimed.id)).unwrap().toSnapshot()).not.toHaveProperty('customFieldId');
    });

    it('takes a file out of the field it is in, only that one, leaving it linked to its ticket and message', async () => {
      const file = await linkedOne();
      expect(await world.repository.putInField(file.id, FIELD)).toBe(true);
      expect(await world.repository.takeOutOfField(file.id, OTHER_FIELD)).toBe(false);
      expect((await world.repository.findById(file.id)).unwrap().customFieldId).toBe(FIELD);
      expect(await world.repository.takeOutOfField(file.id, FIELD)).toBe(true);
      expect(await world.repository.takeOutOfField(file.id, FIELD)).toBe(false);
      const reloaded = (await world.repository.findById(file.id)).unwrap().toSnapshot();
      expect(reloaded).toMatchObject({ state: AttachmentState.LINKED, ticketId: TICKET, messageId: MESSAGE });
      expect(reloaded).not.toHaveProperty('customFieldId');
      expect(await world.repository.takeOutOfField('not-an-id', FIELD)).toBe(false);
    });

    it('takes an expired file out of its field too, keeping its facts', async () => {
      const file = await linkedOne();
      expect(await world.repository.putInField(file.id, FIELD)).toBe(true);
      expect(await world.repository.claimForExpiry(file.id)).toBe(true);
      expect(await world.repository.markExpired(file.id, at(60))).toBe(true);
      expect(await world.repository.takeOutOfField(file.id, FIELD)).toBe(true);
      expect((await world.repository.findById(file.id)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, size: 1234 });
    });

    it('lists the linked files of a ticket that are in no message, oldest upload first, expired ones too, and no other', async () => {
      const later = await fieldOnly(at(5), FIELD);
      const first = await fieldOnly(at(1));
      const gone = await fieldOnly(at(3), OTHER_FIELD);
      expect(await world.repository.claimForExpiry(gone.id)).toBe(true);
      expect(await world.repository.markExpired(gone.id, at(60))).toBe(true);
      await linkedOne(at(0)); // in a message
      await added(at(0)); // pending
      const other = upload(at(0), 'x.pdf', OTHER_TICKET).toSnapshot() as StoredAttachmentSnapshot;
      await world.repository.add(Attachment.fromSnapshot({ ...other, state: AttachmentState.LINKED, messageId: null }));
      expect((await world.repository.findWithoutMessage(TICKET)).map((file) => file.id)).toEqual([first.id, gone.id, later.id]);
      expect((await world.repository.findWithoutMessage(TICKET.toUpperCase())).length).toBe(3);
      expect(await world.repository.findWithoutMessage('not-an-id')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findWithoutMessage(TICKET))).toEqual([]);
    });

    it('lists the files that are in the fields of a ticket, in the order they were uploaded, and no other', async () => {
      const inField = await fieldOnly(at(2), FIELD);
      const inMessageToo = await linkedOne(at(1));
      expect(await world.repository.putInField(inMessageToo.id, OTHER_FIELD)).toBe(true);
      await fieldOnly(at(0)); // linked, but in no field
      await linkedOne(at(0)); // in a message, in no field
      expect((await world.repository.findInFields(TICKET)).map((file) => file.id)).toEqual([inMessageToo.id, inField.id]);
      expect(await world.repository.findInFields('not-an-id')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findInFields(TICKET))).toEqual([]);
    });

    it('lets the retention expire a linked file that is in no message like any file of its ticket (ADR-0072 §7)', async () => {
      const file = await fieldOnly(at(1), FIELD);
      const old = await fieldOnly(at(-10));
      expect((await world.repository.findExpirable({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds: [TICKET] }, 10)).map((found) => found.id)).toEqual([old.id, file.id]);
      expect((await world.repository.findExpirable({ mode: AttachmentRetentionStart.UPLOADED, uploadedBefore: at(0), except: [] }, 10)).map((found) => found.id)).toEqual([old.id]);
      expect(await world.repository.countExpirable({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds: [TICKET] })).toEqual({ count: 2, bytes: 2468 });
      expect(await world.repository.claimForExpiry(file.id)).toBe(true);
      expect(await world.repository.markExpired(file.id, at(60))).toBe(true);
      expect((await world.repository.findById(file.id)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, customFieldId: FIELD });
    });

    it('never changes the field of a row of another tenant', async () => {
      const file = await linkedOne();
      expect(await world.repository.putInField(file.id, FIELD)).toBe(true);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await world.repository.takeOutOfField(file.id, FIELD)).toBe(false);
        expect(await world.repository.putInField(file.id, OTHER_FIELD)).toBe(false);
      });
      expect((await world.repository.findById(file.id)).unwrap().customFieldId).toBe(FIELD);
    });
  });

  describe('AttachmentRepository expiry (ADR-0072 §7, §8)', () => {
    const EXPIRED_AT = at(60 * 24 * 100);
    const linkedOn = async (ticketId: string, uploadedAt: Date, size = 1234): Promise<Attachment> => {
      const attachment = upload(uploadedAt, 'Cotización final.pdf', ticketId, size);
      await world.repository.add(attachment);
      expectOk(attachment.linkTo(MESSAGE, { ticketId, agentId: ADA }));
      expect(await world.repository.link(attachment)).toBe(true);
      return attachment;
    };
    const ids = (attachments: readonly Attachment[]): string[] => attachments.map((attachment) => attachment.id);
    const byTickets = (...ticketIds: string[]) => ({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds }) as const;
    const uploadedBefore = (cutoff: Date, except: readonly string[] = []) => ({ mode: AttachmentRetentionStart.UPLOADED, uploadedBefore: cutoff, except }) as const;

    it('selects the linked files of the tickets given, oldest upload first, never a pending one', async () => {
      const later = await linkedOn(TICKET, at(5), 100);
      const first = await linkedOn(OTHER_TICKET, at(1), 200);
      await linkedOn(THIRD_TICKET, at(0));
      await world.repository.add(upload(at(0))); // pending: the cleanup's
      expect(ids(await world.repository.findExpirable(byTickets(TICKET, OTHER_TICKET, 'not-an-id'), 10))).toEqual([first.id, later.id]);
      expect(ids(await world.repository.findExpirable(byTickets(TICKET, OTHER_TICKET), 1))).toEqual([first.id]);
      expect(await world.repository.findExpirable(byTickets(), 10)).toEqual([]);
      expect(await world.repository.countExpirable(byTickets(TICKET.toUpperCase(), OTHER_TICKET))).toEqual({ count: 2, bytes: 300 });
      expect(await world.repository.countExpirable(byTickets('not-an-id'))).toEqual({ count: 0, bytes: 0 });
    });

    it('selects the linked files uploaded strictly before the cutoff, whatever their ticket', async () => {
      const old = await linkedOn(OTHER_TICKET, at(-10), 10);
      const older = await linkedOn(TICKET, at(-20), 20);
      await linkedOn(TICKET, at(0), 40); // at the cutoff: not before it
      await world.repository.add(upload(at(-30))); // pending
      expect(ids(await world.repository.findExpirable(uploadedBefore(at(0)), 10))).toEqual([older.id, old.id]);
      expect(ids(await world.repository.findExpirable(uploadedBefore(at(0)), 1))).toEqual([older.id]);
      expect(await world.repository.countExpirable(uploadedBefore(at(0)))).toEqual({ count: 2, bytes: 30 });
      expect(await world.repository.countExpirable(uploadedBefore(at(-60)))).toEqual({ count: 0, bytes: 0 });
    });

    it('leaves out the files of the tickets it is told to, however old they are (ADR-0191 §5)', async () => {
      const kept = await linkedOn(OTHER_TICKET, at(-20), 10);
      const due = await linkedOn(TICKET, at(-10), 20);
      const query = uploadedBefore(at(0), [OTHER_TICKET.toUpperCase(), 'not-an-id']);
      expect(ids(await world.repository.findExpirable(query, 1))).toEqual([due.id]);
      expect(await world.repository.countExpirable(query)).toEqual({ count: 1, bytes: 20 });
      expect(ids(await world.repository.findExpirable(uploadedBefore(at(0)), 1))).toEqual([kept.id]);
    });

    it('claims a linked file once, and never a pending one', async () => {
      const attachment = await linkedOn(TICKET, at(0));
      const pending = upload(at(0));
      await world.repository.add(pending);
      expect(await world.repository.claimForExpiry(pending.id)).toBe(false);
      expect(await world.repository.claimForExpiry(attachment.id)).toBe(true);
      expect(await world.repository.claimForExpiry(attachment.id)).toBe(false); // another run got there first
      expect(await world.repository.claimForExpiry('not-an-id')).toBe(false);
      expect((await world.repository.findById(attachment.id)).unwrap().toSnapshot().state).toBe(AttachmentState.EXPIRING);
      expect(await world.repository.findExpirable(byTickets(TICKET), 10)).toEqual([]); // claimed: no longer LINKED
      expect(await world.repository.claimForDeletion(attachment.id)).toBe(false); // never the cleanup's
    });

    it('gives a claim back to LINKED, once, and only a claimed file', async () => {
      const attachment = await linkedOn(TICKET, at(0));
      expect(await world.repository.releaseExpiryClaim(attachment.id)).toBe(false); // not claimed
      expect(await world.repository.claimForExpiry(attachment.id)).toBe(true);
      expect(await world.repository.releaseExpiryClaim(attachment.id)).toBe(true);
      expect(await world.repository.releaseExpiryClaim(attachment.id)).toBe(false);
      expect(await world.repository.releaseExpiryClaim('not-an-id')).toBe(false);
      expect((await world.repository.findById(attachment.id)).unwrap().toSnapshot()).toEqual(attachment.toSnapshot());
      expect(await world.repository.findExpiring(10)).toEqual([]);
      expect(ids(await world.repository.findExpirable(byTickets(TICKET), 10))).toEqual([attachment.id]);
      expect(await world.repository.claimForExpiry(attachment.id)).toBe(true);
      expect(await world.repository.markExpired(attachment.id, EXPIRED_AT)).toBe(true);
      expect(await world.repository.releaseExpiryClaim(attachment.id)).toBe(false); // expired: its bytes are gone
    });

    it('hands the next run the files a run claimed and did not finish, oldest first', async () => {
      const [late, early, untouched] = [await linkedOn(TICKET, at(3)), await linkedOn(TICKET, at(1)), await linkedOn(TICKET, at(0))];
      for (const attachment of [late, early]) expect(await world.repository.claimForExpiry(attachment.id)).toBe(true);
      expect(ids(await world.repository.findExpiring(10))).toEqual([early.id, late.id]);
      expect(ids(await world.repository.findExpiring(1))).toEqual([early.id]);
      expect(ids(await world.repository.findExpiring(10))).not.toContain(untouched.id);
    });

    it('marks a claimed file expired without its name and its SHA-256, keeping its facts, once', async () => {
      const attachment = await linkedOn(TICKET, at(0));
      expect(await world.repository.markExpired(attachment.id, EXPIRED_AT)).toBe(false); // not claimed yet
      expect(await world.repository.claimForExpiry(attachment.id)).toBe(true);
      expect(await world.repository.markExpired(attachment.id, EXPIRED_AT)).toBe(true);
      expect(await world.repository.markExpired(attachment.id, at(60 * 24 * 200))).toBe(false);
      expect(await world.repository.markExpired('not-an-id', EXPIRED_AT)).toBe(false);
      const expired = (await world.repository.findById(attachment.id)).unwrap();
      expect(expired.toSnapshot()).toEqual({ ...attachment.toSnapshot(), state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: EXPIRED_AT });
      expect(expired.isExpired).toBe(true);
      expect(ids(await world.repository.findByMessages([MESSAGE]))).toEqual([attachment.id]); // the thread still lists it
      expect(await world.repository.findExpiring(10)).toEqual([]);
      expect(await world.repository.findExpirable(uploadedBefore(at(60)), 10)).toEqual([]);
      expect(await world.repository.claimForExpiry(attachment.id)).toBe(false);
    });
  });

  describe('AttachmentRepository files held by the antivirus (ADR-0193 §3)', () => {
    const received = async (scanStatus: ScanStatus, receivedAt = T0): Promise<Attachment> => {
      const file = expectOk(
        Attachment.received(
          { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, ticketId: TICKET, messageId: MESSAGE, contactId: ADA, filename: 'plano.pdf', type: 'pdf', size: 10, sha256: 'c'.repeat(64), scanStatus, receivedAt, derived: false },
          AttachmentLimits.DEFAULTS,
        ),
      );
      await world.repository.add(file);
      return file;
    };
    const scanOf = async (id: string): Promise<string> => (await world.repository.findById(id)).unwrap().toSnapshot().scanStatus;

    it('lists the held files oldest first, at most the limit, and none the scanner answered for', async () => {
      const newer = await received(ScanStatus.PENDING, at(5));
      const older = await received(ScanStatus.PENDING, at(1));
      for (const status of [ScanStatus.NOT_SCANNED, ScanStatus.CLEAN, ScanStatus.INFECTED]) await received(status);
      await added(); // an upload waiting for its message is not a file waiting for the scanner
      expect((await world.repository.findHeldByScan(10)).map((file) => file.id)).toEqual([older.id, newer.id]);
      expect((await world.repository.findHeldByScan(1)).map((file) => file.id)).toEqual([older.id]);
    });

    it('lists a file it tried behind the ones it did not, then the one tried longest ago first', async () => {
      const files = [await received(ScanStatus.PENDING, at(1)), await received(ScanStatus.PENDING, at(2)), await received(ScanStatus.PENDING, at(3))];
      const [first, second, third] = files.map((file) => file.id) as [string, string, string];
      const order = async (): Promise<string[]> => (await world.repository.findHeldByScan(10)).map((file) => file.id);
      await world.repository.noteScanTry(first, at(10), true);
      expect(await order()).toEqual([second, third, first]);
      await world.repository.noteScanTry(second, at(11), false);
      await world.repository.noteScanTry(third, at(12), false);
      expect(await order()).toEqual([first, second, third]);
      await world.repository.noteScanTry(first, at(13), true);
      expect(await order()).toEqual([second, third, first]);
    });

    it('counts the failed tries of a held file only, and nothing else of the row changes', async () => {
      const file = await received(ScanStatus.PENDING);
      expect(await world.repository.noteScanTry(file.id, at(1), false)).toBe(0);
      expect(await world.repository.noteScanTry(file.id, at(2), true)).toBe(1);
      expect(await world.repository.noteScanTry(file.id, at(3), false)).toBe(1);
      expect(await world.repository.noteScanTry(file.id, at(4), true)).toBe(2);
      expect((await world.repository.findById(file.id)).unwrap().toSnapshot()).toEqual(file.toSnapshot());
      expect(await world.repository.settleScan(file.id, ScanStatus.UNSCANNABLE)).toBe(true);
      expect(await world.repository.noteScanTry(file.id, at(5), true)).toBe(0);
      expect(await world.repository.noteScanTry('not-an-id', at(5), true)).toBe(0);
    });

    it.each([ScanStatus.CLEAN, ScanStatus.INFECTED, ScanStatus.NOT_SCANNED, ScanStatus.UNSCANNABLE])('keeps %s for a held file, once, and nothing else of the row changes', async (answer) => {
      const file = await received(ScanStatus.PENDING);
      expect(await world.repository.settleScan(file.id, answer)).toBe(true);
      expect((await world.repository.findById(file.id)).unwrap().toSnapshot()).toEqual({ ...file.toSnapshot(), scanStatus: answer });
      expect(await world.repository.settleScan(file.id, ScanStatus.CLEAN)).toBe(false);
      expect(await scanOf(file.id)).toBe(answer);
      expect(await world.repository.findHeldByScan(10)).toEqual([]);
    });

    it('keeps what the scanner said of a held upload while its message was being written (ADR-0194 §2)', async () => {
      const file = expectOk(
        Attachment.uploadByContact(
          { id: '00000000-0000-7000-8000-00000000be1d', contactId: ADA, productId: TICKET, filename: 'plano.pdf', type: 'pdf', size: 10, sha256: 'c'.repeat(64), scanStatus: ScanStatus.PENDING, uploadedAt: T0 },
          AttachmentLimits.DEFAULTS,
        ),
      );
      await world.repository.add(file);
      expect((await world.repository.findHeldByScan(10)).map((held) => held.id)).toEqual([file.id]);
      expect(await world.repository.settleScan(file.id, ScanStatus.INFECTED)).toBe(true);
      expectOk(file.linkToCustomerMessage(MESSAGE, { ticketId: TICKET, contactId: ADA, productId: TICKET })); // read before the scanner answered
      expect(await world.repository.link(file)).toBe(true);
      expect((await world.repository.findById(file.id)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, messageId: MESSAGE, scanStatus: ScanStatus.INFECTED });
    });

    it('neither lists nor changes a held file the retention claimed or deleted', async () => {
      const file = await received(ScanStatus.PENDING);
      expect(await world.repository.claimForExpiry(file.id)).toBe(true);
      expect(await world.repository.findHeldByScan(10)).toEqual([]);
      expect(await world.repository.settleScan(file.id, ScanStatus.CLEAN)).toBe(false);
      expect(await world.repository.markExpired(file.id, at(60))).toBe(true);
      expect(await world.repository.findHeldByScan(10)).toEqual([]);
      expect(await world.repository.settleScan(file.id, ScanStatus.CLEAN)).toBe(false);
      expect(await scanOf(file.id)).toBe(ScanStatus.PENDING);
    });

    it('waits for the bytes of a copy of a held file, then lists it', async () => {
      const source = await received(ScanStatus.PENDING);
      const copy = expectOk(Attachment.copyOf(source, { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, ticketId: OTHER_TICKET, messageId: OTHER_MESSAGE, copiedAt: at(10) }));
      await world.repository.add(copy);
      expect((await world.repository.findHeldByScan(10)).map((file) => file.id)).toEqual([source.id]);
      expect(await world.repository.settleScan(copy.id, ScanStatus.CLEAN)).toBe(false);
      expect(await world.repository.finishCopy(copy.id)).toBe(true);
      expect((await world.repository.findHeldByScan(10)).map((file) => file.id)).toEqual([source.id, copy.id]);
    });

    it('answers nothing for what is not an id, and never reaches another tenant', async () => {
      const file = await received(ScanStatus.PENDING);
      expect(await world.repository.settleScan('not-an-id', ScanStatus.CLEAN)).toBe(false);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await world.repository.findHeldByScan(10)).toEqual([]);
        expect(await world.repository.settleScan(file.id, ScanStatus.CLEAN)).toBe(false);
        expect(await world.repository.noteScanTry(file.id, at(1), true)).toBe(0);
      });
      expect(await world.repository.noteScanTry(file.id, at(1), true)).toBe(1);
      expect(await scanOf(file.id)).toBe(ScanStatus.PENDING);
    });
  });

  describe('AttachmentRepository isolation between tenants (ADR-0030)', () => {
    it('never shows nor changes a row of another tenant', async () => {
      const attachment = await added();
      const linkedOne = await added();
      await linked(linkedOne);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findById(attachment.id)).isNone()).toBe(true);
        expect(await world.repository.findByIds([attachment.id])).toEqual([]);
        expect(await world.repository.findPurgeable(at(60 * 24 * 365), 10)).toEqual([]);
        expect(await world.repository.claimForDeletion(attachment.id)).toBe(false);
        expect(await world.repository.findExpirable({ mode: AttachmentRetentionStart.TICKET_RESOLVED, ticketIds: [TICKET] }, 10)).toEqual([]);
        expect(await world.repository.countExpirable({ mode: AttachmentRetentionStart.UPLOADED, uploadedBefore: at(60), except: [] })).toEqual({ count: 0, bytes: 0 });
        expect(await world.repository.claimForExpiry(linkedOne.id)).toBe(false);
        expect(await world.repository.markExpired(linkedOne.id, at(60))).toBe(false);
        expect(await world.repository.releaseExpiryClaim(linkedOne.id)).toBe(false);
        await world.repository.remove(attachment.id);
      });
      expect((await world.repository.findById(attachment.id)).unwrap().toSnapshot().state).toBe(AttachmentState.PENDING);
      expect((await world.repository.findById(linkedOne.id)).unwrap().toSnapshot().state).toBe(AttachmentState.LINKED);
    });
  });
}
