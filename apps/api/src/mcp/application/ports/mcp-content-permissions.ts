import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { McpContentFlags } from '../../../shared/kernel/mcp-content.js';

/** ADR-0104 §7, the first key: the kinds of ticket content the organization allows a client to receive, none while the client is not enabled (installation). */
export interface McpClientContentPermissions {
  contentAllowed(client: McpClientId): Promise<McpContentFlags>;
}

/** ADR-0104 §7, the second key: the kinds of ticket content a product turned on for MCP clients, none for a product that does not exist (products). */
export interface ProductMcpContentSwitches {
  contentOf(productId: string): Promise<McpContentFlags>;
}
