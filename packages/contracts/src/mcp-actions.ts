import { z } from 'zod';

/**
 * ADR-0153 §7: the replies per agent per hour an MCP client may send together (summed across clients), the default while the organization never set it, and the
 * range it may be set to (1 to 100). One place for the API (which validates the range again in the use case) and the panel.
 */
export const DEFAULT_MCP_REPLY_LIMIT_PER_HOUR = 20;
export const MIN_MCP_REPLY_LIMIT_PER_HOUR = 1;
export const MAX_MCP_REPLY_LIMIT_PER_HOUR = 100;

/** A value of the reply limit: a whole number from `MIN_MCP_REPLY_LIMIT_PER_HOUR` to `MAX_MCP_REPLY_LIMIT_PER_HOUR`. */
const replyLimitPerHour = z.number().int().min(MIN_MCP_REPLY_LIMIT_PER_HOUR).max(MAX_MCP_REPLY_LIMIT_PER_HOUR);

/**
 * ADR-0153 §5: the switch of one product (off until turned on, `reply` is the only action so far) and whether the caller may change it (`mayConfigure`: a
 * TENANT_ADMIN always, a PRODUCT_ADMIN of the product while the organization delegates it). The API decides both; a client shows the switch as editable only
 * with `mayConfigure`. Actions are not content kinds (§5): they live apart from `mcpContent`.
 */
export const productMcpActionsSchema = z.object({ reply: z.boolean(), mayConfigure: z.boolean() }).meta({ id: 'ProductMcpActions' });
export type ProductMcpActions = z.infer<typeof productMcpActionsSchema>;

/** ADR-0153 §5: the switches of a product, all of them (the whole setting). Strict: a typo is never silently ignored in a setting. */
export const configureProductMcpActionsRequestSchema = z.strictObject({ reply: z.boolean() }).meta({ id: 'ConfigureProductMcpActionsRequest' });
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
