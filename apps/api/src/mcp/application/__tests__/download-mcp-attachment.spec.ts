import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryMcpAttachmentDownloadLinkStore } from '../../../../test/in-memory/in-memory-mcp-attachment-download-links.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { redactionWith } from '../../../ticketing/application/ticket-text.js';
import type { AttachmentDownload, OpenAttachmentQuery } from '../../../ticketing/application/open-attachment.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError, TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { MEDIA_TYPE_OF } from '../../../ticketing/domain/attachment-type.js';
import { MCP_DOWNLOAD_LINK_TTL_SECONDS } from '../../domain/mcp-attachment-delivery.js';
import { DownloadMcpAttachment } from '../download-mcp-attachment.js';
import { IssueMcpAttachmentDownloadLink } from '../issue-mcp-attachment-download-link.js';
import type { McpAttachmentFile } from '../download-mcp-attachment.js';
import { FakeMcpDownloadTokens } from '../../../../test/fakes/fake-mcp-download-tokens.js';

const TICKET = '00000000-0000-7000-8000-0000000000b1';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const CUSTOMER = 'maria.customer@example.test';
const issuer: AgentActorRef & { viaMcpClient: 'claude' } = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [], viaMcpClient: 'claude' };
const fresh: AgentActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }], teamIds: ['t1'] };

interface Options {
  readonly bytes?: Uint8Array;
  readonly mediaType?: string;
  readonly open?: DomainError;
  readonly allowed?: boolean;
  readonly agent?: AgentActorRef | undefined;
  readonly tenantKnown?: boolean;
  readonly filename?: string;
}

async function bytesOf(file: McpAttachmentFile): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of file.content) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function world(options: Options = {}) {
  const clock = new FakeClock();
  const links = new InMemoryMcpAttachmentDownloadLinkStore();
  const tokens = new FakeMcpDownloadTokens();
  const seen = { opened: [] as OpenAttachmentQuery[], rechecked: [] as unknown[], entered: [] as TenantId[], redactedTickets: [] as string[][] };
  const bytes = options.bytes ?? Buffer.from('plain');
  const mediaType = options.mediaType ?? 'application/pdf';
  const download = new DownloadMcpAttachment({
    tenants: { enter: (tenantId) => { seen.entered.push(tenantId); return Promise.resolve(options.tenantKnown ?? true); } },
    tokens,
    links,
    clock,
    agents: { actorOf: () => Promise.resolve('agent' in options ? options.agent : fresh) },
    recheck: { allows: (query) => { seen.rechecked.push(query); return Promise.resolve(options.allowed ?? true); } },
    open: {
      execute: (query) => {
        seen.opened.push(query);
        if (options.open !== undefined) return Promise.resolve(Err(options.open) as never);
        const file: AttachmentDownload = { filename: options.filename ?? 'report.bin', contentType: mediaType, size: bytes.length, inlinable: false, content: Readable.from([bytes.subarray(0, 2), bytes.subarray(2)]) };
        return Promise.resolve(Ok(file));
      },
    },
    texts: { redactionOf: (ticketIds, mark) => { seen.redactedTickets.push([...ticketIds]); return Promise.resolve(redactionWith([CUSTOMER], mark)); } },
  });
  const issue = new IssueMcpAttachmentDownloadLink({ links, tokens, clock });
  const link = async (): Promise<string> => {
    const issued = await issue.execute({ actor: issuer, ticketId: TICKET, attachmentId: FILE, origin: 'https://desk.example.com' });
    return issued.url.slice(issued.url.lastIndexOf('/') + 1);
  };
  return { clock, download, link, seen };
}

const refusal = async (promise: Promise<{ isErr(): boolean; unwrapErr(): unknown }>): Promise<unknown> => {
  const result = await promise;
  expect(result.isErr()).toBe(true);
  return result.unwrapErr();
};

