import { describe, expect, it } from 'vitest';
import { problemRowFor } from '../../../../shared/infrastructure/http/domain-error-problems.js';
import { McpGrantTokenRejectedError } from '../../../domain/mcp-grant.errors.js';
import { McpTokenRefusedError, McpTokenServerError } from '../../../domain/mcp-token.errors.js';

/**
 * The token endpoint answers RFC 6749 errors through its own filter; the Problem table still says what each MCP token error is, should one ever reach
 * `ProblemDetailsFilter`: a refusal of the client's request is a 400 (RFC 6749 §5.2 `invalid_grant`, no 401 challenge), a fault of the server a 500.
 */
describe('the Problem rows of the MCP token errors', () => {
  it.each([
    ['a refused refresh token', 400, new McpGrantTokenRejectedError('REUSED')],
    ['a refused token request', 400, new McpTokenRefusedError('invalid_grant', 'CODE_UNKNOWN')],
    ['a fault of the server', 500, new McpTokenServerError('SIGNING_UNAVAILABLE')],
  ])('maps %s to %i', (_label, status, error) => {
    expect(problemRowFor(error)?.status).toBe(status);
  });
});
