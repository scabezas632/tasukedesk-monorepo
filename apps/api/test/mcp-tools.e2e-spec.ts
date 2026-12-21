import { countTicketsToolResultSchema, getEscalationDialogueToolResultSchema, getTicketConversationToolResultSchema, getTicketToolResultSchema, listMyEscalationsToolResultSchema, searchTicketsToolResultSchema } from '@tasuke/contracts';
import { ConfigureMcpClients } from '../src/installation/application/mcp-clients.js';
import { GET_ESCALATION_DIALOGUE_UNAVAILABLE_TEXT } from '../src/mcp/infrastructure/tools/get-escalation-dialogue.tool.js';
import { GET_ATTACHMENT_NOT_FOUND_TEXT } from '../src/mcp/infrastructure/tools/get-attachment.tool.js';
import { GET_TICKET_CONVERSATION_UNAVAILABLE_TEXT } from '../src/mcp/infrastructure/tools/get-ticket-conversation.tool.js';
import { ConfigureProductMcpContent } from '../src/products/application/product-mcp-content.js';
import { NO_MCP_CONTENT } from '../src/shared/kernel/mcp-content.js';
import type { McpContentFlags } from '../src/shared/kernel/mcp-content.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpToolServer } from '../src/mcp/infrastructure/protocol/mcp-server.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../src/mcp/infrastructure/tools/get-ticket.tool.js';
import { MCP_TOOL_SERVER } from '../src/mcp/mcp.tokens.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { CreateCompany } from '../src/contacts/application/create-company.js';
import { LinkContactToCompany } from '../src/contacts/application/link-contact-to-company.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { inTenant, TEST_TENANT_ID } from './support/tenant.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, START, ticketingWorld } from './support/ticketing-world.js';

