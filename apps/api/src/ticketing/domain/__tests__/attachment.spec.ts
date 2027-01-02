import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { Attachment, AttachmentLimits, AttachmentState, attachmentNameOf, checkFieldAttachments, checkGivenFieldFiles, checkMessageAttachments, customerLimitsOf, ScanStatus } from '../attachment.js';
import { AttachmentNotAvailableError, AttachmentTooLargeError, InvalidAttachmentError, TooManyAttachmentsError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000a2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const MESSAGE = '00000000-0000-7000-8000-0000000000f1';
const SHA = 'a'.repeat(64);
const MIB = 1024 * 1024;
const limits = AttachmentLimits.DEFAULTS;
let next = 0;

const upload = (overrides: Partial<Parameters<typeof Attachment.upload>[0]> = {}) =>
  Attachment.upload(
    {
      id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`,
      ticketId: TICKET,
      agentId: ADA,
      filename: 'factura.pdf',
      type: 'pdf',
      size: 2048,
      sha256: SHA,
      scanStatus: ScanStatus.NOT_SCANNED,
      uploadedAt: new Date('2026-10-11T12:00:00.000Z'),
      ...overrides,
    },
    limits,
  );

describe('an attachment (ADR-0049)', () => {
  it('is uploaded pending, tied to its agent and its ticket, with no message yet', () => {
    const snapshot = expectOk(upload()).toSnapshot();
    expect(snapshot).toMatchObject({ ticketId: TICKET, uploadedBy: ADA, state: AttachmentState.PENDING, messageId: null, filename: 'factura.pdf', size: 2048 });
  });

  it('defaults to the limits of ADR-0049 §2: 10 MB a file, 25 MB in, 18 MB out, 10 files, and the quota of the file fields of ADR-0143 §5: 10 files, 25 MB', () => {
    expect(limits).toEqual({ maxFileBytes: 10 * MIB, maxInboundMessageBytes: 25 * MIB, maxOutboundMessageBytes: 18 * MIB, maxFilesPerMessage: 10, maxFieldFiles: 10, maxFieldBytes: 25 * MIB });
  });

  it.each<[string, Partial<Parameters<typeof Attachment.upload>[0]>, string]>([
    ['no name once cleaned', { filename: ' \u0000 ' }, 'FILENAME'],
    ['a name of only a path', { filename: 'C:\\Users\\jane\\' }, 'FILENAME'],
    ['a name over 255 characters', { filename: `${'a'.repeat(252)}.pdf` }, 'FILENAME'],
    ['no bytes', { size: 0 }, 'EMPTY'],
  ])('refuses %s', (_, overrides, reason) => {
    expect(expectErr(upload(overrides), InvalidAttachmentError).reason).toBe(reason);
  });

  it('refuses a file over the per-file limit', () => {
    expect(expectErr(upload({ size: 10 * MIB + 1 }), AttachmentTooLargeError).scope).toBe('FILE');
    expectOk(upload({ size: 10 * MIB }));
  });

  it('keeps the last segment of a path, trimmed, in NFC and without control characters', () => {
    expect(attachmentNameOf('C:\\fakepath\\  Cotizacio\u0301n\u0007.pdf ')).toBe('Cotización.pdf');
    expect(attachmentNameOf('../../etc/passwd')).toBe('passwd');
  });

  it('is linked once, by the agent who uploaded it, to a message of its own ticket', () => {
    const attachment = expectOk(upload());
    expectErr(attachment.linkTo(MESSAGE, { ticketId: TICKET, agentId: GRACE }), AttachmentNotAvailableError);
    expectErr(attachment.linkTo(MESSAGE, { ticketId: OTHER_TICKET, agentId: ADA }), AttachmentNotAvailableError);
    expectOk(attachment.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }));
    expect(attachment.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, messageId: MESSAGE });
    expectErr(attachment.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }), AttachmentNotAvailableError);
  });

  it('is given back pending by the reply its author cancelled (the undo, ADR-0087), and may be linked again', () => {
    const attachment = expectOk(upload());
    expectErr(attachment.unlinkFrom(MESSAGE), AttachmentNotAvailableError); // a pending upload belongs to no message
    expectOk(attachment.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }));
    expectErr(attachment.unlinkFrom('00000000-0000-7000-8000-0000000000f2'), AttachmentNotAvailableError); // another message's file
    expectOk(attachment.unlinkFrom(MESSAGE));
    expect(attachment.toSnapshot()).toMatchObject({ state: AttachmentState.PENDING, messageId: null, uploadedAt: new Date('2026-10-11T12:00:00.000Z') }); // the purge's clock is still the upload's
    expectOk(attachment.linkTo('00000000-0000-7000-8000-0000000000f2', { ticketId: TICKET, agentId: ADA }));
  });

  it.each([ScanStatus.PENDING, ScanStatus.INFECTED])('is neither linked nor served while the scanner says %s (ADR-0049 §5)', (scanStatus) => {
    const attachment = expectOk(upload({ scanStatus }));
    expect(attachment.isAvailable).toBe(false);
    expectErr(attachment.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }), AttachmentNotAvailableError);
  });

  it.each([ScanStatus.NOT_SCANNED, ScanStatus.CLEAN])('is served when the scanner says %s', (scanStatus) => {
    expect(expectOk(upload({ scanStatus })).isAvailable).toBe(true);
  });

  it('serves each type as its media type, and text as text', () => {
    expect(expectOk(upload({ type: 'png' })).contentType).toBe('image/png');
    expect(expectOk(upload({ type: 'csv', filename: 'a.csv' })).contentType).toBe('text/csv; charset=utf-8');
  });
});

describe('the files of one message together (ADR-0049 §2)', () => {
  const ofSize = (size: number): Attachment => expectOk(upload({ size }));

  it('allows ten files and refuses an eleventh', () => {
    expectOk(checkMessageAttachments(Array.from({ length: 10 }, () => ofSize(1)), 'OUTBOUND', limits));
    expectErr(checkMessageAttachments(Array.from({ length: 11 }, () => ofSize(1)), 'OUTBOUND', limits), TooManyAttachmentsError);
  });

  it('keeps a reply that goes out under 18 MB, and anything else under 25 MB', () => {
    const twenty = [ofSize(10 * MIB), ofSize(10 * MIB)];
    expect(expectErr(checkMessageAttachments(twenty, 'OUTBOUND', limits), AttachmentTooLargeError).scope).toBe('MESSAGE');
    expectOk(checkMessageAttachments(twenty, 'INBOUND', limits));
    expectOk(checkMessageAttachments([ofSize(9 * MIB), ofSize(9 * MIB)], 'OUTBOUND', limits));
  });
});

describe('a file that came with an e-mail (ADR-0048 §6, ADR-0049)', () => {
  const JANE = '00000000-0000-7000-8000-0000000000c9';
  const received = (overrides: Partial<Parameters<typeof Attachment.received>[0]> = {}) =>
    Attachment.received({ id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, ticketId: TICKET, messageId: MESSAGE, contactId: JANE, filename: 'captura.png', type: 'png', size: 2048, sha256: SHA, scanStatus: ScanStatus.NOT_SCANNED, receivedAt: new Date('2026-10-12T12:00:00.000Z'), derived: false, ...overrides }, limits);

  it('is linked to its message at once, sent by the customer', () => {
    expect(expectOk(received()).toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, messageId: MESSAGE, uploadedBy: JANE, filename: 'captura.png' });
    expect(expectOk(received()).isDerived).toBe(false);
  });

  it('may be derived by Tasuke (the original HTML, the whole text): for the agents only', () => {
    const derived = expectOk(received({ filename: 'mensaje-original.html.txt', type: 'txt', derived: true }));
    expect(derived.toSnapshot().derived).toBe(true);
    expect(derived.isDerived).toBe(true);
  });

  it('keeps the per-file limit', () => {
    expect(expectErr(received({ size: limits.maxFileBytes + 1 }), AttachmentTooLargeError).scope).toBe('FILE');
  });

  it('keeps the id an imported file had at its source, namespaced, also once its retention ran out (ADR-0109 §1)', () => {
    const imported = expectOk(received({ externalId: 'zendesk:9001' }));
    expect(imported.toSnapshot().externalId).toBe('zendesk:9001');
    expectOk(imported.claimForExpiry());
    expectOk(imported.expire(new Date('2027-01-11T03:00:00.000Z')));
    expect(imported.toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, externalId: 'zendesk:9001' });
    expect(Attachment.fromSnapshot(imported.toSnapshot()).toSnapshot().externalId).toBe('zendesk:9001');
    expect('externalId' in expectOk(received()).toSnapshot()).toBe(false); // an e-mail's file has none
  });

  it.each(['', ' zendesk:1', 'zendesk:1\n', `zendesk:${'9'.repeat(200)}`])('refuses an id at the source that cannot be one (%j)', (externalId) => {
    expect(expectErr(received({ externalId }), InvalidAttachmentError).reason).toBe('ID');
  });
});

describe('the expiry of a file (ADR-0072 §7, §8)', () => {
  const EXPIRED_AT = new Date('2027-01-11T03:00:00.000Z');
  const linkedOne = (): Attachment => {
    const attachment = expectOk(upload());
    expectOk(attachment.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }));
    return attachment;
  };

  it('is claimed from LINKED, then expired: the bytes go, and the name and the SHA-256 with them', () => {
    const attachment = linkedOne();
    expectOk(attachment.claimForExpiry());
    expect(attachment.toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRING, filename: 'factura.pdf', sha256: SHA, expiredAt: null });
    expectOk(attachment.expire(EXPIRED_AT));
    expect(attachment.toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: EXPIRED_AT, messageId: MESSAGE, size: 2048, type: 'pdf' });
    expect(attachment.isExpired).toBe(true);
  });

  it('keeps its id, ticket, message, type and size once expired, and copies the instant', () => {
    const attachment = linkedOne();
    expectOk(attachment.claimForExpiry());
    const at = new Date(EXPIRED_AT);
    expectOk(attachment.expire(at));
    at.setTime(0);
    const snapshot = attachment.toSnapshot();
    expect(snapshot.expiredAt).toEqual(EXPIRED_AT);
    expect(Attachment.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
  });

  it('is claimed only when LINKED: a pending upload is the cleanup\'s, and a claimed or expired one is taken', () => {
    expectErr(expectOk(upload()).claimForExpiry(), AttachmentNotAvailableError);
    const attachment = linkedOne();
    expectOk(attachment.claimForExpiry());
    expectErr(attachment.claimForExpiry(), AttachmentNotAvailableError);
    expectOk(attachment.expire(EXPIRED_AT));
    expectErr(attachment.claimForExpiry(), AttachmentNotAvailableError);
  });

  it('gives a claim back, EXPIRING → LINKED, when the retention no longer makes it due (ADR-0072 §10): only a claimed file', () => {
    expectErr(linkedOne().releaseExpiryClaim(), AttachmentNotAvailableError);
    expectErr(expectOk(upload()).releaseExpiryClaim(), AttachmentNotAvailableError);
    const attachment = linkedOne();
    expectOk(attachment.claimForExpiry());
    expectOk(attachment.releaseExpiryClaim());
    expect(attachment.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, filename: 'factura.pdf', sha256: SHA, expiredAt: null });
    expectOk(attachment.claimForExpiry());
    expectOk(attachment.expire(EXPIRED_AT));
    expectErr(attachment.releaseExpiryClaim(), AttachmentNotAvailableError);
  });

  it('is expired only once claimed', () => {
    expectErr(linkedOne().expire(EXPIRED_AT), AttachmentNotAvailableError);
    expectErr(expectOk(upload()).expire(EXPIRED_AT), AttachmentNotAvailableError);
    const attachment = linkedOne();
    expectOk(attachment.claimForExpiry());
    expectOk(attachment.expire(EXPIRED_AT));
    expectErr(attachment.expire(new Date(EXPIRED_AT.getTime() + 1)), AttachmentNotAvailableError);
    expect(attachment.toSnapshot().expiredAt).toEqual(EXPIRED_AT);
  });

  it('never joins a message again once claimed or expired (ADR-0072 §8: forwarding)', () => {
    const attachment = linkedOne();
    expectOk(attachment.claimForExpiry());
    expectErr(attachment.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }), AttachmentNotAvailableError);
    expectErr(attachment.unlinkFrom(MESSAGE), AttachmentNotAvailableError); // nor is it given back pending: the expiry has it
    expectOk(attachment.expire(EXPIRED_AT));
    expectErr(attachment.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }), AttachmentNotAvailableError);
  });

  it('has a name and a SHA-256 in every other state, and no expiry instant', () => {
    for (const attachment of [expectOk(upload()), linkedOne()]) {
      expect(attachment.isExpired).toBe(false);
      expect(attachment.toSnapshot()).toMatchObject({ filename: 'factura.pdf', sha256: SHA, expiredAt: null });
    }
  });
});

describe('a contact upload (ADR-0111 §1-§2)', () => {
  const JANE = '00000000-0000-7000-8000-0000000000c1';
  const JOHN = '00000000-0000-7000-8000-0000000000c2';
  const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
  const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000b2';
  const byContact = (overrides: Partial<Parameters<typeof Attachment.uploadByContact>[0]> = {}) =>
    Attachment.uploadByContact(
      {
        id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`,
        contactId: JANE,
        productId: PRODUCT,
        filename: 'captura.png',
        type: 'png',
        size: 4096,
        sha256: SHA,
        scanStatus: ScanStatus.NOT_SCANNED,
        uploadedAt: new Date('2026-11-12T12:00:00.000Z'),
        ...overrides,
      },
      limits,
    );
  const jane = { ticketId: TICKET, contactId: JANE, productId: PRODUCT };
  const FIELD = '00000000-0000-7000-8000-0000000000fa';

  it('is pending, owned by the contact and the product of the token, with no ticket until it is linked', () => {
    expect(expectOk(byContact()).toSnapshot()).toMatchObject({ ticketId: null, uploadedBy: JANE, uploaderType: 'CONTACT', productId: PRODUCT, state: AttachmentState.PENDING, messageId: null });
  });

  it('keeps the per-file limit and refuses ids that are not ids', () => {
    expect(expectErr(byContact({ size: 10 * MIB + 1 }), AttachmentTooLargeError).scope).toBe('FILE');
    expect(expectErr(byContact({ productId: 'acme' }), InvalidAttachmentError).reason).toBe('ID');
    expect(expectErr(byContact({ contactId: 'jane' }), InvalidAttachmentError).reason).toBe('ID');
  });

  it('joins a message of its contact, in the same product, on the ticket that receives it, which it keeps', () => {
    const attachment = expectOk(byContact());
    expectOk(attachment.linkToCustomerMessage(MESSAGE, jane));
    expect(attachment.toSnapshot()).toMatchObject({ ticketId: TICKET, state: AttachmentState.LINKED, messageId: MESSAGE });
    expectErr(attachment.linkToCustomerMessage(MESSAGE, jane), AttachmentNotAvailableError);
  });

  it('joins the message and a file field at once (ADR-0143 §3), and is in that field only', () => {
    const attachment = expectOk(byContact());
    expect(attachment.customFieldId).toBeUndefined();
    expectOk(attachment.linkToCustomerMessage(MESSAGE, jane, FIELD));
    expect(attachment.toSnapshot()).toMatchObject({ ticketId: TICKET, state: AttachmentState.LINKED, messageId: MESSAGE, customFieldId: FIELD });
    expect(attachment.customFieldId).toBe(FIELD);
  });

  it('joins a field of its ticket with no message (ADR-0143 §7): pending to linked, tied to the ticket and the field, whose message stays null', () => {
    const attachment = expectOk(byContact());
    expectOk(attachment.linkToCustomerField(FIELD, jane));
    expect(attachment.toSnapshot()).toMatchObject({ ticketId: TICKET, state: AttachmentState.LINKED, messageId: null, customFieldId: FIELD });
    expectErr(attachment.linkToCustomerField(FIELD, jane), AttachmentNotAvailableError);
  });

  it.each<[string, Partial<Parameters<typeof Attachment.uploadByContact>[0]>, { ticketId: string; contactId: string; productId: string }]>([
    ['another contact', {}, { ...jane, contactId: JOHN }],
    ['another product', {}, { ...jane, productId: OTHER_PRODUCT }],
    ['another contact, while it is held', { scanStatus: ScanStatus.PENDING }, { ...jane, contactId: JOHN }],
  ])('is not given to a field by %s, and stays pending', (_, overrides, by) => {
    const attachment = expectOk(byContact(overrides));
    expectErr(attachment.linkToCustomerField(FIELD, by), AttachmentNotAvailableError);
    expect(attachment.toSnapshot()).toMatchObject({ state: AttachmentState.PENDING, messageId: null, ticketId: null });
    expect(attachment.toSnapshot()).not.toHaveProperty('customFieldId');
  });

  it('is never given to a field when it is linked already, nor is an agent upload', () => {
    const linked = expectOk(byContact());
    expectOk(linked.linkToCustomerMessage(MESSAGE, jane));
    expectErr(linked.linkToCustomerField(FIELD, jane), AttachmentNotAvailableError);
    expectErr(expectOk(upload({ agentId: JANE })).linkToCustomerField(FIELD, jane), AttachmentNotAvailableError);
  });

  it('does not keep the field when it is not available to the contact (nothing half linked)', () => {
    const attachment = expectOk(byContact());
    expectErr(attachment.linkToCustomerMessage(MESSAGE, { ...jane, contactId: JOHN }, FIELD), AttachmentNotAvailableError);
    expect(attachment.toSnapshot()).not.toHaveProperty('customFieldId');
  });

  it.each<[string, Partial<Parameters<typeof Attachment.uploadByContact>[0]>, { ticketId: string; contactId: string; productId: string }]>([
    ['another contact', {}, { ...jane, contactId: JOHN }],
    ['another product', {}, { ...jane, productId: OTHER_PRODUCT }],
    ['another contact, while it is held', { scanStatus: ScanStatus.PENDING }, { ...jane, contactId: JOHN }],
  ])('is not available to %s', (_, overrides, by) => {
    expectErr(expectOk(byContact(overrides)).linkToCustomerMessage(MESSAGE, by), AttachmentNotAvailableError);
  });

  // ADR-0194 §2: the message never waits for its file, nor is it lost for one. `INFECTED`: found after the upload, which was held.
  it.each([ScanStatus.PENDING, ScanStatus.INFECTED])('joins the message or the field of its contact while the scanner says %s, and is not served', (scanStatus) => {
    const [inMessage, inField] = [expectOk(byContact({ scanStatus })), expectOk(byContact({ scanStatus }))];
    expectOk(inMessage.linkToCustomerMessage(MESSAGE, jane));
    expectOk(inField.linkToCustomerField(FIELD, jane));
    expect(inMessage.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, messageId: MESSAGE, scanStatus });
    expect(inField.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, customFieldId: FIELD, scanStatus });
    expect([inMessage.isAvailable, inField.isAvailable]).toEqual([false, false]);
  });

  it('never joins an agent message, nor does an agent upload join a customer message', () => {
    expectErr(expectOk(byContact()).linkTo(MESSAGE, { ticketId: TICKET, agentId: JANE }), AttachmentNotAvailableError);
    expectErr(expectOk(upload({ agentId: JANE })).linkToCustomerMessage(MESSAGE, jane), AttachmentNotAvailableError);
  });

  // ADR-0116 §9: a group's widget names no product when its customer uploads (the ticket, or the reply, picks it later), so the upload is the group's.
  describe('through a group\'s widget', () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f1';
    const OTHER_GROUP = '00000000-0000-7000-8000-0000000000f2';
    const byGroupContact = (groupId = GROUP) =>
      Attachment.uploadByContact(
        { id: `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`, contactId: JANE, groupId, filename: 'captura.png', type: 'png', size: 4096, sha256: SHA, scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: new Date('2026-11-12T12:00:00.000Z') },
        limits,
      );
    const throughGroup = { ticketId: TICKET, contactId: JANE, groupId: GROUP };

    it('is pending and owned by the contact and the group, with no product until it is linked', () => {
      const snapshot = expectOk(byGroupContact()).toSnapshot();
      expect(snapshot).toMatchObject({ ticketId: null, uploadedBy: JANE, uploaderType: 'CONTACT', groupId: GROUP, state: AttachmentState.PENDING });
      expect(snapshot).not.toHaveProperty('productId');
      expect(expectErr(byGroupContact('portal'), InvalidAttachmentError).reason).toBe('ID');
    });

    it('joins a message the contact writes through the same group, on whatever product receives it', () => {
      const attachment = expectOk(byGroupContact());
      expectOk(attachment.linkToCustomerMessage(MESSAGE, throughGroup));
      expect(attachment.toSnapshot()).toMatchObject({ ticketId: TICKET, state: AttachmentState.LINKED, messageId: MESSAGE });
    });

    it.each<[string, () => ReturnType<typeof byContact>, Parameters<Attachment['linkToCustomerMessage']>[1]]>([
      ['a message through another group', () => byGroupContact(), { ...throughGroup, groupId: OTHER_GROUP }],
      ['a message through a product\'s widget', () => byGroupContact(), jane],
      ['another contact of the group', () => byGroupContact(), { ...throughGroup, contactId: JOHN }],
      ['a message through a group, for a product\'s upload', () => byContact(), throughGroup],
    ])('is not available to %s', (_, make, by) => {
      expectErr(expectOk(make()).linkToCustomerMessage(MESSAGE, by), AttachmentNotAvailableError);
    });
  });

  it('reads a row without an uploader type as an agent upload (rows before ADR-0111)', () => {
    const legacy = Attachment.fromSnapshot(expectOk(upload({ agentId: JANE })).toSnapshot());
    expect(legacy.uploaderType).toBe('AGENT');
    expect(expectOk(byContact()).uploaderType).toBe('CONTACT');
  });
});

