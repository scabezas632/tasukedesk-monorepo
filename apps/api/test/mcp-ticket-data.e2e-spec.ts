import { customFieldCreatedSchema, getTicketToolResultSchema, listTicketFieldsToolResultSchema, searchTicketsToolResultSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { ConfigureMcpClients } from '../src/installation/application/mcp-clients.js';
import type { McpToolServer } from '../src/mcp/infrastructure/protocol/mcp-server.js';
import { LIST_TICKET_FIELDS_UNAVAILABLE_TEXT } from '../src/mcp/infrastructure/tools/list-ticket-fields.tool.js';
import { MCP_TOOL_SERVER } from '../src/mcp/mcp.tokens.js';
import { ConfigureProductMcpContent } from '../src/products/application/product-mcp-content.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { NO_MCP_CONTENT } from '../src/shared/kernel/mcp-content.js';
import type { McpContentFlags } from '../src/shared/kernel/mcp-content.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { inTenant, TEST_TENANT_ID } from './support/tenant.js';
import { admin, SECRET_BODY, SECRET_EMAIL } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const ALL_SCOPES = ['mcp:tickets', 'mcp:ticket-data'];
const NOT_SHARED = 'CANARY-NOT-SHARED';

/**
 * ADR-0104 §2, §5, §6 through the real wiring: the ticket data (the tags of the ticket and of its company, the values of the custom fields shared with
 * integrations) leaves only with its two keys and, through OAuth, `mcp:ticket-data`; never a field that is not shared, and the customer's e-mail is replaced.
 */
describe('the ticket data through the app', () => {
  const world = configurationWorld({ scheduler: { enabled: false } }); // the runner is driven by hand: its own loop, every 2 s, would run a task before a test reads it
  const { w } = world;
  const logs = captureLogs();

  const agentOf = async (agentId: string, productId: string): Promise<ActorRef> => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId, role: 'AGENT' }], teamIds: await w.teamIdsOf(agentId),
  });
  const rpc = (actor: ActorRef, message: unknown, scopes: readonly string[] = ALL_SCOPES) =>
    inTenant(TEST_TENANT_ID, () => w.app.get<McpToolServer>(MCP_TOOL_SERVER).handle(message, { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes }));
  const call = async (actor: ActorRef, name: string, args: unknown, scopes?: readonly string[]) =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, scopes)) as unknown as {
      result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean };
    }).result;

  const listed = async (actor: ActorRef): Promise<string[]> =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as unknown as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);

  const turnOn = async (client: Partial<McpContentFlags>, product: Partial<McpContentFlags>): Promise<void> => {
    await inTenant(TEST_TENANT_ID, async () => {
      expectOk(await w.app.get(ConfigureMcpClients).execute({ actor: admin, clients: [{ client: 'claude', ...client }] }));
      expectOk(await w.app.get(ConfigureProductMcpContent).execute({ actor: admin, productId: w.productA, content: { ...NO_MCP_CONTENT, ...product } }));
    });
  };

  const addField = async (headers: Headers, body: object): Promise<string> =>
    customFieldCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${w.productA}/custom-fields`), headers).send(body).expect(201)).body).id;
  const addTag = async (headers: Headers, name: string): Promise<string> => ((await w.as(w.http.post(`/v1/products/${w.productA}/tags`), headers).send({ name }).expect(201)).body as { id: string }).id;
  const company = async (name: string): Promise<string> => ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name }).expect(201)).body as { id: string }).id;

  /** Product A's catalog: two shared fields and one that is not; three tags. One ticket with values, two tags of its own and a company with one tag. */
  const seed = async () => {
    const productAdmin = await world.productAdminOf(w.productA);
    await addField(productAdmin, { key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }], sharedWithIntegrations: true });
    await addField(productAdmin, { key: 'site', label: 'Obra', type: 'TEXT', sharedWithIntegrations: true });
    await addField(productAdmin, { key: 'seats', label: 'Puestos', type: 'NUMBER', sharedWithIntegrations: true });
    await addField(productAdmin, { key: 'internalCode', label: 'Código', type: 'TEXT' });
    const [churn, vip, migration] = [await addTag(productAdmin, 'Riesgo de churn'), await addTag(productAdmin, 'VIP'), await addTag(productAdmin, 'En migración')];
    const acme = await company('Acme');
    await w.as(w.http.put(`/v1/products/${w.productA}/company-tags/${acme}`), productAdmin).send({ tagIds: [migration] }).expect(200);
    const customer = await w.customer({ email: SECRET_EMAIL });
    const opened = (await w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY, customFields: { platform: 'app', site: `Las Condes, write to ${SECRET_EMAIL}`, seats: 12, internalCode: NOT_SHARED } }).expect(201))
      .body as { id: string; number: string };
    await w.as(w.http.put(`/v1/tickets/${opened.id}/customer-company`), productAdmin).send({ companyId: acme }).expect(204);
    await w.as(w.http.post(`/v1/tickets/${opened.id}/tags`), w.agent(w.ada)).send({ add: [churn, vip], remove: [] }).expect(200);
    return { ticket: opened, tags: { churn, vip, migration }, acme };
  };

  describe('in get_ticket', () => {
    it('answers the tags and the shared field values with both keys and the scope, the e-mail replaced, logging none of them', async () => {
      const { ticket } = await seed();
      await turnOn({ ticketData: true }, { ticketData: true });
      logs.start();

      const result = await call(await agentOf(w.ada, w.productA), 'get_ticket', { number: ticket.number });

      expect(result.isError).toBe(false);
      const read = getTicketToolResultSchema.parse(result.structuredContent);
      expect(read.ticketData).toMatchObject({
        tags: ['Riesgo de churn', 'VIP'],
        moreTags: 0,
        companyTags: ['En migración'],
        moreCompanyTags: 0,
        fields: [
          { key: 'platform', label: 'Plataforma', type: 'SELECT', value: 'App móvil', truncated: false },
          { key: 'site', label: 'Obra', type: 'TEXT', value: "Las Condes, write to [customer's e-mail]", truncated: false },
          { key: 'seats', label: 'Puestos', type: 'NUMBER', value: '12', truncated: false },
        ],
        moreFields: 0,
      });
      expect(JSON.stringify(result)).not.toMatch(/jane\.canary|CANARY-NOT-SHARED|Código/u);
      logs.expectCaptured();
      for (const secret of ['Riesgo de churn', 'Las Condes', 'App móvil', SECRET_EMAIL]) expect(logs.lines.join('\n')).not.toContain(secret);
    });

    it('answers the facts without the ticket data while a key is off, another kind is on, or the token lacks the scope', async () => {
      const { ticket } = await seed();
      const ada = await agentOf(w.ada, w.productA);
      const without = async (scopes?: readonly string[]) => getTicketToolResultSchema.parse((await call(ada, 'get_ticket', { number: ticket.number }, scopes)).structuredContent);

      expect(await without()).not.toHaveProperty('ticketData');
      await turnOn({ ticketData: true, conversation: true }, { conversation: true });
      expect(await without()).not.toHaveProperty('ticketData');
      await turnOn({ conversation: true }, { ticketData: true });
      expect(await without()).not.toHaveProperty('ticketData');
      await turnOn({ ticketData: true }, { ticketData: true });
      const facts = await without(['mcp:tickets', 'mcp:conversation']);
      expect(facts).not.toHaveProperty('ticketData');
      expect(facts.number).toBe(ticket.number);
    });
  });

  describe('in list_ticket_fields', () => {
    it('is not listed while either key is off, nor with another kind on, and is listed once both are on', async () => {
      const ada = await agentOf(w.ada, w.productA);
      expect(await listed(ada)).not.toContain('list_ticket_fields');
      await turnOn({ ticketData: true, conversation: true }, { conversation: true });
      expect(await listed(ada)).not.toContain('list_ticket_fields');
      await turnOn({ ticketData: true }, { ticketData: true });
      expect(await listed(ada)).toContain('list_ticket_fields');
      expect(await listed(await agentOf(w.bob, w.productB))).not.toContain('list_ticket_fields');
    });

    it('answers the active tags and the shared fields of the product, with their operators and static options, never a field that is not shared', async () => {
      await seed();
      await turnOn({ ticketData: true }, { ticketData: true });
      const prefix = (await w.as(w.http.get(`/v1/products/${w.productA}`), world.owner).expect(200)).body.prefix as string;

      const result = await call(await agentOf(w.ada, w.productA), 'list_ticket_fields', { product: prefix });

      expect(result.isError).toBe(false);
      expect(listTicketFieldsToolResultSchema.parse(result.structuredContent)).toEqual({
        product: prefix,
        tags: ['Riesgo de churn', 'VIP', 'En migración'],
        moreTags: 0,
        fields: [
          { key: 'platform', label: 'Plataforma', type: 'SELECT', operators: ['is'], options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }], moreOptions: 0 },
          { key: 'site', label: 'Obra', type: 'TEXT', operators: [], options: [], moreOptions: 0 },
          { key: 'seats', label: 'Puestos', type: 'NUMBER', operators: ['gte', 'lte'], options: [], moreOptions: 0 },
        ],
        url: `https://desk.example.com/product/form?product=${w.productA}`,
      });
    });

    it('answers the same fixed text for a product of another agent, a prefix nobody has, a token without the scope and a product whose keys are off', async () => {
      await turnOn({ ticketData: true }, { ticketData: true });
      const prefix = (await w.as(w.http.get(`/v1/products/${w.productA}`), world.owner).expect(200)).body.prefix as string;
      const refused = { content: [{ type: 'text', text: LIST_TICKET_FIELDS_UNAVAILABLE_TEXT }], isError: true };
      const ada = await agentOf(w.ada, w.productA);

      expect(await call(await agentOf(w.bob, w.productB), 'list_ticket_fields', { product: prefix })).toEqual(refused);
      expect(await call(ada, 'list_ticket_fields', { product: 'ZZZZ' })).toEqual(refused);
      expect(await call(ada, 'list_ticket_fields', { product: prefix }, ['mcp:tickets', 'mcp:conversation'])).toEqual(refused);
      await turnOn({ ticketData: true }, { conversation: true });
      expect(await call(ada, 'list_ticket_fields', { product: prefix })).toEqual(refused);
    });
  });

  describe('in search_tickets', () => {
    const prefixOf = async (): Promise<string> => (await w.as(w.http.get(`/v1/products/${w.productA}`), world.owner).expect(200)).body.prefix as string;
    const numbers = async (args: Record<string, unknown>, scopes?: readonly string[]): Promise<string[]> => {
      const result = await call(await agentOf(w.ada, w.productA), 'search_tickets', args, scopes);
      expect(result.isError).toBe(false);
      return searchTicketsToolResultSchema.parse(result.structuredContent).tickets.map((row) => row.number);
    };
    const inputOf = async (): Promise<string[]> =>
      Object.keys(
        ((await rpc(await agentOf(w.ada, w.productA), { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as unknown as { result: { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] } }).result.tools.find(
          (tool) => tool.name === 'search_tickets',
        )?.inputSchema.properties ?? {},
      );
    /** The outbox, then the walks it scheduled for the companies whose tags changed (the inbox's read field, ADR-0091 §4). */
    const settle = async (): Promise<void> => {
      await w.dispatcher.drain();
      await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
    };

    it('lists the ticket data filters only once the client may receive the ticket data and the product turned it on', async () => {
      expect(await inputOf()).not.toContain('tags');
      await turnOn({ ticketData: true }, { ticketData: true });
      expect(await inputOf()).toEqual(expect.arrayContaining(['tags', 'companyTags', 'fields']));
    });

    it('filters by tag names, company tag names and field clauses, exact and within the product, and the rows stay facts', async () => {
      const { ticket, tags } = await seed();
      const other = (await w.as(w.http.post('/v1/tickets'), await w.customer({ sub: 'ann-1', email: 'ann@example.com', name: 'Ann' })).send({ body: SECRET_BODY, customFields: { platform: 'web', seats: 40 } }).expect(201)).body as { number: string };
      await settle();
      await turnOn({ ticketData: true }, { ticketData: true });
      const product = await prefixOf();

      expect(await numbers({ product, tags: ['riesgo de churn'] })).toEqual([ticket.number]);
      expect(await numbers({ product, companyTags: ['En migración'] })).toEqual([ticket.number]);
      expect(await numbers({ product, fields: [{ key: 'platform', op: 'is', value: 'web' }] })).toEqual([other.number]);
      expect(await numbers({ product, fields: [{ key: 'seats', op: 'gte', value: '10' }, { key: 'seats', op: 'lte', value: '20' }] })).toEqual([ticket.number]);
      const row = await call(await agentOf(w.ada, w.productA), 'search_tickets', { product, tags: ['VIP'] });
      expect(searchTicketsToolResultSchema.parse(row.structuredContent).url).toBe(`https://desk.example.com/inbox?tag=${tags.vip}&product=${w.productA}`);
      expect(JSON.stringify(row)).not.toMatch(/VIP|Riesgo|App móvil|jane\.canary/u);
    });

    it('answers like a search with no matches for an unknown name or key, a TEXT field, a wrong value, and a product without the ticket data', async () => {
      await seed();
      await turnOn({ ticketData: true }, { ticketData: true });
      const product = await prefixOf();

      expect(await numbers({ product, tags: ['Nadie'] })).toEqual([]);
      expect(await numbers({ product, fields: [{ key: 'internalCode', op: 'is', value: NOT_SHARED }] })).toEqual([]);
      expect(await numbers({ product, fields: [{ key: 'site', op: 'is', value: 'Las Condes' }] })).toEqual([]);
      expect(await numbers({ product, fields: [{ key: 'seats', op: 'gte', value: 'diez' }] })).toEqual([]);
      await turnOn({ ticketData: true }, { conversation: true });
      expect(await numbers({ product, tags: ['VIP'] })).toEqual([]);
      expect((await numbers({ product })).length).toBeGreaterThan(0);
    });
  });
});
