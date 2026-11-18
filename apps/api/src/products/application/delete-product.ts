import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductActiveError, ProductHasTicketsError, ProductNotFoundError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { ProductGroupMemberNotFoundError } from '../domain/product-group.errors.js';
import { removeProductFromGroups } from './group-alias-cascade.js';
import type { AfterProductErasure, ProductDataErasers, ProductErasureTarget } from './ports/product-data-eraser.js';
import type { ProductEscalationUsageReader } from './ports/product-escalation-usage.reader.js';
import type { ProductTicketUsageReader } from './ports/product-ticket-usage.reader.js';
import type { TeamReader } from './ports/team.reader.js';
import type { ProductCreationPolicy } from './product-creation.policy.js';
import type { RemovedAliases } from './product-group-administration.js';

/** The most tickets (and escalations) the usages count: past it the answer only says "at least this many", which is all a delete needs (any one blocks it). */
export const PRODUCT_USAGE_LIMIT = 1000;

const TEAM_PAGE = 100;

/** What `DeleteProduct` and `GetProductUsages` ask of the other contexts, through ports they implement, and of the products' own teams and product groups. */
export interface DeleteProductReferences {
  readonly tickets: ProductTicketUsageReader;
  readonly escalations: ProductEscalationUsageReader;
  readonly teams: TeamReader;
  readonly erasers: ProductDataErasers;
  readonly groups: ProductGroupRepository;
}

/** The ids of every team of the product (a product keeps a few), for the escalations that reach them. */
export async function teamIdsOf(teams: TeamReader, productId: string): Promise<string[]> {
  const ids: string[] = [];
  for (let after: string | undefined; ; ) {
    const page = await teams.page({ productId, limit: TEAM_PAGE, ...(after === undefined ? {} : { after }) });
    ids.push(...page.map((team) => team.id));
    if (page.length < TEAM_PAGE) return ids;
    after = page.at(-1)?.id;
  }
}

/** How many tickets and escalations relate the product, each up to `limit` (ADR-0115 §1, §3). */
export async function relationsOf(references: DeleteProductReferences, productId: string, limit: number): Promise<{ readonly tickets: number; readonly escalations: number }> {
  const teamIds = await teamIdsOf(references.teams, productId);
  const [tickets, escalations] = await Promise.all([references.tickets.countOfProduct(productId, limit), references.escalations.countRelating(productId, teamIds, limit)]);
  return { tickets, escalations };
}

export interface DeleteProductCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly correlationId?: string;
}

export type DeleteProductError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | ProductActiveError | ProductHasTicketsError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError // these two are in the repository's contract and cannot happen here
  | ProductGroupMemberNotFoundError; // a group that refuses to let the product go: the delete fails rather than leave the group naming a deleted product

/**
 * ADR-0115 §3: only the tenant admin deletes a product (`ProductCreationPolicy`, policy first: a 403 says nothing about whether it exists), and only one that no ticket
 * is inactive (`PRODUCT_ACTIVE` otherwise: deactivating it first stops the intake, so no first ticket commits while it is deleted), that no ticket has (any state) and
 * no escalation reaches through one of its teams: `PRODUCT_HAS_TICKETS` otherwise (it stays deactivated). In ONE unit of work, so a ticket opened meanwhile is never
 * left pointing at nothing: the check, every context's data that exists only for the product (its `ProductDataErasers`), the product groups it leaves with its
 * aliases there (ADR-0116 §10; their ids are answered, for the rules that name them), and the product with its directory entry and its `products.product-deleted` event. The audit trail, the outbox and the analytics facts stay. Stored files go once it committed.
 */
export class DeleteProduct {
  constructor(
    private readonly products: ProductRepository,
    private readonly references: DeleteProductReferences,
    private readonly policy: ProductCreationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: DeleteProductCommand): Promise<Result<RemovedAliases, DeleteProductError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const productId = canonicalUuid(command.productId);
    if (productId === undefined) return Err(new ProductNotFoundError('unknown')); // not an id: never asked of a store of BSON UUIDs, never repeated
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const target: ProductErasureTarget = { tenantId: command.actor.tenantId, productId };
    let followUps: AfterProductErasure[] = [];
    const outcome = await this.unitOfWork.run(async (): Promise<Result<RemovedAliases, DeleteProductError>> => {
      followUps = []; // the work may be re-run after a transient error: only the last attempt's follow-ups count
      const found = await this.products.findById(productId);
      if (found.isNone()) return Err(new ProductNotFoundError(productId));
      if (found.unwrap().active) return Err(new ProductActiveError());
      const { tickets, escalations } = await relationsOf(this.references, productId, 1);
      if (tickets > 0 || escalations > 0) return Err(new ProductHasTicketsError());
      for (const eraser of this.references.erasers.all()) {
        const after = await eraser.erase(target);
        if (after !== undefined) followUps.push(after);
      }
      const groups = await removeProductFromGroups(this.references.groups, productId, ctx);
      if (groups.isErr()) return groups;
      const product = found.unwrap();
      product.delete(ctx);
      const saved = await this.products.save(product);
      return saved.isErr() ? saved : groups;
    });
    if (outcome.isOk()) await Promise.allSettled(followUps.map((after) => after())); // each logs its own failure: the delete already committed
    return outcome;
  }
}
