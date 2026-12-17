import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { AttachmentDownload, OpenAttachmentQuery } from '../../../ticketing/application/open-attachment.js';
import type { RecordAttachmentObtainedCommand } from '../../../ticketing/application/record-attachment-obtained.js';
import { redactionWith } from '../../../ticketing/application/ticket-text.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError, TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { MCP_INLINE_IMAGE_MAX_BYTES, MCP_TEXT_PAGE_CHARS } from '../../domain/mcp-attachment-delivery.js';
import type { McpAttachmentAccessQuery, McpAttachmentGrant } from '../mcp-attachment-access.js';
import { McpGetAttachment } from '../mcp-get-attachment.js';
import type { McpGetAttachmentQuery } from '../mcp-get-attachment.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const CUSTOMER = 'maria.customer@example.test';
const MARK = '[mark]';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const EXPIRES = new Date('2026-12-16T12:05:00.000Z');

const grant = (): McpAttachmentGrant => ({ ticketId: TICKET, productId: PRODUCT, visibility: 'PUBLIC', file: {} as never });

interface Options {
  readonly bytes?: Uint8Array;
  readonly mediaType?: string;
  readonly size?: number;
  readonly filename?: string;
  readonly granted?: boolean;
  readonly ticket?: Option<string>;
  readonly open?: DomainError;
  readonly recorded?: 'ok' | 'err';
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

function world(options: Options = {}) {
  const bytes = options.bytes ?? text('hello');
  const mediaType = options.mediaType ?? 'text/plain; charset=utf-8';
  const calls = { access: [] as McpAttachmentAccessQuery[], open: [] as OpenAttachmentQuery[], record: [] as RecordAttachmentObtainedCommand[], links: [] as { ticketId: string; attachmentId: string; origin: string; client: string }[], read: 0 };
  const get = new McpGetAttachment({
    facts: { idOfNumber: () => Promise.resolve(options.ticket ?? Some(TICKET)) },
    access: {
      check: (query) => {
        calls.access.push(query);
        return Promise.resolve(options.granted === false ? undefined : grant());
      },
    },
    open: {
      execute: (query): Promise<Result<AttachmentDownload, never>> => {
        calls.open.push(query);
        if (options.open !== undefined) return Promise.resolve(Err(options.open) as never);
        return Promise.resolve(
          Ok({
            filename: options.filename ?? 'error.log',
            contentType: mediaType,
            size: options.size ?? bytes.length,
            inlinable: false,
            // Counts a read only when a chunk is asked for: releasing the stream unread is not a read.
            content: {
              [Symbol.asyncIterator]: () => {
                const chunks = Readable.from([bytes])[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>;
                return {
                  next: () => {
                    calls.read += 1;
                    return chunks.next();
                  },
                  return: () => chunks.return?.() ?? Promise.resolve({ done: true as const, value: undefined }),
                };
              },
            },
          }),
        );
      },
    },
    link: {
      execute: (command) => {
        calls.links.push({ ticketId: command.ticketId, attachmentId: command.attachmentId, origin: command.origin, client: command.actor.viaMcpClient });
        return Promise.resolve({ url: 'https://desk.example.com/v1/mcp/attachment-downloads/tsd_x.y', expiresAt: EXPIRES });
      },
    },
    record: {
      execute: (command) => {
        calls.record.push(command);
        return Promise.resolve(options.recorded === 'err' ? Err(new TicketNotFoundError()) : Ok(undefined));
      },
    },
    texts: { redactionOf: () => Promise.resolve(redactionWith([CUSTOMER], MARK)) },
    content: { kindsInAnyOf: () => Promise.resolve(['attachments'] as const) },
  });
  const query = (extra: Partial<McpGetAttachmentQuery> = {}): McpGetAttachmentQuery => ({
    actor: agent,
    client: 'claude',
    scopes: ['mcp:tickets', 'mcp:attachments', 'mcp:conversation'],
    number: 'BIL-7',
    attachmentId: FILE,
    origin: 'https://desk.example.com',
    ...extra,
  });
  return { get, calls, query };
}

/**
 * ADR-0157 §2-§6: what `get_attachment` does behind the access check. The first page hands the link and leaves the fact in the history; a text file comes
 * inside the answer in pages of code points with the customer's e-mail replaced; a small raster image comes as an image; everything else by the link alone.
 */
describe('McpGetAttachment', () => {
  it('hands a text file as name, type, size, the single-use link and its first page, recording the fact once', async () => {
    const { get, calls, query } = world({ bytes: text(`Dear ${CUSTOMER}, the import failed`), mediaType: 'text/csv; charset=utf-8' });

    const delivery = expectOk(await get.execute(query()));

    expect(delivery).toEqual({
      name: 'error.log',
      type: 'text/csv; charset=utf-8',
      size: text(`Dear ${CUSTOMER}, the import failed`).length,
      download: { url: 'https://desk.example.com/v1/mcp/attachment-downloads/tsd_x.y', expiresAt: EXPIRES },
      text: { content: `Dear ${MARK}, the import failed`, offset: 0 },
    });
    expect(calls.access).toEqual([{ actor: agent, client: 'claude', scopes: ['mcp:tickets', 'mcp:attachments', 'mcp:conversation'], ticketId: TICKET, attachmentId: FILE }]);
    expect(calls.open).toEqual([{ actor: agent, ticketId: TICKET, attachmentId: FILE }]);
    expect(calls.links).toEqual([{ ticketId: TICKET, attachmentId: FILE, origin: 'https://desk.example.com', client: 'claude' }]);
    expect(calls.record.map(({ actor, ticketId, attachmentId }) => ({ client: actor.viaMcpClient, ticketId, attachmentId }))).toEqual([{ client: 'claude', ticketId: TICKET, attachmentId: FILE }]);
  });

  it('protects the file name like the conversation does: plain, the e-mail replaced', async () => {
    const { get, query } = world({ filename: `${CUSTOMER}\n.log` });
    expect(expectOk(await get.execute(query())).name).toBe(`${MARK} .log`);
  });

  it('pages the text by code points, never splitting a surrogate pair, with nextOffset while some is left', async () => {
    const page = MCP_TEXT_PAGE_CHARS;
    const body = `${'a'.repeat(page - 1)}😀${'b'.repeat(10)}`; // the emoji is one character, two UTF-16 units, right at the end of the first page
    const { get, query } = world({ bytes: text(body) });

    const first = expectOk(await get.execute(query()));
    expect(first.text).toEqual({ content: `${'a'.repeat(page - 1)}😀`, offset: 0, nextOffset: page });
    const second = expectOk(await get.execute(query({ offset: page })));
    expect(second.text).toEqual({ content: 'b'.repeat(10), offset: page });
    expect(second.text).not.toHaveProperty('nextOffset');
  });

  it('an email straddling a page boundary is replaced in both pages', async () => {
    const body = `${'a'.repeat(MCP_TEXT_PAGE_CHARS - 5)}${CUSTOMER}${'b'.repeat(100)}`;
    const { get, query } = world({ bytes: text(body) });
    const first = expectOk(await get.execute(query())).text;
    const second = expectOk(await get.execute(query({ offset: MCP_TEXT_PAGE_CHARS }))).text;
    expect(first?.content).not.toContain('maria');
    expect(second?.content).not.toContain('customer');
    // The mark itself may be cut by the page; the two pages together carry it once.
    expect(`${first?.content}${second?.content}`.split(MARK).length - 1).toBe(1);
  });

  describe.each([
    ['a UTF-16LE text file with a BOM', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`log ${CUSTOMER} ñ`, 'utf16le')])],
    ['a UTF-16BE text file with a BOM', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(`log ${CUSTOMER} ñ`, 'utf16le').swap16()])],
    ['a UTF-16LE text file without a BOM', Buffer.from(`log ${CUSTOMER} ñ`, 'utf16le')],
    ['a Windows-1252 text file', Buffer.from(`log ${CUSTOMER} \u00f1`, 'latin1')],
  ])('%s', (_name, bytes) => {
    it('has its email replaced and its accented characters kept', async () => {
      const { get, query } = world({ bytes });
      expect(expectOk(await get.execute(query())).text?.content).toBe(`log ${MARK} ñ`);
    });
  });

  it('counts the offset in characters, not in UTF-16 units: an offset after an emoji starts after it', async () => {
    const { get, query } = world({ bytes: text('😀😀abc') });
    expect(expectOk(await get.execute(query({ offset: 2 }))).text).toEqual({ content: 'abc', offset: 2 });
  });

  it('gives the link and the fact only with the first page: a later page carries neither and records nothing', async () => {
    const { get, calls, query } = world({ bytes: text('x'.repeat(MCP_TEXT_PAGE_CHARS + 5)) });

    const later = expectOk(await get.execute(query({ offset: MCP_TEXT_PAGE_CHARS })));

    expect(later).not.toHaveProperty('download');
    expect(calls.links).toEqual([]);
    expect(calls.record).toEqual([]);
    const explicitZero = world({ bytes: text('abc') });
    expect(expectOk(await explicitZero.get.execute(explicitZero.query({ offset: 0 }))).download).toBeDefined();
    expect(explicitZero.calls.record).toHaveLength(1);
  });

  it('refuses an offset past the end of the text, or on a file that is not text, as invalid arguments, recording nothing', async () => {
    const past = world({ bytes: text('abc') });
    expect((await past.get.execute(past.query({ offset: 3 }))).unwrapErr()).toEqual({ kind: 'invalid_offset' });
    const binary = world({ bytes: new Uint8Array([1, 2, 3]), mediaType: 'application/pdf' });
    expect((await binary.get.execute(binary.query({ offset: 1 }))).unwrapErr()).toEqual({ kind: 'invalid_offset' });
    expect([...past.calls.record, ...binary.calls.record, ...past.calls.links, ...binary.calls.links]).toEqual([]);
  });

  it('gives a small PNG, JPEG, GIF or WebP also as an image, in base64, with its link', async () => {
    for (const mediaType of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      const { get, query } = world({ bytes: new Uint8Array([1, 2, 3]), mediaType });
      const delivery = expectOk(await get.execute(query()));
      expect(delivery.image).toEqual({ data: 'AQID', mimeType: mediaType });
      expect(delivery.download).toBeDefined();
      expect(delivery).not.toHaveProperty('text');
    }
  });

  it('gives an image of exactly 5 MiB inline, and a larger one, HEIC, PDF, video and Office by the link alone, without reading their bytes', async () => {
    const inline = world({ bytes: new Uint8Array(4), mediaType: 'image/png', size: MCP_INLINE_IMAGE_MAX_BYTES });
    expect(expectOk(await inline.get.execute(inline.query())).image).toBeDefined();
    for (const [mediaType, size] of [['image/png', MCP_INLINE_IMAGE_MAX_BYTES + 1], ['image/heic', 10], ['application/pdf', 10], ['video/mp4', 10], ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 10]] as const) {
      const { get, calls, query } = world({ bytes: new Uint8Array(4), mediaType, size });
      const delivery = expectOk(await get.execute(query()));
      expect(delivery).toEqual({ name: 'error.log', type: mediaType, size, download: { url: 'https://desk.example.com/v1/mcp/attachment-downloads/tsd_x.y', expiresAt: EXPIRES } });
      expect(calls.read).toBe(0);
    }
  });

  it('answers not found, doing nothing else, for an unknown number, a refused access or an actor that is not an agent', async () => {
    const unknown = world({ ticket: None });
    expect((await unknown.get.execute(unknown.query())).unwrapErr()).toEqual({ kind: 'not_found' });
    const refused = world({ granted: false });
    expect((await refused.get.execute(refused.query())).unwrapErr()).toEqual({ kind: 'not_found' });
    const service = world();
    expect((await service.get.execute(service.query({ actor: { type: 'SERVICE', tenantId: TEST_TENANT_ID } as unknown as ActorRef }))).unwrapErr()).toEqual({ kind: 'not_found' });
    const slack = world();
    expect((await slack.get.execute(slack.query({ client: 'slackbot' }))).unwrapErr()).toEqual({ kind: 'not_found' });
    for (const w of [unknown, refused, service, slack]) expect([...w.calls.open, ...w.calls.record, ...w.calls.links]).toEqual([]);
  });

  it('tells the antivirus (409) and the retention (410) apart from not found, and records and links nothing', async () => {
    const scanning = world({ open: new AttachmentNotAvailableError() });
    expect((await scanning.get.execute(scanning.query())).unwrapErr()).toEqual({ kind: 'not_available' });
    const expired = world({ open: new AttachmentExpiredError() });
    expect((await expired.get.execute(expired.query())).unwrapErr()).toEqual({ kind: 'expired' });
    const gone = world({ open: new AttachmentNotFoundError() });
    expect((await gone.get.execute(gone.query())).unwrapErr()).toEqual({ kind: 'not_found' });
    const other = world({ open: new TicketNotFoundError() });
    expect((await other.get.execute(other.query())).unwrapErr()).toEqual({ kind: 'not_found' });
    for (const w of [scanning, expired, gone, other]) expect([...w.calls.record, ...w.calls.links]).toEqual([]);
  });

  it('delivers nothing when the fact cannot be recorded (the history is the control)', async () => {
    const { get, calls, query } = world({ recorded: 'err' });
    expect((await get.execute(query())).unwrapErr()).toEqual({ kind: 'not_found' });
    expect(calls.links).toEqual([]);
  });

  it('is listed for an agent through an OAuth client that may receive the attachments in one of their products, and never for Slackbot or a non-agent', async () => {
    const kinds: string[][] = [];
    const get = new McpGetAttachment({
      facts: { idOfNumber: () => Promise.resolve(None) },
      access: { check: () => Promise.resolve(undefined) },
      open: { execute: () => Promise.reject(new Error('unused')) },
      link: { execute: () => Promise.reject(new Error('unused')) },
      record: { execute: () => Promise.reject(new Error('unused')) },
      texts: { redactionOf: () => Promise.reject(new Error('unused')) },
      content: { kindsInAnyOf: (_client, productIds) => (kinds.push([...productIds]), Promise.resolve(['attachments'] as const)) },
    });
    expect(await get.listedFor({ actor: agent, client: 'claude' })).toBe(true);
    expect(kinds).toEqual([[PRODUCT]]);
    expect(await get.listedFor({ actor: agent, client: 'slackbot' })).toBe(false);
    expect(await get.listedFor({ actor: { type: 'SERVICE', tenantId: TEST_TENANT_ID } as unknown as ActorRef, client: 'claude' })).toBe(false);
  });
});
