/**
 * Application port: whether the organization lets a PRODUCT_ADMIN turn the MCP actions (replying to tickets) of their own products on and off
 * (`mcpActionsByProductAdmins`, ADR-0153 §5), off while it was never set. Independent of the delegation of the MCP content. The installation context owns it;
 * read on every change, never cached, so withdrawing it applies to the next change.
 */
export interface McpActionsDelegation {
  productAdminsMayConfigure(): Promise<boolean>;
}
