import type { EscalationDialogue, GetTicketEscalationDialogue, TicketEscalationDialogueView } from '../../escalations/application/get-ticket-escalation-dialogue.js';
import { EscalatedTicketNotFoundError } from '../../escalations/domain/escalation.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TicketFactsReader } from '../../ticketing/application/ports/ticket-facts.reader.js';
import { MCP_ESCALATION_DIALOGUE_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpContentAccess } from './mcp-content-access.js';
import type { McpConversationCaller } from './mcp-ticket-conversation.js';

/** The OAuth scopes of `get_escalation_dialogue`: its own one (ADR-0104 §5). */
export const ESCALATION_DIALOGUE_SCOPES: readonly string[] = [MCP_ESCALATION_DIALOGUE_SCOPE];

/** An escalation of the dialogue with the name of the team it is at (`null` when the team cannot be found). */
export type McpDialogueEscalation = EscalationDialogue & { readonly teamName: string | null };
export type McpEscalationDialogueView = Omit<TicketEscalationDialogueView, 'escalations'> & { readonly escalations: readonly McpDialogueEscalation[] };

export interface McpEscalationDialogueDeps {
  readonly facts: Pick<TicketFactsReader, 'idOfNumber'>;
  readonly dialogue: Pick<GetTicketEscalationDialogue, 'execute'>;
  readonly access: Pick<McpContentAccess, 'kindsFor' | 'kindsInAnyOf'>;
  readonly teams: { nameOf(teamId: string): Promise<Option<string>> };
}

/**
 * ADR-0104 §5, the MCP side of `get_escalation_dialogue`. The number only finds the ticket; the escalations use case `GetTicketEscalationDialogue` checks, in the
 * fixed order, whether the agent may read the ticket and each escalation (step 1, the panel's policy), then asks this class whether the dialogue passes for the
 * ticket's product: the client's permission (step 2) and the product's switch (step 3), read now (`McpContentAccess`), and, through OAuth, its scope in the
 * token (the gate already refused a token without it). Slackbot has no scopes (ADR-0077 §5): there the two keys alone decide. Any failure answers the same
 * `EscalatedTicketNotFoundError`, so "not found", "not allowed" and "not available" look identical.
 */
export class McpEscalationDialogue {
  constructor(private readonly deps: McpEscalationDialogueDeps) {}

  async execute(query: McpConversationCaller & { readonly number: string }): Promise<Result<McpEscalationDialogueView, EscalatedTicketNotFoundError>> {
    if (query.actor.type !== 'AGENT') return Err(new EscalatedTicketNotFoundError());
    const id = await this.deps.facts.idOfNumber(query.number);
    if (id.isNone()) return Err(new EscalatedTicketNotFoundError());
    const read = await this.deps.dialogue.execute({
      actor: query.actor,
      ticketId: id.unwrap(),
      allowedFor: async (productId) =>
        (query.scopes === undefined || query.scopes.includes(MCP_ESCALATION_DIALOGUE_SCOPE)) && (await this.deps.access.kindsFor(query.client, productId)).includes('escalationDialogue'),
    });
    if (read.isErr()) return Err(new EscalatedTicketNotFoundError());
    const view = read.unwrap();
    const names = new Map(await Promise.all([...new Set(view.escalations.map((escalation) => escalation.teamId))].map(async (teamId) => [teamId, (await this.deps.teams.nameOf(teamId)).map((name): string | null => name).unwrapOr(null)] as const)));
    return Ok({ ...view, escalations: view.escalations.map((escalation) => ({ ...escalation, teamName: names.get(escalation.teamId) ?? null })) });
  }

  /**
   * ADR-0104 §5, «Visibilidad en tools/list»: listed when the client may receive the dialogue and one of the agent's products turned it on. The scopes of a token
   * do not count: a client without the scope must see the tool to call it and be answered `403 insufficient_scope`, which asks for it.
   */
  async listedFor(caller: McpConversationCaller): Promise<boolean> {
    const { actor } = caller;
    if (actor.type !== 'AGENT') return false;
    const kinds = await this.deps.access.kindsInAnyOf(caller.client, actor.memberships.map((membership) => membership.productId));
    return kinds.includes('escalationDialogue');
  }
}