describe('the copy of a file of a moved ticket (ADR-0095 §4)', () => {
  const NEW_TICKET = '00000000-0000-7000-8000-0000000000a9';
  const COPIED_MESSAGE = '00000000-0000-7000-8000-0000000000f9';
  const COPY = '00000000-0000-7000-8000-0000000000c1';
  const LOST_AT = new Date('2026-11-14T12:05:00.000Z');
  const linked = (overrides: Partial<Parameters<typeof Attachment.upload>[0]> = {}): Attachment => {
    const file = expectOk(upload(overrides));
    expectOk(file.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }));
    return file;
  };
  const expired = (): Attachment => {
    const file = linked();
    expectOk(file.claimForExpiry());
    expectOk(file.expire(new Date('2026-11-01T00:00:00.000Z')));
    return file;
  };
  const COPIED_AT = new Date('2026-11-14T12:00:00.000Z');
  const copyOf = (source: Attachment): Attachment => expectOk(Attachment.copyOf(source, { id: COPY, ticketId: NEW_TICKET, messageId: COPIED_MESSAGE, copiedAt: COPIED_AT }));

  it('is a copy for a field with no message (ADR-0143 §9): COPYING, on the new ticket, in the destination field, with the facts of its source', () => {
    const FIELD = '00000000-0000-7000-8000-0000000000fa';
    const source = linked({ scanStatus: ScanStatus.CLEAN });
    const copy = expectOk(Attachment.copyOf(source, { id: COPY, ticketId: NEW_TICKET, messageId: null, customFieldId: FIELD, copiedAt: COPIED_AT }));
    expect(copy.toSnapshot()).toEqual({ ...source.toSnapshot(), id: COPY, ticketId: NEW_TICKET, messageId: null, customFieldId: FIELD, state: AttachmentState.COPYING, uploadedAt: COPIED_AT });
    expect(copy.customFieldId).toBe(FIELD);
    expectErr(Attachment.copyOf(source, { id: COPY, ticketId: NEW_TICKET, messageId: null, customFieldId: 'nope', copiedAt: COPIED_AT }), InvalidAttachmentError);
  });

  it('is COPYING, on the new ticket and its copied message, with the facts of its source and the copy instant as its upload (ADR-0076 §4)', () => {
    const source = linked({ scanStatus: ScanStatus.CLEAN });
    const copy = copyOf(source);
    expect(copy.toSnapshot()).toEqual({
      ...source.toSnapshot(),
      id: COPY,
      ticketId: NEW_TICKET,
      messageId: COPIED_MESSAGE,
      state: AttachmentState.COPYING,
      uploadedAt: COPIED_AT,
    });
    expect(source.toSnapshot().uploadedAt).not.toEqual(COPIED_AT);
    expect(copy.isCopying).toBe(true);
  });

  it('keeps the mark of a derived file, and never the uploader type, the product or the import id of its source', () => {
    const received = expectOk(
      Attachment.received(
        { id: '00000000-0000-7000-8000-0000000000c2', ticketId: TICKET, messageId: MESSAGE, contactId: GRACE, filename: 'mensaje.html', type: 'txt', size: 10, sha256: SHA, scanStatus: ScanStatus.NOT_SCANNED, receivedAt: new Date('2026-10-11T12:00:00.000Z'), derived: true, externalId: 'zendesk:42' },
        limits,
      ),
    );
    const snapshot = copyOf(received).toSnapshot();
    expect(snapshot).toMatchObject({ derived: true, uploadedBy: GRACE });
    expect(snapshot).not.toHaveProperty('externalId');
    expect(snapshot).not.toHaveProperty('uploaderType');
    expect(snapshot).not.toHaveProperty('productId');
  });

  it('is in no field: a file of a field is copied by the move onto the message only (ADR-0143 §9 decides the destination field)', () => {
    const source = linked();
    expectOk(source.putInField('00000000-0000-7000-8000-0000000000fa'));
    expect(copyOf(source).toSnapshot()).not.toHaveProperty('customFieldId');
  });

  it('is already EXPIRED, with no name nor SHA-256, when its source expired', () => {
    const source = expired();
    const copy = copyOf(source);
    expect(copy.toSnapshot()).toMatchObject({ id: COPY, ticketId: NEW_TICKET, messageId: COPIED_MESSAGE, state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: source.toSnapshot().expiredAt });
    expect(copy.isCopying).toBe(false);
  });

  it('copies a file that is itself still being copied (a ticket moved twice), but never a pending upload', () => {
    expect(copyOf(copyOf(linked())).isCopying).toBe(true);
    expectErr(Attachment.copyOf(expectOk(upload()), { id: COPY, ticketId: NEW_TICKET, messageId: COPIED_MESSAGE, copiedAt: COPIED_AT }), AttachmentNotAvailableError);
  });

  it('refuses ids that are not ids', () => {
    expectErr(Attachment.copyOf(linked(), { id: 'nope', ticketId: NEW_TICKET, messageId: COPIED_MESSAGE, copiedAt: COPIED_AT }), InvalidAttachmentError);
    expectErr(Attachment.copyOf(linked(), { id: COPY, ticketId: NEW_TICKET, messageId: 'nope', copiedAt: COPIED_AT }), InvalidAttachmentError);
  });

  it('is not available (never served, sent nor linked) until its bytes are copied, then LINKED like any file of a message', () => {
    const copy = copyOf(linked());
    expect(copy.isAvailable).toBe(false);
    expectOk(copy.finishCopy());
    expect(copy.toSnapshot().state).toBe(AttachmentState.LINKED);
    expect(copy.isAvailable).toBe(true);
    expectErr(copy.finishCopy(), AttachmentNotAvailableError);
  });

  it('expires when its source has nothing left to copy, losing its name and SHA-256', () => {
    const copy = copyOf(linked());
    expectOk(copy.loseCopy(LOST_AT));
    expect(copy.toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: LOST_AT });
    expectErr(copy.loseCopy(LOST_AT), AttachmentNotAvailableError);
    const done = copyOf(linked());
    expectOk(done.finishCopy());
    expectErr(done.loseCopy(LOST_AT), AttachmentNotAvailableError);
  });

  it('is never claimed by the expiry nor unlinked while COPYING', () => {
    const copy = copyOf(linked());
    expectErr(copy.claimForExpiry(), AttachmentNotAvailableError);
    expectErr(copy.unlinkFrom(COPIED_MESSAGE), AttachmentNotAvailableError);
  });
});

