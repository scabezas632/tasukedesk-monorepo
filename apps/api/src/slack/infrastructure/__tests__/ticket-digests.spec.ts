import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { freezeTicket } from '../../../../test/support/frozen-data.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import { inTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Contact } from '../../../contacts/domain/contact.js';
import { Escalation } from '../../../escalations/domain/escalation.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { Attachment, AttachmentState, ScanStatus } from '../../../ticketing/domain/attachment.js';
import { AttachmentType } from '../../../ticketing/domain/attachment-type.js';
import { Message } from '../../../ticketing/domain/message.js';
import { Ticket } from '../../../ticketing/domain/ticket.js';
import type { CustomFieldCatalogField } from '../../../ticketing/domain/ticket-custom-fields.js';
import { StoreTicketDigests } from '../ticket-digests.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000d1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000d2';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const MESSAGE = '00000000-0000-7000-8000-0000000000e1';
const FILE_1 = '00000000-0000-7000-8000-0000000000f1';
const FILE_2 = '00000000-0000-7000-8000-0000000000f2';
const SNAPSHOT_EMAIL = 'jane.canary@acme.example.com';
const CURRENT_EMAIL = 'jane@new-acme.example.com';

const run = <T>(work: () => Promise<T>): Promise<T> => inTenant(TEST_TENANT_ID, work);

/**
 * ADR-0070 §6: the digests a Slack thread is written from replace the exact e-mail of the ticket's contact (as the ticket keeps it and as the contact has it
 * now) in every text a person wrote, before the text reaches the Slack context, whatever the integration content setting says. Nothing else is touched.
 */
