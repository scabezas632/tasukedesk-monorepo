import { DomainError } from '../../shared/kernel/domain-error.js';

/** ADR-0153 §6: the reply permission is offered to OAuth clients only; Slackbot's MCP never lists or runs `reply_to_ticket`, so its entry cannot carry `reply: true`. */
export class McpReplyNotOfferedError extends DomainError {
  readonly code: string = 'MCP_REPLY_NOT_OFFERED';
  constructor(
    readonly client: string,
    message = 'Replying is not offered to this MCP client',
    reason = 'REPLY_NOT_OFFERED',
  ) {
    super(message, { problemField: { field: 'clients', reason } });
  }
}

/**
 * ADR-0156 §9: the four groups of ADR-0156 (`editTicket`, `internalNote`, `escalate`, `linearIssue`) are offered to OAuth clients only, like `reply`; Slackbot's MCP
 * never lists or runs their tools, so its entry cannot carry them. A `McpReplyNotOfferedError` for the problem mapping (422), told apart by its code.
 */
export class McpActionNotOfferedError extends McpReplyNotOfferedError {
  override readonly code: string = 'MCP_ACTION_NOT_OFFERED';
  constructor(client: string, readonly action: string) {
    super(client, 'This action is not offered to this MCP client', 'ACTION_NOT_OFFERED');
  }
}

/** ADR-0153 §7: the reply limit is a whole number of replies per agent per hour, from 1 to 100. */
export class InvalidMcpReplyLimitError extends DomainError {
  readonly code: string = 'INVALID_MCP_REPLY_LIMIT';
  constructor(message = 'The reply limit must be a whole number from 1 to 100') {
    super(message, { problemField: { field: 'perHour', reason: 'OUT_OF_RANGE' } });
  }
}

/**
 * ADR-0156 §10: the action limit is a whole number of modifications per agent per hour, from 1 to 500. An `InvalidMcpReplyLimitError` for the problem mapping
 * (422, same field and reason), told apart by its code.
 */
export class InvalidMcpActionLimitError extends InvalidMcpReplyLimitError {
  override readonly code: string = 'INVALID_MCP_ACTION_LIMIT';
  constructor() {
    super('The action limit must be a whole number from 1 to 500');
  }
}
