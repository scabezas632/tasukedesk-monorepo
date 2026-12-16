import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { McpAction } from '../../../shared/kernel/mcp-actions.js';
import { Ok, Some } from '../../../shared/kernel/result.js';
import type { TicketView } from '../../../ticketing/application/get-ticket.js';
import { McpAddInternalNote } from '../../application/mcp-add-internal-note.js';
import { McpEscalateTicket } from '../../application/mcp-escalate-ticket.js';
import { McpOpenLinearIssue } from '../../application/mcp-open-linear-issue.js';
import { McpReplyToTicket } from '../../application/mcp-reply-to-ticket.js';
import { McpTicketAction } from '../../application/mcp-ticket-action.js';
import { McpTicketOptions } from '../../application/mcp-ticket-options.js';
import { McpUpdateTicket } from '../../application/mcp-update-ticket.js';
import { McpToolServer } from '../protocol/mcp-server.js';
import type { McpCallContext } from '../protocol/mcp-tool.js';
import { addInternalNoteTool } from '../tools/add-internal-note.tool.js';
import { escalateTicketTool } from '../tools/escalate-ticket.tool.js';
import { openLinearIssueTool } from '../tools/open-linear-issue.tool.js';
import { getTicketOptionsTool } from '../tools/get-ticket-options.tool.js';
import { replyToTicketTool } from '../tools/reply-to-ticket.tool.js';
import { updateTicketTool } from '../tools/update-ticket.tool.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const oauth: McpCallContext = { actor: agent, client: 'claude', scopes: ['mcp:tickets', 'mcp:reply', 'mcp:edit', 'mcp:note', 'mcp:escalate', 'mcp:linear'], panelUrl: 'https://desk.example.com' };
const slack: McpCallContext = { actor: agent, client: 'slackbot' };