// ADR-0159 §2: the panel opens on the active tickets, so a link to every status names them all.
const EVERY_STATUS = 'status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED';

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

  it('lists its read-only tools, each with a title', async () => {
    const answer = (await rpc(await agentOf(w.ada, w.productA), { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as unknown as { result: { tools: { name: string; title: string; annotations: { readOnlyHint: boolean } }[] } };

    expect(answer.result.tools.map(({ name, title, annotations }) => ({ name, title, readOnly: annotations.readOnlyHint }))).toEqual([
      { name: 'get_ticket', title: 'Get a ticket', readOnly: true },
      { name: 'search_tickets', title: 'Search tickets', readOnly: true },
      { name: 'count_tickets', title: 'Count tickets', readOnly: true },
      { name: 'list_my_escalations', title: 'List my escalations', readOnly: true },
    ]);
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

  it('answers its related tickets as facts to the owner help desk, and none to a specialist, who may not list them (ADR-0104 §3)', async () => {
    const ticket = await aTicket();
    const other = await aTicket();
    await w.as(w.http.post(`/v1/tickets/${ticket.id}/related-tickets`), w.agent(w.ada)).send({ relatedTicketId: other.id }).expect(200);
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    await w.as(w.http.post(`/v1/tickets/${ticket.id}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Canary reason', summary: 'Canary summary' }).expect(201);

    const result = await getTicket(await agentOf(w.ada, w.productA), ticket.number);
    const facts = getTicketToolResultSchema.parse(result.structuredContent);
    expect(facts.related).toEqual([{ number: other.number, product: 'Product AAA', status: { name: expect.any(String), category: 'NEW' }, url: `https://desk.example.com/inbox/${other.id}?product=${w.productA}` }]);
    expect(facts.moreRelated).toBe(false);
    for (const secret of [SECRET_EMAIL, 'about the invoice']) expect(JSON.stringify(facts.related)).not.toContain(secret);

    const specialist = getTicketToolResultSchema.parse((await getTicket(await agentOf(w.grace, w.productA), ticket.number)).structuredContent);
    expect(specialist).toMatchObject({ related: [], moreRelated: false });
  });

  it('answers an agent of another product exactly as it answers a number nobody has', async () => {
    const ticket = await aTicket();
    const outsider = await agentOf(w.bob, w.productB);

    const refused = await getTicket(outsider, ticket.number);
    const missing = await getTicket(outsider, 'AAA-999999');

    expect(refused).toEqual({ content: [{ type: 'text', text: GET_TICKET_NOT_FOUND_TEXT }], isError: true });
    expect(missing).toEqual(refused);
  });

  const searchTickets = async (actor: ActorRef, args: Record<string, unknown>) =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_tickets', arguments: args } })) as unknown as { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } }).result;

  it('searches the agent\'s tickets with closed filters (the product by its prefix) and answers facts only, logging no argument', async () => {
    const ticket = await aTicket();
    logs.start();

    const result = await searchTickets(await agentOf(w.ada, w.productA), { product: 'AAA', statusCategories: ['NEW'], priorities: ['NORMAL'] });

    expect(result.isError).toBe(false);
    const found = searchTicketsToolResultSchema.parse(result.structuredContent);
    expect(found.tickets).toHaveLength(1);
    expect(found.tickets[0]).toMatchObject({
      number: ticket.number,
      product: 'Product AAA',
      subject: "Write to [customer's e-mail] about the invoice",
      contact: { name: SECRET_NAME, company: null },
      status: { category: 'NEW' },
      url: `https://desk.example.com/inbox/${ticket.id}?product=${w.productA}`,
    });
    expect(found.url).toBe(`https://desk.example.com/inbox?status=NEW&priority=NORMAL&product=${w.productA}`);
    const wire = JSON.stringify(result);
    for (const secret of [SECRET_EMAIL, SECRET_NOTE, SECRET_BODY, 'Canary body', 'Canary internal note', '+56 9']) expect(wire).not.toContain(secret);
    logs.expectCaptured();
    const line = logs.lines.find((entry) => entry.includes('tool=search_tickets'));
    expect(line).toContain('outcome=ok');
    for (const secret of [SECRET_EMAIL, SECRET_NAME, ticket.number, 'AAA', 'NORMAL', 'invoice']) expect(logs.lines.join('\n')).not.toContain(secret);
  });

  const countTickets = async (actor: ActorRef, args: Record<string, unknown>) =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'count_tickets', arguments: args } })) as unknown as { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } }).result;

  // ADR-0128 §3, §4 through the real wiring: exact counts with the list's scope, by priority and by week, never a ticket of a product the agent has no role in.
  it('counts the agent\'s tickets by priority and by week, with labels, the zone and the link, and never counts a ticket of another product', async () => {
    await aTicket();
    const ada = await agentOf(w.ada, w.productA);
    const bob = await agentOf(w.bob, w.productB);
    const day = 86_400_000;
    const range = { createdFrom: new Date(START.getTime() - 7 * day).toISOString(), createdTo: new Date(START.getTime() + 7 * day).toISOString() };

    const byPriority = countTicketsToolResultSchema.parse((await countTickets(ada, { groupBy: 'priority' })).structuredContent);
    expect(byPriority).toEqual({ total: { count: 1, capped: false }, groups: [{ label: 'NORMAL', count: 1, capped: false }], timeZone: 'UTC', url: `https://desk.example.com/inbox?${EVERY_STATUS}` });

    const byWeek = countTicketsToolResultSchema.parse((await countTickets(ada, { groupBy: 'createdWeek', ...range })).structuredContent);
    expect(byWeek.total).toEqual({ count: 1, capped: false });
    expect(byWeek.groups?.every((group) => group.start !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(group.label ?? ''))).toBe(true);
    expect(byWeek.groups?.reduce((sum, group) => sum + group.count, 0)).toBe(1);
    expect(byWeek.groups?.length).toBeGreaterThanOrEqual(2);
    expect(new URL(byWeek.url as string).searchParams.get('createdFrom')).toBe(range.createdFrom);

    const outsider = countTicketsToolResultSchema.parse((await countTickets(bob, { groupBy: 'priority' })).structuredContent);
    expect(outsider.total.count).toBe(0);
    expect(outsider.groups).toEqual([]);
    expect(countTicketsToolResultSchema.parse((await countTickets(bob, { product: 'AAA', groupBy: 'priority' })).structuredContent)).toEqual(
      countTicketsToolResultSchema.parse((await countTickets(bob, { product: 'ZZZ', groupBy: 'priority' })).structuredContent),
    );

    const refused = await countTickets(ada, { groupBy: 'createdWeek' });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toMatch(/both ends/);
  });

  it('never answers a ticket the agent may not see, and answers a product it has no role in exactly like a prefix nobody has', async () => {
    const ticket = await aTicket();
    const outsider = await agentOf(w.bob, w.productB);

    const everything = searchTicketsToolResultSchema.parse((await searchTickets(outsider, {})).structuredContent);
    const elsewhere = await searchTickets(outsider, { product: 'AAA' });
    const nobody = await searchTickets(outsider, { product: 'ZZZ' });

    expect(everything.tickets.map((row) => row.number)).not.toContain(ticket.number);
    expect(elsewhere).toEqual(nobody);
    expect(searchTicketsToolResultSchema.parse(nobody.structuredContent)).toEqual({ tickets: [], url: `https://desk.example.com/inbox?${EVERY_STATUS}`, nextCursor: null });
  });

  it('finds the tickets of a customer by the exact e-mail, and answers an e-mail nobody has like one whose tickets the agent may not see (ADR-0121 §6)', async () => {
    const ticket = await aTicket();
    const outsider = await agentOf(w.bob, w.productB);
    logs.start();

    const found = searchTicketsToolResultSchema.parse((await searchTickets(await agentOf(w.ada, w.productA), { contactEmail: `  ${SECRET_EMAIL.toUpperCase()} ` })).structuredContent);
    const partial = await searchTickets(await agentOf(w.ada, w.productA), { contactEmail: 'jane@acme.example.com' });
    const unseen = await searchTickets(outsider, { contactEmail: SECRET_EMAIL });
    const nobody = await searchTickets(outsider, { contactEmail: 'nobody@example.com' });

    expect(found.tickets.map((row) => row.number)).toEqual([ticket.number]);
    expect(unseen).toEqual(nobody);
    expect(searchTicketsToolResultSchema.parse(partial.structuredContent).tickets).toEqual([]);
    expect(searchTicketsToolResultSchema.parse(nobody.structuredContent)).toEqual({ tickets: [], url: `https://desk.example.com/inbox?${EVERY_STATUS}`, nextCursor: null });
    expect(JSON.stringify([found, partial, unseen, nobody])).not.toMatch(/acme\.example|nobody@/u);
    logs.expectCaptured();
    expect(logs.lines.join('\n')).not.toMatch(/acme\.example|nobody@/iu);
  });

  it('finds the tickets of a company by its id or its exact name, and answers a company nobody has like one without visible tickets (ADR-0121 §6)', async () => {
    const before = await aTicket(); // opened before the link: a ticket keeps the company its customer had when it was opened
    const aCompany = async (name: string) => expectOk(await inTenant(TEST_TENANT_ID, () => w.app.get(CreateCompany).execute({ actor: admin, name }))).companyId;
    const companyId = await aCompany('Constructora Andes');
    const unlinkedCompany = await aCompany('Constructora Sin Tickets');
    const { contactId } = ((await w.as(w.http.get(`/v1/tickets/${before.id}`), w.agent(w.ada)).expect(200)).body as { contact: { contactId: string } }).contact;
    expectOk(await inTenant(TEST_TENANT_ID, () => w.app.get(LinkContactToCompany).execute({ actor: adminOf(w.productA), productId: w.productA, contactId, companyId })));
    const linked = await aTicket();
    const ada = await agentOf(w.ada, w.productA);
    const numbersOf = async (args: Record<string, unknown>) => searchTicketsToolResultSchema.parse((await searchTickets(ada, args)).structuredContent).tickets.map((row) => row.number).sort();

    expect(await numbersOf({})).toEqual([before.number, linked.number].sort());
    expect(await numbersOf({ company: companyId })).toEqual([linked.number]);
    expect(await numbersOf({ company: '  Constructora Andes ' })).toEqual([linked.number]);
    const partial = await searchTickets(ada, { company: 'Constructora' });
    const empty = await searchTickets(ada, { company: unlinkedCompany });
    const unseen = await searchTickets(await agentOf(w.bob, w.productB), { company: companyId });
    const nobody = await searchTickets(ada, { company: 'Nadie SpA' });
    const unknownId = await searchTickets(ada, { company: '00000000-0000-7000-8000-0000000000c9' });

    for (const answer of [partial, empty, unseen, unknownId]) expect(answer).toEqual(nobody);
    expect(searchTicketsToolResultSchema.parse(nobody.structuredContent)).toEqual({ tickets: [], url: `https://desk.example.com/inbox?${EVERY_STATUS}`, nextCursor: null });
  });

  // ADR-0128 §1-§2: a page of the size asked and the cursor of the next one, inside the agent's scope, until the last page says there is none.
  it('walks every ticket a page at a time with limit and nextCursor, each once, and refuses a cursor the list does not know as the assistant\'s mistake', async () => {
    const made = [await aTicket(), await aTicket(), await aTicket()];
    const ada = await agentOf(w.ada, w.productA);
    const seen: string[] = [];
    let cursor: string | null | undefined;
    let pages = 0;
    do {
      const page = searchTicketsToolResultSchema.parse((await searchTickets(ada, { product: 'AAA', limit: 2, ...(cursor === undefined || cursor === null ? {} : { cursor }) })).structuredContent);
      expect(page.tickets.length).toBeLessThanOrEqual(2);
      expect(page).not.toHaveProperty('notice'); // no text: the pages are exact
      seen.push(...page.tickets.map((row) => row.number));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < 5);
    expect([...seen].sort()).toEqual(made.map((ticket) => ticket.number).sort());
    expect(pages).toBe(2);

    const stale = await searchTickets(ada, { product: 'AAA', cursor: 'not-a-cursor' });
    expect(stale).toEqual({ content: [{ type: 'text', text: 'The cursor or a date range does not fit this search. Search again without the cursor, and check that each range ends after it starts.' }], isError: true });
  });

  it('narrows the search to one exact ticket number, as the panel\'s list does', async () => {
    const first = await aTicket();
    const second = await aTicket();

    const found = searchTicketsToolResultSchema.parse((await searchTickets(await agentOf(w.ada, w.productA), { number: first.number })).structuredContent);

    expect(found.tickets.map((row) => row.number)).toEqual([first.number]);
    expect(found.tickets.map((row) => row.number)).not.toContain(second.number);
    expect(found.url).toBe(`https://desk.example.com/inbox?${EVERY_STATUS}`); // the number never rides the link (the panel's `q` is its text box)
  });

  it('narrows the search to the tickets assigned to the agent who asks, and links «Asignados a mí»', async () => {
    const mine = await aTicket();
    const other = await aTicket();
    await w.as(w.http.put(`/v1/tickets/${mine.id}/assignee`), w.agent(w.ada)).send({ agentId: w.ada }).expect(200);

    const ada = await agentOf(w.ada, w.productA);
    const assigned = searchTicketsToolResultSchema.parse((await searchTickets(ada, { assignedToMe: true })).structuredContent);
    const everything = searchTicketsToolResultSchema.parse((await searchTickets(ada, {})).structuredContent);

    expect(assigned.tickets.map((row) => [row.number, row.assignee])).toEqual([[mine.number, 'Ada Lovelace']]);
    expect(assigned.url).toBe(`https://desk.example.com/assigned?${EVERY_STATUS}`);
    expect(everything.tickets.map((row) => row.number).sort()).toEqual([mine.number, other.number].sort());
  });

  it('refuses free text and unknown filters with the fixed text that repeats nothing', async () => {
    for (const args of [{ q: 'invoice' }, { subject: 'invoice' }, { product: 'Product AAA' }, { statusCategories: ['Abierto'] }]) {
      const refused = await searchTickets(await agentOf(w.ada, w.productA), args);
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused)).not.toMatch(/invoice|Product AAA|Abierto/u);
    }
  });

  const listMyEscalations = async (actor: ActorRef, args: Record<string, unknown>) =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_my_escalations', arguments: args } })) as unknown as { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } }).result;

  it('lists the escalations that concern each agent as facts: the help desk\'s views and the queue of the receiving team, logging no argument', async () => {
    const ticket = await aTicket();
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    await w.as(w.http.post(`/v1/tickets/${ticket.id}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Canary reason', summary: 'Canary summary: card 4242' }).expect(201);
    const ada = await agentOf(w.ada, w.productA);
    const grace = await agentOf(w.grace, w.productA);
    logs.start();

    const asked = [await listMyEscalations(ada, {}), await listMyEscalations(ada, { view: 'opened' }), await listMyEscalations(grace, { view: 'teams' })];

    for (const result of asked) {
      expect(result.isError).toBe(false);
      const listed = listMyEscalationsToolResultSchema.parse(result.structuredContent);
      expect(listed.escalations).toHaveLength(1);
      expect(listed.escalations[0]).toMatchObject({ state: 'PENDING', team: 'Facturación', level: 2, assignee: null, linkedTickets: 1 });
      expect(listed.escalations[0]?.url).toMatch(new RegExp(`^https://desk\\.example\\.com/escalations/[0-9a-f-]+\\?product=${w.productA}$`, 'u'));
      expect(JSON.stringify(result)).not.toMatch(/Canary reason|Canary summary|4242|Canary body|Canary internal note/u);
      expect(JSON.stringify(result)).not.toContain(ticket.number);
    }
    expect(listMyEscalationsToolResultSchema.parse(asked[1]?.structuredContent).url).toBe('https://desk.example.com/my-escalations?scope=opened');
    expect(listMyEscalationsToolResultSchema.parse((await listMyEscalations(grace, {})).structuredContent).escalations).toEqual([]); // no help desk team
    logs.expectCaptured();
    expect(logs.lines.find((entry) => entry.includes('tool=list_my_escalations'))).toContain('outcome=ok');
    for (const secret of ['opened', 'teams', ticket.number, 'Canary']) expect(logs.lines.join('\n')).not.toContain(secret);
  });

  it('never lists an escalation of a product the agent has no role in, in any view', async () => {
    const ticket = await aTicket();
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    await w.as(w.http.post(`/v1/tickets/${ticket.id}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Canary reason', summary: 'Canary summary' }).expect(201);
    const outsider = await agentOf(w.bob, w.productB);

    for (const view of ['all', 'assigned', 'opened', 'teams']) {
      expect(listMyEscalationsToolResultSchema.parse((await listMyEscalations(outsider, { view })).structuredContent).escalations).toEqual([]);
    }
  });
});

/**
 * ADR-0104 §5 through the real wiring: `get_ticket_conversation` answers the public messages and the internal notes of a ticket in one timeline, each kind only
 * with its two keys (the organization's permission for the client and the product's switch) and, through OAuth, its scope; every failure is one fixed text.
 */
describe('the get_ticket_conversation tool through the app', () => {
  const w = ticketingWorld();
  const logs = captureLogs();
  const ALL_SCOPES = ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes'];

  const agentOf = async (agentId: string, productId: string): Promise<ActorRef> => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId, role: 'AGENT' }], teamIds: await w.teamIdsOf(agentId),
  });
  const rpc = (actor: ActorRef, message: unknown, scopes: readonly string[] = ALL_SCOPES) =>
    inTenant(TEST_TENANT_ID, () => w.app.get<McpToolServer>(MCP_TOOL_SERVER).handle(message, { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes }));
  const conversation = async (actor: ActorRef, number: string, scopes?: readonly string[]) =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_ticket_conversation', arguments: { number } } }, scopes)) as unknown as {
      result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean };
    }).result;
  const listed = async (actor: ActorRef): Promise<string[]> =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as unknown as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);

  /** The two keys of ADR-0104 §7: the permissions of `claude` in the organization and the switches of product A, both set by the TENANT_ADMIN. */
  const turnOn = async (client: Partial<McpContentFlags>, product: Partial<McpContentFlags>): Promise<void> => {
    await inTenant(TEST_TENANT_ID, async () => {
      expectOk(await w.app.get(ConfigureMcpClients).execute({ actor: admin, clients: [{ client: 'claude', ...client }] }));
      expectOk(await w.app.get(ConfigureProductMcpContent).execute({ actor: admin, productId: w.productA, content: { ...NO_MCP_CONTENT, ...product } }));
    });
  };

  /** A ticket of product A: the customer's message naming their own e-mail, an internal note, a reply delivered and one still in its undo window. */
  const aConversation = async (): Promise<{ id: string; number: string }> => {
    const opened = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ subject: 'Invoice', body: `${SECRET_BODY}, or write to ${SECRET_EMAIL}` }).expect(201)).body as { id: string; number: string };
    await w.as(w.http.post(`/v1/tickets/${opened.id}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    await w.as(w.http.post(`/v1/tickets/${opened.id}/replies`), w.agent(w.ada)).send({ body: 'Delivered reply' }).expect(201);
    w.clock.advance({ seconds: 10 });
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
    await w.as(w.http.post(`/v1/tickets/${opened.id}/replies`), w.agent(w.ada)).send({ body: 'Reply in its undo window' }).expect(201);
    return opened;
  };

  it('is not listed while either key is off, and is listed once the client may receive a kind its product turned on', async () => {
    const ada = await agentOf(w.ada, w.productA);
    expect(await listed(ada)).not.toContain('get_ticket_conversation');
    await turnOn({ conversation: true }, { internalNotes: true }); // two keys, but of different kinds
    expect(await listed(ada)).not.toContain('get_ticket_conversation');
    await turnOn({ conversation: true }, { conversation: true });
    expect(await listed(ada)).toContain('get_ticket_conversation');
    expect(await listed(await agentOf(w.bob, w.productB))).not.toContain('get_ticket_conversation'); // none of Bob's products turned it on
  });

  it('answers the timeline with both kinds on: the customer\'s words redacted, the note, the delivered reply only, logging no text', async () => {
    const ticket = await aConversation();
    await turnOn({ conversation: true, internalNotes: true }, { conversation: true, internalNotes: true });
    logs.start();

    const result = await conversation(await agentOf(w.ada, w.productA), ticket.number);

    expect(result.isError).toBe(false);
    const timeline = getTicketConversationToolResultSchema.parse(result.structuredContent);
    expect(timeline.messages.map(({ visibility, author, text }) => ({ visibility, author, text }))).toEqual([
      { visibility: 'PUBLIC', author: 'CONTACT', text: `${SECRET_BODY}, or write to [customer's e-mail]` },
      { visibility: 'INTERNAL', author: 'AGENT', text: SECRET_NOTE },
      { visibility: 'PUBLIC', author: 'AGENT', text: 'Delivered reply' },
    ]);
    expect(timeline).toMatchObject({ number: ticket.number, earlierMessages: 0, url: `https://desk.example.com/inbox/${ticket.id}?product=${w.productA}` });
    expect(JSON.stringify(result)).not.toMatch(/jane\.canary|undo window/u);
    logs.expectCaptured();
    expect(logs.lines.find((entry) => entry.includes('tool=get_ticket_conversation'))).toContain('outcome=ok');
    for (const secret of [SECRET_EMAIL, 'Canary', 'Delivered reply', ticket.number]) expect(logs.lines.join('\n')).not.toContain(secret);
  });

  it('answers each kind on its own: the conversation without the notes, the notes without the conversation, and a token\'s scope narrows it too', async () => {
    const ticket = await aConversation();
    const ada = await agentOf(w.ada, w.productA);
    const visibilities = async (scopes?: readonly string[]) => getTicketConversationToolResultSchema.parse((await conversation(ada, ticket.number, scopes)).structuredContent).messages.map((m) => m.visibility);

    await turnOn({ conversation: true, internalNotes: true }, { conversation: true });
    expect(await visibilities()).toEqual(['PUBLIC', 'PUBLIC']);
    await turnOn({ internalNotes: true }, { conversation: true, internalNotes: true });
    expect(await visibilities()).toEqual(['INTERNAL']);
    await turnOn({ conversation: true, internalNotes: true }, { conversation: true, internalNotes: true });
    expect(await visibilities(['mcp:tickets', 'mcp:internal-notes'])).toEqual(['INTERNAL']);
  });

  it('answers the same fixed text for a ticket of another product, a number nobody has, and a ticket whose kinds are off', async () => {
    const ticket = await aConversation();
    await turnOn({ conversation: true, internalNotes: true }, { conversation: true, internalNotes: true });
    const refused = { content: [{ type: 'text', text: GET_TICKET_CONVERSATION_UNAVAILABLE_TEXT }], isError: true };

    expect(await conversation(await agentOf(w.bob, w.productB), ticket.number)).toEqual(refused);
    expect(await conversation(await agentOf(w.ada, w.productA), 'AAA-999999')).toEqual(refused);
    expect(await conversation(await agentOf(w.ada, w.productA), ticket.number, ['mcp:tickets'])).toEqual(refused);
    await turnOn({ conversation: true, internalNotes: true }, {});
    expect(await conversation(await agentOf(w.ada, w.productA), ticket.number)).toEqual(refused);
  });
});

/** ADR-0077 §2, ADR-0074 §1: «SLA en riesgo» of `search_tickets` is the panel's own `slaAtRisk`, so a ticket enters it when its at-risk notice runs. */
/**
 * ADR-0104 §5 through the real wiring: `get_escalation_dialogue` answers the dialogue of the escalations of a ticket, read on the escalations side with the
 * panel's rules (ADR-0055 §6), only with its two keys and, through OAuth, its scope; every failure is one fixed text.
 */
describe('the get_escalation_dialogue tool through the app', () => {
  const w = ticketingWorld();
  const logs = captureLogs();
  const ALL_SCOPES = ['mcp:tickets', 'mcp:escalation-dialogue'];

  const agentOf = async (agentId: string, productId: string): Promise<ActorRef> => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId, role: 'AGENT' }], teamIds: await w.teamIdsOf(agentId),
  });
  const rpc = (actor: ActorRef, message: unknown, scopes: readonly string[] = ALL_SCOPES) =>
    inTenant(TEST_TENANT_ID, () => w.app.get<McpToolServer>(MCP_TOOL_SERVER).handle(message, { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes }));
  const dialogue = async (actor: ActorRef, number: string, scopes?: readonly string[]) =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_escalation_dialogue', arguments: { number } } }, scopes)) as unknown as {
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

  /** A ticket of product A escalated to Grace's team, which takes it and asks; the help desk answers; a note naming the customer's e-mail. */
  const anEscalatedTicket = async (): Promise<{ id: string; number: string; escalationId: string }> => {
    const opened = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ subject: 'Invoice', body: SECRET_BODY }).expect(201)).body as { id: string; number: string };
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    const { escalationId } = (await w.as(w.http.post(`/v1/tickets/${opened.id}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Canary reason', summary: 'Canary summary' }).expect(201)).body as { escalationId: string };
    await w.as(w.http.post(`/v1/escalations/${escalationId}/take`), w.agent(w.grace)).expect(200);
    await w.as(w.http.post(`/v1/escalations/${escalationId}/request-information`), w.agent(w.grace)).send({ question: 'Canary question' }).expect(200);
    await w.as(w.http.post(`/v1/escalations/${escalationId}/provide-information`), w.agent(w.ada)).send({ answer: 'Canary answer' }).expect(200);
    await w.as(w.http.post(`/v1/escalations/${escalationId}/notes`), w.agent(w.grace)).send({ body: `Called ${SECRET_EMAIL}` }).expect(201);
    return { ...opened, escalationId };
  };

  it('is not listed while either key is off, nor with another kind on, and is listed once the client may receive it and its product turned it on', async () => {
    const ada = await agentOf(w.ada, w.productA);
    expect(await listed(ada)).not.toContain('get_escalation_dialogue');
    await turnOn({ escalationDialogue: true, conversation: true }, { conversation: true });
    expect(await listed(ada)).not.toContain('get_escalation_dialogue');
    await turnOn({ escalationDialogue: true }, { escalationDialogue: true });
    expect(await listed(ada)).toContain('get_escalation_dialogue');
    expect(await listed(await agentOf(w.bob, w.productB))).not.toContain('get_escalation_dialogue');
  });

  it('answers the dialogue to the help desk and to the specialist of the team, by side and never by name, the e-mail redacted, logging no text', async () => {
    const ticket = await anEscalatedTicket();
    await turnOn({ escalationDialogue: true }, { escalationDialogue: true });
    logs.start();

    for (const actor of [await agentOf(w.ada, w.productA), await agentOf(w.grace, w.productA)]) {
      const result = await dialogue(actor, ticket.number);
      expect(result.isError).toBe(false);
      const read = getEscalationDialogueToolResultSchema.parse(result.structuredContent);
      expect(read).toMatchObject({ number: ticket.number, moreEscalations: 0, url: `https://desk.example.com/inbox/${ticket.id}?product=${w.productA}` });
      expect(read.escalations).toHaveLength(1);
      expect(read.escalations[0]).toMatchObject({ state: 'IN_PROGRESS', team: 'Facturación', level: 2, closedAt: null, earlierSteps: 0, url: `https://desk.example.com/escalations/${ticket.escalationId}?product=${w.productA}` });
      expect(read.escalations[0]?.steps.map(({ kind, side, text }) => ({ kind, side, text }))).toEqual([
        { kind: 'OPENED', side: 'HELP_DESK', text: 'Canary reason\n\nCanary summary' },
        { kind: 'INFORMATION_REQUESTED', side: 'TEAM', text: 'Canary question' },
        { kind: 'INFORMATION_PROVIDED', side: 'HELP_DESK', text: 'Canary answer' },
        { kind: 'ESCALATION_NOTE', side: 'TEAM', text: "Called [customer's e-mail]" },
      ]);
      expect(JSON.stringify(result)).not.toMatch(/jane\.canary|Ada Lovelace|Grace Hopper/u);
    }
    logs.expectCaptured();
    expect(logs.lines.find((entry) => entry.includes('tool=get_escalation_dialogue'))).toContain('outcome=ok');
    for (const secret of ['Canary', SECRET_EMAIL, ticket.number]) expect(logs.lines.join('\n')).not.toContain(secret);
  });

  it('answers the same fixed text for a ticket of another product, a number nobody has, a token without the scope and a ticket whose keys are off', async () => {
    const ticket = await anEscalatedTicket();
    await turnOn({ escalationDialogue: true }, { escalationDialogue: true });
    const refused = { content: [{ type: 'text', text: GET_ESCALATION_DIALOGUE_UNAVAILABLE_TEXT }], isError: true };

    expect(await dialogue(await agentOf(w.bob, w.productB), ticket.number)).toEqual(refused);
    expect(await dialogue(await agentOf(w.ada, w.productA), 'AAA-999999')).toEqual(refused);
    expect(await dialogue(await agentOf(w.ada, w.productA), ticket.number, ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes'])).toEqual(refused);
    await turnOn({ escalationDialogue: true, conversation: true, internalNotes: true }, { conversation: true, internalNotes: true });
    expect(await dialogue(await agentOf(w.ada, w.productA), ticket.number)).toEqual(refused);
    await turnOn({ conversation: true }, { escalationDialogue: true });
    expect(await dialogue(await agentOf(w.ada, w.productA), ticket.number)).toEqual(refused);
  });
});

