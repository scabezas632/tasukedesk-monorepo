import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { StatusCategory } from '../../../../../shared/kernel/status-category.js';
import { ZendeskAttachmentSource } from '../zendesk-attachment.source.js';
import { parseZendeskMapping } from '../zendesk-mapping.js';
import { ZendeskTicketSource, zendeskCommentBody, zendeskCommentLayout } from '../zendesk-ticket.source.js';
import type { ZendeskReadOptions, ZendeskTicketItem } from '../zendesk-ticket.source.js';
import { ZendeskClient } from '../zendesk.client.js';
import type { ExportPosition, ZendeskFailure } from '../zendesk.client.js';
import { zendeskCommentSchema } from '../zendesk.schemas.js';
import type { ZendeskComment } from '../zendesk.schemas.js';
import { importedExternalId } from '../../../../domain/ticket.js';
import {
  AGENT,
  BRAND_ID,
  CONNECTION,
  FakeZendesk,
  GROUP_ID,
  PRODUCT_ID,
  REQUESTER,
  STATUS_ID,
  TEAM_ID,
  at,
  commentsPage,
  fakeSleeper,
  incrementalPage as exportPage,
  json,
  notificationsPage,
  zdComment,
  zdTicket,
} from './fake-zendesk.js';

const INCREMENTAL = '/api/v2/incremental/tickets/cursor.json';
const USERS = '/api/v2/users/show_many.json';
const NOTIFICATIONS = '/api/v2/email_notifications.json';

type ZendeskAttachment = NonNullable<ZendeskComment['attachments']>[number];
type Outcome = { readonly items: ZendeskTicketItem[]; readonly cursors: string[]; readonly failure?: ZendeskFailure };

describe('zendeskCommentBody', () => {
  it('keeps plain text when Zendesk sends plain_body', () => {
    expect(zendeskCommentBody({ plain_body: 'Hello there', html_body: '<p>ignored</p>', body: 'ignored' })).toBe('Hello there');
  });

  it('turns html_body into text when plain_body is missing', () => {
    expect(zendeskCommentBody({ plain_body: null, html_body: '<p>We are on it</p>', body: 'ignored' })).toBe('We are on it');
  });

  it('decodes non-breaking spaces from HTML or entity escapes', () => {
    expect(zendeskCommentBody({ plain_body: null, html_body: '<p>Line one&nbsp;Line two</p>', body: null })).toBe('Line one\u00a0Line two');
    expect(zendeskCommentBody({ plain_body: 'Before&nbsp;after', body: null })).toBe('Before\u00a0after');
  });

  it('keeps tag-like text in plain_body as customer text, never HTML to strip', () => {
    const plain = 'Hi team,\n\nThe page shows <script>alert(1)</script> in the footer.\n  Our type is Array<string> & Map<K, V>.\n\n\n<style>p { color: red }</style>\nThanks';
    expect(zendeskCommentBody({ plain_body: plain, html_body: '<p>ignored</p>', body: null })).toBe(
      'Hi team,\n\nThe page shows <script>alert(1)</script> in the footer.\n  Our type is Array<string> & Map<K, V>.\n\n<style>p { color: red }</style>\nThanks',
    );
  });

  // ADR-0105 \u00a71: the plain_body of an e-mail comes with whitespace-only lines and trailing spaces that a PLAIN body would show as large gaps.
  it('drops the trailing spaces and whitespace-only lines of an e-mail, leaving at most one empty line between paragraphs', () => {
    const plain =
      'Srs. soporte buenos d\u00edas, estamos presentando error al acceder a la siguiente API \n \n\n\n \n \nhttps://gateway.example.test/project/v1.1/project/?includeImages=false \n \n\n\n \n \nrecibimos este error \n \n\n\n \n \n \n \n\n\n \n \nAtento a sus comentarios';
    expect(zendeskCommentBody({ plain_body: plain, body: null })).toBe(
      'Srs. soporte buenos d\u00edas, estamos presentando error al acceder a la siguiente API\n\nhttps://gateway.example.test/project/v1.1/project/?includeImages=false\n\nrecibimos este error\n\nAtento a sus comentarios',
    );
  });

  it('turns CRLF and CR line endings into LF', () => {
    expect(zendeskCommentBody({ plain_body: 'Line one\r\nLine two\rLine three \r\n\r\n\r\nLine four', body: null })).toBe('Line one\nLine two\nLine three\n\nLine four');
  });

  it('drops trailing non-breaking and other Unicode spaces, escaped or not, but keeps them inside a line', () => {
    expect(zendeskCommentBody({ plain_body: 'Hello&nbsp;\nWorld\u00a0\u2003\t\n&nbsp;&nbsp;\nA\u00a0B\u3000', body: null })).toBe('Hello\nWorld\n\nA\u00a0B');
  });

  it('keeps the indentation of a line and the spaces between words', () => {
    expect(zendeskCommentBody({ plain_body: '\n \n  indented  first line\n\tcode  block\n\n \n', body: null })).toBe('  indented  first line\n\tcode  block');
  });

  it('falls back to html_body when plain_body has nothing but whitespace, and normalizes what the HTML turns into', () => {
    expect(zendeskCommentBody({ plain_body: ' \n \n', html_body: '<p>One&nbsp;</p><p>&nbsp;</p><p><br></p><p>Two</p>', body: 'ignored' })).toBe('One\n\nTwo');
  });

  it('takes body as text, not HTML, when neither plain_body nor html_body is there', () => {
    expect(zendeskCommentBody({ plain_body: null, html_body: null, body: 'Use <b>tags</b> &amp; Array<string> \n \n\n\n**Thanks**\n' })).toBe('Use <b>tags</b> & Array<string>\n\n**Thanks**');
    expect(zendeskCommentBody({ plain_body: '', body: 'Hello **there**' })).toBe('Hello **there**');
    expect(zendeskCommentBody({ plain_body: null, html_body: null, body: null })).toBe('');
  });

  it('decodes the entity escapes Zendesk leaves in plain_body without parsing it as HTML', () => {
    expect(zendeskCommentBody({ plain_body: 'Tom &amp; Jerry\n\n<b>bold</b>&nbsp;x &#169; &#x263A; &bogus; &amp', body: null })).toBe(
      'Tom & Jerry\n\n<b>bold</b>\u00a0x \u00a9 \u263a &bogus; &amp',
    );
  });
});

