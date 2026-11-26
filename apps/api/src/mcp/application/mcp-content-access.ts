import type { McpClientId } from '../../installation/application/mcp-client.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import { MCP_CONTENT_KINDS, NO_MCP_CONTENT } from '../../shared/kernel/mcp-content.js';
import type { McpContentFlags, McpContentKind } from '../../shared/kernel/mcp-content.js';
import type { McpClientContentPermissions, ProductMcpContentSwitches } from './ports/mcp-content-permissions.js';

/** How many products' switches `kindsInAnyOf` reads at once: an agent has a handful of products, a tenant administrator may have many. */
export const MCP_CONTENT_SWITCH_READS_AT_ONCE = 5;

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
    /** Where a switch read that failed is told (the class of its error only, never the product or its text). Omitted: nowhere. */
    private readonly logger?: AppLogger,
  ) {}

  /** The switches of a product, or all off when they cannot be read (fail closed), logged as the listing's own failures are. */
  private switchesOrOff(productId: string): Promise<McpContentFlags> {
    return this.products.contentOf(productId).catch((error: unknown): McpContentFlags => {
      this.logger?.warn('mcp_content_switch_read_failed', { errorName: error instanceof Error ? error.name : 'Unknown' });
      return NO_MCP_CONTENT;
    });
  }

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
   * `MCP_CONTENT_KINDS`. Each product is asked at most once, `MCP_CONTENT_SWITCH_READS_AT_ONCE` at a time, and no more once every kind the client may receive was
   * found; none while the client may receive no kind. A product whose switches cannot be read counts as off: the listing never fails for one product, and an
   * unreadable switch never lists a tool (fail closed). The call itself reads its own product's switches again (`kindsFor`).
   */
  async kindsInAnyOf(client: McpClientId, productIds: readonly string[]): Promise<readonly McpContentKind[]> {
    const allowed = await this.clients.contentAllowed(client);
    const wanted = MCP_CONTENT_KINDS.filter((kind) => allowed[kind]);
    const found = new Set<McpContentKind>();
    const products = [...new Set(productIds)];
    for (let start = 0; start < products.length && found.size < wanted.length; start += MCP_CONTENT_SWITCH_READS_AT_ONCE) {
      const batch = products.slice(start, start + MCP_CONTENT_SWITCH_READS_AT_ONCE);
      const switches = await Promise.all(batch.map((productId) => this.switchesOrOff(productId)));
      for (const kind of wanted) if (switches.some((on) => on[kind])) found.add(kind);
    }
    return wanted.filter((kind) => found.has(kind));
  }

  /**
   * ADR-0104 §6: the products, of these, where the client may receive `kind` and the product turned it on (the public messages `search_tickets` may match), in the
   * order given and without repeats. None, asking no product, while the client may not receive it. Each product is asked once, `MCP_CONTENT_SWITCH_READS_AT_ONCE`
   * at a time; one whose switches cannot be read counts as off (fail closed): the search then matches the fields of its tickets only.
   */
  async productsAllowing(client: McpClientId, productIds: readonly string[], kind: McpContentKind): Promise<readonly string[]> {
    if (!(await this.clients.contentAllowed(client))[kind]) return [];
    const products = [...new Set(productIds)];
    const allowed: string[] = [];
    for (let start = 0; start < products.length; start += MCP_CONTENT_SWITCH_READS_AT_ONCE) {
      const batch = products.slice(start, start + MCP_CONTENT_SWITCH_READS_AT_ONCE);
      const switches = await Promise.all(batch.map((productId) => this.switchesOrOff(productId)));
      batch.forEach((productId, at) => {
        if (switches[at]?.[kind] === true) allowed.push(productId);
      });
    }
    return allowed;
  }
}
