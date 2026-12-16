import type { RequestLinearIssue } from '../../linear/application/linear-ticket-issue-requests.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { MCP_LINEAR_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpCaller } from './mcp-caller.js';
import type { McpActionRefusal, McpTicketAction } from './mcp-ticket-action.js';

/** The OAuth scopes of `open_linear_issue`: its own one (ADR-0156 §7). */
export const OPEN_LINEAR_ISSUE_SCOPES: readonly string[] = [MCP_LINEAR_SCOPE];

/** Why no issue was opened: the pipeline's refusals, a product without a Linear link, and a Linear that cannot be reached (not connected, revoked, unavailable). */
export type McpLinearRefusal = McpActionRefusal | { readonly kind: 'not_linked' } | { readonly kind: 'linear_unavailable' };

/** What the call tells the assistant: facts only. `created`: this call made the issue; `false`: the ticket already had it. */
export interface McpLinearIssueView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  readonly created: boolean;
  readonly issue: { readonly identifier: string; readonly url: string };
}

export interface McpOpenLinearIssueDeps {
  readonly action: Pick<McpTicketAction, 'run' | 'listedFor'>;
  readonly request: Pick<RequestLinearIssue, 'execute'>;
  readonly logger: AppLogger;
}

/** The codes of a Linear that cannot be reached for the organization: nobody connected, the connection revoked, Linear down or answering what it should not. */
const LINEAR_UNREACHABLE = new Set(['LINEAR_NOT_CONNECTED', 'LINEAR_CONNECTION_REVOKED', 'LINEAR_UNAVAILABLE', 'LINEAR_CLIENT_REJECTED', 'LINEAR_UNEXPECTED_RESPONSE']);

/**
 * ADR-0156 §6, `open_linear_issue`: the Linear issue of the ticket as the agent of the call through `RequestLinearIssue` (idempotent: a ticket with an issue answers it),
 * behind the pipeline of the group «Linear». What leaves for Linear is what ADR-0124 already decides. The unit of the limit counts only when the call created the issue:
 * answering the issue the ticket already had, or any refusal, gives it back.
 */
export class McpOpenLinearIssue {
  constructor(private readonly deps: McpOpenLinearIssueDeps) {}

  async execute(query: McpCaller & { readonly number: string }): Promise<Result<McpLinearIssueView, McpLinearRefusal>> {
    const run = await this.deps.action.run({ group: 'linearIssue', scope: MCP_LINEAR_SCOPE }, query, async ({ actor, client, ticket }): Promise<{ value: Result<McpLinearIssueView, McpLinearRefusal>; applied: boolean }> => {
      const requested = await this.deps.request.execute({ actor, ticketId: ticket.id });
      if (requested.isOk()) {
        const { created, issue } = requested.unwrap();
        return { value: Ok({ ticketId: ticket.id, productId: ticket.productId, number: ticket.number, created, issue: { identifier: issue.identifier, url: issue.url } }), applied: created };
      }
      const { code } = requested.unwrapErr();
      if (code === 'TICKET_NOT_FOUND') return { value: Err({ kind: 'not_found' }), applied: false };
      if (code === 'LINEAR_PRODUCT_NOT_LINKED') return { value: Err({ kind: 'not_linked' }), applied: false };
      this.deps.logger.warn('mcp_linear_refused', { tenantId: actor.tenantId, agentId: actor.agentId, ticketId: ticket.id, client, code });
      return { value: Err({ kind: LINEAR_UNREACHABLE.has(code) ? 'linear_unavailable' : 'unavailable' }), applied: false };
    });
    return run.isErr() ? Err(run.unwrapErr()) : run.unwrap();
  }

  /** ADR-0156 §9: listed with the keys of «Linear»; never to Slackbot. */
  listedFor(caller: McpCaller): Promise<boolean> {
    return this.deps.action.listedFor({ group: 'linearIssue' }, caller);
  }
}
