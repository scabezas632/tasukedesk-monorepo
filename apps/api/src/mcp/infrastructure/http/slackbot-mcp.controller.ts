import { Controller, Delete, Get, Inject, NotFoundException, Post, Req, Res, UseFilters } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { MCP_TOOL_SERVER, SLACKBOT_GATE } from '../../mcp.tokens.js';
import type { McpToolServer } from '../protocol/mcp-server.js';
import type { SlackbotGate } from '../slack/slackbot-gate.js';
import { JsonRpcExceptionFilter } from './json-rpc-exception.filter.js';
import { JsonRpcHttpException } from './json-rpc-http.exception.js';
import type { RequestWithMcpRawBody } from './mcp-raw-body.js';

/** The part of the response the controller writes on success. */
interface JsonReply {
  status(code: number): JsonReply;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
  end(): void;
}

const header = (request: RequestWithMcpRawBody, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

/** The JSON-RPC error of a fault of the gate itself (a store that could not be read): fixed, naming nothing. */
const INTERNAL = new JsonRpcHttpException(500, null, { code: -32603, message: 'Internal error' });

/**
 * ADR-0103 §1, ADR-0077 §4: Slackbot's MCP gate, `POST /v1/mcp/slack`, Streamable HTTP without state: each request has its JSON answer, no session, no
 * stream (GET and DELETE answer 405). The controller only translates: `SlackbotGate` identifies the agent (ADR-0077 §5) and the common tool layer answers
 * (`McpToolServer`, golden rule 3). Public (no guard: the signature is the authentication), it reads its body raw (`useMcpRawBodies`, 64 KiB). While closed it
 * throws the plain 404 of the global filter, so it answers like a route that does not exist; its own refusals are JSON-RPC errors
 * (`JsonRpcExceptionFilter`, the bounded exception of ADR-0103 §4). Not in the OpenAPI document: it is no REST resource and no SDK calls it.
 */
@ApiExcludeController()
@Controller({ path: 'mcp/slack', version: '1' })
@UseFilters(JsonRpcExceptionFilter)
export class SlackbotMcpController {
  constructor(
    @Inject(SLACKBOT_GATE) private readonly gate: SlackbotGate,
    @Inject(MCP_TOOL_SERVER) private readonly server: McpToolServer,
  ) {}

  private readonly logger: AppLogger = new NestAppLogger('McpSlack');

  @Post()
  async post(@Req() request: RequestWithMcpRawBody, @Res() response: JsonReply): Promise<void> {
    const raw = request.mcpRawBody;
    const decision = await this.guarded(() =>
      this.gate.admit({ rawBody: raw?.bytes, tooLarge: raw?.tooLarge ?? false, timestamp: header(request, 'x-slack-request-timestamp'), signature: header(request, 'x-slack-signature') }),
    );
    switch (decision.kind) {
      case 'closed':
        throw new NotFoundException();
      case 'refused':
        throw new JsonRpcHttpException(decision.status, decision.id, decision.error, decision.retryAfterSeconds === undefined ? {} : { 'Retry-After': String(decision.retryAfterSeconds) });
      case 'notification':
        response.status(202).end();
        return;
      case 'admitted': {
        const answer = await this.guarded(() => this.server.handle(decision.message, decision.ctx));
        if (answer === undefined) {
          response.status(202).end();
          return;
        }
        response.setHeader('Cache-Control', 'no-store');
        response.status(200).json(answer);
        return;
      }
    }
  }

  /** Streamable HTTP: a server that offers no stream answers 405 to GET; one without sessions, 405 to DELETE. Closed, it is a 404 like any other request. */
  @Get()
  async get(): Promise<never> {
    return this.notAllowed();
  }

  @Delete()
  async delete(): Promise<never> {
    return this.notAllowed();
  }

  private async notAllowed(): Promise<never> {
    if (!(await this.guarded(() => this.gate.open()))) throw new NotFoundException();
    throw new JsonRpcHttpException(405, null, { code: -32600, message: 'Method not allowed' }, { Allow: 'POST' });
  }

  /** A fault of the gate or the tool layer answers a fixed JSON-RPC error, logged by its class only. */
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.logger.error('mcp_slack_failed', { client: 'slackbot', errorName: error instanceof Error ? error.name : 'Unknown' });
      throw INTERNAL;
    }
  }
}
