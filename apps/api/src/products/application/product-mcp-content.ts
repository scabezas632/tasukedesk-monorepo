import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { NO_MCP_CONTENT } from '../../shared/kernel/mcp-content.js';
import type { McpContentFlags } from '../../shared/kernel/mcp-content.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import type { CustomerIssuerTakenError, ProductAdministrationNotAllowedError, ProductNotFoundError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { McpContentDelegation } from './ports/mcp-content-delegation.js';
import type { ProductMcpContentPolicy } from './product-mcp-content.policy.js';

/** What the panel reads: the four switches, and whether the caller may change them now (it shows them as editable only then). */
export interface ProductMcpContentView extends McpContentFlags {
  readonly mayConfigure: boolean;
}

export interface ConfigureProductMcpContentCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The four switches after the change (the whole setting). */
  readonly content: McpContentFlags;
  readonly correlationId?: string;
}

export type ConfigureProductMcpContentError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

/** The delegation is read only for who needs it: a TENANT_ADMIN never depends on it. */
const delegatedFor = async (actor: ActorRef, delegation: McpContentDelegation): Promise<boolean> => (actor.type === 'AGENT' && isTenantAdmin(actor) ? true : delegation.productAdminsMayConfigure());

/**
 * ADR-0104 §7: turns the four kinds of MCP content of a product on and off (the second key: a kind leaves only to a client that also has its permission).
 * Policy first (`ProductMcpContentPolicy`: a TENANT_ADMIN in any product, a PRODUCT_ADMIN of the product while the organization delegates it); the same flags
 * write nothing; a change is audited with the flags (`products.mcp-content-configured`), never content.
 */
export class ConfigureProductMcpContent {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductMcpContentPolicy,
    private readonly delegation: McpContentDelegation,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureProductMcpContentCommand): Promise<Result<void, ConfigureProductMcpContentError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.mayConfigure(command.actor, productId, await delegatedFor(command.actor, this.delegation));
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ConfigureProductMcpContentError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      product.configureMcpContent(command.content, ctx);
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}

/** ADR-0104 §7: the switches of a product, for a TENANT_ADMIN and the product's PRODUCT_ADMIN, with whether the caller may change them now. */
export class GetProductMcpContent {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductMcpContentPolicy,
    private readonly delegation: McpContentDelegation,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ProductMcpContentView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.mayRead(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    const mayConfigure = this.policy.mayConfigure(query.actor, productId, await delegatedFor(query.actor, this.delegation)).isOk();
    return Ok({ ...loaded.unwrap().mcpContent, mayConfigure });
  }
}

/**
 * ADR-0104 §7: the kinds a product turned on, as the MCP side reads them on every call (never cached: turning a kind off cuts the next call). Not an actor's
 * read: whether the agent may read the ticket and whether the client has the permission are asked elsewhere. A product that does not exist turns nothing on.
 */
export class ProductMcpContentSwitch {
  constructor(private readonly products: Pick<ProductRepository, 'findById'>) {}

  async contentOf(productId: string): Promise<McpContentFlags> {
    if (!isCanonicalUuid(productId)) return NO_MCP_CONTENT;
    const found = await this.products.findById(productId);
    return found.isSome() ? found.unwrap().mcpContent : NO_MCP_CONTENT;
  }
}
