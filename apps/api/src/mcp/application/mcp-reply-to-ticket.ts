import type { McpClientId } from '../../installation/application/mcp-client.js';
import type { McpClientSwitch } from '../../installation/application/mcp-clients.js';
import type { ProductMcpActionsSwitch } from '../../products/application/product-mcp-actions.js';
import { checkMarkdownBody } from '../../shared/kernel/message-body.js';
import type { GetTicketQuery, TicketView } from '../../ticketing/application/get-ticket.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ReplyToCustomer } from '../../ticketing/application/reply-to-customer.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import { MAX_UNDO_WINDOW_SECONDS } from '../../shared/kernel/reply-settings.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidMessageDataError, InvalidMessageMarkdownError, TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import { MCP_REPLY_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpCaller } from './mcp-caller.js';
import type { McpReplyAgent, McpReplyRateLimit } from './ports/mcp-reply-rate-limit.js';

/** The OAuth scopes of `reply_to_ticket`: its own one (ADR-0153 §4). */
export const REPLY_TO_TICKET_SCOPES: readonly string[] = [MCP_REPLY_SCOPE];

/** ADR-0153 §3: an MCP reply leaves no sooner than the longest undo window a product can have. */
export const MCP_REPLY_MINIMUM_UNDO_WINDOW_SECONDS = MAX_UNDO_WINDOW_SECONDS;

/**
 * Why a reply was not written, closed: `not_found` answers like a ticket nobody has (ADR-0104 §3), `unavailable` is every other refusal (a key that is off, a ticket
 * that takes no reply, an agent who may not reply) with no detail, `invalid` is a text the tool never sends and `rate_limited` carries when to retry.
 */
export type McpReplyRefusal =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number };

/** What a written reply tells the assistant: facts only. */
export interface McpReplyView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  readonly messageId: string;
  readonly sendAt: Date;
}

export interface McpReplyToTicketDeps {
  readonly facts: Pick<TicketFactsReader, 'idOfNumber'>;
  /** `GetTicket`: the panel's own read, which decides whether the agent may see the ticket. */
  readonly tickets: { execute(query: GetTicketQuery): Promise<Result<TicketView, TicketNotFoundError>> };
  readonly clients: Pick<McpClientSwitch, 'replyAllowed'>;
  readonly products: Pick<ProductMcpActionsSwitch, 'replyAllowed' | 'productsAllowingReply'>;
  readonly limit: McpReplyRateLimit;
  readonly reply: Pick<ReplyToCustomer, 'execute'>;
  readonly logger: AppLogger;
}

/**
 * ADR-0153, the MCP side of `reply_to_ticket`. It only decides whether the call may reach `ReplyToCustomer` (golden rule 1: the one way an agent writes to the
 * customer, with its own policy and effects) and as whom: the agent of the call, never anything the arguments carry (golden rules 3 and 9). The keys are read on
 * every call, in order: Slackbot has no scopes and never replies (§6); the token's scope `mcp:reply` (the gate already refused a token without it); the client's
 * key (installation); the ticket, found as the agent who asks (a ticket they may not see is a ticket nobody has); the product's key. A text with an attachment or
 * an inline image is refused before anything else: the tool never sends files. Then the agent's hourly limit (§7) is spent, and given back when the use case refuses.
 */
export class McpReplyToTicket {
  constructor(private readonly deps: McpReplyToTicketDeps) {}

  async execute(query: McpCaller & { readonly number: string; readonly body: string }): Promise<Result<McpReplyView, McpReplyRefusal>> {
    const { actor } = query;
    if (checkMarkdownBody(query.body, []).isErr()) return Err({ kind: 'invalid' }); // no file of the agent's uploads is ever listed, so any reference is refused
    const { client } = query;
    if (actor.type !== 'AGENT' || client === 'slackbot' || query.scopes === undefined || !query.scopes.includes(MCP_REPLY_SCOPE)) return Err({ kind: 'unavailable' }); // Slackbot has no scopes and never replies (§6)
    if (!(await this.deps.clients.replyAllowed(client))) return Err({ kind: 'unavailable' });
    const id = await this.deps.facts.idOfNumber(query.number);
    if (id.isNone()) return Err({ kind: 'not_found' });
    const ticketId = id.unwrap();
    const read = await this.deps.tickets.execute({ actor, ticketId });
    const view = read.isOk() ? read.unwrap() : undefined;
    if (view === undefined || view.viewer !== 'AGENT') return Err({ kind: 'not_found' });
    if (!(await this.deps.products.replyAllowed(view.productId))) return Err({ kind: 'unavailable' });

    const agent = { tenantId: actor.tenantId, agentId: actor.agentId };
    const decision = await this.deps.limit.consume(agent);
    if (!decision.allowed) return Err({ kind: 'rate_limited', retryAfterSeconds: decision.retryAfterSeconds });
    let sent: Awaited<ReturnType<ReplyToCustomer['execute']>>;
    try {
      sent = await this.deps.reply.execute({
        actor,
        ticketId,
        body: query.body,
        bodyFormat: 'MARKDOWN',
        minimumUndoWindowSeconds: MCP_REPLY_MINIMUM_UNDO_WINDOW_SECONDS,
        viaMcpClient: client,
      });
    } catch (error) {
      await this.refund(agent, ticketId, client); // a fault is not a reply; a failed refund never hides the fault
      throw error;
    }
    if (sent.isErr()) {
      await this.refund(agent, ticketId, client);
      const error = sent.unwrapErr();
      if (error instanceof TicketNotFoundError) return Err({ kind: 'not_found' });
      if (error instanceof InvalidMessageDataError || error instanceof InvalidMessageMarkdownError) return Err({ kind: 'invalid' });
      // The assistant learns nothing (ADR-0153 §1); the operator learns the closed code of the refusal, never the text or the customer.
      this.deps.logger.warn('mcp_reply_refused', { tenantId: agent.tenantId, agentId: agent.agentId, ticketId, client, code: error.code });
      return Err({ kind: 'unavailable' });
    }
    const { messageId, sendAt } = sent.unwrap();
    return Ok({ ticketId, productId: view.productId, number: view.number, messageId, sendAt });
  }

  /** Gives the unit back; a refund that fails is logged by ids and error name and never replaces what the call was going to answer or throw. */
  private async refund(agent: McpReplyAgent, ticketId: string, client: McpClientId): Promise<void> {
    try {
      await this.deps.limit.refund(agent);
    } catch (failure) {
      this.deps.logger.error('mcp_reply_refund_failed', { tenantId: agent.tenantId, agentId: agent.agentId, ticketId, client, errorName: failure instanceof Error ? failure.name : 'Unknown' });
    }
  }

  /**
   * ADR-0153 §1: listed when the client's key is on and one of the agent's products turned the action on; never to Slackbot (no scopes, §6). The scopes of a token do
   * not count: a client without `mcp:reply` must see the tool to call it and be answered `403 insufficient_scope`, which asks for it.
   */
  async listedFor(caller: McpCaller): Promise<boolean> {
    const { actor } = caller;
    if (actor.type !== 'AGENT' || caller.scopes === undefined) return false;
    if (!(await this.deps.clients.replyAllowed(caller.client))) return false;
    return (await this.deps.products.productsAllowingReply(actor.memberships.map((membership) => membership.productId))).length > 0;
  }
}
