import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { LATEST_PROTOCOL_VERSION, McpToolServer, SUPPORTED_PROTOCOL_VERSIONS } from '../mcp-server.js';
import type { McpCallContext, McpTool } from '../mcp-tool.js';

const AGENT = '00000000-0000-7000-8000-0000000000a1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'slackbot' };
const CANARY = 'CANARY-ARGUMENT jane@acme.example.com';

/** A tool of the test: it echoes a count, refuses `missing`, and fails on `boom` with a message that must never leave. */
const echo: McpTool = {
  name: 'echo_count',
  title: 'Echo a count',
  description: 'Answers how many letters the word has.',
  input: z.strictObject({ word: z.string().min(1).max(40) }),
  output: z.object({ letters: z.number() }),
  async call(args, call) {
    const { word } = args as { word: string };
    if (call.actor.type !== 'AGENT') throw new Error('agents only');
    if (word === 'missing') return { kind: 'refused', reason: 'not_found', text: 'Nothing with that name is visible to you.' };
    if (word === 'boom') throw new Error(`database said ${CANARY}`);
    return Promise.resolve({ kind: 'ok', data: { letters: word.length, secret: CANARY } });
  },
};

const request = (method: string, params?: unknown, id: string | number = 1) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });

/** ADR-0103 §1, ADR-0077 §4: a stateless MCP server over JSON-RPC 2.0, with no transport and no authentication of its own: the caller hands it the agent. */
describe('McpToolServer', () => {
  let clock: FakeClock;
  let logger: FakeAppLogger;
  let server: McpToolServer;

  beforeEach(() => {
    clock = new FakeClock();
    logger = new FakeAppLogger();
    server = new McpToolServer([echo], { clock, logger, version: '1.2.3' });
  });

  describe('initialize', () => {
    it.each(SUPPORTED_PROTOCOL_VERSIONS)('answers the version %s the client asked for, which it supports', async (version) => {
      const answer = await server.handle(request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'client', version: '1' } }), ctx);

      expect(answer).toEqual({
        jsonrpc: '2.0',
        id: 1,
        result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'tasuke-desk', title: 'Tasuke Desk', version: '1.2.3' } },
      });
    });

    it.each(['2024-11-05', '2026-07-28', 'not-a-version'])('answers its latest version to a client that asked for %s', async (version) => {
      const answer = await server.handle(request('initialize', { protocolVersion: version, capabilities: {} }), ctx);

      expect(answer).toMatchObject({ result: { protocolVersion: LATEST_PROTOCOL_VERSION } });
      expect(LATEST_PROTOCOL_VERSION).toBe('2025-11-25');
    });

    it('refuses an initialize without a protocol version as invalid params', async () => {
      expect(await server.handle(request('initialize', {}), ctx)).toMatchObject({ jsonrpc: '2.0', id: 1, error: { code: -32602 } });
    });
  });

  it('answers no notification, the initialized one or any other', async () => {
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx)).toBeUndefined();
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }, ctx)).toBeUndefined();
    expect(await server.handle({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'echo_count', arguments: { word: 'abc' } } }, ctx)).toBeUndefined();
  });

  it('answers a ping with an empty result', async () => {
    expect(await server.handle(request('ping', undefined, 'p-1'), ctx)).toEqual({ jsonrpc: '2.0', id: 'p-1', result: {} });
  });

  it('lists its tools, each read-only with a title and its JSON Schemas, without needing an initialize first (stateless)', async () => {
    const answer = await server.handle(request('tools/list'), ctx);

    expect(answer).toMatchObject({ jsonrpc: '2.0', id: 1 });
    const { tools } = (answer as unknown as { result: { tools: Record<string, unknown>[] } }).result;
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({
      name: 'echo_count',
      title: 'Echo a count',
      description: 'Answers how many letters the word has.',
      inputSchema: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'], additionalProperties: false },
      outputSchema: { type: 'object', properties: { letters: { type: 'number' } } },
      annotations: { title: 'Echo a count', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    });
  });

  describe('tools/call', () => {
    it('answers what the tool answered, through its output allowlist, as text and as structured content', async () => {
      const answer = await server.handle(request('tools/call', { name: 'echo_count', arguments: { word: 'abcd' } }), ctx);

      expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{"letters":4}' }], structuredContent: { letters: 4 }, isError: false } });
    });

    it('answers a refusal of the tool as a tool error, in its fixed text', async () => {
      const answer = await server.handle(request('tools/call', { name: 'echo_count', arguments: { word: 'missing' } }), ctx);

      expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Nothing with that name is visible to you.' }], isError: true } });
    });

    it('answers arguments outside the schema as a tool error that repeats none of them, and never runs the tool', async () => {
      const answer = await server.handle(request('tools/call', { name: 'echo_count', arguments: { word: 'boom', extra: CANARY } }), ctx);

      expect(answer).toMatchObject({ result: { isError: true } });
      expect(JSON.stringify(answer)).not.toContain('CANARY');
      expect(logger.errors).toEqual([]);
    });

    it('answers an unknown tool as invalid params', async () => {
      expect(await server.handle(request('tools/call', { name: 'delete_everything', arguments: {} }), ctx)).toMatchObject({ error: { code: -32602 } });
    });

    it.each([
      ['no params', undefined],
      ['no tool name', { arguments: {} }],
      ['arguments that are not an object', { name: 'echo_count', arguments: 'abc' }],
    ])('answers %s as invalid params', async (_, params) => {
      expect(await server.handle(request('tools/call', params), ctx)).toMatchObject({ error: { code: -32602 } });
    });

    it('answers a fault of the tool as an internal error that says nothing of it', async () => {
      const answer = await server.handle(request('tools/call', { name: 'echo_count', arguments: { word: 'boom' } }), ctx);

      expect(answer).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Internal error' } });
      expect(JSON.stringify([answer, logger.errors])).not.toContain('CANARY');
      expect(logger.errors).toEqual([{ event: 'mcp_tool_failed', fields: { tool: 'echo_count', outcome: 'error', durationMs: 0, client: 'slackbot', actorType: 'AGENT', actorId: AGENT, tenantId: TEST_TENANT_ID, errorName: 'Error' } }]);
    });

    it('logs the tool, its outcome, its duration and who asked; never the arguments nor the answer (ADR-0077 §10, ADR-0103 §10)', async () => {
      const slow: McpTool = { ...echo, call: async (args, call) => (clock.advance({ milliseconds: 25 }), echo.call(args, call)) };
      server = new McpToolServer([slow], { clock, logger, version: '1.2.3' });

      await server.handle(request('tools/call', { name: 'echo_count', arguments: { word: 'abcd' } }), ctx);
      await server.handle(request('tools/call', { name: 'echo_count', arguments: { word: 'missing' } }), ctx);
      await server.handle(request('tools/call', { name: 'echo_count', arguments: { word: CANARY.repeat(3) } }), ctx);

      const who = { client: 'slackbot', actorType: 'AGENT', actorId: AGENT, tenantId: TEST_TENANT_ID };
      expect(logger.lines()).toEqual([
        { event: 'mcp_tool_called', fields: { tool: 'echo_count', outcome: 'ok', durationMs: 25, ...who } },
        { event: 'mcp_tool_called', fields: { tool: 'echo_count', outcome: 'not_found', durationMs: 25, ...who } },
        { event: 'mcp_tool_called', fields: { tool: 'echo_count', outcome: 'invalid_arguments', durationMs: 0, ...who } },
      ]);
      expect(JSON.stringify(logger.lines())).not.toMatch(/CANARY|abcd|letters/u);
    });
  });

  describe('JSON-RPC envelope', () => {
    it('answers an unknown method as method not found', async () => {
      expect(await server.handle(request('resources/list'), ctx)).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } });
    });

    it('refuses a batch (an array) as an invalid request', async () => {
      expect(await server.handle([request('ping'), request('tools/list', undefined, 2)], ctx)).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    });

    it.each([
      ['a value that is not an object', 'ping', null],
      ['another version of JSON-RPC', { jsonrpc: '1.0', id: 7, method: 'ping' }, 7],
      ['a request without a method', { jsonrpc: '2.0', id: 7 }, 7],
      ['an id that is neither a string nor a number', { jsonrpc: '2.0', id: { a: 1 }, method: 'ping' }, null],
      ['a null id', { jsonrpc: '2.0', id: null, method: 'ping' }, null],
      ['params that are not an object', { jsonrpc: '2.0', id: 7, method: 'ping', params: 'x' }, 7],
    ])('refuses %s as an invalid request', async (_, message, id) => {
      expect(await server.handle(message, ctx)).toEqual({ jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } });
    });

    it('answers text that is not JSON as a parse error', async () => {
      expect(await server.handleText('{"jsonrpc": "2.0", "method": ', ctx)).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      expect(await server.handleText(JSON.stringify(request('ping')), ctx)).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    });
  });
});
