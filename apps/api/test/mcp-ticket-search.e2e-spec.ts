import { MCP_TEXT_SEARCH_NOTICE, searchTicketsToolResultSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { ConfigureMcpClients } from '../src/installation/application/mcp-clients.js';
import type { McpToolServer } from '../src/mcp/infrastructure/protocol/mcp-server.js';
import { MCP_TOOL_SERVER } from '../src/mcp/mcp.tokens.js';
import { ConfigureProductMcpContent } from '../src/products/application/product-mcp-content.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { NO_MCP_CONTENT } from '../src/shared/kernel/mcp-content.js';
import type { McpContentFlags } from '../src/shared/kernel/mcp-content.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { inTenant, TEST_TENANT_ID } from './support/tenant.js';
import { admin } from './support/ticketing-world.js';

// ADR-0159 §2: the panel opens on the active tickets, so a link to every status names them all.
const EVERY_STATUS = 'status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED';

/** A word only a message of each kind has: never in a subject, an excerpt, a number or a name. */
const IN_PUBLIC = 'zarzamora';
const IN_NOTE = 'frambuesa';
const IN_SUBJECT = 'arandano';

/**
 * ADR-0104 §6 through the real wiring (the `$text` engine, the default): `search_tickets` with a text searches the number, the working subject and the name of the
 * contact always, the public messages only with the conversation's two keys (and `mcp:conversation` through OAuth), and never the internal notes. It never says
 * whether there are more matches, and the text reaches no log line.
 */
describe('search_tickets with a text through the app (ADR-0104 §6)', () => {
  const world = configurationWorld();
  const { w } = world;
  const logs = captureLogs();

  const ada = async (): Promise<ActorRef> => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) });
  const call = async (args: unknown, scopes?: readonly string[]) =>
    (
      (await inTenant(TEST_TENANT_ID, async () =>
        w.app.get<McpToolServer>(MCP_TOOL_SERVER).handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_tickets', arguments: args } }, { actor: await ada(), client: 'claude', panelUrl: 'https://desk.example.com', ...(scopes === undefined ? {} : { scopes }) }),
      )) as unknown as { result: { structuredContent?: unknown; isError: boolean } }
    ).result;
  const numbers = async (text: string, scopes?: readonly string[]): Promise<string[]> => {
    const result = await call({ text }, scopes);
    expect(result.isError).toBe(false);
    return searchTicketsToolResultSchema.parse(result.structuredContent).tickets.map((row) => row.number);
  };
  const turnOn = async (client: Partial<McpContentFlags>, product: Partial<McpContentFlags>): Promise<void> => {
    await inTenant(TEST_TENANT_ID, async () => {
      expectOk(await w.app.get(ConfigureMcpClients).execute({ actor: admin, clients: [{ client: 'claude', ...client }] }));
      expectOk(await w.app.get(ConfigureProductMcpContent).execute({ actor: admin, productId: w.productA, content: { ...NO_MCP_CONTENT, ...product } }));
    });
  };

  /** One ticket of product A with a subject, a later public message of the customer and an internal note, each with its own word. */
  const seed = async (): Promise<{ id: string; number: string }> => {
    const customer = await w.customer();
    const opened = (await w.as(w.http.post('/v1/tickets'), customer).send({ subject: `Consulta ${IN_SUBJECT}`, body: 'Hola' }).expect(201)).body as { id: string; number: string };
    await w.as(w.http.post(`/v1/tickets/${opened.id}/messages`), customer).send({ body: `La ${IN_PUBLIC} del tercer piso` }).expect(201);
    await w.as(w.http.post(`/v1/tickets/${opened.id}/notes`), w.agent(w.ada)).send({ body: `Nota con ${IN_NOTE}` }).expect(201);
    return opened;
  };

  it('finds a ticket by its working subject and its number whatever is turned on, and never by an internal note', async () => {
    const ticket = await seed();
    expect(await numbers(IN_SUBJECT)).toEqual([ticket.number]);
    expect(await numbers(ticket.number)).toEqual([ticket.number]);
    expect(await numbers(IN_NOTE)).toEqual([]);
    await turnOn({ conversation: true, internalNotes: true }, { conversation: true, internalNotes: true });
    expect(await numbers(IN_NOTE)).toEqual([]);
  });

  it('finds a ticket by a public message only with both keys of the conversation and, through OAuth, `mcp:conversation`', async () => {
    const ticket = await seed();
    expect(await numbers(IN_PUBLIC)).toEqual([]);
    await turnOn({ conversation: true }, {});
    expect(await numbers(IN_PUBLIC)).toEqual([]);
    await turnOn({}, { conversation: true });
    expect(await numbers(IN_PUBLIC)).toEqual([]);
    await turnOn({ conversation: true }, { conversation: true });
    expect(await numbers(IN_PUBLIC)).toEqual([ticket.number]);
    expect(await numbers(IN_PUBLIC, ['mcp:tickets'])).toEqual([]);
    expect(await numbers(IN_PUBLIC, ['mcp:tickets', 'mcp:conversation'])).toEqual([ticket.number]);
  });

  // ADR-0128 §2: the next page of the matches inside the scope and the fixed notice; never whether the engine stopped at its cap (ADR-0104 §6).
  it('answers rows, the panel link, the next cursor and the fixed notice only, never whether the engine stopped, and logs no word of the text', async () => {
    await seed();
    await turnOn({ conversation: true }, { conversation: true });
    logs.start();
    logs.expectLive();
    const result = await call({ text: `${IN_PUBLIC} ${IN_SUBJECT}` });
    expect(Object.keys(result.structuredContent as object).sort()).toEqual(['nextCursor', 'notice', 'tickets', 'url']);
    const parsed = searchTicketsToolResultSchema.parse(result.structuredContent);
    expect([parsed.url, parsed.nextCursor, parsed.notice]).toEqual([`https://desk.example.com/inbox?${EVERY_STATUS}`, null, MCP_TEXT_SEARCH_NOTICE]);
    expect(JSON.stringify(result)).not.toMatch(/truncat|degraded/iu);
    logs.expectCaptured(); // the tool call and the search are logged: by their facts only
    expect(logs.lines.join('\n')).not.toMatch(new RegExp(`${IN_PUBLIC}|${IN_SUBJECT}`, 'u'));
  });
});
