import type { McpClientId } from '../../installation/application/mcp-client.js';
import type { McpClientSwitch } from '../../installation/application/mcp-clients.js';
import type { ProductMcpActionsSwitch } from '../../products/application/product-mcp-actions.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { McpAction } from '../../shared/kernel/mcp-actions.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentTicketView, GetTicketQuery, TicketView } from '../../ticketing/application/get-ticket.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import type { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import type { McpCaller } from './mcp-caller.js';
import type { McpActionAgent, McpActionRateLimit } from './ports/mcp-action-rate-limit.js';

/** The four groups of ADR-0156 §1 (`reply` is ADR-0153's own tool and pipeline). */
export type McpActionGroup = Exclude<McpAction, 'reply'>;

/** One write tool's group and the OAuth scope of that group (ADR-0156 §7): what the pipeline checks before anything else. */
export interface McpActionSpec {
  readonly group: McpActionGroup;
  readonly scope: string;
}

/**
 * Why a write was not made, closed: `not_found` answers like a ticket nobody has (ADR-0104 §3), `unavailable` is every other refusal of the keys (Slackbot, a scope, the
 * client's key, the product's key) with no detail, and `rate_limited` carries when to retry (ADR-0156 §10).
 */
export type McpActionRefusal =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number };

/** What the tool did behind the keys: its answer and whether it applied at least one change (the unit of the limit is kept only then). */
export interface McpActionRun<T> {
  readonly value: T;
  readonly applied: boolean;
}

/** What a tool's action is given once the keys let it through: the agent of the call, the client and the ticket as the agent sees it. Nothing the arguments carry adds to it. */
export interface McpActionCall {
  readonly actor: ActorRef & { readonly type: 'AGENT' };
  readonly client: McpClientId;
  readonly ticket: AgentTicketView;
}

export interface McpTicketActionDeps {
  readonly facts: Pick<TicketFactsReader, 'idOfNumber'>;
  /** `GetTicket`: the panel's own read, which decides whether the agent may see the ticket. */
  readonly tickets: { execute(query: GetTicketQuery): Promise<Result<TicketView, TicketNotFoundError>> };
  readonly clients: Pick<McpClientSwitch, 'actionAllowed'>;
  readonly products: Pick<ProductMcpActionsSwitch, 'allowed' | 'productsAllowing'>;
  readonly limit: McpActionRateLimit;
  readonly logger: AppLogger;
}

/**
 * ADR-0156 §7, §9, §10: the one pipeline the write tools of the four groups run behind (`update_ticket`, `add_internal_note`, `escalate_ticket`, `open_linear_issue`),
 * the same order as `reply_to_ticket` (ADR-0153): Slackbot has no scopes and never acts (§9); the token's scope of the group (the gate already refused a token without
 * it); the client's key of the group; the ticket, found as the agent who asks (a ticket they may not see is a ticket nobody has); the product's key of the group; then
 * the agent's hourly limit is spent, the tool's action runs as the agent, and the unit goes back when the call applied nothing or threw. Whether the agent may do it
 * stays the use cases' (golden rules 3 and 9): this decides only whether the call may reach them. The keys are read on every call.
 */
export class McpTicketAction {
  constructor(private readonly deps: McpTicketActionDeps) {}

  async run<T>(spec: McpActionSpec, query: McpCaller & { readonly number: string }, perform: (call: McpActionCall) => Promise<McpActionRun<T>>): Promise<Result<T, McpActionRefusal>> {
    const { actor, client } = query;
    if (actor.type !== 'AGENT' || client === 'slackbot' || query.scopes === undefined || !query.scopes.includes(spec.scope)) return Err({ kind: 'unavailable' });
    if (!(await this.deps.clients.actionAllowed(client, spec.group))) return Err({ kind: 'unavailable' });
    const id = await this.deps.facts.idOfNumber(query.number);
    if (id.isNone()) return Err({ kind: 'not_found' });
    const ticketId = id.unwrap();
    const read = await this.deps.tickets.execute({ actor, ticketId });
    const view = read.isOk() ? read.unwrap() : undefined;
    if (view === undefined || view.viewer !== 'AGENT') return Err({ kind: 'not_found' });
    if (!(await this.deps.products.allowed(view.productId, spec.group))) return Err({ kind: 'unavailable' });

    const agent = { tenantId: actor.tenantId, agentId: actor.agentId };
    const decision = await this.deps.limit.consume(agent);
    if (!decision.allowed) return Err({ kind: 'rate_limited', retryAfterSeconds: decision.retryAfterSeconds });
    let run: McpActionRun<T>;
    try {
      run = await perform({ actor, client, ticket: view });
    } catch (error) {
      await this.refund(agent, ticketId, client, spec.group); // a fault is not a modification; a failed refund never hides the fault
      throw error;
    }
    if (!run.applied) await this.refund(agent, ticketId, client, spec.group);
    return Ok(run.value);
  }

  /**
   * ADR-0156 §2, §9: listed when the client has the group's key and one of the agent's products turned the group on; never to Slackbot (no scopes). The scopes of a token
   * do not count: a client without the scope must see the tool to call it and be answered `403 insufficient_scope`, which asks for it.
   */
  async listedFor(spec: Pick<McpActionSpec, 'group'>, caller: McpCaller): Promise<boolean> {
    const { actor } = caller;
    if (actor.type !== 'AGENT' || caller.scopes === undefined || caller.client === 'slackbot') return false;
    if (!(await this.deps.clients.actionAllowed(caller.client, spec.group))) return false;
    return (await this.deps.products.productsAllowing(spec.group, actor.memberships.map((membership) => membership.productId))).length > 0;
  }

  /** Gives the unit back; a refund that fails is logged by ids and error name and never replaces what the call was going to answer or throw. */
  private async refund(agent: McpActionAgent, ticketId: string, client: McpClientId, group: McpActionGroup): Promise<void> {
    try {
      await this.deps.limit.refund(agent);
    } catch (failure) {
      this.deps.logger.error('mcp_action_refund_failed', { tenantId: agent.tenantId, agentId: agent.agentId, ticketId, client, group, errorName: failure instanceof Error ? failure.name : 'Unknown' });
    }
  }
}
