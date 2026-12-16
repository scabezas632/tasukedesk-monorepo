import { z } from 'zod';

/**
 * ADR-0153 §7: the replies per agent per hour an MCP client may send together (summed across clients), the default while the organization never set it, and the
 * range it may be set to (1 to 100). One place for the API (which validates the range again in the use case) and the panel.
 */
export const DEFAULT_MCP_REPLY_LIMIT_PER_HOUR = 20;
export const MIN_MCP_REPLY_LIMIT_PER_HOUR = 1;
export const MAX_MCP_REPLY_LIMIT_PER_HOUR = 100;

/**
 * ADR-0156 §10: the modifications per agent per hour an MCP client may make together (summed across the four groups and all clients), the default while the
 * organization never set it, and the range it may be set to (1 to 500). Apart from the reply limit.
 */
export const DEFAULT_MCP_ACTION_LIMIT_PER_HOUR = 60;
export const MIN_MCP_ACTION_LIMIT_PER_HOUR = 1;
export const MAX_MCP_ACTION_LIMIT_PER_HOUR = 500;

/** A value of the action limit: a whole number from `MIN_MCP_ACTION_LIMIT_PER_HOUR` to `MAX_MCP_ACTION_LIMIT_PER_HOUR`. */
const actionLimitPerHour = z.number().int().min(MIN_MCP_ACTION_LIMIT_PER_HOUR).max(MAX_MCP_ACTION_LIMIT_PER_HOUR);

/**
 * ADR-0153 §5 and ADR-0156 §8: the actions an MCP client may take as the agent, each behind two keys (the permission of the client and the switch of the
 * product). `reply` is ADR-0153's; the four groups of ADR-0156 are `editTicket`, `internalNote`, `escalate` and `linearIssue`. One place for the names.
 */
export const MCP_ACTIONS = ['reply', 'editTicket', 'internalNote', 'escalate', 'linearIssue'] as const;
export type McpAction = (typeof MCP_ACTIONS)[number];

/** The four action groups of ADR-0156 §1 as a request or an event of before ADR-0156 may carry them: a group left out is off. */
export const optionalMcpTicketActionsShape = {
  editTicket: z.boolean().optional(),
  internalNote: z.boolean().optional(),
  escalate: z.boolean().optional(),
  linearIssue: z.boolean().optional(),
} as const;

/** The four action groups of ADR-0156 §1, all of them said. */
export const mcpTicketActionsShape = {
  editTicket: z.boolean(),
  internalNote: z.boolean(),
  escalate: z.boolean(),
  linearIssue: z.boolean(),
} as const;

/** A value of the reply limit: a whole number from `MIN_MCP_REPLY_LIMIT_PER_HOUR` to `MAX_MCP_REPLY_LIMIT_PER_HOUR`. */
const replyLimitPerHour = z.number().int().min(MIN_MCP_REPLY_LIMIT_PER_HOUR).max(MAX_MCP_REPLY_LIMIT_PER_HOUR);

/**
 * ADR-0153 §5: the switch of one product (off until turned on, `reply` is the only action so far) and whether the caller may change it (`mayConfigure`: a
 * TENANT_ADMIN always, a PRODUCT_ADMIN of the product while the organization delegates it). The API decides both; a client shows the switch as editable only
 * with `mayConfigure`. Actions are not content kinds (§5): they live apart from `mcpContent`.
 */
export const productMcpActionsSchema = z.object({ reply: z.boolean(), ...mcpTicketActionsShape, mayConfigure: z.boolean() }).meta({ id: 'ProductMcpActions' });
export type ProductMcpActions = z.infer<typeof productMcpActionsSchema>;

/**
 * ADR-0153 §5, ADR-0156 §8: the switches of a product, the whole setting. The four groups of ADR-0156 may be left out (a request of before it): a group left
 * out is off. Strict: a typo is never silently ignored in a setting.
 */
export const configureProductMcpActionsRequestSchema = z.strictObject({ reply: z.boolean(), ...optionalMcpTicketActionsShape }).meta({ id: 'ConfigureProductMcpActionsRequest' });
export type ConfigureProductMcpActionsRequest = z.infer<typeof configureProductMcpActionsRequestSchema>;

/**
 * ADR-0153 §5: whether a PRODUCT_ADMIN may turn the MCP actions of their own products on and off, off while it was never set (`updatedAt` null). Independent of
 * the delegation of the MCP content. Withdrawing it leaves the switches as they are.
 */
export const mcpActionsDelegationSchema = z.object({ productAdminsMayConfigure: z.boolean(), updatedAt: z.iso.datetime().nullable() }).meta({ id: 'McpActionsDelegation' });
export type McpActionsDelegation = z.infer<typeof mcpActionsDelegationSchema>;

/** ADR-0153 §5: the delegation flag (TENANT_ADMIN only, decided by the API). Strict. */
export const configureMcpActionsDelegationRequestSchema = z.strictObject({ productAdminsMayConfigure: z.boolean() }).meta({ id: 'ConfigureMcpActionsDelegationRequest' });
export type ConfigureMcpActionsDelegationRequest = z.infer<typeof configureMcpActionsDelegationRequestSchema>;

/** The payload of `installation.mcp-actions-delegation-configured` (ADR-0153 §5): the flag as it is now; the actor rides on the envelope. */
export const mcpActionsDelegationConfiguredPayloadSchema = z.strictObject({ productAdminsMayConfigure: z.boolean() });

/** ADR-0153 §7: the maximum of replies per agent per hour, `DEFAULT_MCP_REPLY_LIMIT_PER_HOUR` while the organization never set it (`updatedAt` null). */
export const mcpReplyLimitSchema = z.object({ perHour: replyLimitPerHour, updatedAt: z.iso.datetime().nullable() }).meta({ id: 'McpReplyLimit' });
export type McpReplyLimit = z.infer<typeof mcpReplyLimitSchema>;

/** ADR-0153 §7: the new limit (TENANT_ADMIN only, decided by the API). Strict. */
export const configureMcpReplyLimitRequestSchema = z.strictObject({ perHour: replyLimitPerHour }).meta({ id: 'ConfigureMcpReplyLimitRequest' });
export type ConfigureMcpReplyLimitRequest = z.infer<typeof configureMcpReplyLimitRequestSchema>;

/** The payload of `installation.mcp-reply-limit-configured` (ADR-0153 §7): the limit as it is now; the actor rides on the envelope. */
export const mcpReplyLimitConfiguredPayloadSchema = z.strictObject({ perHour: replyLimitPerHour });

/** ADR-0156 §10: the maximum of modifications per agent per hour, `DEFAULT_MCP_ACTION_LIMIT_PER_HOUR` while the organization never set it (`updatedAt` null). */
export const mcpActionLimitSchema = z.object({ perHour: actionLimitPerHour, updatedAt: z.iso.datetime().nullable() }).meta({ id: 'McpActionLimit' });
export type McpActionLimit = z.infer<typeof mcpActionLimitSchema>;

/** ADR-0156 §10: the new limit (TENANT_ADMIN only, decided by the API). Strict. */
export const configureMcpActionLimitRequestSchema = z.strictObject({ perHour: actionLimitPerHour }).meta({ id: 'ConfigureMcpActionLimitRequest' });
export type ConfigureMcpActionLimitRequest = z.infer<typeof configureMcpActionLimitRequestSchema>;

/** The payload of `installation.mcp-action-limit-configured` (ADR-0156 §10): the limit as it is now; the actor rides on the envelope. */
export const mcpActionLimitConfiguredPayloadSchema = z.strictObject({ perHour: actionLimitPerHour });
