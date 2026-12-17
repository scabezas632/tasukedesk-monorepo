import { getTicketConversationToolResultSchema, MCP_TEXT_CONTINUES_MARK } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { TicketConversationView } from '../../../../ticketing/application/get-ticket-conversation.js';
import { TicketNotFoundError } from '../../../../ticketing/domain/ticketing.errors.js';
import type { McpCaller } from '../../../application/mcp-caller.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { GET_TICKET_CONVERSATION_UNAVAILABLE_TEXT, getTicketConversationTool } from '../get-ticket-conversation.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const CANARY = 'Canary text of the customer';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:conversation'] };

const view: TicketConversationView = {
  ticketId: TICKET,
  productId: PRODUCT,
  number: 'BIL-7',
  messages: [
    { visibility: 'PUBLIC', authorType: 'CONTACT', at: new Date('2026-11-25T10:00:00.000Z'), text: CANARY, truncated: false, attachmentNames: ['invoice.pdf'], moreAttachments: 3 },
    { visibility: 'INTERNAL', authorType: 'AUTOMATION', at: new Date('2026-11-25T10:05:00.000Z'), text: 'A note cut her', truncated: true, attachmentNames: [], moreAttachments: 0 },
    { visibility: 'INTERNAL', authorType: 'INTEGRATION', at: new Date('2026-11-25T10:06:00.000Z'), text: 'A Linear note', truncated: false, attachmentNames: [], moreAttachments: 0 },
  ],
  earlierMessages: 4,
};

class FakeQuery {
  readonly asked: (McpCaller & { number: string })[] = [];
  readonly listings: McpCaller[] = [];
  constructor(
    private readonly answer: Result<TicketConversationView, TicketNotFoundError>,
    private readonly listed = true,
  ) {}
  execute(query: McpCaller & { number: string }): Promise<Result<TicketConversationView, TicketNotFoundError>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (number: string) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_ticket_conversation', arguments: { number } } });

/** ADR-0104 §5: `get_ticket_conversation` through the common tool layer: one timeline, an allowlist of fields, one fixed text for every failure. */
describe('the get_ticket_conversation tool', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([getTicketConversationTool(query)], { clock: new FakeClock(), logger, version: '1' });

  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('adds the files of a message (ADR-0157 §3) as id, name, type and size when the use case gave them, and nothing else about them', async () => {
    const withFiles: TicketConversationView = {
      ...view,
      messages: [{ ...view.messages[0]!, files: [{ id: '00000000-0000-7000-8000-0000000000f1', name: 'error.log', type: 'text/plain; charset=utf-8', size: 120 }] }],
    };

    const answer = (await serverOf(new FakeQuery(Ok(withFiles))).handle(call('BIL-7'), ctx)) as unknown as { result: { structuredContent: unknown } };

    expect(getTicketConversationToolResultSchema.parse(answer.result.structuredContent).messages[0]?.files).toEqual([
      { id: '00000000-0000-7000-8000-0000000000f1', name: 'error.log', type: 'text/plain; charset=utf-8', size: 120 },
    ]);
  });

  it('answers the timeline as the allowlist: visibility, author kind, instant, text with the continuation mark when cut, file names, earlier messages and the link', async () => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call('BIL-7'), ctx)) as unknown as { result: { structuredContent: unknown; isError: boolean } };

    expect(answer.result.isError).toBe(false);
    expect(getTicketConversationToolResultSchema.parse(answer.result.structuredContent)).toEqual({
      number: 'BIL-7',
      messages: [
        { visibility: 'PUBLIC', author: 'CONTACT', at: '2026-11-25T10:00:00.000Z', text: CANARY, truncated: false, attachments: ['invoice.pdf'], moreAttachments: 3 },
        { visibility: 'INTERNAL', author: 'AUTOMATION', at: '2026-11-25T10:05:00.000Z', text: `A note cut her ${MCP_TEXT_CONTINUES_MARK}`, truncated: true, attachments: [], moreAttachments: 0 },
        { visibility: 'INTERNAL', author: 'INTEGRATION', at: '2026-11-25T10:06:00.000Z', text: 'A Linear note', truncated: false, attachments: [], moreAttachments: 0 },
      ],
      earlierMessages: 4,
      url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`,
    });
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:conversation'], number: 'BIL-7' }]);
  });

  it('tells the assistant every author kind it may see, an integration\'s note (ADR-0126) included', () => {
    expect(getTicketConversationTool(new FakeQuery(Ok(view))).description).toContain('CONTACT, AGENT, AUTOMATION, INTEGRATION or IMPORTED');
  });

  it('answers every failure with the same fixed text, which names nothing it was asked', async () => {
    const answer = await serverOf(new FakeQuery(Err(new TicketNotFoundError()))).handle(call('BIL-7'), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: GET_TICKET_CONVERSATION_UNAVAILABLE_TEXT }], isError: true } });
    expect(GET_TICKET_CONVERSATION_UNAVAILABLE_TEXT).not.toContain('BIL-7');
  });

  it('logs the call by its outcome and ids only, never a text or the number', async () => {
    await serverOf(new FakeQuery(Ok(view))).handle(call('BIL-7'), ctx);

    expect(logger.infos.map((line) => line.event)).toEqual(['mcp_tool_called']);
    expect(JSON.stringify([logger.infos, logger.errors])).not.toMatch(/Canary|BIL-7|invoice|note cut/u);
  });

  it('is listed only when its query says so for the caller, and needs one of the two content scopes', async () => {
    const hidden = new FakeQuery(Ok(view), false);
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } }).result.tools;

    expect(await list(hidden)).toEqual([]);
    expect(hidden.listings).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:conversation'] }]);
    expect((await list(new FakeQuery(Ok(view)))).map((tool) => [tool.name, tool.annotations.readOnlyHint])).toEqual([['get_ticket_conversation', true]]);
    expect(serverOf(hidden).scopesRequiredBy(JSON.stringify(call('BIL-7')))).toEqual(['mcp:conversation', 'mcp:internal-notes']);
  });
});
