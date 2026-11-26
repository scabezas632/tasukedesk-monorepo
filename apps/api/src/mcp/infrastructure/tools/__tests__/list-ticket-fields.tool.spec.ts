import { listTicketFieldsToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import type { McpConversationCaller } from '../../../application/mcp-ticket-conversation.js';
import type { TicketFieldsView } from '../../../application/mcp-ticket-fields.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { LIST_TICKET_FIELDS_UNAVAILABLE_TEXT, listTicketFieldsTool } from '../list-ticket-fields.tool.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:ticket-data'] };

const view: TicketFieldsView = {
  productId: PRODUCT,
  tags: ['Canary tag'],
  moreTags: 3,
  fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', operators: ['is'], options: [{ value: 'pro', label: 'Pro' }], moreOptions: 1 }],
};

class FakeQuery {
  readonly asked: (McpConversationCaller & { product: string })[] = [];
  constructor(
    private readonly answer: Option<TicketFieldsView>,
    private readonly listed = true,
  ) {}
  execute(query: McpConversationCaller & { product: string }): Promise<Option<TicketFieldsView>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(): Promise<boolean> {
    return Promise.resolve(this.listed);
  }
}

const call = (args: unknown) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_ticket_fields', arguments: args } });

/** ADR-0104 §5: `list_ticket_fields` through the common tool layer: an allowlist, one fixed text for every failure, its own scope and listing. */
describe('the list_ticket_fields tool', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([listTicketFieldsTool(query)], { clock: new FakeClock(), logger, version: '1' });

  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers the tags and fields of the product as the allowlist, with the link to its form in the panel', async () => {
    const query = new FakeQuery(Some(view));

    const answer = (await serverOf(query).handle(call({ product: 'BIL' }), ctx)) as unknown as { result: { structuredContent: unknown; isError: boolean } };

    expect(answer.result.isError).toBe(false);
    expect(listTicketFieldsToolResultSchema.parse(answer.result.structuredContent)).toEqual({
      product: 'BIL',
      tags: ['Canary tag'],
      moreTags: 3,
      fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', operators: ['is'], options: [{ value: 'pro', label: 'Pro' }], moreOptions: 1 }],
      url: `https://desk.example.com/product/form?product=${PRODUCT}`,
    });
    expect(JSON.stringify(answer)).not.toContain(PRODUCT.slice(0, 30) + 'x');
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:ticket-data'], product: 'BIL' }]);
  });

  it('answers every failure with the same fixed text, which names nothing it was asked', async () => {
    const answer = await serverOf(new FakeQuery(None)).handle(call({ product: 'BIL' }), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: LIST_TICKET_FIELDS_UNAVAILABLE_TEXT }], isError: true } });
    expect(LIST_TICKET_FIELDS_UNAVAILABLE_TEXT).not.toContain('BIL');
  });

  it('never asks with arguments outside its closed schema', async () => {
    const query = new FakeQuery(Some(view));

    for (const args of [{}, { product: 'bil' }, { product: 'BIL', tags: ['x'] }]) {
      const answer = (await serverOf(query).handle(call(args), ctx)) as unknown as { result: { isError: boolean } };
      expect(answer.result.isError).toBe(true);
    }
    expect(query.asked).toEqual([]);
  });

  it('logs the call by its outcome and ids only, never a tag, a label or the product', async () => {
    await serverOf(new FakeQuery(Some(view))).handle(call({ product: 'BIL' }), ctx);

    expect(logger.infos.map((line) => line.event)).toEqual(['mcp_tool_called']);
    expect(JSON.stringify([logger.infos, logger.errors])).not.toMatch(/Canary|BIL|Plan/u);
  });

  it('is listed only when its query says so for the caller, and needs mcp:ticket-data', async () => {
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } }).result.tools;

    expect(await list(new FakeQuery(Some(view), false))).toEqual([]);
    expect((await list(new FakeQuery(Some(view)))).map((tool) => [tool.name, tool.annotations.readOnlyHint])).toEqual([['list_ticket_fields', true]]);
    expect(serverOf(new FakeQuery(None)).scopesRequiredBy(JSON.stringify(call({ product: 'BIL' })))).toEqual(['mcp:ticket-data']);
  });
});
