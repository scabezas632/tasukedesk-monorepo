import type { McpClientId } from '../../installation/application/mcp-client.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { McpContentKind } from '../../shared/kernel/mcp-content.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { GetTicketConversation, TicketConversationView } from '../../ticketing/application/get-ticket-conversation.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import type { MessageVisibility } from '../../ticketing/domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import { MCP_CONVERSATION_SCOPE, MCP_INTERNAL_NOTES_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpContentAccess } from './mcp-content-access.js';

/** ADR-0104 §2: the two kinds `get_ticket_conversation` reads, each with the visibility of its messages and its own OAuth scope. */
const CONVERSATION_KINDS: readonly { readonly kind: McpContentKind; readonly visibility: MessageVisibility; readonly scope: string }[] = [
  { kind: 'conversation', visibility: 'PUBLIC', scope: MCP_CONVERSATION_SCOPE },
  { kind: 'internalNotes', visibility: 'INTERNAL', scope: MCP_INTERNAL_NOTES_SCOPE },
];

/** The OAuth scopes of `get_ticket_conversation`: a token needs ANY of them (ADR-0104 §5). */
export const TICKET_CONVERSATION_SCOPES: readonly string[] = CONVERSATION_KINDS.map((entry) => entry.scope);

/** Who calls, as the gate established it: the agent, the client and, through OAuth, the scopes of the token (absent for Slackbot, which has none). */
export interface McpConversationCaller {
  readonly actor: ActorRef;
  readonly client: McpClientId;
  readonly scopes?: readonly string[] | undefined;
}

export interface McpTicketConversationDeps {
  readonly facts: Pick<TicketFactsReader, 'idOfNumber'>;
  readonly conversation: Pick<GetTicketConversation, 'execute'>;
  readonly access: Pick<McpContentAccess, 'kindsFor' | 'kindsInAnyOf'>;
}

/**
 * ADR-0104 §5, the MCP side of `get_ticket_conversation`. The number only finds the ticket; the ticketing use case `GetTicketConversation` checks, in the fixed
 * order, whether the agent may read it (step 1, the panel's policy), then asks this class which visibilities pass for the ticket's product: a kind leaves only
 * with the client's permission (step 2) and the product's switch (step 3), read now (`McpContentAccess`), and, through OAuth, with its own scope in the token
 * (the gate already refused a token with neither). Slackbot has no scopes (ADR-0077 §5): there the two keys alone decide, which is why the panel's warning for
 * its internal notes speaks of `external` channels (§8). Any failure answers the same `TicketNotFoundError`, so "not found", "not allowed" and "not available"
 * look identical.
 */
export class McpTicketConversation {
  constructor(private readonly deps: McpTicketConversationDeps) {}

  async execute(query: McpConversationCaller & { readonly number: string }): Promise<Result<TicketConversationView, TicketNotFoundError>> {
    if (query.actor.type !== 'AGENT') return Err(new TicketNotFoundError());
    const id = await this.deps.facts.idOfNumber(query.number);
    if (id.isNone()) return Err(new TicketNotFoundError());
    return this.deps.conversation.execute({
      actor: query.actor,
      ticketId: id.unwrap(),
      visibilitiesFor: async (productId) => {
        const kinds = await this.deps.access.kindsFor(query.client, productId);
        return CONVERSATION_KINDS.filter((entry) => kinds.includes(entry.kind) && (query.scopes === undefined || query.scopes.includes(entry.scope))).map((entry) => entry.visibility);
      },
    });
  }

  /**
   * ADR-0104 §5, «Visibilidad en tools/list»: the tool is listed when the client may receive one of its kinds and one of the agent's products turned that kind on.
   * The scopes of a token do not count: a client without them must see the tool to call it and be answered `403 insufficient_scope`, which asks for them.
   */
  async listedFor(caller: McpConversationCaller): Promise<boolean> {
    const { actor } = caller;
    if (actor.type !== 'AGENT') return false;
    const kinds = await this.deps.access.kindsInAnyOf(caller.client, actor.memberships.map((membership) => membership.productId));
    return CONVERSATION_KINDS.some((entry) => kinds.includes(entry.kind));
  }
}
