import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { NO_MCP_ACTIONS } from '../../shared/kernel/mcp-actions.js';
import type { McpAction, McpActionsFlags } from '../../shared/kernel/mcp-actions.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import type { CustomerIssuerTakenError, ProductAdministrationNotAllowedError, ProductNotFoundError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { McpActionsDelegation } from './ports/mcp-actions-delegation.js';
import type { ProductMcpContentPolicy } from './product-mcp-content.policy.js';

/** What the panel reads: the switches (ADR-0153's reply and the four groups of ADR-0156 §8), and whether the caller may change them now (it shows them as editable only then). */
export interface ProductMcpActionsView extends McpActionsFlags {
  readonly mayConfigure: boolean;
}

export interface ConfigureProductMcpActionsCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The switches after the change (the whole setting; an action left out is off). */
  readonly actions: McpActionsFlags;
  readonly correlationId?: string;
}

export type ConfigureProductMcpActionsError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

/** The delegation is read only for who needs it: a TENANT_ADMIN never depends on it. */
const delegatedFor = async (actor: ActorRef, delegation: McpActionsDelegation): Promise<boolean> => (actor.type === 'AGENT' && isTenantAdmin(actor) ? true : delegation.productAdminsMayConfigure());

/**
 * ADR-0153 §5: turns the MCP actions of a product on and off (the second key: an action runs only for a client that also has its permission). Who may is the
 * policy of the MCP content (`ProductMcpContentPolicy`: a TENANT_ADMIN in any product, a PRODUCT_ADMIN of the product while the organization delegates it),
 * with the delegation read from the mark of the actions (`mcpActionsByProductAdmins`), not the content's; the same flags write nothing; a change is audited with
 * the flags (`products.mcp-actions-configured`).
 */
export class ConfigureProductMcpActions {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductMcpContentPolicy,
    private readonly delegation: McpActionsDelegation,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureProductMcpActionsCommand): Promise<Result<void, ConfigureProductMcpActionsError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.mayConfigure(command.actor, productId, await delegatedFor(command.actor, this.delegation));
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ConfigureProductMcpActionsError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      product.configureMcpActions(command.actions, ctx);
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}

/** ADR-0153 §5: the switches of a product, for a TENANT_ADMIN and the product's PRODUCT_ADMIN, with whether the caller may change them now. */
export class GetProductMcpActions {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductMcpContentPolicy,
    private readonly delegation: McpActionsDelegation,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ProductMcpActionsView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.mayRead(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    const mayConfigure = this.policy.mayConfigure(query.actor, productId, await delegatedFor(query.actor, this.delegation)).isOk();
    return Ok({ ...loaded.unwrap().mcpActions, mayConfigure });
  }
}

/**
 * ADR-0153 §5: the actions a product turned on, as the MCP side reads them on every call (never cached: turning one off cuts the next call). Not an actor's
 * read: whether the agent may act on the ticket and whether the client has the permission are asked elsewhere. A product that does not exist turns nothing on.
 */
export class ProductMcpActionsSwitch {
  constructor(private readonly products: Pick<ProductRepository, 'findById'>) {}

  async actionsOf(productId: string): Promise<McpActionsFlags> {
    if (!isCanonicalUuid(productId)) return NO_MCP_ACTIONS;
    const found = await this.products.findById(productId);
    return found.isSome() ? found.unwrap().mcpActions : NO_MCP_ACTIONS;
  }

  /** ADR-0156 §8: whether a product lets MCP clients take one action (the second key of any of the five: each action is its own switch). */
  async allowed(productId: string, action: McpAction): Promise<boolean> {
    return (await this.actionsOf(productId))[action];
  }

  /** Of the products given, those that let MCP clients take the action (the listing of `tools/list` asks it for the agent's products). */
  async productsAllowing(action: McpAction, productIds: readonly string[]): Promise<readonly string[]> {
    const allowed = await Promise.all(productIds.map(async (productId) => ((await this.allowed(productId, action)) ? [productId] : [])));
    return allowed.flat();
  }

  async replyAllowed(productId: string): Promise<boolean> {
    return this.allowed(productId, 'reply');
  }

  /** Of the products given, those that let MCP clients reply (the listing of `tools/list` asks it for the agent's products). */
  async productsAllowingReply(productIds: readonly string[]): Promise<readonly string[]> {
    return this.productsAllowing('reply', productIds);
  }
}
