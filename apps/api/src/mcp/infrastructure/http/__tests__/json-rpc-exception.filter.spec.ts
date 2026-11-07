import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { JsonRpcExceptionFilter } from '../json-rpc-exception.filter.js';
import { JsonRpcHttpException } from '../json-rpc-http.exception.js';

class FakeResponse {
  statusCode = 0;
  headers: Record<string, string> = {};
  body: unknown;
  headersSent = false;
  status(code: number): this {
    this.statusCode = code;
    return this;
  }
  setHeader(name: string, value: string): void {
    this.headers[name.toLowerCase()] = value;
  }
  json(body: unknown): void {
    this.body = body;
  }
}

const hostOf = (response: FakeResponse): ArgumentsHost => ({ switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({}) }) }) as unknown as ArgumentsHost;

/** ADR-0103 §4, the bounded exception to ADR-0014: the MCP gate answers JSON-RPC errors, never Problem Details, and only for its own refusals. */
describe('JsonRpcExceptionFilter', () => {
  it('writes the JSON-RPC error with its HTTP status and headers, never as problem+json', () => {
    const response = new FakeResponse();

    new JsonRpcExceptionFilter().catch(new JsonRpcHttpException(429, 7, { code: -32029, message: 'Too many requests' }, { 'Retry-After': '12' }), hostOf(response));

    expect(response.statusCode).toBe(429);
    expect(response.body).toEqual({ jsonrpc: '2.0', id: 7, error: { code: -32029, message: 'Too many requests' } });
    expect(response.headers).toEqual({ 'retry-after': '12', 'cache-control': 'no-store', 'content-type': 'application/json' });
  });

  it('closes a response that is already on the wire instead of writing twice', () => {
    const response = Object.assign(new FakeResponse(), { headersSent: true, ended: false, end(): void {
      this.ended = true;
    } });

    new JsonRpcExceptionFilter().catch(new JsonRpcHttpException(500, null, { code: -32603, message: 'Internal error' }), hostOf(response));

    expect(response.ended).toBe(true);
    expect(response.body).toBeUndefined();
  });
});
