/**
 * ADR-0153 §5, ADR-0156 §8: the actions an MCP client may take as the agent, each behind two keys (a permission of the client in the organization's `mcpClients`
 * and a switch of the ticket's product), both off by default: `reply` (ADR-0153) and the four groups of ADR-0156 (`editTicket`, `internalNote`, `escalate`,
 * `linearIssue`). Mirrors `MCP_ACTIONS` of `@tasuke/contracts` (a test fails when they diverge). Apart from the content kinds (`mcp-content.ts`): reading and
 * acting are independent permissions. In the kernel because three contexts speak of it: installation (the client permission), products (the switch) and the MCP
 * server (which reads both).
 */
export const MCP_ACTIONS = ['reply', 'editTicket', 'internalNote', 'escalate', 'linearIssue'] as const;
export type McpAction = (typeof MCP_ACTIONS)[number];

/** One flag per action. Turning one on never turns on another. */
export type McpActionsFlags = Readonly<Record<McpAction, boolean>>;

export const NO_MCP_ACTIONS: McpActionsFlags = Object.freeze({ reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false });

/** The flags as stored or sent, where an action left out (a document of before ADR-0153 or ADR-0156) is off: only an exact `true` turns it on. */
export type McpActionsFlagsInput = Readonly<Partial<Record<McpAction, boolean | undefined>>> | null | undefined;

export const mcpActionsOf = (input: McpActionsFlagsInput): McpActionsFlags => ({
  reply: input?.reply === true,
  editTicket: input?.editTicket === true,
  internalNote: input?.internalNote === true,
  escalate: input?.escalate === true,
  linearIssue: input?.linearIssue === true,
});

/** The actions that are on, in the order of `MCP_ACTIONS`. */
export const mcpActionsOn = (flags: McpActionsFlags): readonly McpAction[] => MCP_ACTIONS.filter((action) => flags[action]);

export const sameMcpActions = (a: McpActionsFlags, b: McpActionsFlags): boolean => MCP_ACTIONS.every((action) => a[action] === b[action]);
