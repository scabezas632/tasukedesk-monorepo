import { SpanStatusCode, trace } from '@opentelemetry/api';
import { z } from 'zod';
import type { AppLogger, LogFields } from '../../../shared/application/app-logger.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { MCP_READ_ONLY_ANNOTATIONS } from './mcp-tool.js';
import type { McpCallContext, McpTool, McpToolRefusalReason } from './mcp-tool.js';

/** ADR-0103 §1: the protocol versions Claude uses, newest first. The server echoes a supported one and answers its latest to any other. */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

/** JSON-RPC 2.0 error codes (§5.1). */
export const JsonRpcErrorCode = { PARSE_ERROR: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602, INTERNAL_ERROR: -32603 } as const;
type JsonRpcErrorCode = (typeof JsonRpcErrorCode)[keyof typeof JsonRpcErrorCode];

/** Fixed messages: an error never repeats what the request carried. */
const MESSAGE: Record<JsonRpcErrorCode, string> = {
  [JsonRpcErrorCode.PARSE_ERROR]: 'Parse error',
  [JsonRpcErrorCode.INVALID_REQUEST]: 'Invalid Request',
  [JsonRpcErrorCode.METHOD_NOT_FOUND]: 'Method not found',
  [JsonRpcErrorCode.INVALID_PARAMS]: 'Invalid params',
  [JsonRpcErrorCode.INTERNAL_ERROR]: 'Internal error',
};

type JsonRpcId = string | number;

export type JsonRpcResponse =
  | { readonly jsonrpc: '2.0'; readonly id: JsonRpcId; readonly result: Record<string, unknown> }
  | { readonly jsonrpc: '2.0'; readonly id: JsonRpcId | null; readonly error: { readonly code: JsonRpcErrorCode; readonly message: string } };

/** A request or a notification as the wire may carry it; `id` is absent for a notification. MCP forbids a null id. */
const messageSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const idSchema = z.union([z.string(), z.number()]);
const initializeParamsSchema = z.object({ protocolVersion: z.string() });
const callParamsSchema = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).optional() });

/** The fixed text of a tool error for arguments outside the schema: it names none of them, so nothing the assistant sent comes back or reaches a log. */
const INVALID_ARGUMENTS_TEXT = 'The arguments do not match the input schema of this tool.';

export interface McpToolServerDeps {
  readonly clock: Clock;
  readonly logger: AppLogger;
  /** The version of the API, for `serverInfo`. */
  readonly version: string;
}

type Outcome = 'ok' | McpToolRefusalReason | 'error';

class ToolFault extends Error {
  constructor(readonly errorName: string) {
    super('The tool failed');
  }
}

const failure = (id: JsonRpcId | null, code: JsonRpcErrorCode): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message: MESSAGE[code] } });
const success = (id: JsonRpcId, result: Record<string, unknown>): JsonRpcResponse => ({ jsonrpc: '2.0', id, result });
const errorNameOf = (error: unknown): string => (error instanceof ToolFault ? error.errorName : error instanceof Error ? error.name : 'Unknown');

/**
 * The transport-agnostic core of the MCP server (ADR-0103 §1, decision D1: a minimal handler, no MCP SDK): JSON-RPC 2.0 with the methods a stateless
 * server of read-only tools by default needs (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`). No sessions: every request stands alone. It never
 * authenticates: the gate in front of it (Slack's or OAuth's) hands it the agent in `McpCallContext`. Batches are refused (MCP 2025-06-18 removed them).
 * Protocol errors are JSON-RPC errors; a tool that answers nothing (a refusal, arguments outside its schema) answers a tool result with `isError: true`, as
 * the MCP specification asks, so the assistant can read it.
 */
export class McpToolServer {
  private readonly tools: ReadonlyMap<string, McpTool>;
  private readonly listed: readonly { readonly tool: McpTool; readonly entry: Record<string, unknown>; readonly narrowEntry?: Record<string, unknown> }[];

