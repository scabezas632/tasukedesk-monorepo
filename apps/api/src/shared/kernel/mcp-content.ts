/**
 * ADR-0104 §2: the five kinds of ticket content an MCP client may receive (ADR-0157 §1 added `attachments`), each behind two keys (a permission of the client in the organization's `mcpClients`
 * and a switch of the ticket's product), both off by default. Mirrors `MCP_CONTENT_KINDS` of `@tasuke/contracts` (a test fails when they diverge). In the kernel
 * because three contexts speak of it: installation (the client permissions), products (the switches) and the MCP server (which reads both).
 */
export const MCP_CONTENT_KINDS = ['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments'] as const;
export type McpContentKind = (typeof MCP_CONTENT_KINDS)[number];

/** One flag per kind. Turning one on never turns on another. */
export type McpContentFlags = Readonly<Record<McpContentKind, boolean>>;

export const NO_MCP_CONTENT: McpContentFlags = Object.freeze({ conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false });

/** The flags as stored or sent, where a kind left out (a document or a request of before ADR-0104) is off: only an exact `true` turns a kind on. */
export type McpContentFlagsInput = Readonly<Partial<Record<McpContentKind, boolean | undefined>>> | null | undefined;

export const mcpContentOf = (input: McpContentFlagsInput): McpContentFlags => ({
  conversation: input?.conversation === true,
  internalNotes: input?.internalNotes === true,
  escalationDialogue: input?.escalationDialogue === true,
  ticketData: input?.ticketData === true,
  attachments: input?.attachments === true,
});

/** The kinds that are on, in the order of `MCP_CONTENT_KINDS`. */
export const mcpContentKindsOn = (flags: McpContentFlags): readonly McpContentKind[] => MCP_CONTENT_KINDS.filter((kind) => flags[kind]);

export const sameMcpContent = (a: McpContentFlags, b: McpContentFlags): boolean => MCP_CONTENT_KINDS.every((kind) => a[kind] === b[kind]);
