import { Controller, Delete, Get, HttpCode, Inject, NotFoundException, Post, Req, Res, UseFilters } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { MCP_OAUTH_GATE, MCP_TOOL_SERVER } from '../../mcp.tokens.js';
import type { McpOAuthGate, McpOAuthRefusal, McpOAuthRequest } from '../oauth/mcp-oauth-gate.js';
import type { McpToolServer } from '../protocol/mcp-server.js';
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

type HostRequest = RequestWithMcpRawBody & { readonly host?: string };

const header = (request: HostRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

/** The host a request names: Express's `host` (which honors `X-Forwarded-Host` only from the trusted proxies), else the header. It only picks a slug (ADR-0103 §9). */
const hostOf = (request: HostRequest): string | undefined => request.host ?? header(request, 'host');

const requestOf = (request: HostRequest): McpOAuthRequest => {
  const raw = request.mcpRawBody;
  return { host: hostOf(request), authorization: header(request, 'authorization'), rawBody: raw?.bytes, tooLarge: raw?.tooLarge ?? false };
};

const thrown = (refusal: McpOAuthRefusal): JsonRpcHttpException => new JsonRpcHttpException(refusal.status, refusal.id, refusal.error, refusal.headers);

/** The JSON-RPC error of a fault of the gate itself (a store that could not be read): fixed, naming nothing. */
const INTERNAL = new JsonRpcHttpException(500, null, { code: -32603, message: 'Internal error' });

/**
 * ADR-0103 §1, §4: the OAuth gate of the MCP, `POST /v1/mcp`, for Claude and the clients to come. Streamable HTTP without state: each request has its JSON answer,
 * no session, no stream (GET and DELETE answer 405 once authenticated). The controller only translates: `McpOAuthGate` identifies the agent from the MCP access
 * token and the common tool layer answers (`McpToolServer`, golden rule 3). Public as far as Nest is concerned (no guard: the gate is the authentication, and
 * answers the RFC 6750 challenge itself); it reads its body raw (`useMcpRawBodies`, 64 KiB). Its refusals are JSON-RPC errors (`JsonRpcExceptionFilter`, the
 * bounded exception of ADR-0103 §4); a host that can be no organization's throws the plain 404 of an unknown route. Not in the OpenAPI document.
 */
@ApiExcludeController()
@Controller({ path: 'mcp', version: '1' })
@UseFilters(JsonRpcExceptionFilter)
export class OAuthMcpController {
  constructor(
    @Inject(MCP_OAUTH_GATE) private readonly gate: McpOAuthGate,
    @Inject(MCP_TOOL_SERVER) private readonly server: McpToolServer,
  ) {}

  private readonly logger: AppLogger = new NestAppLogger('McpOAuth');

  @Post()
  @HttpCode(200)
  async post(@Req() request: HostRequest, @Res() response: JsonReply): Promise<void> {
    const decision = await this.guarded(() => this.gate.admit(requestOf(request)));
    if (decision.kind === 'unknown-host') throw new NotFoundException();
    if (decision.kind === 'refused') throw thrown(decision);
    const answer = await this.guarded(() => this.server.handleText(decision.text, decision.ctx));
    response.setHeader('Cache-Control', 'no-store');
    if (answer === undefined) {
      response.status(202).end(); // a notification: nothing to answer in a stateless server
      return;
    }
    response.status(200).json(answer);
  }

  /** Streamable HTTP: a server that offers no stream answers 405 to GET; one without sessions, 405 to DELETE. Unauthenticated, the uniform 401 first. */
  @Get()
  async get(@Req() request: HostRequest): Promise<never> {
    return this.notAllowed(request);
  }

  @Delete()
  async delete(@Req() request: HostRequest): Promise<never> {
    return this.notAllowed(request);
  }

  private async notAllowed(request: HostRequest): Promise<never> {
    const authenticated = await this.guarded(() => this.gate.authenticate(requestOf(request)));
    if (authenticated.kind === 'unknown-host') throw new NotFoundException();
    if (authenticated.kind === 'refused') throw thrown(authenticated);
    throw new JsonRpcHttpException(405, null, { code: -32600, message: 'Method not allowed' }, { Allow: 'POST' });
  }

  /** A fault of the gate or the tool layer answers a fixed JSON-RPC error, logged by its class only. */
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.logger.error('mcp_oauth_failed', { errorName: error instanceof Error ? error.name : 'Unknown' });
      throw INTERNAL;
    }
  }
}