// ADR-0105 §4: only `html_body` says where a pasted image stood; an `<img>` is matched to an inline image of the same comment, or leaves nothing.
describe('zendeskCommentLayout', () => {
  const url = (token: string, name: string) => `https://acme.zendesk.com/attachments/token/${token}/?name=${name}`;
  const inlineFile = (id: number, override: Partial<ZendeskAttachment> = {}): ZendeskAttachment => ({ id, file_name: `image${id}.png`, content_type: 'image/png', size: 100, content_url: url(`t${id}`, `image${id}.png`), inline: true, ...override });
  const layoutOf = (html: string, attachments: ZendeskAttachment[]) => zendeskCommentLayout({ html_body: html, attachments });
  const image = (sourceId: string, alt: string) => ({ kind: 'IMAGE', sourceId, alt });
  const text = (value: string) => ({ kind: 'TEXT', text: value });

  it('places an image whose src is the content_url of an inline image of the comment, with the alt of the <img>, and keeps the text without it as the body', () => {
    expect(layoutOf(`<p>Me sale este error:</p><p><img src="${url('t1', 'image1.png')}" alt="Captura del error"></p><p>Gracias</p>`, [inlineFile(1)])).toEqual({
      body: 'Me sale este error:\n\nGracias',
      layout: [text('Me sale este error:\n\n'), image('1', 'Captura del error'), text('\n\nGracias')],
    });
  });

  it('matches by the mapped_content_url, then by the attachment token, then by a file name no other inline image of the comment has', () => {
    const mapped = inlineFile(1, { mapped_content_url: 'https://help.acme.example/attachments/token/t1/?name=image1.png' });
    expect(layoutOf('<img src="https://help.acme.example/attachments/token/t1/?name=image1.png">', [mapped])?.layout).toEqual([image('1', 'image1.png')]);
    expect(layoutOf('<img src="https://acme.zendesk.com/attachments/token/t2/?name=other.png&amp;size=large">', [inlineFile(1), inlineFile(2)])?.layout).toEqual([image('2', 'image2.png')]);
    expect(layoutOf('<img src="https://acme.zendesk.com/images/x?name=Mi%20foto.png">', [inlineFile(3, { file_name: 'Mi foto.png' })])?.layout).toEqual([image('3', 'Mi foto.png')]);
  });

  it('does not match by a file name two inline images of the comment share, nor an image that is not inline', () => {
    const twins = [inlineFile(1, { file_name: 'image.png' }), inlineFile(2, { file_name: 'image.png' })];
    expect(layoutOf('<p>a</p><img src="https://cdn.example/x?name=image.png">', twins)).toBeUndefined();
    expect(layoutOf(`<img src="${url('t1', 'image1.png')}">`, [inlineFile(1, { inline: false })])).toBeUndefined();
  });

  it('leaves nothing of an <img> that matches no inline image, closing the gap it leaves', () => {
    expect(layoutOf(`<p>Ver <img src="https://tracker.example/p.gif"> aquí <img src="${url('t1', 'image1.png')}"></p><p><img src="https://cdn.example/logo.png"></p><p>Chao</p>`, [inlineFile(1)])).toEqual({
      body: 'Ver aquí\n\nChao',
      layout: [text('Ver aquí '), image('1', 'image1.png'), text('\n\nChao')],
    });
  });

  it('is none when no <img> matches, there is no HTML, or no inline image: the text then follows plain_body (§1, §2)', () => {
    expect(layoutOf('<p>Hola <img src="https://cdn.example/logo.png"></p>', [inlineFile(1)])).toBeUndefined();
    expect(layoutOf('<p>Hola</p>', [inlineFile(1)])).toBeUndefined();
    expect(zendeskCommentLayout({ html_body: null, attachments: [inlineFile(1)] })).toBeUndefined();
    expect(layoutOf(`<img src="${url('t1', 'image1.png')}">`, [])).toBeUndefined();
  });

  it('normalizes the whitespace with the images in place: an image alone on a line keeps it, runs of empty lines become one (§1)', () => {
    const html = `<div>Hola&nbsp;&nbsp;</div><div><br></div><div><br></div><div><img src="${url('t1', 'image1.png')}" alt="  dos\n líneas "> </div><div><br></div><div>Chao</div>`;
    expect(layoutOf(html, [inlineFile(1)])).toEqual({ body: 'Hola\n\nChao', layout: [text('Hola\n\n'), image('1', 'dos líneas'), text('\n\nChao')] });
  });

  // ADR-0108 §5: a link of the HTML is a part of its own, its text and its address, where its text and address agree; any other stays text.
  it('makes a part of each link whose text and http/https address agree, keeping the body as text with the address', () => {
    const html = `<p>Lee <a href="https://a.example/guia">la guía</a> o <a href="mailto:x@y.example">escribe</a>:</p><p><img src="${url('t1', 'image1.png')}"></p>`;
    expect(layoutOf(html, [inlineFile(1)])).toEqual({
      body: 'Lee la guía [https://a.example/guia] o escribe [x@y.example]:',
      layout: [text('Lee '), { kind: 'LINK', text: 'la guía', href: 'https://a.example/guia' }, text(' o escribe [x@y.example]:\n\n'), image('1', 'image1.png')],
    });
  });

  it('may be images only, and then the body has no text', () => {
    expect(layoutOf(`<img src="${url('t1', 'image1.png')}"><img src="${url('t1', 'image1.png')}">`, [inlineFile(1)])).toEqual({ body: '', layout: [image('1', 'image1.png'), image('1', 'image1.png')] });
  });
});

