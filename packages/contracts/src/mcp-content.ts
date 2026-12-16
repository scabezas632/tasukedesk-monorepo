import { z } from 'zod';

/**
 * ADR-0104 §2: the five kinds of ticket content an MCP client may receive: the public conversation, internal notes, escalation dialogue, ticket data (tags
 * and custom field values) and, since ADR-0157 §1, attachments. Each one leaves only with its two keys on: the permission of the client (`mcpClients`) and the switch of the ticket's product
 * (`mcpContent`), both off by default (§7). Adding a kind is one more entry here and in the API's kernel.
 */
export const MCP_CONTENT_KINDS = ['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments'] as const;
export type McpContentKind = (typeof MCP_CONTENT_KINDS)[number];

/** The five flags as a request or an event of before ADR-0104 may carry them: a kind left out is off. */
export const optionalMcpContentFlagsShape = {
  conversation: z.boolean().optional(),
  internalNotes: z.boolean().optional(),
  escalationDialogue: z.boolean().optional(),
  ticketData: z.boolean().optional(),
  attachments: z.boolean().optional(),
} as const;

/** The five flags, all of them said. */
export const mcpContentFlagsShape = {
  conversation: z.boolean(),
  internalNotes: z.boolean(),
  escalationDialogue: z.boolean(),
  ticketData: z.boolean(),
  attachments: z.boolean(),
} as const;

/**
 * ADR-0104 §7: the switches of one product, off until turned on, and whether the caller may change them (`mayConfigure`: a TENANT_ADMIN always, a PRODUCT_ADMIN of
 * the product while the organization delegates it). The API decides both; a client shows the switches as editable only with `mayConfigure`.
 */
export const productMcpContentSchema = z.object({ ...mcpContentFlagsShape, mayConfigure: z.boolean() }).meta({ id: 'ProductMcpContent' });
export type ProductMcpContent = z.infer<typeof productMcpContentSchema>;

/**
 * ADR-0104 §7: the switches of a product, the whole setting. `attachments` (ADR-0157 §1) may be left out, as in a request of before it: left out is off. Strict: a
 * typo is never silently ignored in a setting.
 */
export const configureProductMcpContentRequestSchema = z.strictObject({ ...mcpContentFlagsShape, attachments: z.boolean().optional() }).meta({ id: 'ConfigureProductMcpContentRequest' });
export type ConfigureProductMcpContentRequest = z.infer<typeof configureProductMcpContentRequestSchema>;

/**
 * ADR-0104 §7: whether a PRODUCT_ADMIN may turn the switches of their own products on and off, one flag for the five (decided 2026-11-25), off while it was never
 * set (`updatedAt` null). Withdrawing it leaves the switches as they are.
 */
export const mcpContentDelegationSchema = z
  .object({ productAdminsMayConfigure: z.boolean(), updatedAt: z.iso.datetime().nullable() })
  .meta({ id: 'McpContentDelegation' });
export type McpContentDelegation = z.infer<typeof mcpContentDelegationSchema>;

/** ADR-0104 §7: the delegation flag (TENANT_ADMIN only, decided by the API). Strict. */
export const configureMcpContentDelegationRequestSchema = z.strictObject({ productAdminsMayConfigure: z.boolean() }).meta({ id: 'ConfigureMcpContentDelegationRequest' });
export type ConfigureMcpContentDelegationRequest = z.infer<typeof configureMcpContentDelegationRequestSchema>;

/** The payload of `installation.mcp-content-delegation-configured` (ADR-0104 §7): the flag as it is now; the actor rides on the envelope. */
export const mcpContentDelegationConfiguredPayloadSchema = z.strictObject({ productAdminsMayConfigure: z.boolean() });
