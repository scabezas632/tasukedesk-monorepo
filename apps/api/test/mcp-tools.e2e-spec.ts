import { getTicketToolResultSchema } from '@tasuke/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpToolServer } from '../src/mcp/infrastructure/protocol/mcp-server.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../src/mcp/infrastructure/tools/get-ticket.tool.js';
import { MCP_TOOL_SERVER } from '../src/mcp/mcp.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { captureLogs } from './support/log-capture.js';
import { inTenant, TEST_TENANT_ID } from './support/tenant.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, ticketingWorld } from './support/ticketing-world.js';

/**
 * ADR-0103 §1, ADR-0077 §1–§3 through the real wiring: the common read-only tool layer answers `get_ticket` with the panel's own use cases and stores, as the
 * agent the gate hands it (there is no gate yet: slices 2 and 3c), and answers facts only.
 */
describe('the MCP tool layer through the app', () => {
  const w = ticketingWorld();
  const logs = captureLogs();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const server = (): McpToolServer => w.app.get<McpToolServer>(MCP_TOOL_SERVER);
  const agentOf = async (agentId: string, productId: string, role: 'AGENT' | 'SUPERVISOR' = 'AGENT'): Promise<ActorRef> => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId, role }], teamIds: await w.teamIdsOf(agentId),
  });
  const rpc = (actor: ActorRef, message: unknown) => inTenant(TEST_TENANT_ID, () => server().handle(message, { actor, client: 'slackbot', panelUrl: 'https://desk.example.com' }));
  const getTicket = async (actor: ActorRef, number: string) =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_ticket', arguments: { number } } })) as unknown as { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } }).result;

  /** A ticket of product A with a working subject that names the customer's e-mail, an internal note and a customer message. */
  const aTicket = async (): Promise<{ id: string; number: string }> => {
    const opened = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ subject: `Write to ${SECRET_EMAIL} about the invoice`, body: SECRET_BODY }).expect(201)).body as { id: string; number: string };
    await w.as(w.http.post(`/v1/tickets/${opened.id}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    return opened;
  };

  it('lists get_ticket only, read-only, with a title', async () => {
    const answer = (await rpc(await agentOf(w.ada, w.productA), { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as unknown as { result: { tools: { name: string; title: string; annotations: { readOnlyHint: boolean } }[] } };

    expect(answer.result.tools.map(({ name, title, annotations }) => ({ name, title, readOnly: annotations.readOnlyHint }))).toEqual([{ name: 'get_ticket', title: 'Get a ticket', readOnly: true }]);
  });

  it('answers the facts of a ticket to its help desk agent, with the working subject redacted and nothing else a person wrote', async () => {
    const ticket = await aTicket();
    logs.start();

    const result = await getTicket(await agentOf(w.ada, w.productA), ticket.number);

    expect(result.isError).toBe(false);
    const facts = getTicketToolResultSchema.parse(result.structuredContent);
    expect(facts).toMatchObject({
      number: ticket.number,
      product: 'Product AAA',
      subject: "Write to [customer's e-mail] about the invoice",
      contact: { name: SECRET_NAME, company: null },
      status: { category: 'NEW' },
      priority: 'NORMAL',
      url: `https://desk.example.com/inbox/${ticket.id}?product=${w.productA}`,
      escalations: [],
    });
    expect(facts.status.name).not.toBeNull();
    const wire = JSON.stringify(result);
    for (const secret of [SECRET_EMAIL, SECRET_NOTE, SECRET_BODY, 'Canary body', 'Canary internal note', '+56 9']) expect(wire).not.toContain(secret);
    logs.expectCaptured();
    const line = logs.lines.find((entry) => entry.includes('mcp_tool_called'));
    expect(line).toContain('tool=get_ticket');
    expect(line).toContain('outcome=ok');
    expect(line).toContain(`actorId=${w.ada}`);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, ticket.number, 'invoice']) expect(logs.lines.join('\n')).not.toContain(secret);
  });

  it('answers its escalations as facts, and lets the specialist who received one read the ticket as in the panel', async () => {
    const ticket = await aTicket();
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    await w.as(w.http.post(`/v1/tickets/${ticket.id}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Canary reason', summary: 'Canary summary: card 4242' }).expect(201);

    for (const actor of [await agentOf(w.ada, w.productA), await agentOf(w.grace, w.productA)]) {
      const result = await getTicket(actor, ticket.number);
      const facts = getTicketToolResultSchema.parse(result.structuredContent);
      expect(facts.escalations).toHaveLength(1);
      expect(facts.escalations[0]).toMatchObject({ state: 'PENDING', team: 'Facturación', level: 2, assignee: null, linkedTickets: 1 });
      expect(facts.escalations[0]?.url).toMatch(/^https:\/\/desk\.example\.com\/escalations\/[0-9a-f-]+\?product=/u);
      expect(JSON.stringify(result)).not.toMatch(/Canary reason|Canary summary|4242|Canary body/u);
    }
  });

  it('answers an agent of another product exactly as it answers a number nobody has', async () => {
    const ticket = await aTicket();
    const outsider = await agentOf(w.bob, w.productB);

    const refused = await getTicket(outsider, ticket.number);
    const missing = await getTicket(outsider, 'AAA-999999');

    expect(refused).toEqual({ content: [{ type: 'text', text: GET_TICKET_NOT_FOUND_TEXT }], isError: true });
    expect(missing).toEqual(refused);
  });
});
