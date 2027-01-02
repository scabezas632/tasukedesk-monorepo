import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeCustomFieldFormDirectory, FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import type { StoredAttachmentSnapshot } from '../../domain/attachment.js';
import type { AttachmentType } from '../../domain/attachment-type.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { GetTicket } from '../get-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const INVOICE = '00000000-0000-7000-8000-0000000000f1';
const SECRET = '00000000-0000-7000-8000-0000000000f2';
const PROJECT = '00000000-0000-7000-8000-0000000000f3';
const SECRET_NAME = 'Boleta de Jane Canary.pdf';

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/** ADR-0143 §3, §4, §12: a FILE value is read with its files, and the files of the first message say which field they are in. */
describe('GetTicket with FILE custom fields (ADR-0143 §4)', () => {
  const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let get: GetTicket;
  let ticketId: string;
  let messageId: string;

  const upload = (overrides: { type?: AttachmentType; scanStatus?: ScanStatus; size?: number } = {}): Attachment =>
    expectOk(
      Attachment.uploadByContact(
        { id: ids.next(), contactId: JANE, productId: PRODUCT, filename: SECRET_NAME, type: overrides.type ?? 'pdf', size: overrides.size ?? 2048, sha256: 'a'.repeat(64), scanStatus: overrides.scanStatus ?? ScanStatus.CLEAN, uploadedAt: clock.now() },
        AttachmentLimits.DEFAULTS,
      ),
    );
  /** A file of the first message, in a field as an opening leaves it (or in none): stored as the unit of work of the opening leaves it. */
  const inMessage = async (customFieldId?: string, overrides: Parameters<typeof upload>[0] = {}): Promise<Attachment> => {
    const base = upload(overrides).toSnapshot() as StoredAttachmentSnapshot;
    const file = Attachment.fromSnapshot({ ...base, state: AttachmentState.LINKED, ticketId, messageId, ...(customFieldId === undefined ? {} : { customFieldId }) });
    await attachments.add(file);
    return file;
  };
  /** A linked file of the ticket in no message: what a customer gives a field after opening (a later delivery). */
  const inNoMessage = async (customFieldId?: string, overrides: Parameters<typeof upload>[0] = {}, ofTicket = ticketId): Promise<Attachment> => {
    const base = upload(overrides).toSnapshot() as StoredAttachmentSnapshot;
    const file = Attachment.fromSnapshot({ ...base, state: AttachmentState.LINKED, ticketId: ofTicket, messageId: null, ...(customFieldId === undefined ? {} : { customFieldId }) });
    await attachments.add(file);
    return file;
  };
  const withValues = async (...values: { fieldId: string; key: string; files: readonly string[] }[]): Promise<void> => {
    const stored = (await tickets.findById(ticketId)).unwrap();
    const customFields = values.map((v) => ({ fieldId: v.fieldId, key: v.key, type: 'FILE' as const, fill: 'MANUAL' as const, value: v.files }));
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored.toSnapshot(), customFields })));
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const forms = new FakeCustomFieldFormDirectory();
    forms.define(PRODUCT, [
      aCustomField({ id: INVOICE, key: 'invoice', type: 'FILE', maxFiles: 3 }),
      aCustomField({ id: SECRET, key: 'internalPlans', type: 'FILE', maxFiles: 3, visibleToCustomer: false }),
      aCustomField({ id: PROJECT, key: 'project' }),
    ]);
    get = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), attachments, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, forms);
    messageId = ids.next();
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: messageId,
          firstMessageBody: 'See the invoice',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  /** The files a message lists are the ones it carries by id. */
  const carry = async (...files: Attachment[]): Promise<void> => {
    const first = expectOk(Message.openingMessage({ id: messageId, ticketId, contactId: JANE, body: 'See the invoice', attachmentIds: files.map((file) => file.id) }, contexts.create({ actor: customer })));
    expectOk(await messages.save(first));
  };

  // ADR-0195 §3: whoever downloads a file the antivirus could not look into is asked first, so a field says it of its files as a message does.
  it.each([
    ['the agent', agent],
    ['the customer', customer],
  ])('says to %s which files of a field the antivirus could not look into, and nothing of the others', async (_, actor) => {
    const [locked, clean, unscanned] = [
      await inMessage(INVOICE, { scanStatus: ScanStatus.UNSCANNABLE }),
      await inMessage(INVOICE, { scanStatus: ScanStatus.CLEAN }),
      await inMessage(INVOICE, { scanStatus: ScanStatus.NOT_SCANNED }),
    ];
    await withValues({ fieldId: INVOICE, key: 'invoice', files: [locked.id, clean.id, unscanned.id] });
    const view = expectOk(await get.execute({ actor, ticketId }));
    const common = { filename: SECRET_NAME, size: 2048, contentType: 'application/pdf', expired: false };
    expect(view.customFields?.[0]?.files).toEqual([
      { id: locked.id, ...common, unscannable: true },
      { id: clean.id, ...common },
      { id: unscanned.id, ...common },
    ]);
  });

  it('says nothing of one that has expired: there is nothing left to download', async () => {
    const file = await inMessage(INVOICE, { scanStatus: ScanStatus.UNSCANNABLE });
    await withValues({ fieldId: INVOICE, key: 'invoice', files: [file.id] });
    expect(await attachments.claimForExpiry(file.id)).toBe(true);
    expect(await attachments.markExpired(file.id, clock.now())).toBe(true);
    const view = expectOk(await get.execute({ actor: agent, ticketId }));
    expect(view.customFields?.[0]?.files).toEqual([{ id: file.id, filename: null, size: 2048, contentType: 'application/pdf', expired: true }]);
  });

  describe('the agent', () => {
    it('reads each FILE value with its files: id, name, size, type and whether they expired, in the order of the value', async () => {
      const [pdf, png] = [await inMessage(INVOICE), await inMessage(INVOICE, { type: 'png', size: 99 })];
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [png.id, pdf.id] });
      const view = expectOk(await get.execute({ actor: agent, ticketId }));
      expect(view).toMatchObject({
        viewer: 'AGENT',
        customFields: [
          {
            fieldId: INVOICE,
            key: 'invoice',
            type: 'FILE',
            value: [png.id, pdf.id],
            files: [
              { id: png.id, filename: SECRET_NAME, size: 99, contentType: 'image/png', expired: false },
              { id: pdf.id, filename: SECRET_NAME, size: 2048, contentType: 'application/pdf', expired: false },
            ],
          },
        ],
      });
    });

    it('reads an expired file as expired, with no name, keeping its type and size (ADR-0072 §8)', async () => {
      const file = await inMessage(INVOICE);
      expect(await attachments.claimForExpiry(file.id)).toBe(true);
      expect(await attachments.markExpired(file.id, clock.now())).toBe(true);
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [file.id] });
      const view = expectOk(await get.execute({ actor: agent, ticketId }));
      expect(view).toMatchObject({ customFields: [{ files: [{ id: file.id, filename: null, size: 2048, contentType: 'application/pdf', expired: true }] }] });
    });

    it('reads the files a scanner holds back and the ones still being copied too: it says what the scanner said on the message, not here', async () => {
      const infected = await inMessage(INVOICE, { scanStatus: ScanStatus.INFECTED });
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [infected.id] });
      expect(expectOk(await get.execute({ actor: agent, ticketId }))).toMatchObject({ customFields: [{ files: [{ id: infected.id, expired: false }] }] });
    });

    it('marks a file whose copy waits for its bytes as copying for the agent (ADR-0143 §9), and the customer is not given it until it is copied', async () => {
      const base = upload().toSnapshot() as StoredAttachmentSnapshot;
      const copy = Attachment.fromSnapshot({ ...base, state: AttachmentState.COPYING, ticketId, messageId: null, customFieldId: INVOICE });
      await attachments.add(copy);
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [copy.id] });
      expect(expectOk(await get.execute({ actor: agent, ticketId }))).toMatchObject({ customFields: [{ files: [{ id: copy.id, copying: true }] }] });
      const seen = expectOk(await get.execute({ actor: customer, ticketId }));
      expect(seen.viewer === 'CONTACT' ? seen.customFields?.[0]?.files : undefined).toEqual([]);
    });

    it('never reads a file of another ticket named by a value, nor one that does not exist', async () => {
      const foreign = await inNoMessage(INVOICE, {}, '00000000-0000-7000-8000-0000000000a9');
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [foreign.id, '00000000-0000-7000-8000-00000000beef'] });
      expect(expectOk(await get.execute({ actor: agent, ticketId }))).toMatchObject({ customFields: [{ value: [foreign.id, '00000000-0000-7000-8000-00000000beef'], files: [] }] });
    });

    it('labels the files of the first message with their field, and a file taken out of its field with none', async () => {
      const [inField, taken, plain] = [await inMessage(INVOICE), await inMessage(INVOICE), await inMessage()];
      expect(await attachments.takeOutOfField(taken.id, INVOICE)).toBe(true);
      await carry(inField, taken, plain);
      const view = expectOk(await get.execute({ actor: agent, ticketId }));
      const [first] = view.viewer === 'AGENT' ? view.messages : [];
      expect(first?.attachments.map((file) => [file.id, 'customFieldId' in file ? file.customFieldId : undefined])).toEqual([
        [inField.id, INVOICE],
        [taken.id, undefined],
        [plain.id, undefined],
      ]);
    });

    it('lists the files of the ticket that are in no message (given to a field later, in it or taken out), expired ones included, and no other', async () => {
      const [inField, taken, gone] = [await inNoMessage(INVOICE), await inNoMessage(), await inNoMessage(INVOICE)];
      expect(await attachments.claimForExpiry(gone.id)).toBe(true);
      expect(await attachments.markExpired(gone.id, clock.now())).toBe(true);
      await inMessage(INVOICE); // in the first message: listed there
      await inNoMessage(INVOICE, {}, '00000000-0000-7000-8000-0000000000a9'); // another ticket's
      const view = expectOk(await get.execute({ actor: agent, ticketId }));
      expect(view.viewer === 'AGENT' ? view.fieldAttachments : undefined).toEqual([
        { id: inField.id, filename: SECRET_NAME, expiredAt: null, contentType: 'application/pdf', size: 2048, scanStatus: 'CLEAN', customFieldId: INVOICE },
        { id: taken.id, filename: SECRET_NAME, expiredAt: null, contentType: 'application/pdf', size: 2048, scanStatus: 'CLEAN' },
        { id: gone.id, filename: null, expiredAt: clock.now(), contentType: 'application/pdf', size: 2048, scanStatus: 'CLEAN', customFieldId: INVOICE },
      ]);
    });

    it('carries no list of such files for a ticket that has none, and no files for a ticket without FILE values (the view of before)', async () => {
      const view = expectOk(await get.execute({ actor: agent, ticketId }));
      expect(Object.keys(view)).not.toContain('fieldAttachments');
      expect(view).toMatchObject({ customFields: [] });
    });
  });

  describe('the customer', () => {
    it('reads the files of the FILE fields they see, as the agents do, with the name they gave', async () => {
      const file = await inMessage(INVOICE);
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [file.id] });
      const view = expectOk(await get.execute({ actor: customer, ticketId }));
      expect(view).toMatchObject({ viewer: 'CONTACT', customFields: [{ key: 'invoice', value: [file.id], files: [{ id: file.id, filename: SECRET_NAME, size: 2048, contentType: 'application/pdf', expired: false }] }] });
    });

    it('never reads a field that is not visible to them, nor its files', async () => {
      const [visible, hidden] = [await inMessage(INVOICE), await inMessage(SECRET)];
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [visible.id] }, { fieldId: SECRET, key: 'internalPlans', files: [hidden.id] });
      const view = expectOk(await get.execute({ actor: customer, ticketId }));
      expect(JSON.stringify(view)).not.toContain(hidden.id);
      expect(view).toMatchObject({ customFields: [{ key: 'invoice' }] });
    });

    it('reads only the files they may download: never a derived one, nor one the scanner holds back, nor one of another ticket', async () => {
      const [fine, infected, scanning] = [await inMessage(INVOICE), await inMessage(INVOICE, { scanStatus: ScanStatus.INFECTED }), await inMessage(INVOICE, { scanStatus: ScanStatus.PENDING })];
      const derived = Attachment.fromSnapshot({ ...(await inMessage(INVOICE)).toSnapshot(), id: ids.next(), derived: true });
      await attachments.add(derived);
      const foreign = await inNoMessage(INVOICE, {}, '00000000-0000-7000-8000-0000000000a9');
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [fine.id, infected.id, scanning.id, derived.id, foreign.id] });
      const view = expectOk(await get.execute({ actor: customer, ticketId }));
      expect(view.viewer === 'CONTACT' ? view.customFields?.[0] : undefined).toMatchObject({ files: [{ id: fine.id }] });
      expect(view.viewer === 'CONTACT' ? view.customFields?.[0]?.files : undefined).toHaveLength(1);
    });

    describe('their files the antivirus holds back (ADR-0194 §3, §4)', () => {
      const held = (file: Attachment, state: 'CHECKING' | 'NOT_ACCEPTED') => ({ id: file.id, filename: SECRET_NAME, size: 2048, contentType: 'application/pdf', state });
      const read = async () => {
        const view = expectOk(await get.execute({ actor: customer, ticketId }));
        if (view.viewer !== 'CONTACT') throw new Error('the customer reads their own view');
        return view;
      };

      it('are told apart from the ones to download, in the message and in the field, with no word of what the antivirus said', async () => {
        const [fine, scanning, infected] = [await inMessage(INVOICE), await inMessage(INVOICE, { scanStatus: ScanStatus.PENDING }), await inMessage(INVOICE, { scanStatus: ScanStatus.INFECTED })];
        await carry(fine, scanning, infected);
        await withValues({ fieldId: INVOICE, key: 'invoice', files: [fine.id, scanning.id, infected.id] });
        const view = await read();
        const both = [held(scanning, 'CHECKING'), held(infected, 'NOT_ACCEPTED')];
        expect(view.messages[0]?.attachments.map((file) => file.id)).toEqual([fine.id]);
        expect(view.messages[0]?.heldAttachments).toEqual(both);
        expect(view.customFields?.[0]?.files?.map((file) => file.id)).toEqual([fine.id]);
        expect(view.customFields?.[0]?.heldFiles).toEqual(both);
        expect(JSON.stringify(view)).not.toMatch(/INFECTED|PENDING/);
      });

      it('join the others once the antivirus lets them through', async () => {
        const file = await inMessage(INVOICE, { scanStatus: ScanStatus.PENDING });
        await carry(file);
        await withValues({ fieldId: INVOICE, key: 'invoice', files: [file.id] });
        await attachments.settleScan(file.id, ScanStatus.CLEAN);
        const view = await read();
        expect(view.messages[0]?.attachments.map((one) => one.id)).toEqual([file.id]);
        expect(view.messages[0]).not.toHaveProperty('heldAttachments');
        expect(view.customFields?.[0]).not.toHaveProperty('heldFiles');
      });

      it('never include a file Tasuke made, one still being copied, one whose retention ran out, nor one of another ticket', async () => {
        const row = async (overrides: object): Promise<Attachment> => {
          const file = Attachment.fromSnapshot({ ...((await inMessage(INVOICE, { scanStatus: ScanStatus.INFECTED })).toSnapshot() as StoredAttachmentSnapshot), id: ids.next(), ...overrides });
          await attachments.add(file);
          return file;
        };
        const files = [await row({ derived: true }), await row({ state: AttachmentState.COPYING, copiedFrom: ids.next() }), await inNoMessage(INVOICE, { scanStatus: ScanStatus.PENDING }, '00000000-0000-7000-8000-0000000000a9')];
        const [expiring, expired] = [await inMessage(INVOICE, { scanStatus: ScanStatus.PENDING }), await inMessage(INVOICE, { scanStatus: ScanStatus.INFECTED })];
        for (const file of [expiring, expired]) expect(await attachments.claimForExpiry(file.id)).toBe(true);
        expect(await attachments.markExpired(expired.id, clock.now())).toBe(true);
        files.push(expiring, expired);
        await carry(...files);
        await withValues({ fieldId: INVOICE, key: 'invoice', files: files.map((file) => file.id) });
        const view = await read();
        expect(view.messages[0]).not.toHaveProperty('heldAttachments');
        expect(view.customFields?.[0]).not.toHaveProperty('heldFiles');
      });

      it('never include a file of a message of support: the customer is not told of what an agent sent', async () => {
        const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Here it is', signature: null, senderName: 'Ada', sendAt: clock.now(), attachmentIds: [ids.next()] }, contexts.create({ actor: agent })));
        const infected = (await inMessage(undefined, { scanStatus: ScanStatus.INFECTED })).toSnapshot() as StoredAttachmentSnapshot;
        await attachments.add(Attachment.fromSnapshot({ ...infected, id: reply.attachmentIds[0] as string, messageId: reply.id }));
        vi.spyOn(messages, 'findCustomerVisibleByTicket').mockResolvedValue([reply]);
        expect((await read()).messages).toMatchObject([{ author: 'SUPPORT', attachments: [] }]);
        expect((await read()).messages[0]).not.toHaveProperty('heldAttachments');
      });

      it('are not in the view of an agent, who reads what the antivirus said of each file', async () => {
        const file = await inMessage(INVOICE, { scanStatus: ScanStatus.PENDING });
        await carry(file);
        await withValues({ fieldId: INVOICE, key: 'invoice', files: [file.id] });
        const view = expectOk(await get.execute({ actor: agent, ticketId }));
        expect(JSON.stringify(view)).not.toMatch(/heldAttachments|heldFiles/);
        expect(view.messages[0]?.attachments).toMatchObject([{ id: file.id, scanStatus: 'PENDING' }]);
      });
    });

    it('reads an expired file as expired, with no name', async () => {
      const file = await inMessage(INVOICE);
      expect(await attachments.claimForExpiry(file.id)).toBe(true);
      expect(await attachments.markExpired(file.id, clock.now())).toBe(true);
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [file.id] });
      expect(expectOk(await get.execute({ actor: customer, ticketId }))).toMatchObject({ customFields: [{ files: [{ id: file.id, filename: null, expired: true }] }] });
    });

    it('is not shown the files that are in no message as such, nor a file taken out of a field: the value no longer names it', async () => {
      const [kept, removed] = [await inNoMessage(INVOICE), await inNoMessage()];
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [kept.id] });
      const view = expectOk(await get.execute({ actor: customer, ticketId }));
      expect(Object.keys(view)).not.toContain('fieldAttachments');
      expect(JSON.stringify(view)).not.toContain(removed.id);
      expect(view).toMatchObject({ customFields: [{ files: [{ id: kept.id }] }] });
    });

    it('labels the files of the first message with their field too (the first message is PUBLIC)', async () => {
      const file = await inMessage(INVOICE);
      await carry(file);
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [file.id] });
      const view = expectOk(await get.execute({ actor: customer, ticketId }));
      expect(view.viewer === 'CONTACT' ? view.messages[0]?.attachments : undefined).toEqual([expect.objectContaining({ id: file.id, customFieldId: INVOICE })]);
    });

    it('never names a field the customer does not see on a file of a message (the id of a field that is hidden or not visible to them), but the agent does', async () => {
      const [visible, hidden] = [await inMessage(INVOICE), await inMessage(SECRET)];
      await carry(visible, hidden);
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [visible.id] }, { fieldId: SECRET, key: 'internalPlans', files: [hidden.id] });
      const seen = expectOk(await get.execute({ actor: customer, ticketId }));
      const attachments = seen.viewer === 'CONTACT' ? seen.messages[0]?.attachments : undefined;
      expect(attachments?.find((a) => a.id === visible.id)).toMatchObject({ customFieldId: INVOICE });
      expect(attachments?.find((a) => a.id === hidden.id)).toBeDefined();
      expect(attachments?.find((a) => a.id === hidden.id)).not.toHaveProperty('customFieldId');
      expect(JSON.stringify(seen)).not.toContain(SECRET);
      const agentView = expectOk(await get.execute({ actor: agent, ticketId }));
      expect(agentView.viewer === 'AGENT' ? agentView.messages[0]?.attachments.find((a) => a.id === hidden.id) : undefined).toMatchObject({ customFieldId: SECRET });
    });

    it.each<[string, () => Promise<string>]>([
      ['in no field', async () => (await inMessage()).id],
      ['in another field', async () => (await inMessage(SECRET)).id],
    ])('lists no file the value names whose row is %s (the same rule as the download), for the customer and the agent', async (_, make) => {
      const [mine, stray] = [await inMessage(INVOICE), await make()];
      await withValues({ fieldId: INVOICE, key: 'invoice', files: [mine.id, stray] });
      for (const actor of [customer, agent]) {
        const view = expectOk(await get.execute({ actor, ticketId }));
        expect(view.customFields?.[0]?.files?.map((file) => file.id)).toEqual([mine.id]);
      }
    });
  });
});