describe('the search_tickets SLA filter through the app', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  const to = (iso: string) => w.clock.advance({ milliseconds: Date.parse(iso) - w.clock.now().getTime() });
  const open = async (): Promise<{ id: string; number: string }> =>
    (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ subject: 'Invoice', body: SECRET_BODY }).expect(201)).body as { id: string; number: string };
  const search = async (args: Record<string, unknown>) => {
    const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) };
    const server = w.app.get<McpToolServer>(MCP_TOOL_SERVER);
    const answer = (await inTenant(TEST_TENANT_ID, () => server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_tickets', arguments: args } }, { actor, client: 'slackbot' }))) as unknown as {
      result: { structuredContent?: unknown };
    };
    return searchTicketsToolResultSchema.parse(answer.result.structuredContent).tickets.map((row) => row.number);
  };

  it('answers only the tickets whose SLA is at risk or breached', async () => {
    to('2036-06-02T14:00:00.000Z'); // Monday 10:00 in Santiago: first response (8 business hours) due 18:00 (22:00Z)
    const late = await open();
    to('2036-06-02T22:30:00.000Z'); // 18:30: `late` breached; `fresh` opens after hours, due the next business day
    const fresh = await open();
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue(); // the at-risk notices run

    expect(await search({ slaAtRisk: true })).toEqual([late.number]);
    expect((await search({})).sort()).toEqual([late.number, fresh.number].sort());
  });
});

