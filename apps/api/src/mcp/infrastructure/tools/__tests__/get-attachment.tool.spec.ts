import { getAttachmentToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpAttachmentDelivery, McpAttachmentRefusal, McpGetAttachmentQuery } from '../../../application/mcp-get-attachment.js';
import type { McpCaller } from '../../../application/mcp-caller.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { GET_ATTACHMENT_EXPIRED_TEXT, GET_ATTACHMENT_INVALID_OFFSET_TEXT, GET_ATTACHMENT_NOT_AVAILABLE_TEXT, GET_ATTACHMENT_NOT_FOUND_TEXT, getAttachmentTool } from '../get-attachment.tool.js';

const FILE = '00000000-0000-7000-8000-0000000000f1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:attachments', 'mcp:conversation'] };
const EXPIRES = new Date('2026-12-16T12:05:00.000Z');

class FakeQuery {
  readonly asked: McpGetAttachmentQuery[] = [];
  readonly listings: McpCaller[] = [];
  constructor(
    private readonly answer: Result<McpAttachmentDelivery, McpAttachmentRefusal>,
    private readonly listed = true,
  ) {}
  execute(query: McpGetAttachmentQuery): Promise<Result<McpAttachmentDelivery, McpAttachmentRefusal>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_attachment', arguments: args } });
type Answer = { result: { content: { type: string; text?: string; data?: string; mimeType?: string }[]; structuredContent?: unknown; isError: boolean } };

/** ADR-0157 §3: `get_attachment` through the common tool layer: an allowlist, a fixed text per refusal and the image as a content block, never in the structure. */
describe('the get_attachment tool', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([getAttachmentTool(query)], { clock: new FakeClock(), logger, version: '1' });

  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers a text file as name, type, size, link and the page, asking as the agent with the panel address', async () => {
    const query = new FakeQuery(Ok({ name: 'error.log', type: 'text/plain; charset=utf-8', size: 20, download: { url: 'https://desk.example.com/v1/mcp/attachment-downloads/tsd_x.y', expiresAt: EXPIRES }, text: { content: 'boom', offset: 0, nextOffset: 4 } }));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', attachmentId: FILE }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(false);
    expect(getAttachmentToolResultSchema.parse(answer.result.structuredContent)).toEqual({
      name: 'error.log',
      type: 'text/plain; charset=utf-8',
      size: 20,
      download: { url: 'https://desk.example.com/v1/mcp/attachment-downloads/tsd_x.y', expiresAt: '2026-12-16T12:05:00.000Z' },
      text: { content: 'boom', offset: 0, nextOffset: 4 },
    });
    expect(answer.result.content).toHaveLength(1);
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ctx.scopes, number: 'BIL-7', attachmentId: FILE, offset: undefined, origin: 'https://desk.example.com' }]);
  });

  it('passes the offset on, and a page after the first has no link', async () => {
    const query = new FakeQuery(Ok({ name: 'a.log', type: 'text/plain; charset=utf-8', size: 9, text: { content: 'tail', offset: 5 } }));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', attachmentId: FILE, offset: 5 }), ctx)) as unknown as Answer;

    expect(query.asked[0]?.offset).toBe(5);
    expect(answer.result.structuredContent).not.toHaveProperty('download');
  });

  it('sends an image as an image block after the text, and never puts its base64 in the structured content', async () => {
    const query = new FakeQuery(Ok({ name: 'shot.png', type: 'image/png', size: 3, download: { url: 'https://desk.example.com/x', expiresAt: EXPIRES }, image: { data: 'AQID', mimeType: 'image/png' } }));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', attachmentId: FILE }), ctx)) as unknown as Answer;

    expect(answer.result.content.map((block) => block.type)).toEqual(['text', 'image']);
    expect(answer.result.content[1]).toEqual({ type: 'image', data: 'AQID', mimeType: 'image/png' });
    expect(JSON.stringify(answer.result.structuredContent)).not.toContain('AQID');
    expect(answer.result.content[0]?.text).not.toContain('AQID');
  });

  it('answers a file that is neither text nor a small image with the link alone', async () => {
    const answer = (await serverOf(new FakeQuery(Ok({ name: 'clip.mp4', type: 'video/mp4', size: 9_000_000, download: { url: 'https://desk.example.com/x', expiresAt: EXPIRES } }))).handle(call({ ticket: 'BIL-7', attachmentId: FILE }), ctx)) as unknown as Answer;

    expect(Object.keys(answer.result.structuredContent as object).sort()).toEqual(['download', 'name', 'size', 'type']);
    expect(answer.result.content).toHaveLength(1);
  });

  it.each([
    [{ kind: 'not_found' }, GET_ATTACHMENT_NOT_FOUND_TEXT, 'not_found'],
    [{ kind: 'not_available' }, GET_ATTACHMENT_NOT_AVAILABLE_TEXT, 'unavailable'],
    [{ kind: 'expired' }, GET_ATTACHMENT_EXPIRED_TEXT, 'unavailable'],
    [{ kind: 'invalid_offset' }, GET_ATTACHMENT_INVALID_OFFSET_TEXT, 'invalid_arguments'],
  ] as const)('answers the refusal %j in its fixed text, repeating nothing the call carried', async (refusal, text, outcome) => {
    const answer = (await serverOf(new FakeQuery(Err(refusal))).handle(call({ ticket: 'BIL-7', attachmentId: FILE }), ctx)) as unknown as Answer;

    expect(answer.result).toEqual({ content: [{ type: 'text', text }], isError: true });
    expect(logger.infos.map((line) => line.fields)).toEqual([expect.objectContaining({ tool: 'get_attachment', outcome })]);
    expect(JSON.stringify(logger.infos)).not.toContain(FILE);
    expect(text).not.toContain('BIL-7');
  });

  it('the fixed texts say what the agent already sees in the panel: the scan and the retention, and nothing of a denied key', () => {
    expect(GET_ATTACHMENT_NOT_AVAILABLE_TEXT).toMatch(/antivirus scan/u);
    expect(GET_ATTACHMENT_EXPIRED_TEXT).toMatch(/retention policy/u);
    expect(GET_ATTACHMENT_NOT_FOUND_TEXT).not.toMatch(/permission|switch|scope|key/iu);
  });

  it('closes its input: a number that is not exact, an id that is not a uuid, a negative or fractional offset, or an extra argument never reach the query', async () => {
    const query = new FakeQuery(Err({ kind: 'not_found' }));
    for (const args of [{ ticket: 'bil-7', attachmentId: FILE }, { ticket: 'BIL-7', attachmentId: 'file' }, { ticket: 'BIL-7', attachmentId: FILE, offset: -1 }, { ticket: 'BIL-7', attachmentId: FILE, offset: 1.5 }, { ticket: 'BIL-7', attachmentId: FILE, kind: 'all' }]) {
      const answer = (await serverOf(query).handle(call(args), ctx)) as unknown as Answer;
      expect(answer.result.isError).toBe(true);
    }
    expect(query.asked).toEqual([]);
  });

  it('is listed read-only only for a caller the query lists it for, and needs mcp:attachments besides mcp:tickets', async () => {
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; annotations: { readOnlyHint: boolean; idempotentHint: boolean } }[] } }).result.tools;

    expect(await list(new FakeQuery(Ok({ name: 'a', type: 't', size: 0 }), false))).toEqual([]);
    expect((await list(new FakeQuery(Ok({ name: 'a', type: 't', size: 0 })))).map((tool) => [tool.name, tool.annotations.readOnlyHint, tool.annotations.idempotentHint])).toEqual([['get_attachment', true, false]]);
    expect(serverOf(new FakeQuery(Err({ kind: 'not_found' }))).scopesRequiredBy(JSON.stringify(call({ ticket: 'BIL-7', attachmentId: FILE })))).toEqual(['mcp:attachments']);
  });
});
