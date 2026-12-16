import type { AppLogger } from '../../shared/application/app-logger.js';
import { checkMarkdownBody } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AddInternalNote } from '../../ticketing/application/add-internal-note.js';
import { MCP_NOTE_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpCaller } from './mcp-caller.js';
import type { McpActionRefusal, McpTicketAction } from './mcp-ticket-action.js';

/** The OAuth scopes of `add_internal_note`: its own one (ADR-0156 §7). */
export const ADD_INTERNAL_NOTE_SCOPES: readonly string[] = [MCP_NOTE_SCOPE];

/** Why a note was not added: the pipeline's refusals, and `invalid` for a text the tool never sends (an image, a file reference, not the Markdown the panel accepts). */
export type McpNoteRefusal = McpActionRefusal | { readonly kind: 'invalid' };

/** What an added note tells the assistant: facts only. */
export interface McpNoteView {
  readonly ticketId: string;
  readonly productId: string;
  readonly number: string;
  readonly noteId: string;
}

export interface McpAddInternalNoteDeps {
  readonly action: Pick<McpTicketAction, 'run' | 'listedFor'>;
  readonly note: Pick<AddInternalNote, 'execute'>;
  readonly logger: AppLogger;
}

/**
 * ADR-0156 §4, `add_internal_note`: an internal note written as the agent of the call through `AddInternalNote` (its policy: a member of the owner team or a
 * SUPERVISOR or more; golden rule 2: it never leaves through a customer channel), behind the pipeline of the group «Notas internas». The note carries the «vía
 * {cliente}» mark from the actor itself (ADR-0156 §11). The text is Markdown without files: any image or attachment reference is refused. A refusal gives the unit back.
 */
export class McpAddInternalNote {
  constructor(private readonly deps: McpAddInternalNoteDeps) {}

  async execute(query: McpCaller & { readonly number: string; readonly body: string }): Promise<Result<McpNoteView, McpNoteRefusal>> {
    const run = await this.deps.action.run({ group: 'internalNote', scope: MCP_NOTE_SCOPE }, query, async ({ actor, client, ticket }): Promise<{ value: Result<McpNoteView, McpNoteRefusal>; applied: boolean }> => {
      if (checkMarkdownBody(query.body, []).isErr()) return { value: Err({ kind: 'invalid' }), applied: false }; // no file is ever listed, so any reference is refused
      const added = await this.deps.note.execute({ actor, ticketId: ticket.id, body: query.body, bodyFormat: 'MARKDOWN' });
      if (added.isOk()) return { value: Ok({ ticketId: ticket.id, productId: ticket.productId, number: ticket.number, noteId: added.unwrap().messageId }), applied: true };
      const { code } = added.unwrapErr();
      if (code === 'TICKET_NOT_FOUND') return { value: Err({ kind: 'not_found' }), applied: false };
      if (code === 'INVALID_MESSAGE_DATA' || code === 'INVALID_MESSAGE_MARKDOWN') return { value: Err({ kind: 'invalid' }), applied: false };
      // The assistant learns nothing more (ADR-0156 §4); the operator learns the closed code of the refusal, never the text.
      this.deps.logger.warn('mcp_note_refused', { tenantId: actor.tenantId, agentId: actor.agentId, ticketId: ticket.id, client, code });
      return { value: Err({ kind: 'unavailable' }), applied: false };
    });
    return run.isErr() ? Err(run.unwrapErr()) : run.unwrap();
  }

  /** ADR-0156 §9: listed with the keys of «Notas internas»; never to Slackbot. */
  listedFor(caller: McpCaller): Promise<boolean> {
    return this.deps.action.listedFor({ group: 'internalNote' }, caller);
  }
}
