import { attachmentSchema, ticketOpenedSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { ConfigureMcpClients } from '../src/installation/application/mcp-clients.js';
import type { McpToolServer } from '../src/mcp/infrastructure/protocol/mcp-server.js';
import { MCP_TOOL_SERVER } from '../src/mcp/mcp.tokens.js';
import { ConfigureProductMcpContent } from '../src/products/application/product-mcp-content.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { NO_MCP_CONTENT } from '../src/shared/kernel/mcp-content.js';
import { expectOk } from './support/result.js';
import { inTenant, TEST_TENANT_ID } from './support/tenant.js';
import { admin, SECRET_EMAIL, ticketingWorld } from './support/ticketing-world.js';

const SCOPES = ['mcp:tickets', 'mcp:conversation', 'mcp:attachments'];

/**
 * ADR-0157 §5 through the real wiring: the single-use link `get_attachment` issues is downloaded on the public route with no credential but the token, whose tenant
 * is read from the token itself; the text arrives with the customer's e-mail replaced, and the second use is the same 404 as an unknown link.
 */
describe('the attachment download link through the app', () => {
  const w = ticketingWorld();

  const agentOf = async (agentId: string, productId: string): Promise<ActorRef> => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId, role: 'AGENT' }], teamIds: await w.teamIdsOf(agentId),
  });
  const rpc = (actor: ActorRef, message: unknown) =>
    inTenant(TEST_TENANT_ID, () => w.app.get<McpToolServer>(MCP_TOOL_SERVER).handle(message, { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: SCOPES }));

  it('serves a text file once, with the e-mail replaced in the body and in the name, then answers 404', async () => {
    await inTenant(TEST_TENANT_ID, async () => {
      expectOk(await w.app.get(ConfigureMcpClients).execute({ actor: admin, clients: [{ client: 'claude', attachments: true, conversation: true }] }));
      expectOk(await w.app.get(ConfigureProductMcpContent).execute({ actor: admin, productId: w.productA, content: { ...NO_MCP_CONTENT, attachments: true, conversation: true } }));
    });
    const customer = await w.customer({ email: SECRET_EMAIL });
    const uploaded = attachmentSchema.parse(
      (await w.as(w.http.post('/v1/me/attachments'), customer).attach('file', Buffer.from(`crash reported by ${SECRET_EMAIL}\n`), { filename: `${SECRET_EMAIL}.log`, contentType: 'application/octet-stream' }).expect(201)).body,
    );
    const opened = ticketOpenedSchema.parse((await w.as(w.http.post('/v1/tickets'), customer).send({ subject: 'Crash', body: 'It crashes', attachmentIds: [uploaded.id] }).expect(201)).body);
    const number = ((await w.as(w.http.get(`/v1/tickets/${opened.id}`), w.agent(w.ada)).expect(200)).body as { number: string }).number;

    const answer = (await rpc(await agentOf(w.ada, w.productA), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_attachment', arguments: { ticket: number, attachmentId: uploaded.id } } })) as unknown as {
      result: { isError: boolean; structuredContent: { download: { url: string }; text: { content: string } } };
    };
    expect(answer.result.isError).toBe(false);
    expect(answer.result.structuredContent.text.content).not.toContain(SECRET_EMAIL);
    const path = new URL(answer.result.structuredContent.download.url).pathname;

    const first = await w.http.get(path).buffer(true).parse((res, done) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    const body = (first.body as Buffer).toString('utf8');
    expect(first.headers['content-type']).toBe('application/octet-stream');
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.headers['content-disposition']).toMatch(/^attachment; filename="/);
    expect(first.headers['content-disposition']).not.toContain(SECRET_EMAIL);
    expect(body).not.toContain(SECRET_EMAIL);
    expect(body).toContain('crash reported by ');

    await w.http.get(path).expect(404);
  });
});
