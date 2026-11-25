/**
 * Application port: whether the organization lets a PRODUCT_ADMIN turn the MCP content of their own products on and off (`mcpContentByProductAdmins`, ADR-0104
 * §7), off while it was never set. The installation context owns it; read on every change, never cached, so withdrawing it applies to the next change.
 */
export interface McpContentDelegation {
  productAdminsMayConfigure(): Promise<boolean>;
}