// ADR-0109 §1: the source hands over a file by `String(attachment.id)`, and its row keeps that id namespaced (`zendesk:<id>`). The schema takes an id only as
// a safe integer, whose decimal text is always one; a number beyond them would read `1e+21`, which `importedExternalId` refuses.
describe('the id of a Zendesk attachment', () => {
  const commentWith = (id: number) => zendeskCommentSchema.safeParse(zdComment({ attachments: [{ id, file_name: 'a.png', content_type: 'image/png', size: 1, content_url: 'https://acme.zendesk.com/attachments/token/a/?name=a.png' }] }));

  it.each([1, 37_453_210_987_654, Number.MAX_SAFE_INTEGER])('takes %d, whose text an imported file keeps as its id', (id) => {
    expect(commentWith(id).success).toBe(true);
    expect(importedExternalId('ZENDESK', String(id))).toBe(`zendesk:${id}`);
  });

  it.each([1e21, 2 ** 53, 1.5])('refuses %d: a file could not be told by it', (id) => {
    expect(commentWith(id).success).toBe(false);
  });
});

describe('ZendeskTicketSource', () => {
  let zendesk: FakeZendesk;
  let source: ZendeskTicketSource;
  let attachments: ZendeskAttachmentSource;

  const mapping = parseZendeskMapping({
    brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'support@acme.example' } },
    groups: { [GROUP_ID]: TEAM_ID },
    customStatuses: { '9001': STATUS_ID },
  }).unwrap();

  /** Every ticket of the export page: what `/api/v2/tickets/{id}.json` answers when the engine asks for it again. */
  let exported: Map<number, Record<string, unknown>>;
  const incrementalPage = (pageTickets: Array<Record<string, unknown>>, afterCursor: string | null, endOfStream: boolean) => {
    for (const ticket of pageTickets) exported.set(Number(ticket['id']), ticket);
    return exportPage(pageTickets, afterCursor, endOfStream);
  };

  /** The export as the engine reads it (ADR-0079 §4): the heads of each page, then each ticket not left out asked again by its id. */
  async function read(options: ZendeskReadOptions & { readonly start: ExportPosition }): Promise<Outcome> {
    const items: ZendeskTicketItem[] = [];
    const cursors: string[] = [];
    let position: ExportPosition = options.start;
    for (;;) {
      const page = await source.page(position, options);
      if (page.isErr()) return { items, cursors, failure: page.unwrapErr() };
      const { tickets: heads, afterCursor, endOfStream } = page.unwrap();
      for (const head of heads) {
        if (head.leftOut !== undefined) {
          items.push({ kind: 'SKIPPED', sourceId: head.zendeskId, reason: head.leftOut });
          continue;
        }
        const item = await source.ticketById(head.zendeskId, options);
        if (item.isErr()) return { items, cursors, failure: item.unwrapErr() };
        items.push(item.unwrap());
      }
      if (afterCursor === null || endOfStream) return { items, cursors: afterCursor === null ? cursors : [...cursors, afterCursor] };
      cursors.push(afterCursor);
      position = { cursor: afterCursor };
    }
  }
  const tickets = (outcome: Outcome) => outcome.items.flatMap((item) => (item.kind === 'TICKET' ? [item.record] : []));
  const skipped = (outcome: Outcome) => outcome.items.flatMap((item) => (item.kind === 'SKIPPED' ? [[item.sourceId, item.reason]] : []));

  /** A ticket with no comments, notifications or side conversations, so a test only arranges what it is about. */
  function quietTicket(id: number): void {
    zendesk
      .on(at(`/api/v2/tickets/${id}/comments.json`), json(commentsPage([])))
      .on(at(NOTIFICATIONS, { 'filter[ticket_id]': String(id) }), json(notificationsPage([])))
      .on(at(`/api/v2/tickets/${id}/side_conversations.json`), json({ side_conversations: [] }));
  }

  beforeEach(() => {
    const clock = new FakeClock();
    zendesk = new FakeZendesk();
    exported = new Map();
    zendesk.on(
      (url) => /^\/api\/v2\/tickets\/\d+\.json$/.test(url.pathname),
      (url) => {
        const ticket = exported.get(Number(/(\d+)\.json$/.exec(url.pathname)?.[1]));
        return ticket === undefined ? new Response('{}', { status: 404 }) : new Response(JSON.stringify({ ticket }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    );
    const client = new ZendeskClient(CONNECTION, { clock, sleep: fakeSleeper(clock).sleep, fetchImpl: zendesk.fetch });
    attachments = new ZendeskAttachmentSource(client);
    source = new ZendeskTicketSource({ client, mapping, attachments });
    zendesk.on(at(USERS), json({ users: [REQUESTER, AGENT] }));
  });

  it('normalizes an open ticket with its comments, authors, notification ids, files and side conversations', async () => {
    zendesk
      .on(at(INCREMENTAL), json(incrementalPage([zdTicket({ custom_status_id: 9001 })], 'c1', true)))
      .on(
        at('/api/v2/tickets/101/comments.json'),
        json(
          commentsPage([
            zdComment({
              id: 5001,
              author_id: 1,
              attachments: [{ id: 77, file_name: 'screen.png', content_type: 'image/png', size: 2048, content_url: 'https://acme.zendesk.com/attachments/token/abc/?name=screen.png' }],
            }),
            zdComment({ id: 5002, author_id: 2, public: true, plain_body: null, html_body: '<p>We are on it</p>', body: 'We are on it', created_at: '2026-09-01T12:00:00Z' }),
            zdComment({ id: 5003, author_id: 2, public: false, plain_body: 'Internal note', created_at: '2026-09-01T13:00:00Z' }),
          ]),
        ),
      )
      .on(
        at(NOTIFICATIONS, { 'filter[ticket_id]': '101' }),
        json(
          notificationsPage([
            { ticket_id: 101, comment_id: 5002, message_id: '<abc@zendesk.com>' },
            { ticket_id: 101, comment_id: 5002, message_id: 'def@zendesk.com' },
            { ticket_id: 101, comment_id: 5003, message_id: '<internal@zendesk.com>' },
            { ticket_id: 101, comment_id: null, message_id: '<orphan@zendesk.com>' },
          ]),
        ),
      )
      .on(at('/api/v2/tickets/101/side_conversations.json'), json({ side_conversations: [{ id: 'a' }, { id: 'b' }] }));

    const outcome = await read({ start: { startTime: new Date('2026-01-01T00:00:00Z') }, includeClosed: false });

    expect(outcome.failure).toBeUndefined();
    expect(tickets(outcome)).toEqual([
      {
        system: 'ZENDESK',
        sourceId: '101',
        productId: PRODUCT_ID,
        ownerTeamId: TEAM_ID,
        statusCategory: StatusCategory.OPEN,
        statusId: STATUS_ID,
        subject: 'Cannot log in',
        priority: 'HIGH',
        mailboxAddress: 'support@acme.example',
        requester: { email: 'ana@customer.example', name: 'Ana Customer' },
        assigneeEmail: 'bruno@acme.example',
        createdAt: new Date('2026-09-01T10:00:00Z'),
        statusChangedAt: new Date('2026-09-02T11:00:00Z'),
        sideConversationCount: 2,
        comments: [
          {
            sourceId: '5001',
            public: true,
            author: { kind: 'END_USER', email: 'ana@customer.example', name: 'Ana Customer' },
            body: 'Hello there',
            createdAt: new Date('2026-09-01T10:00:00Z'),
            notificationMessageIds: [],
            attachments: [{ sourceId: '77', fileName: 'screen.png', contentType: 'image/png', size: 2048 }],
          },
          {
            sourceId: '5002',
            public: true,
            author: { kind: 'AGENT', email: 'bruno@acme.example', name: 'Bruno Agent' },
            body: 'We are on it',
            createdAt: new Date('2026-09-01T12:00:00Z'),
            notificationMessageIds: ['abc@zendesk.com', 'def@zendesk.com'],
            attachments: [],
          },
          {
            sourceId: '5003',
            public: false,
            author: { kind: 'AGENT', email: 'bruno@acme.example', name: 'Bruno Agent' },
            body: 'Internal note',
            createdAt: new Date('2026-09-01T13:00:00Z'),
            notificationMessageIds: [],
            attachments: [],
          },
        ],
      },
    ]);
    expect(outcome.cursors).toEqual(['c1']);
    expect(attachments.knows('77')).toBe(true);
  });

  // ADR-0105 §3: an inline image is one more file of its comment, listed last so the limits drop it before a file the customer attached.
  it('imports the inline images of a comment as its files, after the ones the customer attached, each group in Zendesk order', async () => {
    const file = (id: number, inline?: boolean | null) => ({
      id,
      file_name: `file-${id}.png`,
      content_type: 'image/png',
      size: 100 + id,
      content_url: `https://acme.zendesk.com/attachments/token/t${id}/?name=file-${id}.png`,
      ...(inline === undefined ? {} : { inline }),
    });
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket()], 'c1', true)));
    quietTicket(101);
    zendesk.on(at('/api/v2/tickets/101/comments.json'), json(commentsPage([zdComment({ attachments: [file(1, true), file(2, false), file(3, true), file(4), file(5, null)] })])));

    const outcome = await read({ start: { startTime: new Date('2026-01-01T00:00:00Z') }, includeClosed: false });

    expect(tickets(outcome)[0]?.comments[0]?.attachments).toEqual(
      // ADR-0106 §3: the inline ones say so, the only files a re-sync downloads (the others were imported before).
      [2, 4, 5, 1, 3].map((id) => ({ sourceId: String(id), fileName: `file-${id}.png`, contentType: 'image/png', size: 100 + id, ...(id === 1 || id === 3 ? { inline: true } : {}) })),
    );
    expect([1, 2, 3, 4, 5].every((id) => attachments.knows(String(id)))).toBe(true); // each one downloaded like any other file
  });

  // ADR-0105 §4: a comment with an <img> that shows one of its inline images takes its text from html_body, with the place of the image; any other keeps plain_body.
  it('hands over the layout of a comment whose html_body shows one of its inline images, its body being that text without the image', async () => {
    const screenshot = { id: 7, file_name: 'image001.png', content_type: 'image/png', size: 100, content_url: 'https://acme.zendesk.com/attachments/token/t7/?name=image001.png', inline: true };
    const html = `<p>Me sale esto:</p><p><img src="${screenshot.content_url}" alt="error"></p><p>Gracias</p>`;
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket()], 'c1', true)));
    quietTicket(101);
    zendesk.on(
      at('/api/v2/tickets/101/comments.json'),
      json(commentsPage([zdComment({ id: 1, plain_body: 'Me sale esto:\n\n[image001.png]\n\nGracias', html_body: html, attachments: [screenshot] }), zdComment({ id: 2, plain_body: 'Sin imagen', html_body: '<p>Sin <b>imagen</b></p>', attachments: [] })])),
    );

    const [first, second] = tickets(await read({ start: { startTime: new Date('2026-01-01T00:00:00Z') }, includeClosed: false }))[0]?.comments ?? [];

    expect(first).toMatchObject({ body: 'Me sale esto:\n\nGracias', layout: [{ kind: 'TEXT', text: 'Me sale esto:\n\n' }, { kind: 'IMAGE', sourceId: '7', alt: 'error' }, { kind: 'TEXT', text: '\n\nGracias' }], attachments: [{ sourceId: '7' }] });
    expect(second?.body).toBe('Sin imagen');
    expect(second).not.toHaveProperty('layout');
  });

  // ADR-0108 §5: the links of html_body mark the text stored, when that text has the address right after the link's text.
  it('hands over the link marks of the stored text: the text html_body gives, never a plain_body without the address', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket()], 'c1', true)));
    quietTicket(101);
    const html = '<p>Lee <a href="https://a.example/guia">la guía</a></p>';
    zendesk.on(
      at('/api/v2/tickets/101/comments.json'),
      json(commentsPage([zdComment({ id: 1, plain_body: '', html_body: html, attachments: [] }), zdComment({ id: 2, plain_body: 'Lee la guía', html_body: html, attachments: [] }), zdComment({ id: 3, plain_body: 'Lee la guía <https://a.example/guia>', html_body: html, attachments: [] })])),
    );

    const [fromHtml, plain, plainWithAddress] = tickets(await read({ start: { startTime: new Date('2026-01-01T00:00:00Z') }, includeClosed: false }))[0]?.comments ?? [];

    expect(fromHtml).toMatchObject({ body: 'Lee la guía [https://a.example/guia]', links: [{ start: 4, length: 7, hiddenStart: 11, hiddenLength: 25, href: 'https://a.example/guia' }] });
    expect(plain?.body).toBe('Lee la guía');
    expect(plain).not.toHaveProperty('links');
    expect(plainWithAddress).toMatchObject({ body: 'Lee la guía <https://a.example/guia>', links: [{ start: 4, length: 7, hiddenStart: 11, hiddenLength: 25, href: 'https://a.example/guia' }] });
  });

  it.each([
    ['new', StatusCategory.NEW],
    ['open', StatusCategory.OPEN],
    ['pending', StatusCategory.WAITING_CUSTOMER],
    ['hold', StatusCategory.ON_HOLD],
    ['solved', StatusCategory.SOLVED],
    ['closed', StatusCategory.CLOSED],
  ])('maps the Zendesk status %s to the %s category', async (status, category) => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ status })], 'c1', true)));
    quietTicket(101);

    const [record] = tickets(await read({ start: { cursor: 'c0' }, includeClosed: true }));

    expect(record?.statusCategory).toBe(category);
    expect(record).not.toHaveProperty('statusId');
  });

  it('leaves solved and closed tickets out unless closed ones are included', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1, status: 'pending' }), zdTicket({ id: 2, status: 'solved' }), zdTicket({ id: 3, status: 'closed' })], 'c1', true)));
    for (const id of [1, 2, 3]) quietTicket(id);

    const openOnly = await read({ start: { cursor: 'c0' }, includeClosed: false });

    expect(tickets(openOnly).map((record) => record.sourceId)).toEqual(['1']);
    expect(skipped(openOnly)).toEqual([
      ['2', 'not_open'],
      ['3', 'not_open'],
    ]);
    expect(zendesk.requestsTo('/api/v2/tickets/2/comments.json')).toHaveLength(0);
  });

  // ADR-0078 §1, §10: a ticket solved in Zendesk after an earlier pass imported it is still refreshed; one never imported stays left out.
  it('hands over a solved or closed ticket an earlier pass imported, only to refresh it, and asks before reading anything else of it', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 2, status: 'solved' }), zdTicket({ id: 3, status: 'closed' }), zdTicket({ id: 5, status: 'solved', brand_id: 999 })], 'c1', true)));
    for (const id of [2, 3]) quietTicket(id);
    const asked: Array<{ productId: string; sourceId: string }> = [];
    const wasImported = (ref: { productId: string; sourceId: string }) => {
      asked.push(ref);
      return Promise.resolve(ref.sourceId === '2');
    };

    const outcome = await read({ start: { cursor: 'c0' }, includeClosed: false, wasImported });

    expect(tickets(outcome).map((record) => [record.sourceId, record.statusCategory, record.onlyIfImported])).toEqual([['2', StatusCategory.SOLVED, true]]);
    expect(skipped(outcome)).toEqual([
      ['3', 'not_open'],
      ['5', 'not_open'],
    ]);
    expect(asked).toEqual([
      { productId: PRODUCT_ID, sourceId: '2' },
      { productId: PRODUCT_ID, sourceId: '3' },
      { productId: PRODUCT_ID, sourceId: '2' }, // asked again when the ticket is read by id to be imported
    ]);
    expect(zendesk.requestsTo('/api/v2/tickets/3/comments.json')).toHaveLength(0);
  });

  it('hands over every solved or closed ticket as any other when closed ones are included', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 2, status: 'solved' })], 'c1', true)));
    quietTicket(2);

    const [record] = tickets(await read({ start: { cursor: 'c0' }, includeClosed: true, wasImported: () => Promise.resolve(false) }));

    expect(record).not.toHaveProperty('onlyIfImported');
  });

  it('skips a deleted ticket', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 4, status: 'deleted' })], 'c1', true)));

    expect(skipped(await read({ start: { cursor: 'c0' }, includeClosed: true }))).toEqual([['4', 'deleted']]);
  });

  it('reports a ticket whose brand the mapping does not know, and goes on', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 5, brand_id: 999 }), zdTicket({ id: 6, brand_id: null }), zdTicket({ id: 8 })], 'c1', true)));
    quietTicket(8);

    const outcome = await read({ start: { cursor: 'c0' }, includeClosed: false });

    expect(skipped(outcome)).toEqual([
      ['5', 'unmapped_brand'],
      ['6', 'unmapped_brand'],
    ]);
    expect(tickets(outcome).map((record) => record.sourceId)).toEqual(['8']);
  });

  // ADR-0025, parent decision (T6): the help desk owns a ticket the mapping gives no team, so the import resolves it instead of leaving the ticket out.
  it('hands out a ticket without a group, or with a group the mapping does not name, with no owner team: the product\'s help desk takes it', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 6, group_id: 999 }), zdTicket({ id: 7, group_id: null }), zdTicket({ id: 8 })], 'c1', true)));
    for (const id of [6, 7, 8]) quietTicket(id);

    const outcome = await read({ start: { cursor: 'c0' }, includeClosed: false });

    expect(skipped(outcome)).toEqual([]);
    expect(tickets(outcome).map((record) => [record.sourceId, record.ownerTeamId])).toEqual([
      ['6', undefined],
      ['7', undefined],
      ['8', TEAM_ID],
    ]);
    expect(tickets(outcome)[0]).not.toHaveProperty('ownerTeamId');
  });

  it('walks every export page, handing out the cursor after each one, and resumes from a saved cursor', async () => {
    zendesk
      .on(at(INCREMENTAL, { start_time: '1767225600' }), json(incrementalPage([zdTicket({ id: 1 })], 'c1', false)))
      .on(at(INCREMENTAL, { cursor: 'c1' }), json(incrementalPage([zdTicket({ id: 2 })], 'c2', true)));
    quietTicket(1);
    quietTicket(2);

    const outcome = await read({ start: { startTime: new Date('2026-01-01T00:00:00Z') }, includeClosed: false });

    expect(tickets(outcome).map((record) => record.sourceId)).toEqual(['1', '2']);
    expect(outcome.cursors).toEqual(['c1', 'c2']);

    zendesk.requests.length = 0;
    const resumed = await read({ start: { cursor: 'c1' }, includeClosed: false });
    expect(tickets(resumed).map((record) => record.sourceId)).toEqual(['2']);
    expect(zendesk.requestsTo(INCREMENTAL).map((request) => request.url.searchParams.get('cursor'))).toEqual(['c1']);
  });

  it('asks for each user once per run, in one batch per ticket', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 }), zdTicket({ id: 2 })], 'c1', true)));
    quietTicket(1);
    quietTicket(2);
    zendesk.on(at('/api/v2/tickets/1/comments.json'), json(commentsPage([zdComment({ author_id: 1 }), zdComment({ id: 5002, author_id: 2 })])));

    await read({ start: { cursor: 'c0' }, includeClosed: false });

    const asked = zendesk.requestsTo(USERS).map((request) => request.url.searchParams.get('ids'));
    expect(asked).toEqual(['1,2']);
  });

  it('names an author Zendesk no longer knows by its id only, as an agent', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 })], 'c1', true)));
    quietTicket(1);
    zendesk.on(at('/api/v2/tickets/1/comments.json'), json(commentsPage([zdComment({ author_id: 404 })])));

    const [record] = tickets(await read({ start: { cursor: 'c0' }, includeClosed: false }));

    expect(record?.comments[0]?.author).toEqual({ kind: 'AGENT', name: 'Zendesk user 404' });
  });

  it('counts no side conversations when the account lacks the add-on, and stops asking after a 403', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 }), zdTicket({ id: 2 })], 'c1', true)));
    quietTicket(1);
    quietTicket(2);
    zendesk.on((url) => url.pathname.endsWith('/side_conversations.json'), json({ error: 'Forbidden' }, 403));

    const records = tickets(await read({ start: { cursor: 'c0' }, includeClosed: false }));

    expect(records.map((record) => record.sideConversationCount)).toEqual([0, 0]);
    expect(zendesk.requests.filter((request) => request.url.pathname.endsWith('/side_conversations.json'))).toHaveLength(1);
  });

  it('counts no side conversations when the endpoint answers 404', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 })], 'c1', true)));
    quietTicket(1);
    zendesk.on(at('/api/v2/tickets/1/side_conversations.json'), json({}, 404));

    expect(tickets(await read({ start: { cursor: 'c0' }, includeClosed: false }))[0]?.sideConversationCount).toBe(0);
  });

  it('reports a ticket that disappeared between the export and its comments', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 })], 'c1', true)));
    quietTicket(1);
    zendesk.on(at('/api/v2/tickets/1/comments.json'), json({}, 404));

    expect(skipped(await read({ start: { cursor: 'c0' }, includeClosed: false }))).toEqual([['1', 'gone']]);
  });

  it('ends quietly when the last page of the export carries no cursor', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([], null, true)));

    expect(await read({ start: { cursor: 'c0' }, includeClosed: false })).toEqual({ items: [], cursors: [] });
  });

  it('hands back the failure when Zendesk stays unavailable for a ticket, before the cursor of its page counts', async () => {
    zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 })], 'c1', true)));
    quietTicket(1);
    zendesk.on(at('/api/v2/tickets/1/comments.json'), json({}, 500));

    const outcome = await read({ start: { cursor: 'c0' }, includeClosed: false });

    expect(outcome.failure).toMatchObject({ kind: 'UNAVAILABLE', endpoint: 'ticket_comments' });
    expect(outcome.cursors).toEqual([]);
  });

  // ADR-0079 §4: the collection phase stores one export page as light heads; the import phase asks again for each ticket by its id.
  describe('heads of a page and one ticket by id (the batched run)', () => {
    it('hands out the heads of one page with its cursor, asking for no comment, user or notification', async () => {
      zendesk.on(
        at(INCREMENTAL, { cursor: 'c0' }),
        json(incrementalPage([zdTicket({ id: 1, created_at: '2026-09-01T10:00:00Z' }), zdTicket({ id: 2, status: 'deleted' }), zdTicket({ id: 3, brand_id: 999 }), zdTicket({ id: 4, status: 'weird' })], 'c1', false)),
      );

      const page = (await source.page({ cursor: 'c0' }, { includeClosed: false })).unwrap();

      expect(page).toEqual({
        afterCursor: 'c1',
        endOfStream: false,
        tickets: [
          { zendeskId: '1', createdAt: new Date('2026-09-01T10:00:00Z'), zendeskStatus: 'open', onlyIfImported: false },
          { zendeskId: '2', createdAt: new Date('2026-09-01T10:00:00Z'), zendeskStatus: 'deleted', onlyIfImported: false, leftOut: 'deleted' },
          { zendeskId: '3', createdAt: new Date('2026-09-01T10:00:00Z'), zendeskStatus: 'open', onlyIfImported: false, leftOut: 'unmapped_brand' },
          { zendeskId: '4', createdAt: new Date('2026-09-01T10:00:00Z'), zendeskStatus: 'weird', onlyIfImported: false, leftOut: 'unknown_status' },
        ],
      });
      expect(zendesk.requests.map((request) => request.url.pathname)).toEqual([INCREMENTAL]);
    });

    it('keeps a solved ticket an earlier pass imported, to refresh it, and leaves out the others', async () => {
      zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 7, status: 'solved' }), zdTicket({ id: 8, status: 'closed' })], 'c1', true)));
      const wasImported = (ticket: { readonly sourceId: string }) => Promise.resolve(ticket.sourceId === '7');

      const page = (await source.page({ cursor: 'c0' }, { includeClosed: false, wasImported })).unwrap();

      expect(page.tickets.map(({ zendeskId, onlyIfImported, leftOut }) => ({ zendeskId, onlyIfImported, leftOut }))).toEqual([
        { zendeskId: '7', onlyIfImported: true, leftOut: undefined },
        { zendeskId: '8', onlyIfImported: true, leftOut: 'not_open' },
      ]);
      expect(page.endOfStream).toBe(true);
    });

    // ADR-0079 «Actualización (2026-10-25)»: the cutoff is by creation; the export starts at it but answers older tickets updated since.
    it('leaves out a ticket created before the cutoff whatever its brand or status, never asking whether an earlier pass imported it', async () => {
      const cutoff = new Date('2026-06-01T00:00:00Z');
      zendesk.on(
        at(INCREMENTAL),
        json(
          incrementalPage(
            [
              zdTicket({ id: 1, created_at: '2026-05-31T23:59:59Z' }),
              zdTicket({ id: 2, created_at: '2026-06-01T00:00:00Z' }),
              zdTicket({ id: 3, created_at: '2026-01-01T00:00:00Z', status: 'solved' }),
              zdTicket({ id: 4, created_at: '2026-01-01T00:00:00Z', brand_id: 999 }),
              zdTicket({ id: 5, created_at: '2026-01-01T00:00:00Z', status: 'deleted' }),
              zdTicket({ id: 6, created_at: '2026-01-01T00:00:00Z', status: 'weird' }),
              zdTicket({ id: 7, created_at: '2026-07-01T00:00:00Z', brand_id: 999 }),
            ],
            'c1',
            true,
          ),
        ),
      );
      const asked: string[] = [];
      const wasImported = (ticket: { readonly sourceId: string }) => {
        asked.push(ticket.sourceId);
        return Promise.resolve(true);
      };

      const page = (await source.page({ startTime: cutoff }, { includeClosed: false, wasImported, createdSince: cutoff })).unwrap();

      expect(page.tickets.map(({ zendeskId, leftOut }) => [zendeskId, leftOut])).toEqual([
        ['1', 'created_before_start'],
        ['2', undefined],
        ['3', 'created_before_start'],
        ['4', 'created_before_start'],
        ['5', 'deleted'],
        ['6', 'unknown_status'],
        ['7', 'unmapped_brand'],
      ]);
      expect(asked).toEqual([]);
    });

    it('answers a ticket created before the cutoff as left out when it is read by id', async () => {
      zendesk.on(at('/api/v2/tickets/1.json'), json({ ticket: zdTicket({ id: 1, created_at: '2026-01-01T00:00:00Z' }) }));

      expect((await source.ticketById('1', { includeClosed: false, createdSince: new Date('2026-06-01T00:00:00Z') })).unwrap()).toEqual({ kind: 'SKIPPED', sourceId: '1', reason: 'created_before_start' });
      expect(zendesk.requestsTo('/api/v2/tickets/1/comments.json')).toHaveLength(0);
    });

    it('fails a page that says more follows but names no cursor', async () => {
      zendesk.on(at(INCREMENTAL), json(incrementalPage([zdTicket({ id: 1 })], null, false)));

      expect((await source.page({ cursor: 'c0' }, { includeClosed: false })).unwrapErr()).toEqual({ kind: 'MALFORMED', endpoint: 'incremental_tickets', issues: ['after_cursor: missing'] });
    });

    it('reads one ticket by id into its record', async () => {
      zendesk
        .on(at('/api/v2/tickets/1.json'), json({ ticket: zdTicket({ id: 1, custom_status_id: 9001 }) }))
        .on(at('/api/v2/tickets/1/comments.json'), json(commentsPage([zdComment({ id: 11 })])))
        .on(at(NOTIFICATIONS, { 'filter[ticket_id]': '1' }), json(notificationsPage([{ message_id: '<m-1@zendesk>', comment_id: 11 }])))
        .on(at('/api/v2/tickets/1/side_conversations.json'), json({ side_conversations: [{}, {}] }));

      const item = (await source.ticketById('1', { includeClosed: false })).unwrap();

      expect(item.kind).toBe('TICKET');
      expect(item.kind === 'TICKET' ? item.record : undefined).toMatchObject({
        sourceId: '1',
        productId: PRODUCT_ID,
        ownerTeamId: TEAM_ID,
        statusId: STATUS_ID,
        statusCategory: StatusCategory.OPEN,
        sideConversationCount: 2,
        comments: [{ sourceId: '11', notificationMessageIds: ['m-1@zendesk'] }],
      });
    });

    it('answers a ticket Zendesk no longer has, or one deleted since it was collected, as left out', async () => {
      zendesk.on(at('/api/v2/tickets/1.json'), json({}, 404)).on(at('/api/v2/tickets/2.json'), json({ ticket: zdTicket({ id: 2, status: 'deleted' }) }));

      expect((await source.ticketById('1', { includeClosed: false })).unwrap()).toEqual({ kind: 'SKIPPED', sourceId: '1', reason: 'gone' });
      expect((await source.ticketById('2', { includeClosed: false })).unwrap()).toEqual({ kind: 'SKIPPED', sourceId: '2', reason: 'deleted' });
    });

    it('hands back a failure of Zendesk as it is', async () => {
      zendesk.on(at('/api/v2/tickets/1.json'), json({}, 401));

      expect((await source.ticketById('1', { includeClosed: false })).unwrapErr()).toEqual({ kind: 'UNAUTHORIZED', endpoint: 'ticket', status: 401 });
    });
  });
});