describe('DownloadMcpAttachment (ADR-0157 §4, §5)', () => {
  it('serves the file once through OpenAttachment as the agent of the link, rebuilt now and marked with the client of the link', async () => {
    const w = world({ bytes: Buffer.from('%PDF-1.7 binary\u0000\u00ff') });
    const file = (await w.download.execute(await w.link())).unwrap();
    expect(file).toMatchObject({ filename: 'report.bin', contentType: 'application/pdf' });
    expect((await bytesOf(file)).equals(Buffer.from('%PDF-1.7 binary\u0000\u00ff'))).toBe(true);
    expect(w.seen.opened).toEqual([{ actor: { ...fresh, viaMcpClient: 'claude' }, ticketId: TICKET, attachmentId: FILE }]);
    expect(w.seen.rechecked).toEqual([{ actor: { ...fresh, viaMcpClient: 'claude' }, client: 'claude', ticketId: TICKET, attachmentId: FILE }]);
    expect(w.seen.entered).toEqual([TEST_TENANT_ID]);
  });

  it('streams a binary file unchanged', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x6d, 0x61, 0x72, 0x69, 0x61]);
    const w = world({ bytes, mediaType: MEDIA_TYPE_OF.png });
    const file = (await w.download.execute(await w.link())).unwrap();
    expect(file.size).toBe(bytes.length);
    expect((await bytesOf(file)).equals(bytes)).toBe(true);
  });

  it.each([
    ['UTF-16LE with a BOM', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`log ${CUSTOMER} ñ`, 'utf16le')])],
    ['UTF-16BE with a BOM', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(`log ${CUSTOMER} ñ`, 'utf16le').swap16()])],
    ['UTF-16LE without a BOM', Buffer.from(`log ${CUSTOMER} ñ`, 'utf16le')],
    ['Windows-1252', Buffer.from(`log ${CUSTOMER} \u00f1`, 'latin1')],
  ])('replaces the e-mail in a %s text file and delivers it as UTF-8 with its accents', async (_name, bytes) => {
    const w = world({ bytes, mediaType: MEDIA_TYPE_OF.log });
    const file = (await w.download.execute(await w.link())).unwrap();
    const body = await bytesOf(file);
    expect(body.toString('utf8')).toBe("log [customer's e-mail] ñ");
    expect(file.size).toBe(body.length);
  });

  it('gives the file a name with the e-mail replaced and cut like the one of the tool answer', async () => {
    const w = world({ filename: `${CUSTOMER}.log` });
    expect((await w.download.execute(await w.link())).unwrap().filename).toBe("[customer's e-mail].log");
  });

  it.each(['txt', 'csv', 'log', 'eml'] as const)('replaces the e-mail of the customer, in any letter case, in a %s file, and gives its new size', async (type) => {
    const text = `from ${CUSTOMER}\nagain ${CUSTOMER.toUpperCase()}\nnaïve ✓ other@example.test\n`;
    const w = world({ bytes: Buffer.from(text), mediaType: MEDIA_TYPE_OF[type] });
    const file = (await w.download.execute(await w.link())).unwrap();
    const body = await bytesOf(file);
    expect(body.toString('utf8')).toBe("from [customer's e-mail]\nagain [customer's e-mail]\nnaïve ✓ other@example.test\n");
    expect(file.size).toBe(body.length);
    expect(w.seen.redactedTickets).toEqual([[TICKET]]);
  });

  it('keeps a byte order mark of a text file', async () => {
    const w = world({ bytes: Buffer.from(`\uFEFF${CUSTOMER}`), mediaType: MEDIA_TYPE_OF.txt });
    const body = await bytesOf((await w.download.execute(await w.link())).unwrap());
    expect(body.toString('utf8')).toBe("\uFEFF[customer's e-mail]");
  });

  it('works once: the second use of the same link is the same refusal as an unknown one', async () => {
    const w = world();
    const token = await w.link();
    expect((await w.download.execute(token)).isOk()).toBe(true);
    expect(await refusal(w.download.execute(token))).toBeInstanceOf(AttachmentNotFoundError);
    expect(w.seen.opened).toHaveLength(1);
  });

  it('refuses a link after its five minutes, without opening anything', async () => {
    const w = world();
    const token = await w.link();
    w.clock.advance({ seconds: MCP_DOWNLOAD_LINK_TTL_SECONDS });
    expect(await refusal(w.download.execute(token))).toBeInstanceOf(AttachmentNotFoundError);
    expect(w.seen.opened).toEqual([]);
    expect(w.seen.rechecked).toEqual([]);
  });

  it('accepts a link up to the last second', async () => {
    const w = world();
    const token = await w.link();
    w.clock.advance({ seconds: MCP_DOWNLOAD_LINK_TTL_SECONDS - 1 });
    expect((await w.download.execute(token)).isOk()).toBe(true);
  });

  it.each(['', 'nonsense', 'tsd_00000000-0000-7000-8000-0000000000aa.' + 'a'.repeat(43)])('refuses the unknown token %j', async (token) => {
    const w = world();
    expect(await refusal(w.download.execute(token))).toBeInstanceOf(AttachmentNotFoundError);
    expect(w.seen.opened).toEqual([]);
  });

  it('refuses the token of an organization the directory does not hold active, before reading any link', async () => {
    const w = world({ tenantKnown: false });
    expect(await refusal(w.download.execute(await w.link()))).toBeInstanceOf(AttachmentNotFoundError);
    expect(w.seen.opened).toEqual([]);
  });

  it('refuses, as not found, when the re-check says the conditions of §2 no longer hold, and opens nothing', async () => {
    const w = world({ allowed: false });
    expect(await refusal(w.download.execute(await w.link()))).toBeInstanceOf(AttachmentNotFoundError);
    expect(w.seen.rechecked).toHaveLength(1);
    expect(w.seen.opened).toEqual([]);
  });

  it('refuses when the agent of the link was deactivated or is gone, and asks nothing else', async () => {
    const w = world({ agent: undefined });
    expect(await refusal(w.download.execute(await w.link()))).toBeInstanceOf(AttachmentNotFoundError);
    expect(w.seen.rechecked).toEqual([]);
    expect(w.seen.opened).toEqual([]);
  });

  it.each([new AttachmentNotFoundError(), new TicketNotFoundError()])('answers a file the panel would not find, or a ticket the agent cannot see, as the same not found', async (error) => {
    const w = world({ open: error });
    expect(await refusal(w.download.execute(await w.link()))).toBeInstanceOf(AttachmentNotFoundError);
  });

  it('tells what the panel tells: held back by the scanner (409) and past its retention (410)', async () => {
    const held = world({ open: new AttachmentNotAvailableError() });
    expect(await refusal(held.download.execute(await held.link()))).toBeInstanceOf(AttachmentNotAvailableError);
    const expired = world({ open: new AttachmentExpiredError() });
    expect(await refusal(expired.download.execute(await expired.link()))).toBeInstanceOf(AttachmentExpiredError);
  });
});
