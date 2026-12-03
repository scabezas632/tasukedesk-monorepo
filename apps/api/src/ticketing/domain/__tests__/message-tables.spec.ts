import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import type { EmailDetailsInput, LinkMark, TableMark } from '../message.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const LOGO = '00000000-0000-7000-8000-0000000000f2';
const MESSAGE = '00000000-0000-7000-8000-0000000000b1';

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-03T12:00:00.000Z')), new FakeIdGenerator());
const system = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });
const email = (overrides: Partial<EmailDetailsInput> = {}): EmailDetailsInput => ({ messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], ...overrides });

const TABLE = 'Código   Nombre\n1001     Ana Pérez';
const OTHER = 'a   b\nc   d';
const body = `Hola, estos son los datos:\n\n${TABLE}\n\nGracias\n\n${OTHER}`;
const first: TableMark = { start: body.indexOf(TABLE), length: TABLE.length };
const second: TableMark = { start: body.indexOf(OTHER), length: OTHER.length };

const received = (tables: readonly TableMark[], text = body, attachmentIds: readonly string[] = [], overrides: Partial<EmailDetailsInput> = {}): Message =>
  expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: text, email: email({ ...overrides, tables }), attachmentIds }, system()));

describe('the table marks of a message (ADR-0137 §5)', () => {
  it('keeps the marks of an e-mail with the message, in body order, outside its e-mail details', () => {
    const snapshot = received([second, first]).toSnapshot();
    expect(snapshot.tables).toEqual([first, second]);
    expect(snapshot.email).not.toHaveProperty('tables');
    expect(snapshot.body.slice(first.start, first.start + first.length)).toBe(TABLE);
    expect(snapshot.body).toBe(body);
  });

  it('keeps them on every path an e-mail takes: the opening message, a message on a discarded ticket and an e-mail note', () => {
    expect(expectOk(Message.openingMessage({ id: MESSAGE, ticketId: TICKET, contactId: JANE, body, email: email({ tables: [first] }) }, system())).toSnapshot().tables).toEqual([first]);
    expect(expectOk(Message.receivedOnDiscarded({ ticketId: TICKET, contactId: JANE, body, email: email({ tables: [first] }) }, system())).toSnapshot().tables).toEqual([first]);
    expect(expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: JANE, body, email: email({ tables: [second] }) }, system())).toSnapshot().tables).toEqual([second]);
  });

  it('has no field for a message without marks, as every message was before them', () => {
    expect(received([]).toSnapshot()).not.toHaveProperty('tables');
    expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body }, system())).toSnapshot()).not.toHaveProperty('tables');
  });

  it.each<[string, TableMark]>([
    ['past the end of the body', { start: body.length - 3, length: 10 }],
    ['at a negative offset', { start: -1, length: 5 }],
    ['that is not a whole offset', { ...first, length: 2.5 }],
    ['of no length', { start: first.start, length: 0 }],
  ])('drops a mark %s, keeps the message and the other marks', (_, mark) => {
    const snapshot = received([mark, second]).toSnapshot();
    expect(snapshot.tables).toEqual([second]);
    expect(snapshot.body).toBe(body);
  });

  it('drops a mark that overlaps the one before it', () => {
    expect(received([first, { start: first.start + 4, length: 10 }, second]).toSnapshot().tables).toEqual([first, second]);
  });

  it('drops a mark that crosses the start of the quoted history or of the signature, and keeps those that end before them or lie inside them', () => {
    const quoteStart = first.start + 8;
    expect(received([first, second], body, [], { quoteStart }).toSnapshot().tables).toEqual([second]);
    expect(received([first, second], body, [], { signatureStart: second.start + 3 }).toSnapshot().tables).toEqual([first]);
    expect(received([first, second], body, [], { signatureStart: first.start + first.length + 2 }).toSnapshot().tables).toEqual([first, second]);
    expect(received([first, second], body, [], { quoteStart: first.start + first.length + 2 }).toSnapshot().tables).toEqual([first, second]);
  });

  it('drops the link marks inside a table, so the address of a link stays where the columns put it', () => {
    const href = 'https://acme.example.com/d1';
    const text = `Mira <${href}> la guía\n\nDoc        Estado\nContrato <${href}>   ok`;
    const outside: LinkMark = { start: 0, length: 4, hiddenStart: 4, hiddenLength: ` <${href}>`.length, href };
    const tableText = text.slice(text.indexOf('Doc'));
    const inside: LinkMark = { start: text.indexOf('Contrato'), length: 'Contrato'.length, hiddenStart: text.indexOf('Contrato') + 'Contrato'.length, hiddenLength: ` <${href}>`.length, href };
    const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: text, email: email({ links: [outside, inside], tables: [{ start: text.indexOf('Doc'), length: tableText.length }] }) }, system()));
    expect(message.toSnapshot().links).toEqual([outside]);
    expect(message.toSnapshot().tables).toHaveLength(1);
  });

  it('keeps them through a stored snapshot', () => {
    expect(Message.fromSnapshot(received([first, second]).toSnapshot()).toSnapshot().tables).toEqual([first, second]);
  });

  it('is not carried to the copy of a message on another ticket, whose body is not laid out for it', () => {
    const copy = expectOk(Message.copyOf(received([first, second]), { ticketId: OTHER_TICKET }, system()));
    expect(copy.toSnapshot()).not.toHaveProperty('tables');
  });

  describe('when stored text is cut (ADR-0072 §8)', () => {
    const marker = '[image: logo.png]';
    const text = `Hola\n${marker}\n\n${TABLE}\n\nGracias\n\n${OTHER}`;
    const logo = { start: text.indexOf(marker), length: marker.length, attachmentId: LOGO };

    it('moves the marks after an expired image marker, and keeps those before it', () => {
      const before = received([{ start: text.indexOf(TABLE), length: TABLE.length }, { start: text.indexOf(OTHER), length: OTHER.length }], text, [LOGO], { inlineImages: [logo] });
      expect(before.forgetFiles(new Set([LOGO]))).toBe('CHANGED');
      const { body: cut, tables } = before.toSnapshot();
      expect(cut).toBe(`Hola\n\n${TABLE}\n\nGracias\n\n${OTHER}`);
      expect(tables?.map((mark) => cut.slice(mark.start, mark.start + mark.length))).toEqual([TABLE, OTHER]);
    });

    it('keeps the marks that precede the cut where they are', () => {
      const early = `${TABLE}\n\nVer ${marker}`;
      const message = received([{ start: 0, length: TABLE.length }], early, [LOGO], { inlineImages: [{ start: early.indexOf(marker), length: marker.length, attachmentId: LOGO }] });
      message.forgetFiles(new Set([LOGO]));
      expect(message.toSnapshot().tables).toEqual([{ start: 0, length: TABLE.length }]);
    });

    it('drops a mark the cut reaches, because the table would no longer line up', () => {
      const cell = `a   ${marker}\nc   d`;
      const inside = `Hola\n\n${cell}\n\nFin`;
      const message = received([{ start: inside.indexOf(cell), length: cell.length }], inside, [LOGO], { inlineImages: [{ start: inside.indexOf(marker), length: marker.length, attachmentId: LOGO }] });
      expect(message.toSnapshot().tables).toHaveLength(1);
      message.forgetFiles(new Set([LOGO]));
      expect(message.toSnapshot()).not.toHaveProperty('tables');
    });
  });
});
