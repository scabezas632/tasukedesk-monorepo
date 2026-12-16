/**
 * ADR-0153 §5: the actions an MCP client may take as the agent, each behind two keys (a permission of the client in the organization's `mcpClients` and a
 * switch of the ticket's product), both off by default. Only `reply` so far. Apart from the content kinds (`mcp-content.ts`): reading and acting are independent
 * permissions. In the kernel because three contexts speak of it: installation (the client permission), products (the switch) and the MCP server (which reads both).
 */
export interface McpActionsFlags {
  readonly reply: boolean;
}

export const NO_MCP_ACTIONS: McpActionsFlags = Object.freeze({ reply: false });

/** The flags as stored or sent, where an action left out (a document of before ADR-0153) is off: only an exact `true` turns it on. */
export type McpActionsFlagsInput = Readonly<Partial<Record<keyof McpActionsFlags, boolean | undefined>>> | null | undefined;

export const mcpActionsOf = (input: McpActionsFlagsInput): McpActionsFlags => ({ reply: input?.reply === true });

export const sameMcpActions = (a: McpActionsFlags, b: McpActionsFlags): boolean => a.reply === b.reply;
