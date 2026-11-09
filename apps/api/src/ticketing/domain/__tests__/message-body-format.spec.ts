import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { MAX_MARKDOWN_BODY } from '../../../shared/kernel/message-body.js';
import { MAX_MESSAGE_BODY, Message } from '../message.js';
import type { StoredMessageSnapshot } from '../message.js';
import { InvalidMessageDataError, InvalidMessageMarkdownError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const OTHER_FILE = '00000000-0000-7000-8000-0000000000f2';

const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [] }, correlationId: 'corr-1' });

const note = (body: string, attachmentIds: readonly string[] = []) => Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body, attachmentIds, bodyFormat: 'MARKDOWN' }, ctx());
const reply = (body: string, attachmentIds: readonly string[] = []) =>
  Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body, attachmentIds, signature: null, senderName: 'Ana · Producto', sendAt: new Date('2026-06-01T12:00:30.000Z'), bodyFormat: 'MARKDOWN' }, ctx());

describe('the format of a message body (ADR-0087 §1, §3)', () => {
  it('is PLAIN for what a customer writes, by any channel', () => {
    expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: '**hola**' }, ctx())).bodyFormat).toBe('PLAIN');
    expect(expectOk(Message.openingMessage({ id: '00000000-0000-7000-8000-0000000000d1', ticketId: TICKET, contactId: CONTACT, body: '<b>' }, ctx())).bodyFormat).toBe('PLAIN');
  });

  it('is PLAIN for an imported comment, whatever it looks like', () => {
    const imported = Message.import({ ticketId: TICKET, visibility: 'PUBLIC', author: { type: 'IMPORTED', displayName: 'Ana' }, body: '# no es título <b>', createdAt: new Date('2026-05-01T00:00:00.000Z') }, ctx());
    expect(expectOk(imported).bodyFormat).toBe('PLAIN');
  });

  it('is what the writer says for an internal note and a reply, kept with the message', () => {
    expect(expectOk(note('**importante**')).toSnapshot()).toMatchObject({ bodyFormat: 'MARKDOWN', body: '**importante**' });
    expect(expectOk(reply('Hola, *gracias*')).toSnapshot()).toMatchObject({ bodyFormat: 'MARKDOWN', body: 'Hola, *gracias*' });
    expect(expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: '<de Slack>', bodyFormat: 'PLAIN' }, ctx())).bodyFormat).toBe('PLAIN');
  });

  it('reads a message stored before the format as PLAIN, untouched', () => {
    const before: StoredMessageSnapshot = { ...expectOk(note('x')).toSnapshot() };
    delete before.bodyFormat;
    const restored = Message.fromSnapshot(before);
    expect(restored.bodyFormat).toBe('PLAIN');
    expect(restored.toSnapshot().body).toBe('x');
  });

  describe('a MARKDOWN body', () => {
    it.each([
      ['<b>negrita</b>', 'HTML_NOT_ALLOWED'],
      ['hola&nbsp;mundo', 'HTML_ENTITY_NOT_ALLOWED'],
      ['#### cuatro', 'HEADING_TOO_DEEP'],
      ['[x](http://inseguro.cl)', 'LINK_SCHEME_NOT_ALLOWED'],
      ['![x](https://remoto.cl/a.png)', 'IMAGE_SOURCE_NOT_ALLOWED'],
    ])('outside the subset (%j) is refused with the rule it breaks, never the text', (body, reason) => {
      const error = expectErr(note(body), InvalidMessageMarkdownError);
      expect(error).toMatchObject({ code: 'INVALID_MESSAGE_MARKDOWN', reason, problemField: { field: 'body', reason } });
      expect(error.message).not.toContain(body);
    });

    it('refuses an inline image without alternative text (ADR-0087 §8)', () => {
      expect(expectErr(note(`![](attachment:${FILE})`, [FILE]), InvalidMessageMarkdownError).reason).toBe('IMAGE_ALT_REQUIRED');
      expect(expectErr(note(`![  ](attachment:${FILE})`, [FILE]), InvalidMessageMarkdownError).reason).toBe('IMAGE_ALT_REQUIRED');
    });

    it('may reference only files the message itself carries', () => {
      expectOk(note(`mira ![captura](attachment:${FILE})`, [FILE]));
      expect(expectErr(note(`mira ![captura](attachment:${OTHER_FILE})`, [FILE]), InvalidMessageMarkdownError).reason).toBe('ATTACHMENT_NOT_LISTED');
      expect(expectErr(reply(`[factura.pdf](attachment:${OTHER_FILE})`), InvalidMessageMarkdownError).reason).toBe('ATTACHMENT_NOT_LISTED');
    });

    it('may carry a file it does not reference, which leaves as a plain attachment', () => {
      expect(expectOk(note('sin referencias', [FILE])).attachmentIds).toEqual([FILE]);
    });

    it('lists the files it shows inline and the ones it names inline', () => {
      const message = expectOk(note(`![a](attachment:${FILE}) [b.pdf](attachment:${OTHER_FILE})`, [FILE, OTHER_FILE]));
      expect(message.inlineReferences()).toEqual({ images: [FILE], files: [OTHER_FILE] });
    });

    it('is measured on the stored markdown, with room for its marks', () => {
      expect(MAX_MARKDOWN_BODY).toBeGreaterThan(MAX_MESSAGE_BODY);
      expectOk(note('a'.repeat(MAX_MARKDOWN_BODY)));
      expect(expectErr(note('a'.repeat(MAX_MARKDOWN_BODY + 1)), InvalidMessageDataError).field).toBe('body');
    });

    it('is not blank unless files go with it, like a plain one', () => {
      expect(expectErr(note('  '), InvalidMessageDataError).field).toBe('body');
      expectOk(note('', [FILE]));
    });
  });

  it('keeps the limit of a PLAIN body', () => {
    expect(expectErr(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'a'.repeat(MAX_MESSAGE_BODY + 1) }, ctx()), InvalidMessageDataError).field).toBe('body');
  });

  describe('the plain text of a message (ADR-0087 §7, §8, §9)', () => {
    it('is the body itself for a PLAIN message', () => {
      expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: '**tal cual**' }, ctx())).plainText()).toBe('**tal cual**');
    });

    it('is derived from a MARKDOWN body', () => {
      expect(expectOk(note(`## Paso\n\n**uno** [guía](https://ejemplo.cl) ![logo](attachment:${FILE})`, [FILE])).plainText()).toBe('Paso\n\nuno guía <https://ejemplo.cl> [image: logo]');
    });

    it('is the searchable form without link addresses and with the image text', () => {
      expect(expectOk(note(`**factura** [aquí](https://ejemplo.cl) ![recibo](attachment:${FILE})`, [FILE])).searchText()).toBe('factura aquí recibo');
      expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: '**x**' }, ctx())).searchText()).toBe('**x**');
    });
  });

  // ADR-0035 §5, ADR-0105 §4: a copy on another ticket is a PLAIN body that carries no file, so a MARKDOWN body is copied as its plain text without its files.
  describe('the body as a copy on another ticket says it', () => {
    const markdown = (body: string, attachmentIds: readonly string[]) => Message.fromSnapshot({ ...expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'x', attachmentIds }, ctx())).toSnapshot(), body, bodyFormat: 'MARKDOWN' });

    it('is the plain text of a MARKDOWN body, without marks or escapes, and without its images and files or what they read as', () => {
      const message = markdown(`## Paso\n\n**uno** \\*literal\\* \\# 2 ![captura.png](attachment:${FILE}) [factura.pdf](attachment:${OTHER_FILE})`, [FILE, OTHER_FILE]);
      expect(message.bodyForCopy(new Set())).toBe('Paso\n\nuno *literal* # 2');
    });

    it('leaves out a paragraph that only showed an image', () => {
      expect(markdown(`Hola\n\n![captura.png](attachment:${FILE})\n\nChao`, [FILE]).bodyForCopy(new Set())).toBe('Hola\n\nChao');
      expect(markdown(`![captura.png](attachment:${FILE})`, [FILE]).bodyForCopy(new Set())).toBe('');
    });

    it('leaves out a marker that reads as the label of a file of the thread, as a PLAIN body does', () => {
      expect(markdown('Otra cosa\n\\[image: Foto de Juan\\]', []).bodyForCopy(new Set(['Foto de Juan']))).toBe('Otra cosa');
    });

    // A stored body is never re-checked on read (ADR-0087), so one outside the subset can only come from a broken store.
    it('fails loudly on a stored MARKDOWN body that does not parse: a broken store, never copied as it is', () => {
      const broken = markdown('[x](https://a.b/c d)', []);
      expect(() => broken.bodyForCopy(new Set())).toThrow('INVALID_LINK');
    });
  });
});
