import type { EscalateTicket } from '../../escalations/application/escalate-ticket.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { MCP_ESCALATE_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpCaller } from './mcp-caller.js';
import type { McpActionRefusal, McpTicketAction } from './mcp-ticket-action.js';
import type { McpTicketOptionsCatalog } from './ports/mcp-ticket-options-catalog.js';

/** The OAuth scopes of `escalate_ticket`: its own one (ADR-0156 §7). */
export const ESCALATE_TICKET_SCOPES: readonly string[] = [MCP_ESCALATE_SCOPE];

/** Why a ticket was not escalated: the pipeline's refusals, a team that is not one of the targets, and texts the domain refuses. */
export type McpEscalateRefusal = McpActionRefusal | { readonly kind: 'invalid_team' } | { readonly kind: 'invalid' };

/** What an escalation tells the assistant: facts only. */
export interface McpEscalationView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  readonly escalationId: string;
  readonly team: { readonly id: string; readonly name: string };
}

export interface McpEscalateTicketDeps {
  readonly action: Pick<McpTicketAction, 'run' | 'listedFor'>;
  readonly catalog: Pick<McpTicketOptionsCatalog, 'escalationTeams'>;
  readonly escalate: Pick<EscalateTicket, 'execute'>;
  readonly logger: AppLogger;
}

/**
 * ADR-0156 §5, `escalate_ticket`: the ticket escalated to a team as the agent of the call through `EscalateTicket` (its rules: a member of the owner team, never a
 * SOLVED or CLOSED ticket), behind the pipeline of the group «Derivar». The team must be one `get_ticket_options` offers (level 2 or more of the product), compared
 * by its canonical id. The assistant learns only a closed reason; the operator, the closed code, never the texts. A refusal gives the unit back.
 */
export class McpEscalateTicket {
  constructor(private readonly deps: McpEscalateTicketDeps) {}

  async execute(query: McpCaller & { readonly number: string; readonly teamId: string; readonly reason: string; readonly summary: string }): Promise<Result<McpEscalationView, McpEscalateRefusal>> {
    const run = await this.deps.action.run({ group: 'escalate', scope: MCP_ESCALATE_SCOPE }, query, async ({ actor, client, ticket }): Promise<{ value: Result<McpEscalationView, McpEscalateRefusal>; applied: boolean }> => {
      const teamId = canonicalUuid(query.teamId) ?? query.teamId;
      const team = (await this.deps.catalog.escalationTeams(actor, ticket.productId)).find((candidate) => (canonicalUuid(candidate.id) ?? candidate.id) === teamId);
      if (team === undefined) return { value: Err({ kind: 'invalid_team' }), applied: false };
      const escalated = await this.deps.escalate.execute({ actor, ticketId: ticket.id, teamId: team.id, reason: query.reason, summary: query.summary });
      if (escalated.isOk()) return { value: Ok({ ticketId: ticket.id, productId: ticket.productId, number: ticket.number, escalationId: escalated.unwrap().escalationId, team }), applied: true };
      const { code } = escalated.unwrapErr();
      if (code === 'TICKET_NOT_FOUND') return { value: Err({ kind: 'not_found' }), applied: false };
      if (code === 'INVALID_ESCALATION_TARGET') return { value: Err({ kind: 'invalid_team' }), applied: false };
      if (code === 'INVALID_ESCALATION_DATA') return { value: Err({ kind: 'invalid' }), applied: false };
      this.deps.logger.warn('mcp_escalate_refused', { tenantId: actor.tenantId, agentId: actor.agentId, ticketId: ticket.id, client, code });
      return { value: Err({ kind: 'unavailable' }), applied: false };
    });
    return run.isErr() ? Err(run.unwrapErr()) : run.unwrap();
  }

  /** ADR-0156 §9: listed with the keys of «Derivar»; never to Slackbot. */
  listedFor(caller: McpCaller): Promise<boolean> {
    return this.deps.action.listedFor({ group: 'escalate' }, caller);
  }
}
