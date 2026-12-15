import { DomainError } from '../../shared/kernel/domain-error.js';

/** ADR-0153 §6: the reply permission is offered to OAuth clients only; Slackbot's MCP never lists or runs `reply_to_ticket`, so its entry cannot carry `reply: true`. */
export class McpReplyNotOfferedError extends DomainError {
  readonly code = 'MCP_REPLY_NOT_OFFERED';
  constructor(readonly client: string) {
    super('Replying is not offered to this MCP client', { problemField: { field: 'clients', reason: 'REPLY_NOT_OFFERED' } });
  }
}
