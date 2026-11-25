import type { McpClientId } from '../../installation/application/mcp-client.js';
import { MCP_CONTENT_KINDS } from '../../shared/kernel/mcp-content.js';
import type { McpContentKind } from '../../shared/kernel/mcp-content.js';
import type { McpClientContentPermissions, ProductMcpContentSwitches } from './ports/mcp-content-permissions.js';

/**
 * ADR-0104 §2, §7: which kinds of ticket content a client may receive for a ticket of a product: a kind only with its TWO keys on, the client's permission in
 * the organization and the product's switch; one kind never opens another. Read on every call (turning either key off cuts the next one). It answers kinds, never
 * content, and asks nothing of the actor: whether the agent may read the ticket is the tool's own check, which runs first (§5). A ticket without a product
 * (triage) receives nothing.
 */
export class McpContentAccess {
  constructor(
    private readonly clients: McpClientContentPermissions,
    private readonly products: ProductMcpContentSwitches,
  ) {}

  async kindsFor(client: McpClientId, productId: string | null): Promise<readonly McpContentKind[]> {
    if (productId === null) return [];
    const allowed = await this.clients.contentAllowed(client);
    if (!MCP_CONTENT_KINDS.some((kind) => allowed[kind])) return [];
    const on = await this.products.contentOf(productId);
    return MCP_CONTENT_KINDS.filter((kind) => allowed[kind] && on[kind]);
  }

  async allows(client: McpClientId, productId: string | null, kind: McpContentKind): Promise<boolean> {
    return (await this.kindsFor(client, productId)).includes(kind);
  }

  /**
   * ADR-0104 §5, «Visibilidad en tools/list»: the kinds the client may receive that at least one of these products (the agent's) turned on, in the order of
   * `MCP_CONTENT_KINDS`. Each product is asked once, and none once every kind the client may receive was found.
   */
  async kindsInAnyOf(client: McpClientId, productIds: readonly string[]): Promise<readonly McpContentKind[]> {
    const allowed = await this.clients.contentAllowed(client);
    const wanted = MCP_CONTENT_KINDS.filter((kind) => allowed[kind]);
    const found = new Set<McpContentKind>();
    for (const productId of new Set(productIds)) {
      if (found.size === wanted.length) break;
      const on = await this.products.contentOf(productId);
      for (const kind of wanted) if (on[kind]) found.add(kind);
    }
    return MCP_CONTENT_KINDS.filter((kind) => found.has(kind));
  }
}
