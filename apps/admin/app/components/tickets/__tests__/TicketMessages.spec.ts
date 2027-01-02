// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { TicketActivityEntry } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { agentHueOf } from '../../../utils/agent-hue';
import { ICON_PATHS } from '../../ui/icons';
import TicketMessages from '../TicketMessages.vue';
import { lookup, ticket, stubWorkspace } from './fixtures';

stubWorkspace();
// The conversation reads a common reply only for a held reply: elsewhere the fake API has nothing to answer.
Object.assign(globalThis, { useApi: () => () => Promise.reject(new Error('no API in this spec')) });

const make = (props: Record<string, unknown> = {}) => mount(TicketMessages, { props: { ticketId: 't1', messages: ticket().messages, contactName: 'Jane Customer', lookup, canSplit: true, ...props } });

describe('the conversation', () => {
  it('keeps the order of the messages and names their authors, by name', () => {
    const wrapper = make();
    const articles = wrapper.findAll('article');
    expect(articles).toHaveLength(3);
    expect(articles.map((a) => a.find('[data-part="author"]').text())).toEqual(['Jane Customer', 'Ada Agent', 'Bruno Baja']);
  });

  // ADR-0110 §5: on an INTERNAL ticket the requester's messages are written by an agent of the origin product, and signed by them.
  it('signs a requester message with the agent who wrote it, named by the directory or else by the origin of the request', () => {
    const requester = (id: string, agentId: string) => ({ ...ticket().messages[0]!, id, writtenByAgentId: agentId });
    const wrapper = make({ messages: [requester('r1', 'a2'), requester('r2', 'outsider'), requester('r3', 'gone')], requesterAgentName: (id: string) => (id === 'outsider' ? 'Olga Origen' : undefined) });
    expect(wrapper.findAll('article').map((a) => a.find('[data-part="author"]').text())).toEqual(['Bruno Baja', 'Olga Origen', 'Jane Customer']);
  });

  // ADR-0125 §1: on the ticket an internal request opened, a copy written by the origin's customer is named by that customer, never by the requester.
  it('names the customer of a copied message by the name the API gives it, not by the contact of this ticket', () => {
    const copy = { ...ticket().messages[0]!, id: 'c1', author: { type: 'CONTACT' as const, id: 'origin-customer' }, authorName: 'Carla Cliente', copiedFrom: { number: 'IMP-214', ticketId: null, messageId: null } };
    const wrapper = make({ messages: [copy, ticket().messages[0]!], contactName: 'Ada Requester' });
    expect(wrapper.findAll('article').map((a) => a.find('[data-part="author"]').text())).toEqual(['Carla Cliente', 'Ada Requester']);
  });

  it('draws an internal note with its own surface, the label and the words that say it does not reach the customer', () => {
    const note = make().findAll('article')[1]!;
    expect(note.classes()).toContain('note');
    expect(note.get('[data-part="label"]').text()).toBe('Nota interna · no sale al cliente');
  });

  // ADR-0158 §1, §3, §4: the side reads by place before the words; the head says who, which side and when; no «Público» badge.
  it('puts the customer on the leading lane and the help desk on the trailing one, each saying who, its side and when in its head', () => {
    const wrapper = make();
    expect(wrapper.findAll('.thread > li').map((item) => item.attributes('data-lane'))).toEqual(['start', 'end', 'end']);
    const [customer, note, reply] = wrapper.findAll('article');
    expect(customer!.classes()).toContain('message--customer');
    expect(customer!.get('header [data-part="author"]').text()).toBe('Jane Customer');
    expect(customer!.get('header [data-part="side"]').text()).toBe('Cliente');
    expect(customer!.get('header time').attributes('datetime')).toBe('2026-10-08T08:00:00.000Z');
    expect(reply!.classes()).toContain('message--reply');
    expect(reply!.get('header [data-part="author"]').text()).toBe('Bruno Baja');
    expect(reply!.get('header [data-part="side"]').text()).toBe('Mesa de ayuda');
    expect(note!.get('header [data-part="author"]').text()).toBe('Ada Agent');
    expect(wrapper.find('[data-part="visibility"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Público');
  });

  // ADR-0158 §2: the mark sits outside the card; an agent wears the tone of their id, the customer the neutral tone.
  it('marks each author outside the card: an agent in the tone of their id, the customer with neutral initials', () => {
    const items = make().findAll('.thread > li');
    const marks = items.map((item) => item.get('[data-part="agent-mark"]'));
    expect(marks[0]!.attributes('data-initials')).toBe('JC');
    expect(marks[0]!.attributes('data-hue')).toBeUndefined();
    expect(marks[1]!.attributes('data-hue')).toBe(agentHueOf('a1'));
    expect(marks[2]!.attributes('data-initials')).toBe('BB');
    expect(marks[2]!.attributes('data-hue')).toBe(agentHueOf('a2'));
    expect(items.every((item) => !item.get('article').find('[data-part="agent-mark"]').exists())).toBe(true);
  });

  it('marks an automation and an integration with a plain neutral disc, never with letters or a tone', () => {
    const ruled = { ...ticket().messages[2]!, id: 'r1', author: { type: 'AUTOMATION' as const, id: 'rule-1' } };
    const linear = { ...ticket().messages[1]!, id: 'l1', author: { type: 'INTEGRATION' as const, id: 'connection-1' } };
    const marks = make({ messages: [ruled, linear] }).findAll('[data-part="agent-mark"]');
    expect(marks.map((mark) => [mark.attributes('data-initials'), mark.attributes('data-hue')])).toEqual([[undefined, undefined], [undefined, undefined]]);
  });

  // ADR-0158 §2: a tone says which agent; an agent the directory does not know is named «—», so their mark names nobody either.
  it('marks an agent the directory does not know with a plain neutral disc, never a tone', () => {
    const ghost = { ...ticket().messages[2]!, author: { type: 'AGENT' as const, id: 'ghost-agent' } };
    const mark = make({ messages: [ghost] }).get('[data-part="agent-mark"]');
    expect([mark.attributes('data-initials'), mark.attributes('data-hue')]).toEqual([undefined, undefined]);
  });

  // ADR-0110 §5, ADR-0158 §2: an agent of the origin product writes as the requester, on the customer's lane, wearing their own mark.
  it('says «Solicitante» for an agent who writes as the requester, on the customer lane, in the tone of that agent', () => {
    const requester = { ...ticket().messages[0]!, id: 'q1', writtenByAgentId: 'a2' };
    const item = make({ messages: [requester] }).get('.thread > li');
    expect(item.attributes('data-lane')).toBe('start');
    expect(item.get('[data-part="side"]').text()).toBe('Solicitante');
    expect(item.get('[data-part="agent-mark"]').attributes('data-hue')).toBe(agentHueOf('a2'));
  });

  it('never gives a public message the surface or the notice of a note, nor a note the label of a public one', () => {
    const [customer, note, reply] = make().findAll('article');
    expect(customer!.find('[data-part="notice"]').exists()).toBe(false);
    expect(reply!.find('[data-part="notice"]').exists()).toBe(false);
    expect(customer!.classes()).not.toContain('note');
    expect(note!.find('[data-part="visibility"]').exists()).toBe(false);
  });

  it('marks an unverified e-mail sender, folds the quoted history and names the files that were not kept (ADR-0048 §4, §6)', () => {
    const email = { senderAuthenticated: false, quoteStart: 9, truncated: true, rejectedAttachments: [{ filename: 'setup.exe', size: 1024, reason: 'TYPE_NOT_ALLOWED' as const }, { filename: 'ventas.xls', size: 2048, reason: 'MACROS' as const }] };
    const article = make({ messages: [{ ...ticket().messages[0]!, body: 'Gracias!\n\nEl lunes Ana escribió:\n> hola', email }] }).find('article');
    expect(article.get('[data-part="unverified-sender"]').text()).toBe('Remitente no verificado');
    expect(article.get('[data-part="body"]').text()).toBe('Gracias!');
    expect(article.get('[data-part="quoted"] summary').text()).toBe('Mostrar texto citado');
    expect(article.get('[data-part="quoted"]').text()).toContain('> hola');
    expect(article.find('[data-part="truncated"]').exists()).toBe(true);
    expect(article.get('[data-part="rejected-attachments"]').text()).toContain('setup.exe');
    expect(article.get('[data-part="rejected-attachments"]').text()).toContain('No se guardó ventas.xls (2 KB): es un Excel (.xls) con macros o con contraseña.');
  });

  it('shows a message of an authenticated sender without the mark', () => {
    const email = { senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] };
    const article = make({ messages: [{ ...ticket().messages[0]!, email }] }).find('article');
    expect(article.find('[data-part="unverified-sender"]').exists()).toBe(false);
    expect(article.find('[data-part="quoted"]').exists()).toBe(false);
  });

  // ADR-0073 §2: text, then the signature folded behind «Firma», then the quote folded as before.
  it('folds the customer signature behind «Firma», between the text and the quote', () => {
    const body = 'Gracias!\n\nAna Pérez\n+56 9 1234\n\nEl lunes Ana escribió:\n> hola';
    const email = { senderAuthenticated: true, quoteStart: body.indexOf('El lunes'), signatureStart: body.indexOf('Ana Pérez'), inlineImages: [], truncated: false, rejectedAttachments: [] };
    const article = make({ messages: [{ ...ticket().messages[0]!, body, email }] }).find('article');
    expect(article.get('[data-part="body"]').text()).toBe('Gracias!');
    const fold = article.get('[data-part="customer-signature"]');
    expect(fold.element.tagName).toBe('DETAILS');
    expect(fold.attributes('open')).toBeUndefined();
    expect(fold.get('summary').text()).toBe('Firma');
    expect(fold.get('.message__body').text()).toBe('Ana Pérez\n+56 9 1234');
    const parts = article.findAll('[data-part="body"], [data-part="customer-signature"], [data-part="quoted"]').map((part) => part.attributes('data-part'));
    expect(parts).toEqual(['body', 'customer-signature', 'quoted']);
  });

  // ADR-0108 §2: every part of a PLAIN e-mail links its bare addresses the same way, the folded signature and quote included.
  it('opens the bare addresses of the text, the signature and the quote of an e-mail through the redirect page', () => {
    const body = 'Ver https://example.com/a\n\nAna · https://acme.example\n\nEl lunes Ana escribió:\n> https://example.com/old';
    const email = { senderAuthenticated: true, quoteStart: body.indexOf('El lunes'), signatureStart: body.indexOf('Ana ·'), inlineImages: [], truncated: false, rejectedAttachments: [] };
    const article = make({ messages: [{ ...ticket().messages[0]!, body, email }] }).find('article');
    const linkOf = (part: string) => article.get(`[data-part="${part}"] a`).attributes();
    expect(linkOf('body')).toMatchObject({ href: '/redirect?url=https%3A%2F%2Fexample.com%2Fa', rel: 'noopener noreferrer nofollow', target: '_blank' });
    expect(linkOf('customer-signature')).toMatchObject({ href: '/redirect?url=https%3A%2F%2Facme.example%2F' });
    expect(linkOf('quoted')).toMatchObject({ href: '/redirect?url=https%3A%2F%2Fexample.com%2Fold' });
    expect(article.get('[data-part="quoted"] .message__body').text()).toBe('El lunes Ana escribió:\n> https://example.com/old');
  });

  // ADR-0108 §4-§6: a marked link shows its words as the link and hides the address that follows them, in every part of the e-mail and in an imported message.
  it('shows the marked links of an e-mail by their words, in the text, the signature and the quote, without their addresses', () => {
    const body = 'Use el enlace de recuperación <https://acme.example/r>\n\nAna · Acme <https://acme.example/>\n\nEl lunes Ana escribió:\n> ver la guía <https://acme.example/g>';
    const markOf = (words: string, href: string) => {
      const start = body.indexOf(words);
      return { start, length: words.length, hiddenStart: start + words.length, hiddenLength: ` <${href}>`.length, href };
    };
    const links = [markOf('enlace de recuperación', 'https://acme.example/r'), markOf('Acme', 'https://acme.example/'), markOf('la guía', 'https://acme.example/g')];
    const email = { senderAuthenticated: true, quoteStart: body.indexOf('El lunes'), signatureStart: body.indexOf('Ana ·'), inlineImages: [], truncated: false, rejectedAttachments: [] };
    const article = make({ messages: [{ ...ticket().messages[0]!, body, email, links }] }).find('article');
    const partOf = (part: string) => article.get(`[data-part="${part}"]`);
    expect(partOf('body').text()).toBe('Use el enlace de recuperación');
    expect(partOf('body').get('a').attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Facme.example%2Fr', rel: 'noopener noreferrer nofollow', target: '_blank' });
    expect(partOf('body').get('a').text()).toBe('enlace de recuperación');
    expect(partOf('customer-signature').get('.message__body').text()).toBe('Ana · Acme');
    expect(partOf('customer-signature').get('a').attributes('href')).toBe('/redirect?url=https%3A%2F%2Facme.example%2F');
    expect(partOf('quoted').get('.message__body').text()).toBe('El lunes Ana escribió:\n> ver la guía');
    expect(partOf('quoted').get('a').attributes('href')).toBe('/redirect?url=https%3A%2F%2Facme.example%2Fg');
  });

  // ADR-0137 §6: a data table of an e-mail is drawn apart, in a fixed-width font, without cutting its lines.
  describe('the tables of an e-mail (ADR-0137 §6)', () => {
    const TABLE = 'Código   Nombre\n1001     Ana Pérez';
    const body = `Hola, estos son los datos:\n\n${TABLE}\n\nGracias\n\nJane Doe\n\nEl lunes Ana escribió:\n> hola`;
    const email = { senderAuthenticated: true, quoteStart: body.indexOf('El lunes'), signatureStart: body.indexOf('Jane Doe'), inlineImages: [], truncated: false, rejectedAttachments: [] };
    const tables = [{ start: body.indexOf(TABLE), length: TABLE.length }];
    const article = () => make({ messages: [{ ...ticket().messages[0]!, body, email, tables }] }).find('article');

    it('draws the table as a block of its own with its own name, its text as written, and the words around it as before', () => {
      const block = article().get('[data-part="email-table"]');
      expect(block.attributes('role')).toBe('group');
      expect(block.attributes('aria-label')).toBe('Tabla del correo');
      expect(block.attributes('tabindex')).toBe('0');
      expect(block.get('pre').text()).toBe(TABLE);
      const text = article().get('[data-part="body"]');
      expect(text.findAll('.message__run').map((run) => run.text())).toEqual(['Hola, estos son los datos:', 'Gracias']);
      expect(article().findAll('[data-part="email-table"]')).toHaveLength(1);
    });

    it('keeps the signature and the quote folded where they were, after the table', () => {
      const parts = article().findAll('[data-part="body"], [data-part="customer-signature"], [data-part="quoted"]').map((part) => part.attributes('data-part'));
      expect(parts).toEqual(['body', 'customer-signature', 'quoted']);
      expect(article().get('[data-part="customer-signature"] .message__body').text()).toBe('Jane Doe');
      expect(article().get('[data-part="quoted"] .message__body').text()).toBe('El lunes Ana escribió:\n> hola');
    });

    it('draws a message without marks exactly as it did, with no table block', () => {
      const plain = make({ messages: [{ ...ticket().messages[0]!, body: TABLE }] }).find('article');
      expect(plain.find('[data-part="email-table"]').exists()).toBe(false);
      expect(plain.get('p[data-part="body"]').text()).toBe(TABLE);
    });

    it('opens a bare address inside the table through the redirect page, like the rest of the body', () => {
      const written = 'Doc        Estado\nhttps://acme.example/d1   ok';
      const message = { ...ticket().messages[0]!, body: written, tables: [{ start: 0, length: written.length }] };
      const link = make({ messages: [message] }).get('[data-part="email-table"] a');
      expect(link.attributes('href')).toBe('/redirect?url=https%3A%2F%2Facme.example%2Fd1');
    });

    it('is styled with a fixed-width font, lines that are not cut and a scroll of its own', () => {
      const style = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../EmailTable.vue'), 'utf8').split('<style scoped>')[1] ?? '';
      const rule = (selector: string): string => new RegExp(`${selector.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(style)?.[1] ?? '';
      expect(rule('.email-table')).toMatch(/overflow-x:\s*auto/);
      expect(rule('.email-table')).toMatch(/max-inline-size:\s*100%/);
      expect(rule('.email-table pre')).toMatch(/font-family:\s*var\(--font-mono\)/);
      expect(rule('.email-table pre')).toMatch(/white-space:\s*pre;/);
    });
  });

  it('shows the marked links of an imported PLAIN message, public or internal, by their words', () => {
    const body = 'Revisa la guía <https://acme.example/g> antes';
    const links = [{ start: 7, length: 7, hiddenStart: 14, hiddenLength: ' <https://acme.example/g>'.length, href: 'https://acme.example/g' }];
    const [customer, note] = make({ messages: ticket().messages.slice(0, 2).map((message) => ({ ...message, body, links })) }).findAll('article');
    for (const article of [customer!, note!]) {
      expect(article.get('[data-part="body"]').text()).toBe('Revisa la guía antes');
      expect(article.get('[data-part="body"] a').attributes('href')).toBe('/redirect?url=https%3A%2F%2Facme.example%2Fg');
    }
  });

  it('shows a message without marks as before, its addresses visible and linked', () => {
    const body = 'Use el enlace <https://acme.example/r>';
    const article = make({ messages: [{ ...ticket().messages[0]!, body, links: [] }] }).find('article');
    expect(article.get('[data-part="body"]').text()).toBe(body);
    expect(article.get('[data-part="body"] a').text()).toBe('https://acme.example/r');
  });

  it('shows a message without a detected signature as before, with no «Firma»', () => {
    const body = 'Gracias!\n\nEl lunes Ana escribió:\n> hola';
    const email = { senderAuthenticated: true, quoteStart: 10, signatureStart: null, inlineImages: [], truncated: false, rejectedAttachments: [] };
    const article = make({ messages: [{ ...ticket().messages[0]!, body, email }] }).find('article');
    expect(article.get('[data-part="body"]').text()).toBe('Gracias!');
    expect(article.find('[data-part="customer-signature"]').exists()).toBe(false);
    expect(article.get('[data-part="quoted"]').text()).toContain('> hola');
  });

  // ADR-0073 §1: a registered `[image: X]` becomes its image in place, through the authorized route; otherwise its words stay.
  it('draws an inline image in its place, in the text and in the signature, and keeps the marker when the file cannot be shown', async () => {
    const body = 'Mira [image: Error]\n\nAna [image: Logo]\n[image: Mapa]';
    const signatureStart = body.indexOf('Ana');
    const inlineImages = [
      { start: body.indexOf('[image: Error]'), length: 14, attachmentId: 'i1' },
      { start: body.indexOf('[image: Logo]'), length: 13, attachmentId: 'i2' },
      { start: body.indexOf('[image: Mapa]'), length: 13, attachmentId: 'i3' },
    ];
    const attachments = [
      { id: 'i1', filename: 'error.png', contentType: 'image/png', size: 2048, scanStatus: 'CLEAN' as const, expiredAt: null },
      { id: 'i2', filename: 'logo.gif', contentType: 'image/gif', size: 512, scanStatus: 'CLEAN' as const, expiredAt: null },
      { id: 'i3', filename: null, contentType: 'image/png', size: 512, scanStatus: 'CLEAN' as const, expiredAt: '2027-01-11T12:00:00.000Z' },
    ];
    const email = { senderAuthenticated: true, quoteStart: null, signatureStart, inlineImages, truncated: false, rejectedAttachments: [] };
    const article = make({ messages: [{ ...ticket().messages[0]!, body, attachments, email }] }).find('article');
    const text = article.get('[data-part="body"]');
    const image = text.get('img[data-part="inline-image"]');
    expect(image.attributes()).toMatchObject({ src: '/api/tickets/t1/attachments/i1?disposition=inline', alt: 'Error', loading: 'lazy' });
    expect(text.text()).toBe('Mira');
    const signature = article.get('[data-part="customer-signature"]');
    expect(signature.findAll('img[data-part="inline-image"]').map((img) => img.attributes('alt'))).toEqual(['Logo']);
    expect(signature.text()).toContain('[image: Mapa]');
    expect(article.html()).not.toContain('/attachments/i3');

    await image.trigger('error');
    expect(text.find('img').exists()).toBe(false);
    expect(text.text()).toBe('Mira [image: Error]');
  });

  it('never reads the words of a message as HTML, around an inline image either', () => {
    const body = '<b>hola</b> [image: X]';
    const attachments = [{ id: 'i1', filename: 'x.png', contentType: 'image/png', size: 10, scanStatus: 'CLEAN' as const, expiredAt: null }];
    const email = { senderAuthenticated: true, quoteStart: null, signatureStart: null, inlineImages: [{ start: 12, length: 10, attachmentId: 'i1' }], truncated: false, rejectedAttachments: [] };
    const text = make({ messages: [{ ...ticket().messages[0]!, body, attachments, email }] }).get('[data-part="body"]');
    expect(text.find('b').exists()).toBe(false);
    expect(text.text()).toBe('<b>hola</b>');
  });

  it('shows the body as text, never as markup', () => {
    const wrapper = make({ messages: [{ ...ticket().messages[0]!, body: '<img src=x onerror=alert(1)>' }] });
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>');
  });

  it('shows a dash for an author the directory does not know, never the id', () => {
    const wrapper = make({ messages: [{ ...ticket().messages[2]!, author: { type: 'AGENT', id: 'ghost-agent' } }] });
    expect(wrapper.get('[data-part="author"]').text()).toBe('—');
    expect(wrapper.text()).not.toContain('ghost-agent');
  });

  // ADR-0085 §3, §5: a note a rule left is the automation's, never an agent's, and never shows the rule's id.
  it('names the note of a rule as an automation, and never takes it for the agent reading', () => {
    const ruled = { ...ticket().messages[2]!, author: { type: 'AUTOMATION' as const, id: 'rule-1' } };
    const wrapper = make({ messages: [ruled], meId: 'rule-1' });
    expect(wrapper.get('[data-part="author"]').text()).toBe('Una automatización');
    expect(wrapper.text()).not.toContain('rule-1');
  });

  // ADR-0126 §3: the note Linear left to explain a refused change is Linear's, never an agent's, and never shows the connection's id.
  it('names the note of an integration as Linear, and never takes it for an agent or the agent reading', () => {
    const linear = { ...ticket().messages[2]!, author: { type: 'INTEGRATION' as const, id: 'connection-1' } };
    const wrapper = make({ messages: [linear], meId: 'connection-1' });
    expect(wrapper.get('[data-part="author"]').text()).toBe(es.tickets.activity.actor.INTEGRATION);
    expect(es.tickets.activity.actor.INTEGRATION).toBe('Linear');
    expect(wrapper.text()).not.toContain('connection-1');
  });

  it('shows the rule name for an automation author when the resolver knows it', () => {
    const ruled = { ...ticket().messages[2]!, author: { type: 'AUTOMATION' as const, id: 'rule-1' } };
    const wrapper = make({
      messages: [ruled],
      automationRuleName: (id: string) => (id === 'rule-1' ? 'Acuse por regla' : undefined),
    });
    expect(wrapper.get('[data-part="author"]').text()).toBe(
      es.tickets.activity.actor.automationRule.replace('{name}', 'Acuse por regla'),
    );
  });

  // ADR-0078 §4: a comment imported from another help desk whose author matched no agent keeps only the name it had there.
  it('names an imported author by the name it had in the other help desk, and never takes it for the agent reading', () => {
    const imported = { ...ticket().messages[2]!, author: { type: 'IMPORTED' as const, displayName: 'Former Agent' } };
    const wrapper = make({ messages: [imported], meId: 'a2', canReply: true });
    expect(wrapper.get('[data-part="author"]').text()).toBe('Former Agent');
    const scheduled = { ...imported, reply: { status: 'SCHEDULED' as const, sendAt: '2026-10-08T10:00:10.000Z', sentAt: null, failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null } };
    expect(make({ messages: [scheduled], meId: 'a2', canReply: true, now: Date.parse('2026-10-08T10:00:03.000Z') }).find('[data-part="undo"]').exists()).toBe(false);
  });
});

describe('splitting a message into a new ticket', () => {
  it('is offered on what the customer wrote, and only there', () => {
    const buttons = make().findAll('[data-part="split"]');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.element.closest('article')?.classList.contains('message--customer')).toBe(true);
  });

  it('asks which message when pressed', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="split"]').trigger('click');
    expect(wrapper.emitted('split')).toEqual([['m1']]);
  });

  it('is not offered when the agent cannot split', () => {
    expect(make({ canSplit: false }).find('[data-part="split"]').exists()).toBe(false);
  });
});

describe('the delivery of a reply (ADR-0008, ADR-0048 §9)', () => {
  const NOW = Date.parse('2026-10-08T10:00:03.000Z');
  type Reply = NonNullable<ReturnType<typeof ticket>['messages'][number]['reply']>;
  const messagesWith = (reply: Partial<Reply>, authorId = 'a2') =>
    ticket().messages.map((m) => (m.id === 'm3' ? { ...m, author: { type: 'AGENT' as const, id: authorId }, reply: { status: 'SENT' as const, sendAt: '2026-10-08T10:00:10.000Z', sentAt: null, failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null, ...reply } } : m));
  const withReply = (reply: Partial<Reply>, authorId = 'a2') => make({ messages: messagesWith(reply, authorId), now: NOW, meId: 'a2', canReply: true });
  const replyOf = (wrapper: ReturnType<typeof make>) => wrapper.findAll('article')[2]!;

  it('counts down a scheduled reply and offers its author the undo', async () => {
    const wrapper = withReply({ status: 'SCHEDULED' });
    expect(replyOf(wrapper).get('[data-part="delivery"]').text()).toContain('Se envía en 7 s');
    await replyOf(wrapper).get('[data-part="undo"]').trigger('click');
    expect(wrapper.emitted('undo')).toEqual([['m3']]);
  });

  it('never offers the undo to somebody else, nor once the window is over', () => {
    expect(replyOf(withReply({ status: 'SCHEDULED' }, 'a1')).find('[data-part="undo"]').exists()).toBe(false);
    expect(replyOf(withReply({ status: 'SCHEDULED', sendAt: '2026-10-08T10:00:01.000Z' })).find('[data-part="undo"]').exists()).toBe(false);
  });

  // ADR-0158 §6: a reply already sent is assumed sent and says nothing of its delivery.
  it('says nothing of the delivery of a reply that was already sent, and shows the signature it left with', () => {
    const reply = replyOf(withReply({ status: 'SENT', signature: 'Ana · Acme' }));
    expect(reply.find('[data-part="delivery"]').exists()).toBe(false);
    expect(reply.text()).not.toContain('Enviada');
    expect(reply.attributes('data-delivery')).toBe('SENT'); // for the machine (the browser tests), never said
    expect(reply.get('[data-part="signature"]').text()).toBe('Ana · Acme');
  });

  // ADR-0158 §6: «Enviada» is said when the reply leaves while the conversation is open, for five seconds.
  it('says «Enviada» for five seconds when a reply leaves while the conversation is open, then nothing', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = withReply({ status: 'SENDING' });
      expect(replyOf(wrapper).get('[data-part="delivery"]').text()).toContain('Enviando…');
      await wrapper.setProps({ messages: messagesWith({ status: 'SENT', sentAt: '2026-10-08T10:00:11.000Z' }) });
      expect(replyOf(wrapper).get('[data-part="delivery"]').text()).toContain('Enviada');
      await vi.advanceTimersByTimeAsync(4999);
      expect(replyOf(wrapper).get('[data-part="delivery"]').text()).toContain('Enviada');
      await vi.advanceTimersByTimeAsync(1);
      expect(replyOf(wrapper).find('[data-part="delivery"]').exists()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // ADR-0160 §2: red and green alone do not tell the two apart for every eye, so each state has its mark.
  it('marks a reply that left with a check and one that did not with an alert, and no other state', async () => {
    const mark = (wrapper: ReturnType<typeof make>) => replyOf(wrapper).find('.delivery__state svg path');
    const leaving = withReply({ status: 'SENDING' });
    expect(mark(leaving).exists()).toBe(false);
    await leaving.setProps({ messages: messagesWith({ status: 'SENT', sentAt: '2026-10-08T10:00:11.000Z' }) });
    expect(mark(leaving).attributes('d')).toBe(ICON_PATHS.check);
    leaving.unmount();
    expect(mark(withReply({ status: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' })).attributes('d')).toBe(ICON_PATHS['triangle-alert']);
    expect(mark(withReply({ status: 'FAILED', sentAt: '2026-10-08T10:00:10.000Z', failureReason: 'BOUNCED', bounceCode: 'OTHER' })).attributes('d')).toBe(ICON_PATHS['triangle-alert']);
    expect(mark(withReply({ status: 'SCHEDULED' })).exists()).toBe(false);
    expect(mark(withReply({ status: 'CANCELLED' })).exists()).toBe(false);
  });

  it('opens the bare address of a PLAIN signature through the redirect page (ADR-0108 §2)', () => {
    const signature = replyOf(withReply({ status: 'SENT', signature: 'Ana · https://acme.example/ayuda' })).get('[data-part="signature"]');
    expect(signature.text()).toBe('Ana · https://acme.example/ayuda');
    expect(signature.get('a').attributes('href')).toBe('/redirect?url=https%3A%2F%2Facme.example%2Fayuda');
  });

  it('says why a reply failed and offers the resend to the owner team only', async () => {
    const wrapper = withReply({ status: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' });
    expect(replyOf(wrapper).get('[data-part="delivery"]').text()).toContain('No se pudo enviar: se agotaron los reintentos');
    await replyOf(wrapper).get('[data-part="resend"]').trigger('click');
    expect(wrapper.emitted('resend')).toEqual([['m3']]);
    const messages = ticket().messages.map((m) => (m.id === 'm3' ? { ...m, reply: { status: 'FAILED' as const, sendAt: '2026-10-08T10:00:10.000Z', sentAt: null, failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null } } : m));
    expect(make({ messages, canReply: false }).findAll('article')[2]!.find('[data-part="resend"]').exists()).toBe(false);
  });

  // ADR-0061 §4, §6: a bounce is not a failure to send: the reply left and did not arrive, and the reason is a code the panel words.
  it.each([
    ['UNKNOWN_RECIPIENT', 'la dirección del cliente no existe'],
    ['MAILBOX_FULL', 'la casilla del cliente está llena'],
    ['MAILBOX_UNAVAILABLE', 'la casilla del cliente no está disponible'],
    ['REJECTED', 'el servidor del cliente la rechazó'],
    ['OTHER', 'el servidor del cliente no la aceptó'],
  ] as const)('says that a bounced reply was not delivered, and why (%s), and still offers the resend', async (bounceCode, reason) => {
    const wrapper = withReply({ status: 'FAILED', sentAt: '2026-10-08T10:00:10.000Z', failureReason: 'BOUNCED', bounceCode });
    const delivery = replyOf(wrapper).get('[data-part="delivery"]');
    expect(delivery.attributes('data-bounced')).toBe('true');
    expect(delivery.get('.delivery__state').text()).toBe(`No entregado: ${reason}`);
    expect(delivery.text()).not.toContain('No se pudo enviar');
    await replyOf(wrapper).get('[data-part="resend"]').trigger('click');
    expect(wrapper.emitted('resend')).toEqual([['m3']]);
  });

  // A report without a code, or with one a newer API added, still reads as not delivered, with no reason rather than a raw key.
  it.each([
    ['no code', null],
    ['an unknown code', 'SOMETHING_NEW'],
  ] as const)('says only that a bounced reply was not delivered when it has %s', (_, bounceCode) => {
    const delivery = replyOf(withReply({ status: 'FAILED', sentAt: '2026-10-08T10:00:10.000Z', failureReason: 'BOUNCED', bounceCode: bounceCode as Reply['bounceCode'] })).get('[data-part="delivery"]');
    expect(delivery.attributes('data-bounced')).toBe('true');
    expect(delivery.get('.delivery__state').text()).toBe('No entregado');
    expect(delivery.text()).not.toContain('tickets.delivery');
  });

  it('says that the delivery of a sent reply is delayed, with when it was last reported, and nothing of it otherwise', () => {
    const delayed = replyOf(withReply({ status: 'SENT', sentAt: '2026-10-08T10:00:10.000Z', deliveryDelayedAt: '2026-10-08T11:30:00.000Z' }));
    expect(delayed.get('[data-part="delivery"]').attributes('data-status')).toBe('SENT');
    expect(delayed.get('[data-part="delivery-delayed"]').text()).toMatch(/^Entrega demorada · último aviso .*2026/);
    expect(delayed.get('[data-part="delivery"]').text()).not.toContain('Enviada');
    expect(replyOf(withReply({ status: 'SENT' })).find('[data-part="delivery-delayed"]').exists()).toBe(false);
  });

  // ADR-0145 §8: the agent never sees the link, only that the reply carries it.
  it('says that a reply carries the link to complete the fields, and nothing of it otherwise', () => {
    const asking = replyOf(withReply({ status: 'SENT', sentAt: '2026-10-08T10:00:10.000Z', requestMissingFields: true }));
    expect(asking.get('[data-part="fields-link-mark"]').text()).toBe('Con enlace para completar los campos');
    expect(replyOf(withReply({ status: 'SENT' })).find('[data-part="fields-link-mark"]').exists()).toBe(false);
  });

  it('says that a reply being sent waits for its channel (no mailbox yet, a disconnected one), and nothing of it once it does not', () => {
    const waiting = replyOf(withReply({ status: 'SENDING', waitingForChannelSince: '2026-10-08T09:00:00.000Z' }));
    expect(waiting.get('[data-part="delivery"]').attributes('data-waiting')).toBe('channel');
    expect(waiting.get('[data-part="channel-wait"]').text()).toContain('Esperando el canal de correo');
    expect(replyOf(withReply({ status: 'SENDING' })).find('[data-part="channel-wait"]').exists()).toBe(false);
  });

  it('shows no delivery for a customer message or a note', () => {
    const [customer, note] = withReply({ status: 'SENT' }).findAll('article');
    expect(customer!.find('[data-part="delivery"]').exists()).toBe(false);
    expect(note!.find('[data-part="delivery"]').exists()).toBe(false);
  });

  it('lists the files of a message, downloads them through the BFF and previews only raster images (ADR-0049)', () => {
    const files = [
      { id: 'f1', filename: 'captura.png', contentType: 'image/png', size: 2048, scanStatus: 'NOT_SCANNED' as const, expiredAt: null },
      { id: 'f2', filename: 'Cotización.pdf', contentType: 'application/pdf', size: 1536, scanStatus: 'CLEAN' as const, expiredAt: null },
      { id: 'f3', filename: 'virus.pdf', contentType: 'application/pdf', size: 10, scanStatus: 'INFECTED' as const, expiredAt: null },
    ];
    const [first, ...rest] = ticket().messages;
    const wrapper = make({ messages: [{ ...first, attachments: files }, ...rest] });
    const links = wrapper.findAll('[data-part="attachment-download"]');
    expect(links.map((link) => [link.text(), link.attributes('href'), link.attributes('download')])).toEqual([
      ['captura.png', '/api/tickets/t1/attachments/f1', 'captura.png'],
      ['Cotización.pdf', '/api/tickets/t1/attachments/f2', 'Cotización.pdf'],
    ]);
    expect(wrapper.findAll('[data-part="attachment-thumbnail"]').map((img) => img.attributes('src'))).toEqual(['/api/tickets/t1/attachments/f1?disposition=inline']);
    expect(wrapper.get('[data-part="attachment-blocked"]').text()).toContain('Bloqueado');
    expect(wrapper.text()).toContain('Sin analizar');
  });

  // ADR-0143 §4: a file of the first message that is in a FILE field shows that field's label beside it.
  it('tags a file that is in a FILE field with the field label, and leaves the others as they are', () => {
    const files = [
      { id: 'f1', filename: 'factura.pdf', contentType: 'application/pdf', size: 2048, scanStatus: 'CLEAN' as const, expiredAt: null, customFieldId: 'fld1' },
      { id: 'f2', filename: 'nota.pdf', contentType: 'application/pdf', size: 10, scanStatus: 'CLEAN' as const, expiredAt: null },
    ];
    const [first, ...rest] = ticket().messages;
    const wrapper = make({ messages: [{ ...first, attachments: files }, ...rest], customFieldLabel: (id: string) => (id === 'fld1' ? 'Factura' : undefined) });
    expect(wrapper.findAll('[data-part="attachment-field"]').map((tag) => tag.text())).toEqual(['Factura']);
  });

  // ADR-0072 §8: an expired file keeps its place in the conversation as «Adjunto expirado», with its type and size and nothing to open.
  it('shows an expired file as «Adjunto expirado», with its type, its size and when it was deleted, and no name, link or preview', () => {
    const expired = { id: 'f9', filename: null, contentType: 'image/png', size: 2048, scanStatus: 'CLEAN' as const, expiredAt: '2027-01-11T12:00:00.000Z' };
    const [first, ...rest] = ticket().messages;
    const wrapper = make({ messages: [{ ...first, attachments: [expired] }, ...rest] });
    const item = wrapper.get('[data-part="attachment-expired"]');
    expect(item.text()).toContain('Adjunto expirado');
    expect(item.text()).toContain('image/png · 2 KB');
    expect(item.attributes('title')).toBe('Se borró el 11 ene 2027 según la política de retención');
    expect(item.find('a').exists()).toBe(false);
    expect(wrapper.find('[data-part="attachment-download"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="attachment-thumbnail"]').exists()).toBe(false);
    expect(wrapper.html()).not.toContain('/attachments/f9');
  });

  // ADR-0072 §8: a file about to expire still has its name; when its retention runs out before the click, the BFF forwards 410 ATTACHMENT_EXPIRED.
  it('says the file was deleted under the retention policy when the download answers 410, instead of saving a broken file', async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ statusCode: 410, data: { code: 'ATTACHMENT_EXPIRED' } }), { status: 410 })));
    vi.stubGlobal('fetch', fetcher);
    const file = { id: 'f2', filename: 'Cotización.pdf', contentType: 'application/pdf', size: 1536, scanStatus: 'CLEAN' as const, expiredAt: null };
    const [first, ...rest] = ticket().messages;
    const wrapper = make({ messages: [{ ...first, attachments: [file] }, ...rest] });

    await wrapper.get('[data-part="attachment-download"]').trigger('click');
    await flushPromises();

    expect(fetcher).toHaveBeenCalledWith('/api/tickets/t1/attachments/f2', { credentials: 'same-origin' });
    expect(wrapper.get('[data-part="attachment-error"]').text()).toBe('El archivo se borró según la política de retención de adjuntos.');
    vi.unstubAllGlobals();
  });

  // ADR-0123 §5: a video is fetched whole only when the agent asks to play it, typed as the video it is, and played from an object URL without autoplay.
  describe('a video of a message', () => {
    const video = { id: 'v1', filename: 'grabacion.webm', contentType: 'video/webm', size: 4096, scanStatus: 'CLEAN' as const, expiredAt: null };
    const withVideo = (attachment: Record<string, unknown> = video) => {
      const [first, ...rest] = ticket().messages;
      return make({ messages: [{ ...first, attachments: [attachment] }, ...rest] });
    };

    it('fetches nothing until asked, then plays the whole clip from a blob with controls and no autoplay, and keeps the download link', async () => {
      const fetcher = vi.fn(() => Promise.resolve(new Response('clip', { status: 200, headers: { 'content-type': 'application/octet-stream' } })));
      vi.stubGlobal('fetch', fetcher);
      const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:video-1');
      const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const wrapper = withVideo();

      expect(wrapper.find('video').exists()).toBe(false);
      expect(fetcher).not.toHaveBeenCalled();
      const play = wrapper.get('[data-part="attachment-play"]');
      expect(play.text()).toBe('Reproducir video');
      expect(play.attributes('aria-label')).toBe('Reproducir grabacion.webm');

      await play.trigger('click');
      await flushPromises();

      expect(fetcher).toHaveBeenCalledWith('/api/tickets/t1/attachments/v1', { credentials: 'same-origin' });
      expect((created.mock.calls[0]![0] as Blob).type).toBe('video/webm');
      const player = wrapper.get('[data-part="attachment-video"]');
      expect(player.element.tagName).toBe('VIDEO');
      expect(player.attributes()).toMatchObject({ src: 'blob:video-1', preload: 'metadata', 'aria-label': 'grabacion.webm' });
      expect(player.attributes()).toHaveProperty('controls');
      expect(player.attributes()).not.toHaveProperty('autoplay');
      expect(player.attributes()).not.toHaveProperty('muted');
      expect(wrapper.find('[data-part="attachment-play"]').exists()).toBe(false);
      expect(wrapper.get('[data-part="attachment-download"]').text()).toBe('grabacion.webm');

      wrapper.unmount();
      expect(revoked).toHaveBeenCalledWith('blob:video-1');
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('drops the object URL of a video that leaves the message', async () => {
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('clip', { status: 200 }))));
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:video-1');
      const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const wrapper = withVideo();
      await wrapper.get('[data-part="attachment-play"]').trigger('click');
      await flushPromises();

      const [first, ...rest] = ticket().messages;
      await wrapper.setProps({ messages: [{ ...first!, attachments: [] }, ...rest] });

      expect(revoked).toHaveBeenCalledWith('blob:video-1');
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('says the video could not be loaded and keeps the download link when the fetch fails', async () => {
      vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))));
      const wrapper = withVideo({ ...video, contentType: 'video/mp4', filename: 'clip.mp4' });

      await wrapper.get('[data-part="attachment-play"]').trigger('click');
      await flushPromises();

      expect(wrapper.find('video').exists()).toBe(false);
      expect(wrapper.get('[data-part="attachment-error"]').text()).toBe('No se pudo cargar el video. Puedes descargarlo.');
      expect(wrapper.get('[data-part="attachment-download"]').text()).toBe('clip.mp4');
      vi.unstubAllGlobals();
    });

    it('offers no player for an expired video or one the scanner holds back', () => {
      const expired = withVideo({ ...video, filename: null, expiredAt: '2027-01-11T12:00:00.000Z' });
      expect(expired.find('[data-part="attachment-play"]').exists()).toBe(false);
      expect(expired.find('video').exists()).toBe(false);
      const blocked = withVideo({ ...video, scanStatus: 'INFECTED' });
      expect(blocked.find('[data-part="attachment-play"]').exists()).toBe(false);
    });
  });
});

describe('«Todo»: the conversation with the facts of the history (ADR-0067 §1)', () => {
  const fact = (id: string, occurredAt: string): TicketActivityEntry => ({ id, type: 'PRIORITY_CHANGED', occurredAt, actor: { type: 'AGENT', id: 'a1' }, from: 'NORMAL', to: 'HIGH' });

  it('places each fact among the messages by date, oldest first, as a line of the history, and names the list for both', () => {
    const wrapper = make({ facts: [fact('f2', '2026-10-08T09:30:00.000Z'), fact('f1', '2026-10-08T07:00:00.000Z')], contactId: 'ct1' });
    const items = wrapper.findAll('.thread > li').map((item) => (item.find('article').exists() ? (item.get('[data-part="author"]').text()) : item.get('[data-part="what"]').text()));
    expect(items).toEqual(['Ada Agent cambió la prioridad a Alta', 'Jane Customer', 'Ada Agent', 'Ada Agent cambió la prioridad a Alta', 'Bruno Baja']);
    expect(wrapper.get('.thread').attributes('aria-label')).toBe(es.tickets.activity.allLabel);
  });

  it('is the conversation as it was without facts', () => {
    const wrapper = make();
    expect(wrapper.findAll('.thread > li')).toHaveLength(3);
    expect(wrapper.find('[data-part="what"]').exists()).toBe(false);
    expect(wrapper.get('.thread').attributes('aria-label')).toBe(es.tickets.message.conversation);
  });
});

// ADR-0076 §5: a reply of a common reply is undone only with the others, from the common reply; in its ticket it says so, without its own undo nor the hour-long hold.
describe('a reply that belongs to a common reply', () => {
  const NOW = Date.parse('2026-10-08T10:00:03.000Z');
  const HOLD = '2026-10-08T11:00:00.000Z';
  const held = (reply: Record<string, unknown>) =>
    ticket().messages.map((m) => (m.id === 'm3' ? { ...m, author: { type: 'AGENT' as const, id: 'a2' }, reply: { status: 'SCHEDULED', sendAt: HOLD, sentAt: null, failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null, commonReplyId: 'cr1', ...reply } } : m));
  const mounted = async (reply: Record<string, unknown>, answer: () => Promise<unknown>) => {
    const api = vi.fn(answer);
    vi.stubGlobal('useApi', () => api);
    const wrapper = make({ messages: held(reply), now: NOW, meId: 'a2', canReply: true });
    await flushPromises();
    return { wrapper, api, delivery: wrapper.findAll('article')[2]!.get('[data-part="delivery"]') };
  };
  const at = (iso: string): string => new Intl.DateTimeFormat('es', { timeStyle: 'medium' }).format(new Date(iso));

  it('says it is part of a common reply being prepared: no undo of its own and no countdown of the hold', async () => {
    const { wrapper, api, delivery } = await mounted({}, () => Promise.resolve({ id: 'cr1', status: 'PREPARING', sendAt: null }));
    expect(api).toHaveBeenCalledWith('/api/common-replies/cr1');
    expect(delivery.get('[data-part="common-reply-mark"]').text()).toBe(es.tickets.delivery.commonReply.mark);
    expect(delivery.text()).toContain(es.tickets.delivery.commonReply.preparing);
    expect(delivery.text()).not.toContain('Se envía en');
    expect(delivery.find('[data-part="undo"]').exists()).toBe(false);
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it('shows the shared instant once the common reply was released', async () => {
    const sendAt = '2026-10-08T10:00:13.000Z';
    const { wrapper, delivery } = await mounted({ sendAt }, () => Promise.resolve({ id: 'cr1', status: 'RELEASED', sendAt }));
    expect(delivery.text()).toContain(es.tickets.delivery.commonReply.at.replace('{time}', at(sendAt)));
    expect(delivery.find('[data-part="undo"]').exists()).toBe(false);
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it('follows a common reply being prepared until it is released, without being mounted again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const sendAt = '2026-10-08T10:00:13.000Z';
    const answers = [{ id: 'cr1', status: 'PREPARING', sendAt: null }, { id: 'cr1', status: 'RELEASED', sendAt }];
    const { wrapper, api, delivery } = await mounted({}, () => Promise.resolve(answers.length > 1 ? answers.shift() : answers[0]));
    expect(delivery.text()).toContain(es.tickets.delivery.commonReply.preparing);
    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();
    expect(wrapper.findAll('article')[2]!.get('[data-part="delivery"]').text()).toContain(es.tickets.delivery.commonReply.at.replace('{time}', at(sendAt)));
    const reads = api.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(api.mock.calls.length).toBe(reads);
    wrapper.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('follows a common reply until it is undone', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const answers = [{ id: 'cr1', status: 'PREPARING', sendAt: null }, { id: 'cr1', status: 'CANCELLED', sendAt: null }];
    const { wrapper, delivery } = await mounted({}, () => Promise.resolve(answers.length > 1 ? answers.shift() : answers[0]));
    expect(delivery.text()).toContain(es.tickets.delivery.commonReply.preparing);
    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();
    expect(wrapper.findAll('article')[2]!.get('[data-part="delivery"]').text()).not.toContain(es.tickets.delivery.commonReply.preparing);
    wrapper.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says it leaves with the others when the common reply cannot be read, and marks a reply that already left', async () => {
    const unread = await mounted({}, () => Promise.reject(new Error('not found')));
    expect(unread.delivery.text()).toContain(es.tickets.delivery.commonReply.together);
    expect(unread.delivery.text()).not.toContain('Se envía en');
    unread.wrapper.unmount();
    const sent = await mounted({ status: 'SENT', sentAt: '2026-10-08T10:00:13.000Z' }, () => Promise.resolve({}));
    expect(sent.api).not.toHaveBeenCalled();
    expect(sent.delivery.get('[data-part="common-reply-mark"]').text()).toBe(es.tickets.delivery.commonReply.mark);
    expect(sent.delivery.text()).not.toContain('Enviada');
    sent.wrapper.unmount();
    vi.unstubAllGlobals();
  });
});


// ADR-0087 §8: what an agent wrote in the subset is drawn by the safe markdown component; PLAIN messages keep the path they had.
describe('messages written in the closed markdown subset', () => {
  const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
  const FILE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
  const OTHER = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e71';
  const file = (id: string, filename: string, contentType: string) => ({ id, filename, contentType, size: 10, scanStatus: 'CLEAN' as const, expiredAt: null });
  const messages = () => {
    const [customer, note, reply] = ticket().messages;
    return [
      { ...customer!, body: 'Mi **contraseña** no anda' },
      { ...note!, body: 'Ver **logs**', bodyFormat: 'MARKDOWN' as const },
      {
        ...reply!,
        body: `Hola **Jane**\n\n![paso 1](attachment:${IMAGE}) y [log.txt](attachment:${FILE})`,
        bodyFormat: 'MARKDOWN' as const,
        attachments: [file(IMAGE, 'paso1.png', 'image/png'), file(FILE, 'log.txt', 'text/plain'), file(OTHER, 'factura.pdf', 'application/pdf')],
        reply: { ...reply!.reply!, signature: '**Ada** · Soporte' },
      },
    ];
  };

  it('draws a markdown reply and its signature with their formatting, and a PLAIN message as its literal text', () => {
    const [customer, , answer] = make({ messages: messages() }).findAll('article');
    expect(customer!.get('[data-part="body"]').text()).toBe('Mi **contraseña** no anda');
    expect(customer!.find('strong').exists()).toBe(false);
    expect(answer!.get('[data-part="body"] strong').text()).toBe('Jane');
    expect(answer!.get('[data-part="signature"] strong').text()).toBe('Ada');
  });

  it('draws a markdown internal note inside its amber card', () => {
    const note = make({ messages: messages() }).findAll('article')[1]!;
    expect(note.classes()).toContain('note');
    expect(note.get('[data-part="body"] strong').text()).toBe('logs');
  });

  it('shows an inline image through the preview route of its file, and lists only the files the text does not show', () => {
    const answer = make({ messages: messages() }).findAll('article')[2]!;
    expect(answer.get('[data-part="inline-image"]').attributes('src')).toBe(`/api/tickets/t1/attachments/${IMAGE}?disposition=inline`);
    expect(answer.get('[data-part="inline-file"]').attributes('href')).toBe(`/api/tickets/t1/attachments/${FILE}`);
    expect(answer.findAll('[data-part="message-attachments"] li').map((item) => item.text())).toEqual([expect.stringContaining('factura.pdf')]);
  });

  // ADR-0195 §1
  it('offers a file of the text the antivirus could not check as a question, not as a link', () => {
    const [customer, note, reply] = messages();
    const locked = { ...reply!, attachments: reply!.attachments.map((item) => (item.id === FILE ? { ...item, scanStatus: 'UNSCANNABLE' as const } : item)) };
    const answer = make({ messages: [customer!, note!, locked] }).findAll('article')[2]!;
    expect(answer.get('[data-part="inline-file"]').element.tagName).toBe('BUTTON');
  });

  // ADR-0087 §5: a signature's images are files of the product's signature, shown inline through its BFF route; never a file of the ticket.
  it('shows the images of a reply signature from the signature files of the ticket product', () => {
    const LOGO = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e72';
    const withLogo = messages().map((message, index) => (index === 2 ? { ...message, reply: { ...message.reply!, signature: `Ada ![logo](attachment:${LOGO})` } } : message));
    const answer = make({ messages: withLogo, productId: 'p 1' }).findAll('article')[2]!;
    expect(answer.get('[data-part="signature"] img[data-part="inline-image"]').attributes()).toMatchObject({ src: `/api/products/p%201/reply-settings/signature-attachments/${LOGO}?disposition=inline`, alt: 'logo' });
    const unknownProduct = make({ messages: withLogo }).findAll('article')[2]!;
    expect(unknownProduct.find('[data-part="signature"] img').exists()).toBe(false);
    expect(unknownProduct.get('[data-part="signature"]').text()).toContain('logo');
  });
});

// ADR-0095 section 4, ADR-0035 section 5: a message split to another ticket, a copy and where it came from, and a file still being copied.
describe('the links of a message and its copied files', () => {
  const NuxtLink = { props: { to: { type: String, required: true } }, template: '<a :href="to"><slot /></a>' };
  const linked = (props: { messages: ReturnType<typeof ticket>['messages'] }) => mount(TicketMessages, { props: { ticketId: 't1', contactName: 'Jane Customer', lookup, canSplit: true, ...props }, global: { stubs: { NuxtLink } } });
  const [customer, note] = ticket().messages;

  it('says where a customer message was split to and where a copied message came from, linked when the agent can open it', () => {
    const wrapper = linked({ messages: [{ ...customer!, splitTo: { number: 'IBU-1043', ticketId: 'tk5' } }, { ...note!, copiedFrom: { number: 'ABC-77', ticketId: null, messageId: null } }] });
    const marks = wrapper.findAll('[data-part="message-links"]');
    expect(marks[0]!.text()).toBe('Dividido a IBU-1043');
    expect(marks[0]!.get('a').attributes('href')).toBe('/inbox/tk5');
    expect(marks[1]!.text()).toBe('copiado de ABC-77');
    expect(marks[1]!.find('a').exists()).toBe(false);
  });

  it('marks each copied message once, an internal note and a public message alike', () => {
    const copied = { number: 'ABC-77', ticketId: null, messageId: null };
    expect(note!.visibility).toBe('INTERNAL');
    expect(customer!.visibility).toBe('PUBLIC');
    const wrapper = linked({ messages: [{ ...customer!, copiedFrom: copied }, { ...note!, copiedFrom: copied }] });
    const items = wrapper.findAll('li.thread__item');
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.findAll('[data-part="message-links"]').length)).toEqual([1, 1]);
    expect(wrapper.findAll('[data-part="message-links"]')).toHaveLength(2);
  });

  it('shows a file still being copied as such, with nothing to open or preview', () => {
    const file = { id: 'f1', filename: 'plano.png', contentType: 'image/png', size: 2048, scanStatus: 'CLEAN' as const, expiredAt: null, copying: true as const };
    const wrapper = linked({ messages: [{ ...customer!, attachments: [file] }] });
    expect(wrapper.get('[data-part="attachment-copying"]').text()).toContain('plano.png');
    expect(wrapper.get('[data-part="attachment-copying"]').text()).toContain(es.tickets.attachments.copying);
    expect(wrapper.find('[data-part="attachment-download"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="attachment-thumbnail"]').exists()).toBe(false);
  });
});

// ADR-0153 §8: a reply an agent's AI assistant wrote names the assistant next to its author, in the panel only.
// ADR-0156 §11: an internal note an agent's AI assistant wrote names the assistant next to its author, in the panel only; a «Todo» fact too.
describe('a note and a fact written from an AI assistant (ADR-0156 §11)', () => {
  const withNote = (viaMcpClient?: 'claude' | 'cursor') => ticket().messages.map((m) => (m.id === 'm2' ? { ...m, ...(viaMcpClient === undefined ? {} : { viaMcpClient }) } : m));
  const note = (messages: ReturnType<typeof withNote>) => make({ messages }).findAll('article')[1]!;

  it('names the assistant by its catalog name next to the author of the note', () => {
    const article = note(withNote('cursor'));
    expect(article.get('[data-part="author"]').text()).toBe('Ada Agent');
    expect(article.get('[data-part="via-mcp-client"]').text()).toBe('vía Cursor');
  });

  it('says nothing more for a note written in the panel', () => {
    expect(note(withNote()).find('[data-part="via-mcp-client"]').exists()).toBe(false);
  });

  it('names the assistant on a fact placed among the messages by «Todo»', () => {
    const via: TicketActivityEntry = { id: 'f1', type: 'PRIORITY_CHANGED', occurredAt: '2026-10-08T09:30:00.000Z', actor: { type: 'AGENT', id: 'a1', viaMcpClient: 'claude' }, from: 'NORMAL', to: 'HIGH' };
    const wrapper = make({ facts: [via], contactId: 'ct1' });
    expect(wrapper.get('[data-type="PRIORITY_CHANGED"] [data-part="via-mcp-client"]').text()).toBe('vía Claude');
  });
});

describe('a reply written from an AI assistant (ADR-0153 §8)', () => {
  const withReply = (viaMcpClient?: 'claude' | 'cursor') =>
    ticket().messages.map((m) =>
      m.id === 'm3'
        ? { ...m, reply: { status: 'SENT' as const, sendAt: '2026-10-08T10:00:10.000Z', sentAt: '2026-10-08T10:00:10.000Z', failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null, ...(viaMcpClient === undefined ? {} : { viaMcpClient }) } }
        : m,
    );
  const reply = (messages: ReturnType<typeof withReply>) => make({ messages, now: Date.parse('2026-10-08T10:05:00.000Z'), meId: 'a2', canReply: true }).findAll('article')[2]!;

  it('names the assistant by its catalog name next to the author', () => {
    const article = reply(withReply('claude'));
    expect(article.get('[data-part="author"]').text()).toBe('Bruno Baja');
    expect(article.get('[data-part="via-mcp-client"]').text()).toBe('vía Claude');
  });

  it('says nothing more for a reply written in the panel', () => {
    const article = reply(withReply());
    expect(article.get('[data-part="author"]').text()).toBe('Bruno Baja');
    expect(article.find('[data-part="via-mcp-client"]').exists()).toBe(false);
  });
});

// ADR-0150 §5: the e-mail an agent sent from their own mailbox is shown as an answer already sent, not as a delivery of Tasuke.
describe('an agent\'s e-mail recorded as a reply (ADR-0150 §5)', () => {
  const BODY = 'Ya está resuelto.\n\nEl lunes Jane escribió:\n> hola';
  const agentEmail = () =>
    ticket().messages.map((m) =>
      m.id === 'm3'
        ? {
            ...m,
            body: BODY,
            reply: { status: 'SENT' as const, sendAt: '2026-10-08T10:00:10.000Z', sentAt: '2026-10-08T10:00:10.000Z', failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null, fromAgentEmail: true as const },
            email: { senderAuthenticated: true, quoteStart: BODY.indexOf('El lunes'), truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [] },
          }
        : m,
    );
  const reply = (messages: ReturnType<typeof agentEmail>) => make({ messages, now: Date.parse('2026-10-08T10:05:00.000Z'), meId: 'a2', canReply: true }).findAll('article')[2]!;

  it('says it was sent from the agent\'s e-mail, with its author, instead of a delivery state and without resend or undo', () => {
    const article = reply(agentEmail());
    expect(article.get('[data-part="agent-email"]').text()).toBe('Enviada desde su correo');
    expect(article.get('[data-part="author"]').text()).toBe('Bruno Baja');
    expect(article.find('[data-part="delivery"]').exists()).toBe(false);
    expect(article.find('[data-part="undo"]').exists()).toBe(false);
    expect(article.find('[data-part="resend"]').exists()).toBe(false);
  });

  it('folds its quoted history behind the same control as a customer e-mail', () => {
    const article = reply(agentEmail());
    expect(article.get('[data-part="body"]').text()).toBe('Ya está resuelto.');
    expect(article.get('[data-part="quoted"] summary').text()).toBe('Mostrar texto citado');
    expect(article.get('[data-part="quoted"]').text()).toContain('> hola');
  });

  // ADR-0158 §6: a reply Tasuke sent is assumed sent, so it says nothing of where it left from.
  it('says nothing of a reply Tasuke sent, never that it left from the agent mailbox', () => {
    const article = make().findAll('article')[2]!;
    expect(article.find('[data-part="delivery"]').exists()).toBe(false);
    expect(article.find('[data-part="agent-email"]').exists()).toBe(false);
  });
});

describe('the history an e-mail brings (ADR-0167 §6)', () => {
  const HISTORY = '________________________________\nDe: Marco Díaz <marco@acme.example>\nEnviado: 17 dic 2026 11:40\nAsunto: Factura\n\nSe envió una sola vez.\n\nDe: Ana Rojas <ana@acme.example>\nEnviado: 17 dic 2026 9:12\nAsunto: Factura\n\nAparece dos veces.';
  const emailed = (id: string, own: string, overrides: Record<string, unknown> = {}) => {
    const body = `${own}${HISTORY}`;
    const span = (words: string) => ({ start: body.indexOf(words), length: words.length });
    const [marco, ana] = [own.length, body.indexOf('De: Ana')];
    const quotedMessages = [
      { start: marco, length: ana - marco, textStart: body.indexOf('\nSe envió'), depth: 0, author: span('Marco Díaz'), date: span('17 dic 2026 11:40') },
      { start: ana, length: body.length - ana, textStart: body.indexOf('\nAparece'), depth: 0, author: span('Ana Rojas'), date: span('17 dic 2026 9:12') },
    ];
    return { ...ticket().messages[0]!, id, body, email: { senderAuthenticated: true, quoteStart: own === '' ? null : marco, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [], quotedMessages, ...overrides } };
  };
  const histories = (wrapper: ReturnType<typeof make>) => wrapper.findAll('[data-part="email-history"]');

  it('shows it open above the message that opened the ticket, oldest first, saying each is quoted and not verified', () => {
    const wrapper = make({ messages: [emailed('m1', 'Sumo a soporte.\n\n')] });
    const [history] = histories(wrapper);
    expect(history!.get('[data-part="history-title"]').text()).toBe('Historial del correo');
    expect(history!.get('[data-part="history-count"]').text()).toBe('2 mensajes anteriores a este ticket');
    expect(history!.findAll('[data-part="quoted-message"]').map((item) => ['quoted-author', 'quoted-mark', 'quoted-date', 'quoted-body'].map((part) => item.get(`[data-part="${part}"]`).text()))).toEqual([
      ['Ana Rojas', 'citado', '17 dic 2026 9:12', 'Aparece dos veces.'],
      ['Marco Díaz', 'citado', '17 dic 2026 11:40', 'Se envió una sola vez.'],
    ]);
    expect(history!.text()).toContain('Autores y fechas vienen del texto del correo, sin verificar.');
    expect(history!.element.compareDocumentPosition(wrapper.get('article.message').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('leaves the message with its own words: no quote and no history folded under it', () => {
    const article = make({ messages: [emailed('m1', 'Sumo a soporte.\n\n')] }).get('article.message');
    expect(article.get('[data-part="body"]').text()).toBe('Sumo a soporte.');
    expect(article.find('[data-part="quoted"]').exists()).toBe(false);
    expect(article.find('[data-part="customer-signature"]').exists()).toBe(false);
  });

  it('folds the signature of the message before its history', () => {
    const own = 'Sumo a soporte.\n\nAna Rojas\nComercial\n\n';
    const article = make({ messages: [emailed('m1', own, { signatureStart: own.indexOf('Ana') })] }).get('article.message');
    expect(article.get('[data-part="customer-signature"] .message__body').text()).toBe('Ana Rojas\nComercial');
  });

  it('is closed on the next messages, whose history is usually in the ticket, and opens and closes with its button', async () => {
    const wrapper = make({ messages: [{ ...ticket().messages[0]!, id: 'm0' }, emailed('m1', 'Sigue igual.\n\n')] });
    const [history] = histories(wrapper);
    expect(history!.get('[data-part="history-count"]').text()).toBe('2 mensajes citados en este correo');
    const button = history!.get('button');
    expect([button.text(), button.attributes('aria-expanded'), history!.findAll('[data-part="quoted-message"]').length]).toEqual(['Mostrar', 'false', 0]);
    await button.trigger('click');
    expect([button.text(), button.attributes('aria-expanded'), history!.findAll('[data-part="quoted-message"]').length]).toEqual(['Ocultar', 'true', 2]);
  });

  it('says so when the e-mail only forwards the history, and names an author it does not know', () => {
    const base = emailed('m1', '');
    const quotedMessages = base.email.quotedMessages.map((message) => ({ ...message, author: null, date: null }));
    const wrapper = make({ messages: [{ ...base, email: { ...base.email, quotedMessages } }] });
    expect(wrapper.get('article.message [data-part="body"]').text()).toBe('Solo reenvió el historial, sin agregar texto.');
    expect(wrapper.get('[data-part="quoted-author"]').text()).toBe('Autor sin identificar');
    expect(wrapper.find('[data-part="quoted-date"]').exists()).toBe(false);
  });

  it('draws an e-mail without separated messages as before', () => {
    const wrapper = make({ messages: [emailed('m1', 'Hola\n\n', { quotedMessages: undefined })] });
    expect(histories(wrapper)).toHaveLength(0);
    expect(wrapper.get('[data-part="quoted"] summary').text()).toBe('Mostrar texto citado');
  });
});
