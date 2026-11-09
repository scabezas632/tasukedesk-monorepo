import { DomainError } from '../../shared/kernel/domain-error.js';

/** What a refresh token is for a grant (`McpGrant.verdictFor`). */
export type McpGrantTokenVerdict = 'REFRESHABLE' | 'ROTATED_RECENTLY' | 'REUSED' | 'REVOKED' | 'EXPIRED' | 'UNKNOWN';

/** A grant was asked to rotate, or to confirm a replay, with a token that does not fit; `verdict` says what it turned out to be. Nothing changed. */
export class McpGrantTokenRejectedError extends DomainError {
  readonly code = 'MCP_GRANT_TOKEN_REJECTED';
  constructor(readonly verdict: McpGrantTokenVerdict | 'SUCCESSOR_MISMATCH') {
    super('The refresh token cannot be used');
  }
}

/** A grant built from invalid data: a bug of the caller, never the client's input. */
export class InvalidMcpGrantDataError extends DomainError {
  readonly code = 'INVALID_MCP_GRANT_DATA';
  constructor(readonly field: 'agentId' | 'clientId' | 'provider' | 'subject' | 'tokenHash' | 'scopes') {
    super(`Invalid MCP grant data: ${field}`);
  }
}

/** ADR-0103 §7: the agent's grant does not exist for them: unknown, another agent's or already revoked, all the same answer (a policy denial looks like "not found"). */
export class McpGrantNotFoundError extends DomainError {
  readonly code = 'MCP_GRANT_NOT_FOUND';
  constructor() {
    super('MCP grant not found');
  }
}
