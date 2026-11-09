import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpOAuthGate } from '../../oauth/mcp-oauth-gate.js';
import type { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { JsonRpcHttpException } from '../json-rpc-http.exception.js';
import type { RequestWithMcpRawBody } from '../mcp-raw-body.js';
import { OAuthMcpController } from '../oauth-mcp.controller.js';

const TOKEN = 'eyJhbGciOiJFZERTQSJ9.c2VjcmV0LXBheWxvYWQ.c2lnbmF0dXJl';
const request = { headers: { host: 'acme.desk.example.com', authorization: `Bearer ${TOKEN}` }, mcpRawBody: { bytes: Buffer.from('{}'), tooLarge: false } } as unknown as RequestWithMcpRawBody;
const reply = { status: () => reply, setHeader: () => undefined, json: () => undefined, end: () => undefined };
/** A fault that carries what it was handed, as a driver error could: the token must never reach the log or the answer. */
const fault = (): Error => new TypeError(`store unavailable while reading ${TOKEN}`);
const admitted = { kind: 'admitted', text: '{}', ctx: {} as McpCallContext } as const;

const controllerWith = (gate: Partial<McpOAuthGate>, server: Partial<McpToolServer> = {}): OAuthMcpController =>
  new OAuthMcpController(gate as McpOAuthGate, server as McpToolServer);

const thrownBy = async (work: () => Promise<unknown>): Promise<unknown> => {
  try {
    await work();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
};

/** ADR-0103 §4, §8: a fault of the gate or of the tool layer behind `POST /v1/mcp` is ONE fixed JSON-RPC error, and its log names the class only. */
describe('OAuthMcpController on a fault', () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => void lines.push(String(message)));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers a fault of the gate, of the tool layer and of the authentication of GET with the same shared 500, built once and naming nothing', async () => {
    const ofGate = await thrownBy(() => controllerWith({ admit: () => Promise.reject(fault()) }).post(request, reply));
    const ofTools = await thrownBy(() => controllerWith({ admit: () => Promise.resolve(admitted) }, { handleText: () => Promise.reject(fault()) }).post(request, reply));
    const ofGet = await thrownBy(() => controllerWith({ authenticate: () => Promise.reject(fault()) }).get(request));
    expect(ofGate).toBeInstanceOf(JsonRpcHttpException);
    expect(ofTools).toBe(ofGate);
    expect(ofGet).toBe(ofGate);
    const internal = ofGate as JsonRpcHttpException;
    expect([internal.status, internal.id, internal.error, internal.headers]).toEqual([500, null, { code: -32603, message: 'Internal error' }, {}]);
    expect(JSON.stringify(internal.error)).not.toContain('store');
  });

  it('logs the fault by its class only, never its message or the token', async () => {
    await thrownBy(() => controllerWith({ admit: () => Promise.reject(fault()) }).post(request, reply));
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a thrown value that is no Error is the case under test
    await thrownBy(() => controllerWith({ admit: () => Promise.reject('a bare string') }).post(request, reply));
    expect(lines).toEqual(['mcp_oauth_failed errorName=TypeError', 'mcp_oauth_failed errorName=Unknown']);
  });
});
