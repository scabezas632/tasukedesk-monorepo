import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../attachment.js';
import { checkFieldFileCategories, duplicatedFieldFiles, fileFieldIdsOf, isFileOfCustomerConversation } from '../custom-field-files.js';
import { Message } from '../message.js';
import { AttachmentNotFoundError, CustomFieldInvalidError } from '../ticketing.errors.js';

const A = '00000000-0000-7000-8000-0000000000a1';
const B = '00000000-0000-7000-8000-0000000000a2';
const C = '00000000-0000-7000-8000-0000000000a3';

describe('the files of a FILE custom field (ADR-0143 §3)', () => {
  describe('fileFieldIdsOf: the ids a request gives a field, canonical and in the order given', () => {
    it('answers the canonical ids of the list', () => {
      expect(expectOk(fileFieldIdsOf('invoice', [A, B.toUpperCase()]))).toEqual([A, B]);
    });

    it('names no file for a value that is not an id (not found, as for the files of a message), whatever else the list holds', () => {
      expectErr(fileFieldIdsOf('invoice', [A, 'boleta.pdf']), AttachmentNotFoundError);
      expectErr(fileFieldIdsOf('invoice', [A, 7]), AttachmentNotFoundError);
    });

    it('refuses the same file twice, whatever its spelling, with TYPE for the key (like a repeated option)', () => {
      expect(expectErr(fileFieldIdsOf('invoice', [A, A.toUpperCase()]), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
    });

    it('refuses a value that is not a list with TYPE', () => {
      expect(expectErr(fileFieldIdsOf('invoice', A), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
    });
  });

  describe('duplicatedFieldFiles: a file is in one field at most, and not in the message and a field', () => {
    it('is empty for distinct files', () => {
      expect(duplicatedFieldFiles([{ key: 'invoice', attachmentIds: [A] }, { key: 'plans', attachmentIds: [B] }], [C])).toEqual([]);
    });

    it('names the field that repeats a file of an earlier field, or of the message, in field order', () => {
      expect(duplicatedFieldFiles([{ key: 'invoice', attachmentIds: [A, B] }, { key: 'plans', attachmentIds: [B] }, { key: 'photos', attachmentIds: [C] }], [C])).toEqual([
        { key: 'plans', reason: 'TYPE' },
        { key: 'photos', reason: 'TYPE' },
      ]);
    });
  });

  describe('checkFieldFileCategories: the category of a file must be one the field accepts', () => {
    it('accepts anything when the field names no category, and a file of an accepted one', () => {
      expect(checkFieldFileCategories([{ key: 'plans', accepts: [], categories: ['OTHER', 'VIDEO'] }, { key: 'invoice', accepts: ['IMAGE', 'PDF'], categories: ['PDF', 'IMAGE'] }])).toEqual([]);
    });

    it('names every field that holds a file of another category, once, in field order', () => {
      expect(checkFieldFileCategories([{ key: 'invoice', accepts: ['PDF'], categories: ['PDF', 'IMAGE', 'VIDEO'] }, { key: 'plans', accepts: [], categories: ['VIDEO'] }, { key: 'photos', accepts: ['IMAGE'], categories: ['SPREADSHEET'] }])).toEqual([
        { key: 'invoice', reason: 'TYPE' },
        { key: 'photos', reason: 'TYPE' },
      ]);
    });
  });

  // ADR-0143 §8: an agent gives a field only what the customer wrote in public on that ticket.
  describe('isFileOfCustomerConversation: what an agent may assign to a field', () => {
    const TICKET = '00000000-0000-7000-8000-0000000000b1';
    const OTHER_TICKET = '00000000-0000-7000-8000-0000000000b2';
    const JANE = '00000000-0000-7000-8000-0000000000c9';
    const ADA = '00000000-0000-7000-8000-0000000000e1';
    const MESSAGE = '00000000-0000-7000-8000-0000000000f1';
    const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [] } });
    const customerMessage = (extra: { writtenByAgentId?: string } = {}) => expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: 'See the file', id: MESSAGE, ...extra }, ctx));
    const note = () => expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'Internal' }, ctx));
    const agentReply = () => Message.fromSnapshot({ ...customerMessage().toSnapshot(), author: { type: 'AGENT', id: ADA } });
    const file = (change: Partial<ReturnType<Attachment['toSnapshot']>> = {}): Attachment => {
      const upload = expectOk(Attachment.uploadByContact({ id: C, contactId: JANE, productId: PRODUCT, filename: 'a.pdf', type: 'pdf', size: 10, sha256: 'a'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: new Date() }, AttachmentLimits.DEFAULTS));
      expectOk(upload.linkToCustomerMessage(MESSAGE, { ticketId: TICKET, contactId: JANE, productId: PRODUCT }));
      return Attachment.fromSnapshot({ ...upload.toSnapshot(), ...change } as ReturnType<Attachment['toSnapshot']>);
    };

    it('is true for a linked file of a public message of the customer, on that ticket, in no field', () => {
      expect(isFileOfCustomerConversation(file(), customerMessage(), TICKET)).toBe(true);
    });

    it.each<[string, () => Attachment, () => Message | undefined, string]>([
      ['a file of an internal note', () => file(), note, TICKET],
      ['a file of an agent reply', () => file(), agentReply, TICKET],
      ['a file of a message an agent wrote for the requester', () => file(), () => customerMessage({ writtenByAgentId: ADA }), TICKET],
      ['a file with no message (a field-only file, an agent upload)', () => file({ messageId: null }), () => undefined, TICKET],
      ['a file of another ticket', () => file(), customerMessage, OTHER_TICKET],
      ['a file already in a field', () => file({ customFieldId: B }), customerMessage, TICKET],
      ['a derived file (the original HTML of an e-mail)', () => file({ derived: true }), customerMessage, TICKET],
      ['an expired file', () => file({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: new Date() } as never), customerMessage, TICKET],
      ['a file the expiry claimed', () => file({ state: AttachmentState.EXPIRING } as never), customerMessage, TICKET],
      ['a file still being copied', () => file({ state: AttachmentState.COPYING } as never), customerMessage, TICKET],
    ])('is false for %s', (_, attachment, message, ticketId) => {
      expect(isFileOfCustomerConversation(attachment(), message(), ticketId)).toBe(false);
    });
  });
});