describe('StoreTicketDigests: the safety net for the customer e-mail (ADR-0070 §6)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let escalations: InMemoryEscalationRepository;
  let contacts: InMemoryContactRepository;
  let attachments: InMemoryAttachmentRepository;
  let digests: StoreTicketDigests;
  let ticketId: string;
  let ctx: DomainContext;

  const agents = { displayNameOf: (): Promise<Option<string>> => Promise.resolve(Some('Ana')) };
  let catalog: CustomFieldCatalogField[] = [];
  const catalogReads: string[] = [];
  const customFields = {
    catalogOf: (productId: string): Promise<readonly CustomFieldCatalogField[]> => {
      catalogReads.push(productId);
      return Promise.resolve(catalog);
    },
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    escalations = new InMemoryEscalationRepository();
    contacts = new InMemoryContactRepository();
    attachments = new InMemoryAttachmentRepository();
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] },
    });
    digests = new StoreTicketDigests(
      { tickets, messages, products: new InMemoryProductRepository(), companies: new InMemoryCompanyRepository(), agents, escalations, contacts, attachments, customFields },
      'es',
    );
    const snapshot = aTriageTicket({ subject: `Escribe a ${SNAPSHOT_EMAIL}`, contactId: CONTACT });
    ticketId = snapshot.id;
    await run(async () => {
      await tickets.save(Ticket.fromSnapshot(snapshot));
      await contacts.save(Contact.fromSnapshot({ id: CONTACT, version: 0, email: CURRENT_EMAIL, displayName: 'Jane Doe', companyId: null, identities: [], bouncedAddress: null, bounceClearedAt: null, lastActivityAt: null }));
    });
  });

  const aMessage = (body: string, attachmentIds: readonly string[] = []): Promise<unknown> =>
    run(() =>
      messages.save(
        Message.fromSnapshot({ id: MESSAGE, version: 0, ticketId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body, createdAt: new Date('2026-10-20T10:00:00Z'), reply: null, attachmentIds }),
      ),
    );

  it('replaces the e-mail the ticket keeps and the one the contact has now, in any letter case, in a mirrored message', async () => {
    await aMessage(`Saludos,\nJane\n${SNAPSHOT_EMAIL.toUpperCase()} · ${CURRENT_EMAIL} · soporte@acme.example.com`);

    const digest = await run(() => digests.messageOf(MESSAGE));

    expect(digest?.body).toBe('Saludos,\nJane\n[correo del cliente] · [correo del cliente] · soporte@acme.example.com');
  });

  describe('a customer e-mail with a detected signature (ADR-0073 §2)', () => {
    const anEmail = (body: string, signatureStart: number | null): Promise<unknown> =>
      run(() =>
        messages.save(
          Message.fromSnapshot({
            id: MESSAGE,
            version: 0,
            ticketId,
            visibility: 'PUBLIC',
            author: { type: 'CONTACT', id: CONTACT },
            body,
            createdAt: new Date('2026-10-20T10:00:00Z'),
            reply: null,
            attachmentIds: [],
            email: { messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart, inlineImages: [] },
          }),
        ),
      );
    const signed = `No puedo entrar, escríbanme a ${SNAPSHOT_EMAIL}\n\n-- \nJane Doe\nGerente · +56 9 1234 5678\n${CURRENT_EMAIL}`;

    it('mirrors only what the customer wrote: the signature is left out, and the e-mail is still replaced in the rest', async () => {
      await anEmail(signed, signed.indexOf('-- '));

      expect((await run(() => digests.messageOf(MESSAGE)))?.body).toBe('No puedo entrar, escríbanme a [correo del cliente]');
    });

    it('mirrors an e-mail without a detected signature as it is', async () => {
      await anEmail(signed, null);

      expect((await run(() => digests.messageOf(MESSAGE)))?.body).toBe(
        'No puedo entrar, escríbanme a [correo del cliente]\n\n-- \nJane Doe\nGerente · +56 9 1234 5678\n[correo del cliente]',
      );
    });
  });

  // ADR-0087 §9: Slack never interprets the panel's markdown; it gets the text derived from the plain form, which the thread composer escapes.
  describe('a message written in the panel (ADR-0087 §9)', () => {
    const aMarkdownMessage = (body: string): Promise<unknown> =>
      run(() =>
        messages.save(
          Message.fromSnapshot({ id: MESSAGE, version: 0, ticketId, visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body, bodyFormat: 'MARKDOWN', createdAt: new Date('2026-10-20T10:00:00Z'), reply: null, attachmentIds: [FILE_1, FILE_2] }),
        ),
      );
    const MARKDOWN = `## Factura\n\nRevisá la **factura** de [marzo](https://portal.example/f) con ${SNAPSHOT_EMAIL}\n\n![el recibo](attachment:${FILE_1}) y [contrato.pdf](attachment:${FILE_2})`;

    it('mirrors its plain text: no marks, links as text and address, images by their label and files by their name, with the e-mail still replaced', async () => {
      await aMarkdownMessage(MARKDOWN);

      expect((await run(() => digests.messageOf(MESSAGE)))?.body).toBe(
        'Factura\n\nRevisá la factura de marzo <https://portal.example/f> con [correo del cliente]\n\n[imagen: el recibo] y contrato.pdf',
      );
    });

    it('labels an image in the installation language', async () => {
      const english = new StoreTicketDigests({ tickets, messages, products: new InMemoryProductRepository(), companies: new InMemoryCompanyRepository(), agents, escalations, contacts, attachments, customFields }, 'en');
      await aMarkdownMessage(`![the receipt](attachment:${FILE_1})`);

      expect((await run(() => english.messageOf(MESSAGE)))?.body).toBe('[image: the receipt]');
    });

    it('mirrors a plain message as it is, marks included', async () => {
      await aMessage('Mi **factura** no llegó');

      expect((await run(() => digests.messageOf(MESSAGE)))?.body).toBe('Mi **factura** no llegó');
    });
  });

  // ADR-0138: the description a new thread starts with is the ticket's first public message, never an earlier internal note nor a later message.
  it('names the first public message of the ticket as its opening message, and none for a ticket without messages', async () => {
    const at = (minute: number): Date => new Date(`2026-10-20T10:0${minute}:00Z`);
    const save = (id: string, visibility: 'PUBLIC' | 'INTERNAL', minute: number): Promise<unknown> =>
      run(() => messages.save(Message.fromSnapshot({ id, version: 0, ticketId, visibility, author: { type: 'CONTACT', id: CONTACT }, body: id, createdAt: at(minute), reply: null, attachmentIds: [] })));
    expect(await run(() => digests.openingMessageIdOf(ticketId))).toBeUndefined();
    await save('00000000-0000-7000-8000-0000000000e3', 'PUBLIC', 5);
    await save('00000000-0000-7000-8000-0000000000e2', 'INTERNAL', 1);
    await save(MESSAGE, 'PUBLIC', 2);

    expect(await run(() => digests.openingMessageIdOf(ticketId))).toBe(MESSAGE);
    expect(await run(() => digests.openingMessageIdOf('00000000-0000-7000-8000-0000000000c8'))).toBeUndefined();
  });

  // ADR-0126 §3: the note an integration (Linear) left is support's, without a person's name: never the customer's, whatever id its connection has.
  it.each([
    ['its own connection id', '00000000-0000-7000-8000-00000000c0c1'],
    ['an id that happens to be the ticket\'s contact', CONTACT],
  ])('mirrors the note of an integration as support\'s, without a name, with %s', async (_, connectionId) => {
    await run(() =>
      messages.save(
        Message.fromSnapshot({ id: MESSAGE, version: 0, ticketId, visibility: 'INTERNAL', author: { type: 'INTEGRATION', id: connectionId }, body: 'Linear note', createdAt: new Date('2026-10-20T10:00:00Z'), reply: null, attachmentIds: [] }),
      ),
    );

    expect(await run(() => digests.messageOf(MESSAGE))).toMatchObject({ author: 'AGENT', authorName: null, visibility: 'INTERNAL', body: 'Linear note' });
  });

  it('replaces it in the contact name, which a sender may set to the address itself (golden rule 7)', async () => {
    const named = aTriageTicket({ contactId: CONTACT, contact: { companyId: null, displayName: SNAPSHOT_EMAIL.toUpperCase(), email: SNAPSHOT_EMAIL } });
    await run(() => tickets.save(Ticket.fromSnapshot(named)));
    await run(() =>
      messages.save(
        Message.fromSnapshot({ id: MESSAGE, version: 0, ticketId: named.id, visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body: 'Hola', createdAt: new Date('2026-10-20T10:00:00Z'), reply: null, attachmentIds: [] }),
      ),
    );

    expect((await run(() => digests.ticketOf(named.id)))?.contactName).toBe('[correo del cliente]');
    expect((await run(() => digests.messageOf(MESSAGE)))?.authorName).toBe('[correo del cliente]');
  });

  // ADR-0140 §4: a direct message never carries message text, so it must know when the subject is the opening message's excerpt.
  it('says when the subject it gives is the excerpt of the opening message, for a ticket without a subject', async () => {
    const untitled = aTriageTicket({ subject: null, excerpt: 'My invoice is wrong', contactId: CONTACT });
    await run(() => tickets.save(Ticket.fromSnapshot(untitled)));
    expect(await run(() => digests.ticketOf(untitled.id))).toMatchObject({ subject: 'My invoice is wrong', excerptAsSubject: true });
    expect((await run(() => digests.ticketOf(ticketId)))?.excerptAsSubject).toBe(false);
  });

  it('replaces it in the subject the parent shows', async () => {
    expect((await run(() => digests.ticketOf(ticketId)))?.subject).toBe('Escribe a [correo del cliente]');
  });

  it('replaces it in an escalation note, with the contacts of the tickets of the escalation', async () => {
    await run(async () => {
      const escalation = Escalation.open(
        { productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target: { id: SPECIALISTS, productId: PRODUCT, level: 2 }, reason: 'Needs a look', summary: 'Login fails' },
        ctx,
      ).unwrap();
      const noteId = escalation.addNote(`Le escribí a ${SNAPSHOT_EMAIL}`, ctx).unwrap();
      await escalations.save(escalation);
      expect((await digests.escalationNoteOf(escalation.id, noteId))?.body).toBe('Le escribí a [correo del cliente]');
    });
  });

  describe('the text of an escalation step (ADR-0070 §2)', () => {
    const anEscalation = (): Escalation =>
      Escalation.open(
        { productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target: { id: SPECIALISTS, productId: PRODUCT, level: 2 }, reason: `Pide ${SNAPSHOT_EMAIL}`, summary: 'Login fails' },
        ctx,
      ).unwrap();

    it('reads the reason and the summary of the opening, with the e-mail replaced', async () => {
      await run(async () => {
        const escalation = anEscalation();
        await escalations.save(escalation);
        expect(await digests.escalationStepOf(escalation.id, 'OPENED')).toEqual({ ticketIds: [ticketId], text: { kind: 'REASON_AND_SUMMARY', reason: 'Pide [correo del cliente]', summary: 'Login fails' } });
      });
    });

    it('reads the closing text of a resolution or a return, only for the way it closed', async () => {
      await run(async () => {
        const resolved = anEscalation();
        resolved.take(ctx).unwrap();
        resolved.resolve('Fixed in 4.2', ctx).unwrap();
        await escalations.save(resolved);
        expect(await digests.escalationStepOf(resolved.id, 'RESOLVED')).toEqual({ ticketIds: [ticketId], text: { kind: 'TEXT', text: 'Fixed in 4.2' } });
        expect(await digests.escalationStepOf(resolved.id, 'RETURNED')).toBeUndefined();
      });
    });

    it('reads the exact question and answer of a request, and the reason of the exact redirection', async () => {
      await run(async () => {
        const escalation = anEscalation();
        escalation.take(ctx).unwrap();
        const first = escalation.requestInformation(`Which build? ${CURRENT_EMAIL}`, ctx).unwrap();
        escalation.provideInformation('4.1', ctx).unwrap();
        const second = escalation.requestInformation('Which browser?', ctx).unwrap();
        await escalations.save(escalation);

        expect(await digests.escalationStepOf(escalation.id, 'INFORMATION_REQUESTED', { requestId: first })).toEqual({ ticketIds: [ticketId], text: { kind: 'TEXT', text: 'Which build? [correo del cliente]' } });
        expect(await digests.escalationStepOf(escalation.id, 'INFORMATION_PROVIDED', { requestId: first })).toEqual({ ticketIds: [ticketId], text: { kind: 'TEXT', text: '4.1' } });
        expect(await digests.escalationStepOf(escalation.id, 'INFORMATION_REQUESTED', { requestId: second })).toMatchObject({ text: { kind: 'TEXT', text: 'Which browser?' } });
        expect(await digests.escalationStepOf(escalation.id, 'INFORMATION_PROVIDED', { requestId: second })).toBeUndefined(); // not answered yet
      });
    });

    it('reads the reason of the redirection its leg names, never another one', async () => {
      await run(async () => {
        const escalation = anEscalation();
        escalation.redirect({ id: '00000000-0000-7000-8000-0000000000d3', productId: PRODUCT, level: 2 }, 'Belongs to billing', ctx).unwrap();
        await escalations.save(escalation);

        expect(await digests.escalationStepOf(escalation.id, 'REDIRECTED', { leg: 1 })).toMatchObject({ text: { kind: 'TEXT', text: 'Belongs to billing' } });
        expect(await digests.escalationStepOf(escalation.id, 'REDIRECTED', { leg: 2 })).toBeUndefined();
      });
    });

    it('has no text for a step without one, nor without the request or the leg it needs, nor for an escalation it does not have', async () => {
      await run(async () => {
        const escalation = anEscalation();
        await escalations.save(escalation);
        for (const step of ['TAKEN', 'RELEASED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RESOLVED'] as const) expect(await digests.escalationStepOf(escalation.id, step)).toBeUndefined();
        expect(await digests.escalationStepOf('00000000-0000-7000-8000-0000000000ee', 'OPENED')).toBeUndefined();
      });
    });
  });

  // ADR-0070 §2: the names of the files of a message (never a file or a download address), in the message's order, with the e-mail replaced.
  it('names the files of a message in its order, with the e-mail replaced in a name', async () => {
    await aMessage('Adjunto', [FILE_2, FILE_1]);
    await run(async () => {
      for (const [id, filename] of [[FILE_1, `${SNAPSHOT_EMAIL}.pdf`], [FILE_2, 'captura.png']] as const) {
        await attachments.add(
          Attachment.fromSnapshot({ id, ticketId, uploadedBy: CONTACT, uploadedAt: new Date('2026-10-20T09:00:00Z'), type: AttachmentType.PDF, size: 10, sha256: 'x'.repeat(64), scanStatus: ScanStatus.CLEAN, filename, state: AttachmentState.LINKED, messageId: MESSAGE, expiredAt: null }),
        );
      }
    });

    expect(await run(() => digests.attachmentNamesOf(MESSAGE))).toEqual(['captura.png', '[correo del cliente].pdf']);
    expect(await run(() => digests.attachmentNamesOf('00000000-0000-7000-8000-0000000000e9'))).toEqual([]);
  });

  // ADR-0118 §12, Q11: the values a thread's parent may show, read through the ticketing and products contexts, with the e-mail replaced like any text.
  describe('the shared custom field values of a ticket (ADR-0118 §12)', () => {
    const STATUS = '00000000-0000-7000-8000-0000000000f9';
    const field = (fieldId: string, key: string, type: CustomFieldCatalogField['type'], override: Partial<CustomFieldCatalogField> = {}): CustomFieldCatalogField => ({
      fieldId,
      key,
      type,
      fill: 'MANUAL',
      archived: false,
      label: `Label ${key}`,
      sharedWithIntegrations: true,
      ...override,
    });
    let productTicket: string;

    beforeEach(async () => {
      catalogReads.length = 0;
      catalog = [field('f1', 'site', 'SELECT', { source: 'HOST' }), field('f2', 'notes', 'TEXT'), field('f3', 'urgent', 'CHECKBOX'), field('f4', 'private', 'TEXT', { sharedWithIntegrations: false }), field('f5', 'page', 'TEXT', { fill: 'CONTEXT', trust: 'PAGE' })];
      const snapshot = aTriageTicket({
        productId: PRODUCT,
        ownerTeamId: HELP_DESK,
        number: 'AAA-9',
        state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 1 },
        contactId: CONTACT,
        customFields: [
          { fieldId: 'f1', key: 'site', type: 'SELECT', fill: 'MANUAL', value: 's-1', label: `Obra de ${SNAPSHOT_EMAIL}` },
          { fieldId: 'f2', key: 'notes', type: 'TEXT', fill: 'MANUAL', value: `Llamar a ${CURRENT_EMAIL}` },
          { fieldId: 'f3', key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', value: false },
          { fieldId: 'f4', key: 'private', type: 'TEXT', fill: 'MANUAL', value: 'CANARY-PRIVATE' },
          { fieldId: 'f5', key: 'page', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: 'CANARY-PAGE' },
        ],
      });
      productTicket = snapshot.id;
      await run(() => tickets.save(Ticket.fromSnapshot(snapshot)));
    });

    it('gives the label and text of each shared value in the installation language, a TEXT marked as written by a person, with the e-mail replaced', async () => {
      expect(await run(() => digests.sharedFieldsOf(productTicket))).toEqual([
        { label: 'Label site', text: 'Obra de [correo del cliente]', writtenByPerson: false },
        { label: 'Label notes', text: 'Llamar a [correo del cliente]', writtenByPerson: true },
        { label: 'Label urgent', text: 'No', writtenByPerson: false },
      ]);
    });

    // ADR-0143 §10: a FILE field shows how many files it holds; its names (e-mail replaced) travel with the digest, and the thread decides whether to show them.
    describe('a FILE field (ADR-0143 §10)', () => {
      const FIELD_FILE = '00000000-0000-7000-8000-0000000000aa';
      const OTHER_FIELD = '00000000-0000-7000-8000-0000000000ab';
      const FILE_3 = '00000000-0000-7000-8000-0000000000f3';
      const FILE_4 = '00000000-0000-7000-8000-0000000000f4';
      const aFile = (id: string, forTicket: string, filename: string | null, customFieldId: string | undefined): Attachment => {
        const facts = { id, ticketId: forTicket, uploadedBy: CONTACT, uploadedAt: new Date('2026-10-20T09:00:00Z'), type: AttachmentType.PDF, size: 10, scanStatus: ScanStatus.CLEAN, messageId: null, ...(customFieldId === undefined ? {} : { customFieldId }) };
        return Attachment.fromSnapshot(
          filename === null
            ? { ...facts, state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: new Date('2026-10-21T09:00:00Z') }
            : { ...facts, state: AttachmentState.LINKED, filename, sha256: 'x'.repeat(64), expiredAt: null },
        );
      };
      const withFiles = async (ids: readonly string[], rows: (ticketId: string) => readonly Attachment[]): Promise<string> => {
        catalog = [...catalog, field(FIELD_FILE, 'drawings', 'FILE', { maxFiles: 5 })];
        const snapshot = aTriageTicket({
          productId: PRODUCT,
          ownerTeamId: HELP_DESK,
          number: 'AAA-10',
          state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 1 },
          contactId: CONTACT,
          customFields: [
            { fieldId: 'f1', key: 'site', type: 'SELECT', fill: 'MANUAL', value: 's-1', label: 'Obra' },
            { fieldId: FIELD_FILE, key: 'drawings', type: 'FILE', fill: 'MANUAL', value: [...ids] },
          ],
        });
        await run(async () => {
          await tickets.save(Ticket.fromSnapshot(snapshot));
          for (const row of rows(snapshot.id)) await attachments.add(row);
        });
        return snapshot.id;
      };

      it('gives the count and the names of its files in the order of the value, with the e-mail replaced, and no id', async () => {
        const id = await withFiles([FILE_2, FILE_1], (t) => [aFile(FILE_1, t, `${SNAPSHOT_EMAIL}.pdf`, FIELD_FILE), aFile(FILE_2, t, 'plano.png', FIELD_FILE)]);

        const shared = await run(() => digests.sharedFieldsOf(id));

        expect(shared).toEqual([
          { label: 'Label site', text: 'Obra', writtenByPerson: false },
          { label: 'Label drawings', text: '2 adjuntos', writtenByPerson: false, fileNames: ['plano.png', '[correo del cliente].pdf'] },
        ]);
        expect(JSON.stringify(shared)).not.toContain('00000000');
      });

      it('names only the files whose row is in that field of that ticket, none of an expired one, and still counts what the value holds', async () => {
        const id = await withFiles([FILE_1, FILE_2, FILE_3, FILE_4], (t) => [
          aFile(FILE_1, t, 'uno.pdf', FIELD_FILE),
          aFile(FILE_2, t, 'otro-campo.pdf', OTHER_FIELD),
          aFile(FILE_3, t, null, FIELD_FILE),
          aFile(FILE_4, '00000000-0000-7000-8000-0000000000fe', 'ajeno.pdf', FIELD_FILE),
        ]);

        const [, files] = await run(() => digests.sharedFieldsOf(id));

        expect(files).toMatchObject({ text: '4 adjuntos', fileNames: ['uno.pdf'] });
        expect(JSON.stringify(files)).not.toMatch(/otro-campo|ajeno/);
      });

      it('gives no names when the field holds no file, and none of the other shared types carries them', async () => {
        const id = await withFiles([], () => []);

        expect(await run(() => digests.sharedFieldsOf(id))).toEqual([{ label: 'Label site', text: 'Obra', writtenByPerson: false }]);
      });

      it('flattens a name with line breaks, separators and bidi controls to one line', async () => {
        const id = await withFiles([FILE_1], (t) => [aFile(FILE_1, t, 'a\r\nb\u2028c\u202Ed.pdf', FIELD_FILE)]);

        const [, files] = await run(() => digests.sharedFieldsOf(id));

        expect(files).toMatchObject({ fileNames: ['a b c d.pdf'] });
      });

      it('degrades to the count alone, with no names, when the lookup of the attachment rows fails', async () => {
        const id = await withFiles([FILE_1], (t) => [aFile(FILE_1, t, 'plano.png', FIELD_FILE)]);
        const failing = Object.assign(Object.create(attachments) as typeof attachments, { findByIds: () => Promise.reject(new Error('store down')) });
        const degraded = new StoreTicketDigests({ tickets, messages, products: new InMemoryProductRepository(), companies: new InMemoryCompanyRepository(), agents, escalations, contacts, attachments: failing, customFields }, 'es');

        expect(await run(() => degraded.sharedFieldsOf(id))).toEqual([
          { label: 'Label site', text: 'Obra', writtenByPerson: false },
          { label: 'Label drawings', text: '1 adjunto', writtenByPerson: false },
        ]);
      });
    });

    it('never puts a value in the digest every other Slack surface reads (App Home, the inbound actions)', async () => {
      const digest = await run(() => digests.ticketOf(productTicket));
      expect(JSON.stringify(digest)).not.toMatch(/Obra|Llamar|CANARY|Label/);
      expect(catalogReads).toEqual([]);
    });

    it('gives none for a ticket in triage, nor for one it does not have', async () => {
      expect(await run(() => digests.sharedFieldsOf(ticketId))).toEqual([]);
      expect(await run(() => digests.sharedFieldsOf('00000000-0000-7000-8000-0000000000ff'))).toEqual([]);
    });
  });

  it('writes the mark in the installation language', async () => {
    const english = new StoreTicketDigests({ tickets, messages, products: new InMemoryProductRepository(), companies: new InMemoryCompanyRepository(), agents, escalations, contacts, attachments, customFields }, 'en');
    await aMessage(`Mail me at ${SNAPSHOT_EMAIL}`);

    expect((await run(() => english.messageOf(MESSAGE)))?.body).toBe("Mail me at [customer's e-mail]");
  });

  // ADR-0191 §5: nothing new of a ticket whose data are frozen goes to Slack, whoever the thread, the message or the Home is for.
  describe('a ticket whose data are frozen', () => {
    const KEY = '00000000-0000-7000-8000-0000000000fa';

    it('has neither its facts, its fields, its messages nor the names of its files', async () => {
      catalog = [{ fieldId: KEY, key: 'site', type: 'TEXT', fill: 'MANUAL', archived: false, label: 'Obra', sharedWithIntegrations: true }];
      await run(async () => {
        const stored = (await tickets.findById(ticketId)).unwrap().toSnapshot();
        await tickets.save(Ticket.fromSnapshot({ ...stored, productId: PRODUCT, customFields: [{ fieldId: KEY, key: 'site', type: 'TEXT', fill: 'MANUAL', value: 'Casa de Jane' }] }));
        await attachments.add(
          Attachment.fromSnapshot({ id: FILE_1, ticketId, uploadedBy: CONTACT, uploadedAt: new Date('2026-10-20T09:00:00Z'), type: AttachmentType.PDF, size: 10, sha256: 'x'.repeat(64), scanStatus: ScanStatus.CLEAN, filename: 'jane.pdf', state: AttachmentState.LINKED, messageId: MESSAGE, expiredAt: null }),
        );
      });
      await aMessage('Hola', [FILE_1]);
      const read = () =>
        run(async () => ({
          ticket: (await digests.ticketOf(ticketId))?.contactName,
          fields: (await digests.sharedFieldsOf(ticketId)).map(({ text }) => text),
          message: (await digests.messageOf(MESSAGE))?.body,
          files: await digests.attachmentNamesOf(MESSAGE),
        }));
      expect(await read()).toMatchObject({ fields: ['Casa de Jane'], message: 'Hola', files: ['jane.pdf'] });

      await run(() => freezeTicket(tickets, ticketId));

      expect(await read()).toEqual({ ticket: undefined, fields: [], message: undefined, files: [] });
    });

    it('has no text of an escalation opened from it, in the thread of any ticket linked to it', async () => {
      await run(async () => {
        const escalation = Escalation.open(
          { productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target: { id: SPECIALISTS, productId: PRODUCT, level: 2 }, reason: 'Jane cannot log in', summary: 'Login fails' },
          ctx,
        ).unwrap();
        const noteId = escalation.addNote('Jane called', ctx).unwrap();
        await escalations.save(escalation);
        expect(await digests.escalationNoteOf(escalation.id, noteId)).toBeDefined();
        expect(await digests.escalationStepOf(escalation.id, 'OPENED')).toBeDefined();

        await freezeTicket(tickets, ticketId);

        expect(await digests.escalationNoteOf(escalation.id, noteId)).toBeUndefined();
        expect(await digests.escalationStepOf(escalation.id, 'OPENED')).toBeUndefined();
      });
    });
  });
});
