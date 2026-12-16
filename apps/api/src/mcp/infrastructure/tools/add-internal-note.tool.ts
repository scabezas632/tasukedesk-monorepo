import { addInternalNoteToolArgumentsSchema, addInternalNoteToolResultSchema } from '@tasuke/contracts';
import type { AddInternalNoteToolArguments, AddInternalNoteToolResult } from '@tasuke/contracts';
import { ADD_INTERNAL_NOTE_SCOPES } from '../../application/mcp-add-internal-note.js';
import type { McpAddInternalNote, McpNoteView } from '../../application/mcp-add-internal-note.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { actionRefusalOutcome } from './action-refusal.js';
import { panelLink } from './tool-output.js';

/** ADR-0156 §4: one fixed text for every refusal of a note that is not a missing ticket, a bad text or the limit: a key that is off, an agent who may not note, a ticket that takes none. It names none of them. */
export const ADD_INTERNAL_NOTE_UNAVAILABLE_TEXT = 'An internal note cannot be added to this ticket through this assistant.';

/** The fixed text of `invalid_arguments`: the text carries a file or an image, or is not the Markdown the panel accepts. It repeats nothing the call carried. */
export const ADD_INTERNAL_NOTE_INVALID_TEXT = 'The note was not added: the text must be Markdown without images or attachments.';

/** The strict whitelist of ADR-0156 §4: the number, the id of the note and the link; never the text. */
function resultOf(view: McpNoteView, panelUrl: string | undefined): AddInternalNoteToolResult {
  return { ticket: view.number, noteId: view.noteId, url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId) };
}

/**
 * `add_internal_note` (ADR-0156 §4): an internal note on a ticket as the agent who asks, through `AddInternalNote`, only with the keys of «Notas internas» (the scope
 * `mcp:note`, the client's and the product's). It never reaches the customer (golden rule 2), so it is not destructive, but it can reach the product's internal Slack
 * channels and Linear comments when those are on. OAuth clients only: Slackbot never lists or runs it.
 */
export function addInternalNoteTool(query: Pick<McpAddInternalNote, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'add_internal_note',
    title: 'Add an internal note to a ticket',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      "Adds an internal note to one support ticket by its exact number (for example IBU-1042), as the signed-in agent, only when your organization and the ticket's product allow it. The note is for agents only and never reaches the customer; it may appear in the product's internal Slack channels and Linear comments when those are turned on. The text is Markdown (bold, italic, lists, links); it never carries images or attachments. IMPORTANT: before calling this tool, show the agent the full text of the note and wait for their explicit approval; never add a note the agent has not approved. Calling it twice adds two notes. It answers the ticket number, the id of the note and the link to the ticket in the panel.",
    input: addInternalNoteToolArgumentsSchema,
    output: addInternalNoteToolResultSchema,
    scopes: ADD_INTERNAL_NOTE_SCOPES,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { ticket, body } = args as AddInternalNoteToolArguments; // parsed with `input` by the server before the call
      const added = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number: ticket, body });
      if (added.isOk()) return { kind: 'ok', data: resultOf(added.unwrap(), ctx.panelUrl) };
      const refusal = added.unwrapErr();
      if (refusal.kind === 'invalid') return { kind: 'refused', reason: 'invalid_arguments', text: ADD_INTERNAL_NOTE_INVALID_TEXT };
      return actionRefusalOutcome(refusal, ADD_INTERNAL_NOTE_UNAVAILABLE_TEXT);
    },
  };
}
