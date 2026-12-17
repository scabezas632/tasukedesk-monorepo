import type { z } from 'zod';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/**
 * Who calls and from where, as the gate that authenticated the call established it (ADR-0103 §1): the agent's `ActorRef`, loaded from Tasuke (golden rule 9),
 * and the client. Nothing the call itself carries (`_meta`, arguments, text the assistant wrote) adds to it.
 */
export interface McpCallContext {
  readonly actor: ActorRef;
  readonly client: McpClientId;
  /** The panel's address of the organization, for the links of an answer; absent when the gate does not know it (the links are then `null`). */
  readonly panelUrl?: string | undefined;
  /**
   * The OAuth scopes of the access token (ADR-0103 §3), as the OAuth gate verified them. Absent for a gate without scopes (Slackbot, ADR-0077 §5), where only the
   * client's permissions and the product's switches decide what content leaves (ADR-0104 §5).
   */
  readonly scopes?: readonly string[] | undefined;
}

/**
 * Why a tool answered no data: a closed reason for the log and a fixed text for the assistant, never built from what the call carried. `not_found` is a
 * denial that answers like nothing; `unavailable` is a query the tool could not run, logged by the use case under its own event; `rate_limited` (ADR-0153 §7) is an
 * agent over their hourly limit of replies, with the minutes to wait in its text.
 */
export type McpToolRefusalReason = 'not_found' | 'unavailable' | 'invalid_arguments' | 'rate_limited';

/** The text of `unavailable`: it names no argument, error, team or product, so nothing reaches the assistant but that it may try again. */
export const MCP_TOOL_UNAVAILABLE_TEXT = 'The tool could not answer this time. Try again later.';

/**
 * ADR-0128 §1-§2: the text of `invalid_arguments` for a page: arguments the schema let through that the query refused (a cursor of another search, a range that ends
 * at or before its start). Fixed: it repeats no value the call carried.
 */
export const MCP_TOOL_INVALID_PAGE_TEXT = 'The cursor or a date range does not fit this search. Search again without the cursor, and check that each range ends after it starts.';

/** ADR-0157 §3: an image the model sees, as an MCP `image` content block. Never part of the structured data: the base64 stays out of it. */
export interface McpToolImage {
  /** Base64 of the bytes. */
  readonly data: string;
  readonly mimeType: string;
}

export type McpToolOutcome =
  | {
      readonly kind: 'ok';
      readonly data: Record<string, unknown>;
      /** Content blocks appended after the text block, in this order; `structuredContent` and the text stay the validated `data`. Absent: none. */
      readonly images?: readonly McpToolImage[];
    }
  | { readonly kind: 'refused'; readonly reason: McpToolRefusalReason; readonly text: string };

/** ADR-0153 §1: the behavior hints of a tool (MCP `ToolAnnotations`, without the title, which is the tool's own). */
export interface McpToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
}

/** What a tool that declares no annotations is listed with: read-only, never destructive, idempotent and closed-world (ADR-0103 §1). */
export const MCP_READ_ONLY_ANNOTATIONS: McpToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/**
 * A tool of the common layer (ADR-0077 §1): a closed input schema, an output allowlist and a call into a use case as the agent. A tool is read-only by
 * default (a query; ADR-0103 §1) and says so by declaring no `annotations`; a tool that acts as the agent (ADR-0153 §1) declares its own.
 */
export interface McpTool {
  readonly name: string;
  readonly title: string;
  /** Listed in `tools/list` as the tool's annotations (with its title). Absent: read-only, see `MCP_READ_ONLY_ANNOTATIONS`. */
  readonly annotations?: McpToolAnnotations;
  readonly description: string;
  /** Parsed before the call: what does not fit never reaches the tool. */
  readonly input: z.ZodType;
  /** The allowlist of the answer: a key it does not declare never leaves (`z.object` strips it). */
  readonly output: z.ZodType;
  /**
   * The OAuth scopes the tool needs ANY of besides `mcp:tickets` (ADR-0104 §5): a token without one is refused by the OAuth gate with `403 insufficient_scope`
   * naming them all (ADR-0103 §3). Absent: `mcp:tickets` is enough.
   */
  readonly scopes?: readonly string[];
  /**
   * The scopes a call needs ANY of by its arguments (as sent, before they are parsed), in place of `scopes` (ADR-0104 §6: a search that names a ticket data
   * filter needs `mcp:ticket-data`). None: the call needs only `mcp:tickets`.
   */
  scopesFor?(args: Readonly<Record<string, unknown>>): readonly string[];
  /**
   * The input `tools/list` shows a caller for whom `wideInputListedFor` does not answer true (ADR-0104 §5-§6: the ticket data filters are listed only to a caller
   * who may receive the ticket data). A call is always parsed with `input`: an argument the caller may not use is answered by the tool, never by a schema error.
   */
  readonly narrowInput?: z.ZodType;
  wideInputListedFor?(ctx: McpCallContext): Promise<boolean>;
  /** Whether `tools/list` shows the tool to this caller (ADR-0104 §5, «Visibilidad en tools/list»); absent: always. Never an authorization: the call checks again. */
  listedFor?(ctx: McpCallContext): Promise<boolean>;
  call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome>;
}