describe('a file in a custom field (ADR-0143 §3)', () => {
  const FIELD = '00000000-0000-7000-8000-0000000000fa';
  const OTHER_FIELD = '00000000-0000-7000-8000-0000000000fb';
  const linkedOne = (overrides: Partial<Parameters<typeof Attachment.upload>[0]> = {}): Attachment => {
    const file = expectOk(upload(overrides));
    expectOk(file.linkTo(MESSAGE, { ticketId: TICKET, agentId: ADA }));
    return file;
  };

  it('is put in a field once, and in one field at most', () => {
    const file = linkedOne();
    expectOk(file.putInField(FIELD));
    expect(file.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, customFieldId: FIELD });
    expectErr(file.putInField(OTHER_FIELD), AttachmentNotAvailableError);
    expectErr(file.putInField(FIELD), AttachmentNotAvailableError);
    expect(file.customFieldId).toBe(FIELD);
  });

  it('is taken out of its field only, staying a linked file of its ticket and its message', () => {
    const file = linkedOne();
    expectOk(file.putInField(FIELD));
    expectErr(file.takeOutOfField(OTHER_FIELD), AttachmentNotAvailableError);
    expectOk(file.takeOutOfField(FIELD));
    expect(file.customFieldId).toBeUndefined();
    expect(file.toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, ticketId: TICKET, messageId: MESSAGE });
    expect(file.toSnapshot()).not.toHaveProperty('customFieldId');
    expectErr(file.takeOutOfField(FIELD), AttachmentNotAvailableError);
  });

  it('is put only in a field while it is linked: never a pending upload, an expired file or one the expiry claimed', () => {
    expectErr(expectOk(upload()).putInField(FIELD), AttachmentNotAvailableError);
    const claimed = linkedOne();
    expectOk(claimed.claimForExpiry());
    expectErr(claimed.putInField(FIELD), AttachmentNotAvailableError);
    expectOk(claimed.expire(new Date('2026-11-01T00:00:00.000Z')));
    expectErr(claimed.putInField(FIELD), AttachmentNotAvailableError);
  });

  it('can be taken out of its field once expired, keeping its facts', () => {
    const file = linkedOne();
    expectOk(file.putInField(FIELD));
    expectOk(file.claimForExpiry());
    expectOk(file.expire(new Date('2026-11-01T00:00:00.000Z')));
    expectOk(file.takeOutOfField(FIELD));
    expect(file.toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null });
    expect(file.toSnapshot()).not.toHaveProperty('customFieldId');
  });

  it('refuses an id that is not an id for the field', () => {
    expect(() => expectErr(linkedOne().putInField('nope'), InvalidAttachmentError)).not.toThrow();
  });

  describe('the quota of the file fields of a ticket (ADR-0143 §5), apart from the limits of a message', () => {
    const files = (count: number, size = 1024): Attachment[] => Array.from({ length: count }, () => linkedOne({ size }));

    it('holds up to the files and the bytes of the installation, all fields together', () => {
      expectOk(checkFieldAttachments(files(10), limits));
      expectOk(checkFieldAttachments(files(3, Math.floor((25 * MIB) / 3)), limits));
      expectOk(checkFieldAttachments([], limits));
    });

    it('refuses more files than the quota with the too-many error, and more bytes with the too-large one', () => {
      expectErr(checkFieldAttachments(files(11), limits), TooManyAttachmentsError);
      expect(expectErr(checkFieldAttachments(files(3, 9 * MIB), limits), AttachmentTooLargeError).scope).toBe('FIELDS'); // its own scope: the files of the fields, not of a message
    });

    it('holds at least what a customer may send (ADR-0162 §1), whoever changes the fields', () => {
      const raised = { ...limits, maxCustomerBytes: 35 * MIB };
      expectOk(checkFieldAttachments(files(4, 8 * MIB), raised));
      expectErr(checkFieldAttachments(files(4, 9 * MIB), raised), AttachmentTooLargeError);
      expect(customerLimitsOf({ ...raised, maxFieldBytes: 40 * MIB }).maxFieldBytes).toBe(40 * MIB); // never lowers the quota of the fields
      expect(customerLimitsOf(raised).maxOutboundMessageBytes).toBe(limits.maxOutboundMessageBytes);
      expect(customerLimitsOf(limits)).toBe(limits);
    });

    it('is not the message limit: it follows its own configuration', () => {
      const small = { ...limits, maxFieldFiles: 2, maxFieldBytes: 3000 };
      expectOk(checkFieldAttachments(files(2, 1500), small));
      expectErr(checkFieldAttachments(files(3, 10), small), TooManyAttachmentsError);
      expectErr(checkFieldAttachments(files(2, 1501), small), AttachmentTooLargeError);
      expectOk(checkMessageAttachments(files(3, 1501), 'INBOUND', small)); // the message keeps its own
    });

    it('lets a customer give four times the quota in all, the files that left their field included (ADR-0163 §8)', () => {
      expectOk(checkGivenFieldFiles(files(40), limits));
      expectErr(checkGivenFieldFiles(files(41), limits), TooManyAttachmentsError);
      expectOk(checkGivenFieldFiles(files(10, 10 * MIB), limits));
      expect(expectErr(checkGivenFieldFiles(files(11, 10 * MIB), limits), AttachmentTooLargeError).scope).toBe('FIELDS');
      expectOk(checkGivenFieldFiles(files(14, 10 * MIB), { ...limits, maxCustomerBytes: 35 * MIB })); // of what a customer may send (ADR-0162 §1)
    });
  });
});