/** The server as `McpModule` registers the write tools of ADR-0153 and ADR-0156, over fakes for the keys: who sees which tool, and that `reply_to_ticket` still works as before. */
function serverFor(keys: { clientGroups: McpAction[]; productGroups: McpAction[] }) {
  const logger = new FakeAppLogger();
  const clientOn = (client: McpClientId, group: McpAction) => Promise.resolve(client !== 'slackbot' && keys.clientGroups.includes(group));
  const products = {
    allowed: (_productId: string, group: McpAction) => Promise.resolve(keys.productGroups.includes(group)),
    productsAllowing: (group: McpAction, ids: readonly string[]) => Promise.resolve(keys.productGroups.includes(group) ? ids : []),
  };
  const facts = { idOfNumber: () => Promise.resolve(Some(TICKET)) };
  const tickets = { execute: () => Promise.resolve(Ok({ viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT, statusId: 's', ownerTeamId: 't', statusCategory: 'OPEN', discard: null, workflowVersion: 1 } as unknown as TicketView)) };
  const reply = new McpReplyToTicket({
    facts,
    tickets,
    clients: { replyAllowed: (client) => clientOn(client, 'reply') },
    products: { replyAllowed: (productId) => products.allowed(productId, 'reply'), productsAllowingReply: (ids) => products.productsAllowing('reply', ids) },
    limit: { consume: () => Promise.resolve({ allowed: true, retryAfterSeconds: 0 }), refund: () => Promise.resolve() },
    reply: { execute: () => Promise.resolve(Ok({ messageId: MESSAGE, sendAt: new Date('2026-12-16T12:01:00.000Z') })) },
    logger,
  });
  const options = new McpTicketOptions({
    facts,
    tickets,
    clients: { actionAllowed: clientOn },
    products,
    access: { kindsFor: () => Promise.resolve([]) },
    data: { catalogOf: () => Promise.resolve({ tags: [], fields: [] }) },
    catalog: { reachableStatuses: () => Promise.resolve([]), statusCategoryOf: () => Promise.resolve(Some('OPEN' as const)), activeTopics: () => Promise.resolve([]), assignableAgents: () => Promise.resolve([]), escalationTeams: () => Promise.resolve([]) },
  });
  const action = new McpTicketAction({ facts, tickets, clients: { actionAllowed: clientOn }, products, limit: { consume: () => Promise.resolve({ allowed: true, retryAfterSeconds: 0 }), refund: () => Promise.resolve() }, logger });
  const update = new McpUpdateTicket({
    action,
    catalog: { statusCategoryOf: () => Promise.resolve(Some('OPEN' as const)) },
    access: { kindsFor: () => Promise.resolve([]) },
    data: { catalogOf: () => Promise.resolve({ tags: [], fields: [] }) },
    priority: { execute: () => Promise.resolve(Ok({ changed: true })) },
    topic: { execute: () => Promise.resolve(Ok({ changed: true })) },
    assign: { execute: () => Promise.resolve(Ok({ assigneeId: null, changed: true })) },
    tags: { execute: () => Promise.resolve(Ok({ changed: true, tagIds: [] })) },
    fields: { execute: () => Promise.resolve(Ok({ customFields: [], changed: true })) },
    transition: { execute: () => Promise.resolve(Ok({ statusId: 's', statusCategory: 'OPEN' as const })) },
    logger,
  });
  const note = new McpAddInternalNote({ action, note: { execute: () => Promise.resolve(Ok({ messageId: MESSAGE })) }, logger });
  const escalate = new McpEscalateTicket({ action, catalog: { escalationTeams: () => Promise.resolve([]) }, escalate: { execute: () => Promise.resolve(Ok({ escalationId: MESSAGE })) }, logger });
  const linear = new McpOpenLinearIssue({ action, request: { execute: () => Promise.resolve(Ok({ created: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/x' }, previous: null })) }, logger });
  return new McpToolServer([replyToTicketTool(reply), getTicketOptionsTool(options), updateTicketTool(update), addInternalNoteTool(note), escalateTicketTool(escalate), openLinearIssueTool(linear)], { clock: new FakeClock(), logger, version: '1' });
}

const listed = async (server: McpToolServer, ctx: McpCallContext): Promise<string[]> =>
  ((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);
const call = (name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

describe('the write tools of ADR-0153 and ADR-0156 together', () => {
  it('keeps reply_to_ticket as it was: listed with its key alone, and a reply is answered with its facts', async () => {
    const server = serverFor({ clientGroups: ['reply'], productGroups: ['reply'] });

    expect(await listed(server, oauth)).toEqual(['reply_to_ticket']);
    const answer = (await server.handle(call('reply_to_ticket', { ticket: 'BIL-7', body: 'Hello' }), oauth)) as unknown as { result: { structuredContent: unknown; isError: boolean } };
    expect(answer.result.isError).toBe(false);
    expect(answer.result.structuredContent).toEqual({ ticket: 'BIL-7', messageId: MESSAGE, sendAt: '2026-12-16T12:01:00.000Z', url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}` });
  });

  it('lists the new tools only with the keys of «Editar el ticket» (or «Derivar» for the options), group by group', async () => {
    expect(await listed(serverFor({ clientGroups: [], productGroups: ['editTicket', 'escalate'] }), oauth)).toEqual([]);
    expect(await listed(serverFor({ clientGroups: ['editTicket'], productGroups: [] }), oauth)).toEqual([]);
    expect(await listed(serverFor({ clientGroups: ['editTicket'], productGroups: ['editTicket'] }), oauth)).toEqual(['get_ticket_options', 'update_ticket']);
        expect(await listed(serverFor({ clientGroups: ['internalNote'], productGroups: ['internalNote'] }), oauth)).toEqual(['add_internal_note']);
    expect(await listed(serverFor({ clientGroups: ['escalate'], productGroups: ['escalate'] }), oauth)).toEqual(['get_ticket_options', 'escalate_ticket']);
    expect(await listed(serverFor({ clientGroups: ['linearIssue'], productGroups: ['linearIssue'] }), oauth)).toEqual(['open_linear_issue']);
    expect(await listed(serverFor({ clientGroups: ['internalNote', 'linearIssue'], productGroups: ['internalNote'] }), oauth)).toEqual(['add_internal_note']);
    expect(await listed(serverFor({ clientGroups: ['internalNote'], productGroups: [] }), oauth)).toEqual([]);
  });

  it('never lists or runs them for Slackbot, whatever the keys', async () => {
    const server = serverFor({ clientGroups: ['reply', 'editTicket', 'escalate', 'internalNote', 'linearIssue'], productGroups: ['reply', 'editTicket', 'escalate', 'internalNote', 'linearIssue'] });

    expect(await listed(server, slack)).toEqual([]);
    for (const [name, args] of [['get_ticket_options', { ticket: 'BIL-7' }], ['update_ticket', { ticket: 'BIL-7', priority: 'HIGH' }], ['add_internal_note', { ticket: 'BIL-7', body: 'Hi' }], ['escalate_ticket', { ticket: 'BIL-7', teamId: MESSAGE, reason: 'r', summary: 's' }], ['open_linear_issue', { ticket: 'BIL-7' }]] as const) {
      const answer = (await server.handle(call(name, args), slack)) as unknown as { result: { isError: boolean; structuredContent?: unknown } };
      expect(answer.result.isError, name).toBe(true);
      expect(answer.result.structuredContent, name).toBeUndefined();
    }
  });

  it('runs update_ticket through the pipeline for an OAuth client with the keys and the scope', async () => {
    const server = serverFor({ clientGroups: ['editTicket'], productGroups: ['editTicket'] });

    const answer = (await server.handle(call('update_ticket', { ticket: 'BIL-7', priority: 'HIGH' }), oauth)) as unknown as { result: { structuredContent: unknown; isError: boolean } };

    expect(answer.result.isError).toBe(false);
    expect(answer.result.structuredContent).toEqual({ ticket: 'BIL-7', applied: ['priority'], refused: null, url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}` });
  });

  it('runs each new tool through the pipeline for an OAuth client with its keys and scope, and refuses one without the scope', async () => {
    const server = serverFor({ clientGroups: ['internalNote', 'linearIssue'], productGroups: ['internalNote', 'linearIssue'] });
    const run = async (name: string, args: Record<string, unknown>, ctx = oauth) => (await server.handle(call(name, args), ctx)) as unknown as { result: { structuredContent: Record<string, unknown>; isError: boolean } };

    const note = await run('add_internal_note', { ticket: 'BIL-7', body: 'Hi' });
    expect(note.result.isError).toBe(false);
    expect(note.result.structuredContent).toMatchObject({ ticket: 'BIL-7', noteId: MESSAGE });
    const linear = await run('open_linear_issue', { ticket: 'BIL-7' });
    expect(linear.result.structuredContent).toEqual({ ticket: 'BIL-7', created: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/x' } });
    expect(linear.result.isError).toBe(false);
    expect((await run('open_linear_issue', { ticket: 'BIL-7' }, { ...oauth, scopes: ['mcp:tickets'] })).result.isError).toBe(true);
    expect((await run('add_internal_note', { ticket: 'BIL-7', body: 'Hi' }, { ...oauth, scopes: ['mcp:tickets'] })).result.isError).toBe(true);
  });
});