  constructor(
    tools: readonly McpTool[],
    private readonly deps: McpToolServerDeps,
  ) {
    this.tools = new Map(tools.map((tool) => [tool.name, tool]));
    const entryOf = (tool: McpTool, input: z.ZodType): Record<string, unknown> => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: z.toJSONSchema(input, { target: 'draft-2020-12', io: 'input' }),
      outputSchema: z.toJSONSchema(tool.output, { target: 'draft-2020-12', io: 'output' }),
      annotations: { title: tool.title, ...(tool.annotations ?? MCP_READ_ONLY_ANNOTATIONS) },
    });
    this.listed = tools.map((tool) => ({ tool, entry: entryOf(tool, tool.input), ...(tool.narrowInput === undefined ? {} : { narrowEntry: entryOf(tool, tool.narrowInput) }) }));
  }

  /**
   * The OAuth scopes a message needs ANY of (ADR-0104 §5): those of the tool a `tools/call` names, when it declares some (by the call's arguments for a tool with `scopesFor`, §6); none for anything else (a message
   * that does not parse included: the server answers it as usual). The OAuth gate reads it to refuse with `403 insufficient_scope` before the call runs.
   */
  scopesRequiredBy(text: string): readonly string[] {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return [];
    }
    const parsed = messageSchema.safeParse(message);
    if (!parsed.success || parsed.data.method !== 'tools/call') return [];
    const params = callParamsSchema.safeParse(parsed.data.params);
    if (!params.success) return [];
    const tool = this.tools.get(params.data.name);
    if (tool === undefined) return [];
    return tool.scopesFor === undefined ? (tool.scopes ?? []) : tool.scopesFor(params.data.arguments ?? {});
  }

  /** A message as text, as a transport receives it: text that is not JSON is a parse error. */
  async handleText(text: string, ctx: McpCallContext): Promise<JsonRpcResponse | undefined> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return failure(null, JsonRpcErrorCode.PARSE_ERROR);
    }
    return this.handle(parsed, ctx);
  }

  /** One parsed JSON-RPC message. `undefined` for a notification, which is never answered. */
  async handle(message: unknown, ctx: McpCallContext): Promise<JsonRpcResponse | undefined> {
    const parsed = messageSchema.safeParse(message);
    if (!parsed.success) return failure(this.idOf(message), JsonRpcErrorCode.INVALID_REQUEST);
    const { id, method, params } = parsed.data;
    if (id === undefined) return undefined; // a notification (`notifications/initialized` among them): nothing to answer, nothing to do in a stateless server
    switch (method) {
      case 'initialize':
        return this.initialize(id, params);
      case 'ping':
        return success(id, {});
      case 'tools/list':
        return success(id, { tools: await this.listedFor(ctx) });
      case 'tools/call':
        return this.call(id, params, ctx);
      default:
        return failure(id, JsonRpcErrorCode.METHOD_NOT_FOUND);
    }
  }

  /**
   * The tools this caller sees (ADR-0104 §5): every tool without `listedFor`, and each that says so for the caller. One that cannot say is left out (fail
   * closed) and logged by its class only. Listing is never authorization: a call of a tool not listed is checked again by its use case.
   */
  private async listedFor(ctx: McpCallContext): Promise<Record<string, unknown>[]> {
    const shown = await Promise.all(
      this.listed.map(async ({ tool, entry, narrowEntry }) => {
        try {
          if (tool.listedFor !== undefined && !(await tool.listedFor(ctx))) return undefined;
        } catch (error) {
          this.listingFailed(tool, 'tool', ctx, error);
          return undefined;
        }
        return narrowEntry === undefined ? entry : this.inputListed(tool, ctx, entry, narrowEntry);
      }),
    );
    return shown.filter((entry): entry is Record<string, unknown> => entry !== undefined);
  }

  /** The wider entry for a caller the tool says so for; the narrower one otherwise, also when it cannot say (fail closed, logged by its class only). */
  private async inputListed(tool: McpTool, ctx: McpCallContext, wide: Record<string, unknown>, narrow: Record<string, unknown>): Promise<Record<string, unknown>> {
    try {
      return tool.wideInputListedFor !== undefined && (await tool.wideInputListedFor(ctx)) ? wide : narrow;
    } catch (error) {
      this.listingFailed(tool, 'input', ctx, error);
      return narrow;
    }
  }

  /**
   * A listing that could not say whether to show a tool (`tool`, left out) or its wider input (`input`, the narrower one shown): a warning, since the listing
   * still answers, naming the tool and which part failed, by the error's class only (never its message, which may carry what a store held).
   */
  private listingFailed(tool: McpTool, part: 'tool' | 'input', ctx: McpCallContext, error: unknown): void {
    this.deps.logger.warn('mcp_tool_listing_failed', { tool: tool.name, part, client: ctx.client, errorName: errorNameOf(error) });
  }

  /** The id of a message that is not a valid request, when it has a valid one; `null` otherwise (a batch included). */
  private idOf(message: unknown): JsonRpcId | null {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return null;
    const id = idSchema.safeParse((message as { id?: unknown }).id);
    return id.success ? id.data : null;
  }

  private initialize(id: JsonRpcId, params: Record<string, unknown> | undefined): JsonRpcResponse {
    const parsed = initializeParamsSchema.safeParse(params);
    if (!parsed.success) return failure(id, JsonRpcErrorCode.INVALID_PARAMS);
    const asked = parsed.data.protocolVersion;
    const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST_PROTOCOL_VERSION;
    return success(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'tasuke-desk', title: 'Tasuke Desk', version: this.deps.version } });
  }

  private async call(id: JsonRpcId, params: Record<string, unknown> | undefined, ctx: McpCallContext): Promise<JsonRpcResponse> {
    const parsed = callParamsSchema.safeParse(params);
    if (!parsed.success) return failure(id, JsonRpcErrorCode.INVALID_PARAMS);
    const tool = this.tools.get(parsed.data.name);
    if (tool === undefined) return failure(id, JsonRpcErrorCode.INVALID_PARAMS);
    return trace.getTracer('tasuke-api').startActiveSpan('mcp.tools/call', async (span) => {
      const started = this.deps.clock.now().getTime();
      const done = (outcome: Outcome, extra: LogFields = {}): void => {
        const fields = { tool: tool.name, outcome, durationMs: this.deps.clock.now().getTime() - started, ...this.who(ctx), ...extra };
        span.setAttributes({ 'mcp.tool': tool.name, 'mcp.outcome': outcome, 'mcp.client': ctx.client, 'actor.type': ctx.actor.type });
        if (outcome === 'error') {
          span.setStatus({ code: SpanStatusCode.ERROR });
          this.deps.logger.error('mcp_tool_failed', fields);
        } else this.deps.logger.info('mcp_tool_called', fields);
      };
      try {
        const args = tool.input.safeParse(parsed.data.arguments ?? {});
        if (!args.success) {
          done('invalid_arguments');
          return success(id, { content: [{ type: 'text', text: INVALID_ARGUMENTS_TEXT }], isError: true });
        }
        const outcome = await tool.call(args.data, ctx);
        if (outcome.kind === 'refused') {
          done(outcome.reason);
          return success(id, { content: [{ type: 'text', text: outcome.text }], isError: true });
        }
        const data = tool.output.safeParse(outcome.data);
        if (!data.success) throw new ToolFault('OutputContractError'); // a bug: the tool answered outside its own allowlist
        done('ok');
        const images = (outcome.images ?? []).map((image) => ({ type: 'image', data: image.data, mimeType: image.mimeType }));
        return success(id, { content: [{ type: 'text', text: JSON.stringify(data.data) }, ...images], structuredContent: data.data, isError: false });
      } catch (error) {
        done('error', { errorName: errorNameOf(error) });
        return failure(id, JsonRpcErrorCode.INTERNAL_ERROR);
      } finally {
        span.end();
      }
    });
  }

  /** Who asked, as ids only (ADR-0077 §10, ADR-0103 §10). */
  private who(ctx: McpCallContext): LogFields {
    const { actor } = ctx;
    const id = actor.type === 'AGENT' ? actor.agentId : actor.type === 'CONTACT' ? actor.contactId : actor.type === 'SERVICE' ? actor.apiKeyId : 'system';
    return { client: ctx.client, actorType: actor.type, actorId: id, tenantId: actor.tenantId };
  }
}
