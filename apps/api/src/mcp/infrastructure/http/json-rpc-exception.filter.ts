import { Catch } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { JsonRpcHttpException } from './json-rpc-http.exception.js';

/** The part of the HTTP response the filter writes. */
interface JsonResponse {
  readonly headersSent: boolean;
  status(code: number): JsonResponse;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
  end?(): void;
}

/**
 * ADR-0103 §4, an explicit and bounded exception to the global `ProblemDetailsFilter` (ADR-0014): on the MCP gate's controller only (`@UseFilters`), a gate
 * refusal is a JSON-RPC 2.0 error, because MCP clients do not read Problem Details. It catches `JsonRpcHttpException` and nothing else, so every other
 * exception, the 404 of a closed gate included, still reaches the global filter and answers exactly as any route does.
 */
@Catch(JsonRpcHttpException)
export class JsonRpcExceptionFilter implements ExceptionFilter<JsonRpcHttpException> {
  catch(exception: JsonRpcHttpException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<JsonResponse>();
    if (response.headersSent) {
      response.end?.();
      return;
    }
    for (const [name, value] of Object.entries(exception.headers)) response.setHeader(name, value);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'application/json');
    response.status(exception.status).json({ jsonrpc: '2.0', id: exception.id, error: exception.error });
  }
}
