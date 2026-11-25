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
 * denial that answers like nothing; `unavailable` is a query the tool could not run, logged by the use case under its own event.
 */
export type McpToolRefusalReason = 'not_found' | 'unavailable';

/** The text of `unavailable`: it names no argument, error, team or product, so nothing reaches the assistant but that it may try again. */
export const MCP_TOOL_UNAVAILABLE_TEXT = 'The tool could not answer this time. Try again later.';

export type McpToolOutcome =
  | { readonly kind: 'ok'; readonly data: Record<string, unknown> }
  | { readonly kind: 'refused'; readonly reason: McpToolRefusalReason; readonly text: string };

/**
 * A read-only tool of the common layer (ADR-0077 §1): a closed input schema, an output allowlist and a call into a query use case as the agent. No tool
 * writes, so every one is declared read-only, never destructive, idempotent and closed-world (ADR-0103 §1).
 */
export interface McpTool {
  readonly name: string;
  readonly title: string;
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
  /** Whether `tools/list` shows the tool to this caller (ADR-0104 §5, «Visibilidad en tools/list»); absent: always. Never an authorization: the call checks again. */
  listedFor?(ctx: McpCallContext): Promise<boolean>;
  call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome>;
}