/**
 * ADR-0157 §2-§3 through the real wiring: `get_attachment` is listed only for an OAuth client with the attachments permission in a product of the agent that turned
 * the kind on, and every failure of the keys is one fixed text. (The content of a file is covered by the unit specs of the use case.)
 */
describe('the get_attachment tool through the app', () => {
  const w = ticketingWorld();
  const ALL_SCOPES = ['mcp:tickets', 'mcp:conversation', 'mcp:attachments'];
  const FILE = '00000000-0000-7000-8000-0000000000f1';

  const agentOf = async (agentId: string, productId: string): Promise<ActorRef> => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId, role: 'AGENT' }], teamIds: await w.teamIdsOf(agentId),
  });
  const rpc = (actor: ActorRef, message: unknown, scopes: readonly string[] = ALL_SCOPES) =>
    inTenant(TEST_TENANT_ID, () => w.app.get<McpToolServer>(MCP_TOOL_SERVER).handle(message, { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes }));
  const listed = async (actor: ActorRef): Promise<string[]> =>
    ((await rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as unknown as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);
  const turnOn = async (client: Partial<McpContentFlags>, product: Partial<McpContentFlags>): Promise<void> => {
    await inTenant(TEST_TENANT_ID, async () => {
      expectOk(await w.app.get(ConfigureMcpClients).execute({ actor: admin, clients: [{ client: 'claude', ...client }] }));
      expectOk(await w.app.get(ConfigureProductMcpContent).execute({ actor: admin, productId: w.productA, content: { ...NO_MCP_CONTENT, ...product } }));
    });
  };

  it('is listed only once the client may receive attachments and the agent\'s product turned the kind on', async () => {
    const ada = await agentOf(w.ada, w.productA);
    expect(await listed(ada)).not.toContain('get_attachment');
    await turnOn({ attachments: true }, { conversation: true });
    expect(await listed(ada)).not.toContain('get_attachment');
    await turnOn({ attachments: true, conversation: true }, { attachments: true, conversation: true });
    expect(await listed(ada)).toContain('get_attachment');
    expect(await listed(await agentOf(w.bob, w.productB))).not.toContain('get_attachment'); // none of Bob's products turned it on
  });

  it('answers one fixed text for a file nobody has, whatever the keys', async () => {
    const opened = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ subject: 'Invoice', body: SECRET_BODY }).expect(201)).body as { id: string; number: string };
    await turnOn({ attachments: true, conversation: true }, { attachments: true, conversation: true });

    const answer = (await rpc(await agentOf(w.ada, w.productA), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_attachment', arguments: { ticket: opened.number, attachmentId: FILE } } })) as unknown as {
      result: { content: { text: string }[]; isError: boolean };
    };

    expect(answer.result.isError).toBe(true);
    expect(answer.result.content[0]?.text).toBe(GET_ATTACHMENT_NOT_FOUND_TEXT);
  });
});
