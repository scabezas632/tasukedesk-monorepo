/** A JSON-RPC 2.0 error as the MCP gates answer it: a code and a fixed message, never what the request carried. */
export interface JsonRpcErrorObject {
  readonly code: number;
  readonly message: string;
}

/**
 * A refusal of an MCP gate (ADR-0103 §4): the HTTP status, the JSON-RPC error with the id of the request when it was read (`null` otherwise) and the headers
 * to send (`Retry-After`). Only `JsonRpcExceptionFilter`, scoped to the gate's controller, writes it; any other exception keeps Problem Details (ADR-0014).
 */
export class JsonRpcHttpException extends Error {
  constructor(
    readonly status: number,
    readonly id: string | number | null,
    readonly error: JsonRpcErrorObject,
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super('MCP gate refusal');
    this.name = 'JsonRpcHttpException';
  }
}
